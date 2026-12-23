# OKFarium

**Find the note. Follow the connection.**

OKFarium is a local desktop browser for Open Knowledge Format (OKF) bundles: folders of Markdown with linked concepts. Open a bundle, search for a term, and read the result with its links and references separated from the article. Switch to the full graph when you want to see how ideas fit together.

- Browse and search one or more local OKF bundles.
- Read linked Markdown articles or explore relationships in the graph.
- Use the bundled CLI and local MCP server to search, validate, or get bundle data outside the desktop app.

Free to download, with optional support on itch.io.

See the [v0.2.0 release notes](docs/releases/0.2.0.md) for folder discovery, saved-library sharing, maintenance tools and search changes. The only Windows setup for this version downloads WebView2 if needed.

## See it in action

These screenshots show a game-development knowledge bundle in OKFarium.

![Full Graph showing clusters of game-development concepts and the links for the selected Pixel Dungeon page](assets/screenshots/01-explore-the-graph.png)

| Read an article | Browse the library |
| --- | --- |
| ![Cities: Skylines article with citations and related concepts beside the text](assets/screenshots/02-read-and-follow-links.png) | ![Bundle library with a grid of game-development concepts and a list of local bundles](assets/screenshots/03-browse-a-bundle.png) |

## Install Desktop on Windows or Ubuntu

See the [desktop installer guide](docs/desktop-installers.md) for standard Tauri Windows setup and Ubuntu DEB builds. Both include Desktop, CLI, local stdio MCP, a two-page offline guide, and connection examples. In Desktop, open About & Setup from the information icon. The headless [container distribution](docs/ubuntu-opencode.md) is separate.

## Search local bundles

In Desktop, select a bundle to limit the search or choose **All bundles**. Type a word or the beginning of a word (`anim` or `animation`); exact titles lead, followed by title and path matches. Repeated terms, short focused pages and matching phrases raise relevance. Scores use the same weights across libraries and retained generations. Indexed CLI and MCP search also accept word beginnings. If you recently edited a bundle, refresh it to search the updated content. The Desktop library can remember more than eight bundles; saved folders appear while indexes open in the background. Use the bundle filter to narrow the sidebar. Search returns up to 100 ranked pages and reads body previews on demand. If downgrading to 0.1.7 after saving more than eight bundles, preserve the expanded saved list and restore a separately backed-up older list; the old app cannot read the expanded registry. Source bundle folders remain independent.

## Run the portable Windows candidate

Extract the Windows x64 ZIP and open `open-demo.cmd`. The package contains **OKF-arium Desktop** and the native **okfarium** console executable. No Node runtime, network, or account is needed. Desktop requires Microsoft Edge WebView2. The ZIP is a local debug candidate, not a signed installer.

```powershell
.\okfarium.cmd validate .\examples\bench-notes
.\okfarium.cmd search .\examples\bench-notes "Cold Start"
.\tools\okfarium.exe graph .\examples\bench-notes --format html > bench-graph.html
```

For byte-preserving graph redirection, use the native executable directly in PowerShell 7.4+ or run the same command in Command Prompt. Windows PowerShell 5.1 redirection writes UTF-16, which the saved-graph importer does not accept.

For MCP use **mcp --saved** to share the current Desktop library. New and existing saved folders are available by default. Open **Settings → Assistant access** from the lower-left gear (Ctrl+,) and turn off any folder you want to exclude. The app remembers that choice if you add the same folder again. Changes apply to the next call, including reads of graph links. Already delivered content may remain with the assistant or its provider. Desktop can stay closed. Use the full path to the console executable in the client.

```json
{
  "mcpServers": {
    "okfarium": {
      "command": "C:/path/to/extracted/tools/okfarium.exe",
      "args": ["mcp", "--saved"]
    }
  }
}
```

To restrict a client use **mcp --bundle <folder>** instead. Repeat **--bundle** for up to eight folders. Explicit IDs remain **bundle-1**, **bundle-2** and so on. This mode ignores Desktop settings. Combining modes or leaving both out is an error.

Saved mode uses opaque folder IDs. Call **list_bundles** for current IDs and follow **pagination.nextOffset** (50 by default, limit 1–100). An empty library or unreadable settings are reported without changing the files. Unavailable folders stay listed. See the [client examples](examples/mcp-configs/README.md).

The local MCP exposes list_bundles, search, read_page, validate, maintenance_issues, page_facts, bundle_health, trace_links, graph, index_status and index_refresh on the indexed Windows build. Use the ID from list_bundles. Read a graph resource in the connection that returned its URI. The server connects without reading bundle contents. Its first content request builds or reuses the local index.

## Shared local index (Windows)

On current source builds, Desktop, CLI search/get, and MCP reuse a per-user SQLite cache in the app's Local AppData folder: com.echozed.okfarium/cache/okf-index/v1. The cache contains copies of Markdown. Only select bundles you want to persist on that account. For sensitive or ephemeral use, set OKFARIUM_NO_INDEX=1 in the process environment (including the MCP client's server configuration). No-index mode uses session-only/direct capture and does not create a cache. OKFARIUM_INDEX_HOME can point to an isolated absolute directory on a local fixed drive outside the bundle. Neither mode modifies the selected bundle, fetches Git changes, or sends content over the network; an MCP client may send tool results to its model provider.

Cached results identify their generation and do not claim the working tree has been checked. To check for changes, select a bundle in Desktop and use **Refresh selected bundle**, run index-refresh from the CLI, or call index_refresh in MCP. Reopen a Desktop bundle view or refresh it to use the latest snapshot. CLI index-status and MCP index_status inspect cache state without building. Use the optional generation argument to reopen a retained indexed result. The active and previous generations are retained; older references may be unavailable. Graph resource URIs still expire independently of database generations.

