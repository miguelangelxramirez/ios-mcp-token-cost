# iOS MCP token cost

How many characters, and roughly how many tokens, the `tools/list` response of each iOS MCP server adds to an agent's context.

This is an open measurement. Anyone can run it, and anyone can propose a server.

Maintained by the authors of [QUARE](https://getquare.com/). QUARE is one of the measured servers (its row is marked), so read the table with that in mind. Every row comes from the same script and the same steps.

Full write-up: <https://getquare.com/blog/ios-mcp-token-cost/>

## Results

Measured on macOS with Node 26. npm servers are pinned to the version shown. Maestro and QUARE are local binaries, so their rows show the version installed on the test Mac. Characters are `JSON.stringify` of the `tools` array returned by `tools/list`. Tokens are characters divided by 4: an **estimate**, not a count from a tokenizer.

<!-- TABLE:START -->
| Server | Version | Tools | Characters of JSON | Tokens (estimate, chars/4) | Measured |
| --- | --- | ---: | ---: | ---: | --- |
| Maestro MCP | 2.11.0 | 10 | 9,957 | 2,489 | 2026-12-22 |
| ios-simulator-mcp | 2.2.1 | 17 | 11,999 | 3,000 | 2026-12-22 |
| QUARE (made by the maintainers of this repo; annotations and app installs, no UI automation) | 1.0.8 (build 202612221712) | 22 | 31,011 | 7,753 | 2026-12-22 |
| mobile-mcp | 1.0.23 | 37 | 35,436 | 8,859 | 2026-12-22 |
| MobileBuildMCP | 2.7.1 | 24 | 111,357 | 27,839 | 2026-12-22 |
| agent-device | 0.22.9 | 65 | 132,114 | 33,029 | 2026-12-22 |
| Argent | 0.39.0 | 90 | 145,785 | 36,446 | 2026-12-22 |
<!-- TABLE:END -->

Each run has a summary per server in [`results/`](results/), with the tool names and a SHA-256 of the measured JSON. The full responses contain text written by each vendor, so they are not published here; `measure.mjs` saves them on your Mac. The latest numbers are in [`results/latest.json`](results/latest.json).

## Run it yourself

Requirements: Node.js 18 or newer, and network access for `npx` on first run. Maestro's row needs the `maestro` binary on your PATH. QUARE's row needs the QUARE app installed in `/Applications`.

```sh
git clone https://github.com/miguelangelxramirez/ios-mcp-token-cost.git
cd ios-mcp-token-cost
node measure.mjs                  # measure every server in servers.json
node measure.mjs --only argent    # measure one server by id
node scripts/build-table.mjs      # regenerate the table above from the results
```

`measure.mjs` starts each server over stdio, runs `initialize`, `notifications/initialized` and `tools/list`, saves the full response, and stops the whole process group. Each server gets 4 minutes by default (`--timeout <ms>` to change it). Each server runs with your own environment variables, so read `servers.json` before you run entries added by others. Nothing is installed globally, and no client configuration (Claude Code, Codex, Gemini) is read or changed.

## What it measures

- The size of one `tools/list` response for one server, at the version listed.
- Tool count and characters of the JSON tool array, with the token estimate derived from it.

## What it does not measure

- **Real token use.** Characters divided by 4 is a rough estimate. Real counts depend on the model's tokenizer and the client. This repo does not call a token-counting API.
- **Lazy loading.** Some clients, including Claude Code, can defer tool definitions and load them only when needed (tool search). Then the full list may never enter the context. The table is the raw cost of the list, not the cost in any given session.
- **Quality.** A large tool list does not mean a server is worse, and these servers do different jobs. ios-simulator-mcp controls the iOS simulator. MobileBuildMCP builds and tests Xcode projects. mobile-mcp also covers Android. Argent adds profiling and debugging. QUARE handles annotations and app installs, and does not automate the UI. Larger descriptions can also help an agent choose the right tool.
- **Configuration.** Only default settings are measured. Enabling fewer tools in a server's own config changes the number.
- **Repeated runs.** Each server is measured once per run, with no variance estimate.

## Add a server

Open a pull request that adds an entry to [`servers.json`](servers.json). A server is accepted when:

1. It is open source, or published by its vendor.
2. It starts from a pinned npm version (or a local binary) without creating an account.
3. It does not change the configuration of the machine it runs on.
4. Its `tools/list` can be read over stdio.

Include the new `results/<date>/<id>.summary.json` file, and run `node scripts/build-table.mjs` so the table matches the data. The script removes your home and temporary folders from what it saves, but check the diff before you commit.

## Versions and updates

Each row records the version that was measured. When a server publishes a new version, the number can change. A pull request that updates a version re-measures that server and keeps the old results in `results/` for comparison.

## License

MIT. See [LICENSE](LICENSE).
