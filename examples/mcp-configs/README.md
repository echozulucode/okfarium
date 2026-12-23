# Connect an assistant to OKFarium

Start with a fictional or otherwise approved OKF bundle. The paths in these examples are placeholders, not installed data. In Windows JSON, replace the sample executable path with your full installed path (usually `%LOCALAPPDATA%\OKFarium\okfarium.exe`, with the variable already resolved). Forward slashes work in Windows JSON; otherwise double every backslash. On Ubuntu the desktop package installs `/usr/bin/okfarium`. For containers use the actual in-container path; the stock headless image uses `/usr/local/bin/okfarium`. Do not use the Desktop executable as the MCP command.

| Client | Which example to use | Where it goes |
| --- | --- | --- |
| Claude Code | `claude-code.example.txt` | Run the Windows or Linux command in the target workspace. Check with `claude mcp get okfarium` and then `/mcp` in a fresh session. |
| Claude Desktop | `claude-desktop.*.example.json` | Settings > Developer > Edit Config. Merge under `mcpServers`; fully quit and relaunch Claude Desktop. Windows is the documented default here. Use the Linux JSON with a compatible build if available. |
| Antigravity | `antigravity.*.example.json` | MCP server manager > raw configuration. Merge under `mcpServers`, save and refresh, then open a fresh chat. |
| OpenCode 2.x | `opencode-v2.*.example.json` | Merge into workspace `opencode.json` or `opencode.jsonc`, under `mcp.servers`. Check `opencode mcp list`; if startup is cold, rerun after a few seconds. |
| OpenCode 1.x | `opencode-v1.*.example.json` | Merge under `mcp` directly, not `mcp.servers`. Check `opencode mcp list`. |

Choose the example for the OS **where the assistant runs** and merge only the OKFarium entry; keep your other settings. Each argument is a separate value: `mcp`, `--bundle`, then the absolute bundle directory. The assistant launches a local stdio process; no hosted OKFarium service or port is needed. Desktop bundle selection and assistant configuration are separate.

## Smoke test

Ask the assistant to use only OKFarium MCP, not workspace file reads or the shell:

> List configured bundles. Search one bundle, read the exact matching path, and cite it. Validate the same bundle, reporting capture status and findings. Request its JSON graph and read the exact resource URI in the same connection. If the client cannot read the resource, report that separately from the graph tool result.

With the fictional Bench Notes example, search for “one observation”; the expected article is `concepts/cold-start.md`.

## Cache and privacy

Desktop, CLI and MCP can share a per-user local index. Indexed answers identify the stored capture and may need an explicit refresh after an edit. A local connection does not mean your assistant keeps the results local: its model provider may receive tool output. Give each client only the bundles it is allowed to read.

To bypass the persistent index, set `OKFARIUM_NO_INDEX` to the string `1` in the server's `environment` (OpenCode) or `env` (Claude Desktop / Antigravity) object. In Claude Code add `--env OKFARIUM_NO_INDEX=1` before `--` in the registration command. Start a fresh connection after changes. This is a per-process choice and does not delete an existing cache.

References: [Claude Code](https://code.claude.com/docs/en/mcp), [Claude Desktop configuration](https://py.sdk.modelcontextprotocol.io/get-started/real-host/), [Antigravity](https://antigravity.google/docs/mcp/?tab=ide), [OpenCode 2.x](https://opencode.ai/docs/mcp-servers/), [OpenCode 1.x](https://opencode.ai/v1/docs/mcp-servers/).

A configured repository may contain one marked bundle. Check the relative selection notice in **list_bundles**. For multiple matches configure each desired subfolder explicitly. Listing checks markers and cached titles without capturing all pages. Before a no-index session reads pages, only the folder label and discovery status are available.

### Maintenance review

Call **maintenance_issues** with the ID returned by **list_bundles**.

~~~json
{"bundle":"bundle-1","offset":0,"limit":100}
~~~

Follow **pagination.nextOffset** until null. When **snapshot.generation** is present, pass it as **generation** on subsequent calls. Otherwise keep the same stdio session. Check **snapshot.captureDigest** and **asOf** across pages. Merge **files** by relative path and append its entries, since a file can span pages. The total counts both review findings and capture omissions. No tool applies the suggested repairs.

Call **index_refresh** before reviewing edits. If a complete saved index rejects an incomplete refresh, the cached report still describes the old generation. Use direct CLI validation with **--format maintenance** or a fresh server with **OKFARIUM_NO_INDEX=1** to inspect the current partial capture.