CLI validate and graph use the source folder or explicit snapshot by default. Add --indexed to read a cached validation report or graph, and --generation ID to pin that read. Use direct mode with --as-of for auditable dated reviews. The earlier RC4 ZIP predates this shared index.

## Ubuntu containers and OpenCode

See [Ubuntu CLI/MCP install and OpenCode configuration](docs/ubuntu-opencode.md) for the native Linux executable and an OpenCode 2.x example.

## Build from source

On Windows, use PowerShell 7, [just](https://just.systems/), a Rust MSVC toolchain, Visual Studio C++ build tools, WebView2 and Node.js 22+ for building the WebView assets and running test clients. Node is **build/test only** and is excluded from the release.

```powershell
just setup
just dev
just check
just demo
just package-windows-local
```

Run `just setup` once after cloning. Use `just dev` to rebuild the reader assets, native CLI/MCP and debug Desktop app, then open Desktop with your saved library. Run it again after making changes. Use `just run` to launch the existing debug build or `just build-offline` to build using cached Cargo dependencies. The standalone console can also be built via `just build-native` or `cargo build --locked --manifest-path native/Cargo.toml`. `just build-tools` and `just check-package` support the previous JavaScript baseline for regression checks; they do not produce the native release. The local native ZIP and checksum are written to `dist/releases/`.

CLI validation and graph accept a bundle folder or snapshot JSON with `files` and `asOf`. Exit code 0 is a structural pass, 1 means failed structural checks or unsupported version (best-effort output), and 2 means the operation could not run. Advisory-only findings do not change the exit code. An incomplete capture exits 1 with no conformance verdict. Readable pages remain available. Desktop lists skipped files and reasons. Search and read receipts show the total and first 100 omissions. A refresh can improve or replace an incomplete index. If it would degrade a complete index, the old generation stays active and the refresh reports the omissions. A supplied snapshot does not establish filesystem completeness. An explicitly selected folder may omit the bundle index; the index-less default is OKF 0.3, not an inferred declaration. Reports and graphs may contain titles, local relative paths, and excerpts; keep exports of private bundles private.

Apache License 2.0. See [NOTICE](NOTICE), [source provenance](docs/source-provenance.md) and the [candidate status](docs/status.md).

### Opening repositories

A root **index.md** takes precedence. Otherwise a single subfolder with **okf_version** in index frontmatter opens automatically. Multiple matches require a choice. Desktop lists unversioned frontmatter candidates in a notice. Open the desired folder directly. Saved folders restore without prompts or changes to registrations. Without a marker the selected folder remains usable. Discovery skips hidden and dependency folders and links. Select a narrower folder if discovery reaches 8 levels, 100,000 entries or 16 MiB of marker reads. These selection rules do not change OKF conformance.

### Reviewing every issue

~~~powershell
.\okfarium.cmd validate .\examples\bench-notes --limit 100 --offset 100
.\okfarium.cmd validate .\examples\bench-notes --format maintenance
~~~

JSON and HTML review pages accept a zero-based offset and a limit of 1–1000 (default 100). Follow **pagination.nextOffset** until null. The maintenance format returns all findings and every omitted entry unless you request a page. **files** groups issues by relative path. Each issue includes an ID, ruleId, category, message, remediation and line (null when unavailable). IDs use path, rule, field, evidence and occurrence number. An edit to the evidence or a rename can change an ID.

Compare **snapshot.captureDigest** and **asOf** before combining maintenance pages. For indexed runs pass **--indexed --generation ID** to keep the same saved snapshot. After a refused refresh use direct validation for the current files. The saved generation still describes the earlier complete capture. Advice never changes the conformance verdict. OKFarium does not apply repairs.

### Page facts and health

~~~powershell
okfarium facts ./examples/bench-notes
okfarium health ./examples/bench-notes --small 2 --large 50 --as-of 2026-12-23
~~~

Both commands return all rows by default. Use **--offset** and **--limit** (1–1000) for pages, or **--indexed --generation ID** for a retained snapshot. Check capture status before treating counts as complete. Link counts include repeated resolved occurrences and navigation links. An orphan has no incoming link from another concept. Index links and self-links do not prevent an orphan finding.

Trust follows [OKF 0.3 section 5.3](https://github.com/open-knowledge-format/open-knowledge-format/blob/527e81aff55992be21507e97004286789126f88c/SPEC.md). **reviewDate** is the most recent current verification in the highest qualifying tier. Earlier verification history cannot promote a revised page. Categories count concepts in each top-level folder, including subfolders. The small and large thresholds are inclusive. Health checks also flag drafts, unverified concepts and pages whose stale_after date has arrived.

Use **--link-reasons** to flag resolved concept links without explanatory text after the closing parenthesis on the same line. This heuristic is off by default. Health findings are advisory and never change validation.

### Links around one page

Run **okfarium links ./examples/bench-notes concepts/cold-start.md** for resolved incoming and outgoing references, source lines and short excerpts. Filter with **--direction incoming** or **--direction outgoing**. The default is **both**. Self-links appear once. Follow **pagination.nextOffset** with **--offset**. The default page holds 100 occurrences and **--limit** accepts 1–1000. Use **--indexed --generation ID** to keep the same saved snapshot across requests.

Desktop uses the title or first Markdown heading of each top-level folder’s **index.md** as its category label. The folder name remains the fallback and determines the color.
