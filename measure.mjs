#!/usr/bin/env node
// Measures the size of the tools/list response of iOS MCP servers.
// No dependencies. Each server in servers.json is started over stdio, gets
// initialize -> notifications/initialized -> tools/list, and its full response
// is saved next to the summary (the raw file is not committed). Characters =
// JSON.stringify(tools).
// Tokens = characters / 4: an estimate, not a real count.
//
// Usage:
//   node measure.mjs                    measure every enabled server
//   node measure.mjs --only argent      measure one (id in servers.json)
//   node measure.mjs --timeout 300000   time limit per server (ms)

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name, dflt) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : dflt;
};
const ONLY = flag("--only", null);
const TIMEOUT = Number(flag("--timeout", 240000));
if (!(TIMEOUT > 0) || (args.includes("--only") && !ONLY)) {
  console.error("Usage: node measure.mjs [--only <id>] [--timeout <ms>]");
  process.exit(64);
}

const servers = JSON.parse(readFileSync(join(ROOT, "servers.json"), "utf8")).servers;
const today = new Date().toLocaleDateString("sv-SE"); // YYYY-MM-DD, local time
const outDir = join(ROOT, "results", today);
const latestPath = join(ROOT, "results", "latest.json");

// Removes the temporary and home folders from anything that is saved.
const clean = (s) => [[realpathSync(tmpdir()), "<tmp>"], [tmpdir(), "<tmp>"], [homedir(), "~"]]
  .reduce((text, [path, short]) => text.split(path.replace(/\/$/, "")).join(short), s);

let running = null; // stops the current server; set while one is being measured
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { running?.("SIGKILL"); process.exit(130); });

function appVersion(appPath) {
  const plist = join(appPath, "Contents", "Info.plist");
  try {
    return execFileSync("/usr/libexec/PlistBuddy", ["-c", "Print CFBundleShortVersionString", plist], { encoding: "utf8" }).trim()
      + " (build " + execFileSync("/usr/libexec/PlistBuddy", ["-c", "Print CFBundleVersion", plist], { encoding: "utf8" }).trim() + ")";
  } catch {
    return null;
  }
}

