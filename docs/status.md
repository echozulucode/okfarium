# 0.1.0-rc.4 native local candidate

The Windows x64 package contains two Rust executables: the Tauri desktop app and a console binary for both CLI and local stdio MCP. The desktop calls the shared Rust core in-process. Node remains a build and test prerequisite for WebView assets and the comparison client, not a runtime dependency. No hosted transport is shipped.

## Acceptance evidence

- The compatibility harness freezes synthetic OKF 0.2, 0.3, and unsupported-version snapshots. It compares snapshot digest, pages, links and their source evidence, diagnostic counts, and status. Reference-style Markdown links now produce evidence in addition to inline links; this is a deliberate additive change.
- The native and previous projectors matched digests, exact graph pages, link occurrence evidence, exit status, and diagnostic totals by rule on the three local bundles: Game Design (391 files, 315 concepts), One-Page Design (57 files, 55 concepts), and UI/UX (11 files, navigation only). The bundles were not copied into the release. Matching these fixtures is not a claim of identical YAML behavior or diagnostic wording on every possible input.
- Native CLI search/read/review/graph and real stdio MCP initialize, tool schema, search/read/validate, graph HTML/JSON resource reads, rejected out-of-root requests and cache eviction passed.
- The Windows ZIP stages just `okfarium-desktop.exe` and `okfarium.exe`; verification runs the unpacked artifacts from paths with spaces and runs Desktop and the MCP server without global Node on PATH. The candidate retains offline reader links and automatic Full Graph.

## Release boundary

A Windows junction inside a selected root was not followed in a separate synthetic check. The local x64 ZIP is a debug candidate. Clean Windows VM, signed installer, install/upgrade/rollback, Rust dependency compliance sign-off, and public publication remain separate gates. WebView2 is still needed for Desktop. Portable Release checksum is alongside the ZIP. The previous local package remains available for rollback; no user client configuration was changed.
