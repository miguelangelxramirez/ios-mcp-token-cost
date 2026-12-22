#!/usr/bin/env node
// Builds the table in README.md from results/latest.json and servers.json.
// Usage: node scripts/build-table.mjs            (writes it between the markers in README.md)
//        node scripts/build-table.mjs --print    (only prints it)
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const latest = JSON.parse(readFileSync(join(ROOT, "results", "latest.json"), "utf8"));
const { servers } = JSON.parse(readFileSync(join(ROOT, "servers.json"), "utf8"));
const n = (x) => x.toLocaleString("en-US");

const rows = Object.entries(latest.servers)
  .filter(([id]) => servers.some((s) => s.id === id && s.enabled !== false))
  .map(([id, r]) => ({ id, ...r, maintainer: servers.find((s) => s.id === id)?.maintainer }))
  .sort((a, b) => a.charsToolsArrayJson - b.charsToolsArrayJson);

const lines = [
  "| Server | Version | Tools | Characters of JSON | Tokens (estimate, chars/4) | Measured |",
  "| --- | --- | ---: | ---: | ---: | --- |",
];
for (const r of rows) {
  const name = r.maintainer ? `${r.name} (${r.maintainer})` : r.name;
  const stale = r.lastAttempt ? ` (last attempt ${r.lastAttempt.date} failed)` : "";
  lines.push(`| ${name} | ${r.version} | ${r.toolCount} | ${n(r.charsToolsArrayJson)} | ${n(r.tokensEstimate_charsDiv4)} | ${r.measuredOn}${stale} |`);
}
const table = lines.join("\n");

if (process.argv.includes("--print")) {
  console.log(table);
} else {
  const readme = join(ROOT, "README.md");
  const txt = readFileSync(readme, "utf8");
  const start = "<!-- TABLE:START -->", end = "<!-- TABLE:END -->";
  const i = txt.indexOf(start), j = txt.indexOf(end);
  if (i < 0 || j < 0) throw new Error("README.md has no TABLE:START / TABLE:END markers");
  writeFileSync(readme, txt.slice(0, i + start.length) + "\n" + table + "\n" + txt.slice(j));
  console.log("Table written to README.md");
}