// For a local binary, whose version is whatever is installed here.
function commandVersion([command, ...rest]) {
  try {
    const out = execFileSync(command, rest, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    return out.match(/\d+\.\d+\.\d+\S*/)?.[0] ?? null;
  } catch {
    return null;
  }
}

const versionOf = (s) => s.versionFrom === "app" ? appVersion(s.appPath) ?? "unknown"
  : s.versionCommand ? commandVersion(s.versionCommand) ?? "unknown" : s.version;

// Starts a server, calls tools/list and returns the result. Never throws.
function measure(s) {
  return new Promise((resolve) => {
    const name = s.id;
    const started = Date.now();
    if (s.command.startsWith("/") && !existsSync(s.command)) {
      return resolve({ id: name, status: "unavailable", reason: "binary not found: " + s.command });
    }
    const cwd = mkdtempSync(join(tmpdir(), "mcp-measure-"));
    const child = spawn(s.command, s.args, { stdio: ["pipe", "pipe", "pipe"], detached: true, cwd, env: process.env });
    child.stdout.setEncoding("utf8"); // a character split between two chunks must not be corrupted
    child.stderr.setEncoding("utf8");
    child.stdin.on("error", () => {}); // the server may exit before it reads; "exit" or "error" reports it
    let buf = "", stderr = "", done = false, serverInfo = null, protocol = null;

    const send = (o) => child.stdin.write(JSON.stringify(o) + "\n");
    const killGroup = (signal) => { try { process.kill(-child.pid, signal); } catch {} };
    running = killGroup;
    const finish = (res, rawLine) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      killGroup("SIGTERM");
      mkdirSync(outDir, { recursive: true });
      const base = join(outDir, name);
      writeFileSync(base + ".raw.json", clean(rawLine ?? ""));
      const summary = JSON.parse(clean(JSON.stringify({ ...res, version: versionOf(s), command: [s.command, ...s.args].join(" "),
        serverInfo, protocolVersion: protocol, elapsedMs: Date.now() - started,
        ...(res.status === "ok" ? {} : { stderrTail: stderr.slice(-1500) }) })));
      writeFileSync(base + ".summary.json", JSON.stringify(summary, null, 2) + "\n");
      // Give the group time to stop, then make sure nothing is left before the next server starts.
      setTimeout(() => {
        killGroup("SIGKILL");
        running = null;
        try { rmSync(cwd, { recursive: true, force: true }); } catch {}
        resolve(summary);
      }, 1500);
    };
    const timer = setTimeout(() => finish({ id: name, status: "error", error: "timeout " + TIMEOUT + " ms" }), TIMEOUT);

    child.stdout.on("data", (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; } // logs on stdout that are not JSON are ignored
        if (msg.id === 1) {
          if (msg.error) return finish({ id: name, status: "error", error: "initialize: " + JSON.stringify(msg.error) });
          serverInfo = msg.result?.serverInfo ?? null;
          protocol = msg.result?.protocolVersion ?? null;
          send({ jsonrpc: "2.0", method: "notifications/initialized" });
          send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
        }
        if (msg.id === 2) {
          if (msg.error) return finish({ id: name, status: "error", error: "tools/list: " + JSON.stringify(msg.error) });
          if (msg.result?.nextCursor) return finish({ id: name, status: "error", error: "tools/list is paginated; only the first page was read" });
          const tools = msg.result?.tools ?? [];
          const json = JSON.stringify(tools);
          const chars = json.length;
          finish({
            id: name,
            status: "ok",
            toolCount: tools.length,
            charsToolsArrayJson: chars,
            tokensEstimate_charsDiv4: Math.round(chars / 4),
            sha256: createHash("sha256").update(json).digest("hex"),
            toolNames: tools.map((t) => t.name),
            measuredAt: new Date().toISOString(),
          }, line);
        }
      }
    });
    child.stderr.on("data", (d) => { stderr += d; if (stderr.length > 20000) stderr = stderr.slice(-10000); });
    child.on("error", (e) => finish({ id: name, status: "error", error: "spawn: " + e.message }));
    child.on("exit", (code) => { if (!done) finish({ id: name, status: "error", error: "exited before tools/list, code " + code }); });

    send({ jsonrpc: "2.0", id: 1, method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "ios-mcp-token-cost", version: "1.0" } } });
  });
}

const latest = existsSync(latestPath) ? JSON.parse(readFileSync(latestPath, "utf8")) : { servers: {} };
const todo = servers.filter((s) => s.enabled !== false && (!ONLY || s.id === ONLY));
if (ONLY && todo.length === 0) {
  console.error("No enabled server with id \"" + ONLY + "\" in servers.json");
  process.exit(1);
}

for (const s of todo) {
  process.stderr.write(`measuring ${s.id} ... `);
  const r = await measure(s);
  const version = versionOf(s);
  process.stderr.write(r.status === "ok" ? `${r.toolCount} tools, ${r.charsToolsArrayJson} characters\n` : `${r.status}: ${r.error ?? r.reason}\n`);
  if (r.status === "ok") {
    latest.servers[s.id] = {
      name: s.name, version, serverInfo: r.serverInfo?.version ?? null, toolCount: r.toolCount,
      charsToolsArrayJson: r.charsToolsArrayJson, tokensEstimate_charsDiv4: r.tokensEstimate_charsDiv4, sha256: r.sha256,
      measuredOn: today, file: `results/${today}/${s.id}.summary.json`,
    };
  } else if (latest.servers[s.id]) {
    // Not measured today: keep the last valid number and mark it.
    latest.servers[s.id].lastAttempt = { date: today, status: r.status, reason: clean(r.error ?? r.reason) };
  }
}
latest.updatedAt = new Date().toISOString();
mkdirSync(join(ROOT, "results"), { recursive: true });
writeFileSync(latestPath, JSON.stringify(latest, null, 2) + "\n");
console.error(`Done. Results in results/${today}/ and results/latest.json`);
