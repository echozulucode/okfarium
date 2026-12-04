# WP-002: Native Rust CLI and MCP release plan

**Decision:** Replace the Node-based CLI/MCP and Desktop graph worker with a shared Rust core. Ship one Windows release containing the Tauri app and a native console executable. Allow the console tool to run without opening Desktop or installing Node. Keep the existing local candidate available until the replacement meets the same tests.

**Status:** The native local candidate is implemented and verified on the development Windows host. See [candidate status](status.md) for evidence and limits. Fresh-VM qualification and signed installers are not complete.

## Target shape

| Component | Responsibility | Does not do |
| --- | --- | --- |
| `okfarium-core` Rust library | Capture a read-only snapshot of an explicitly selected root; parse Markdown and frontmatter; hash snapshots; search, read, validate, resolve links, and project graphs | Start transports, prompt for folders, install software, or fetch anything |
| Native console binary, `okfarium.exe` | Keep `search`, `get`, `validate`, `graph`, and `--version`; dispatch `mcp --bundle <path>` over stdio through the official Rust SDK | Open a window, listen on HTTP, or require a running desktop process |
| Tauri Desktop | Keep `okfarium-desktop.exe`, the library, reader, and Full Graph. Call the shared Rust library in-process on a blocking worker where needed. Keep CSS/JS in the WebView for presentation and graph interaction. | Launch the CLI for normal graph operations or depend on Node at runtime |
| Windows release | One version, artifact manifest, notices and checksums for both executables and demo. Portable ZIP first, signed installer as a separate gate. | Modify PATH silently, register an MCP client automatically or publish without approval |

Keep the desktop app ID and config namespace unchanged. In a later installer, put the native tools at a documented stable install-relative path. The MCP example should use the absolute path to `okfarium.exe` as the command and separate arguments `["mcp","--bundle","<absolute root>"]`. Do not rely on the user's working directory or quote a combined command. A JavaScript build tool may still be used to build frontend assets; there must be no Node or Node worker in the runtime payload.

## Milestones and work packages

### M1: Freeze compatibility and port the high-risk engine

| Work package | Deliverables | Exit test |
| --- | --- | --- |
| **WP-002.1 Baseline contracts** | Tag/pin the behavior baseline locally; capture synthetic golden outputs, exact flags, tool schemas, graph/resource shape and CLI exit codes. Fix `asOf` and retain input bytes. Compare structure and semantics, not cosmetic HTML or non-deterministic handles. | One command checks the existing implementation against positive and negative fixtures; no private bundle content is recorded. |
| **WP-002.2 Snapshot and search core** | Implement opt-in file capture, size bounds, exact path identity, content digests, excerpts, and same-title multi-root disambiguation. Use one common implementation across surfaces, including treatment of BOM, CRLF and normalization. | Exact snapshot digest, matched source lines and baseline ordering on fixtures. Windows junction / symlink, mapped or missing root, and changed-file checks do not read outside the selected root; any capture limits are reported. |
| **WP-002.3 Markdown, validation and graph core** | Time-box a parser comparison; pick a CommonMark/GFM parser with source ranges and a non-executing YAML parser. Preserve behavior for 0.2/0.3 checks, unsupported-version best effort, duplicate keys, malformed YAML and bounded aliases, links/fragments, navigation-only indexes and typed relationship evidence. Reuse current standalone HTML graph view with safe embedded JSON. | No unexplained changes to node/edge sets, link source locations, severities or exit classifications. Broken links remain advisories where applicable. No silent fallback to a same-name page in another bundle. |

Use YAML and Markdown parser tests rather than assuming two libraries parse the same way. Reference-style links, inline code, escaped syntax, percent-encoded paths, and UTF-8 byte offsets versus displayed line numbers are the riskiest early comparison cases. Keep old and new implementations side by side until M2 passes.

### M2: Replace CLI/MCP and connect Desktop

| Work package | Deliverables | Exit test |
| --- | --- | --- |
| **WP-002.4 Native CLI and MCP adapters** | Implement the existing CLI commands/flags and read-only MCP tools: `list_bundles`, `search`, `read_page`, `validate`, `graph`. Return JSON/HTML graph resource links and uphold bounded session-local artifact lifetime. No HTTP feature. | A real client exercises initialize, list, calls, malformed input, graph resource retrieval/expiry and shutdown. Stdout is protocol only in MCP mode; CLI retains exit codes 0/1/2. No global Node in the server process. |
| **WP-002.5 Desktop integration** | Use the same core for registry snapshots, reader/search, and graph. Preserve offline reader and interactive frontend, imported versioned graph JSON, and graph-to-article navigation. Remove duplicated capture logic and the Node worker after side-by-side checks. | Desktop, CLI and MCP match the same digest and graph projection. Graph evidence opens the right article or is unavailable explicitly. On a representative full graph, measure startup, graph build, and interaction against the baseline; investigate meaningful regressions before cutover. |

### M3: Stage and qualify the combined package

| Work package | Deliverables | Exit test |
| --- | --- | --- |
| **WP-002.6 Portable release and migration** | Generate both executables from one commit and version. Add the synthetic demo, CLI/MCP config, notices, inventory and checksums. Keep `just setup`, `just check` and `just demo`; add native build/package recipes and keep the previous local release available for rollback. | On a clean Windows x64 VM with WebView2 but no Node, external service, development checkout or network access, extract to a path with spaces. Open the demo in Desktop, run CLI validation and offline graph export, then run MCP search/read/graph from an actual client. Verify all bundled paths, version alignment, no Node files, and no outbound network. |
| **WP-002.7 Installer, if requested** | Package both executables, use a stable location across upgrades, inventory Rust dependencies, document Windows runtime prerequisite, and configure release signing. | Verify installed first launch, upgrade/rollback, uninstall, the documented MCP command path, and behavior when WebView2 is absent. No signed installer claim before this gate. |

## Release decisions

- **Switch only after M3 portable qualification.** Until then, keep the current local ZIP runnable and do not automatically repoint user MCP configurations. Document the old-to-new command change at cutover.
- **Keep local boundaries explicit.** CLI, MCP, and Desktop only read opted-in roots; no default profile scan, Git fetch, hosted API, or telemetry. Keep files outside the snapshot inaccessible to MCP.
- **Keep package verification distinct from content review.** Structural validation does not verify factual claims or publisher approval. Private test bundles exercise parity locally, but only synthetic fixtures leave the machine.
- **First task:** WP-002.1, then start WP-002.2 and the parser spike. The native transport proof already reduces the uncertainty around MCP plumbing; the behavior of the shared engine is the critical risk.

## References

- [Official Rust MCP SDK](https://github.com/modelcontextprotocol/rust-sdk)
- [Tauri sidecars](https://v2.tauri.app/develop/sidecar/), relevant only if Desktop later needs to spawn an external binary.
- [Tauri Windows installer guidance](https://v2.tauri.app/distribute/windows-installer/)
