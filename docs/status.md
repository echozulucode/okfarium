# 0.1.0-rc.4 native local candidate

The Windows x64 package contains two Rust executables: the Tauri desktop app and a console binary for both CLI and local stdio MCP. The desktop calls the shared Rust core in-process. Node remains a build and test prerequisite for WebView assets and the comparison client, not a runtime dependency. No hosted transport is shipped.

## Acceptance evidence

- The compatibility harness freezes synthetic OKF 0.2, 0.3, and unsupported-version snapshots. It compares snapshot digest, pages, links and their source evidence, diagnostic counts, and status. Reference-style Markdown links now produce evidence in addition to inline links; this is a deliberate additive change.
- The native and previous projectors matched digests, exact graph pages, link occurrence evidence, exit status, and diagnostic totals by rule on the three local bundles: Game Design (391 files, 315 concepts), One-Page Design (57 files, 55 concepts), and UI/UX (11 files, navigation only). The bundles were not copied into the release. Matching these fixtures is not a claim of identical YAML behavior or diagnostic wording on every possible input.
- Native CLI search/read/review/graph and real stdio MCP initialize, tool schema, search/read/validate, graph HTML/JSON resource reads, rejected out-of-root requests and cache eviction passed.
- The Windows ZIP stages just `okfarium-desktop.exe` and `okfarium.exe`; verification runs the unpacked artifacts from paths with spaces and runs Desktop and the MCP server without global Node on PATH. The candidate retains offline reader links and automatic Full Graph.

## Release boundary

A Windows junction inside a selected root was not followed in a separate synthetic check. The local x64 ZIP is a debug candidate. Clean Windows VM, signed installer, install/upgrade/rollback, Rust dependency compliance sign-off, and public publication remain separate gates. WebView2 is still needed for Desktop. Portable Release checksum is alongside the ZIP. The previous local package remains available for rollback; no user client configuration was changed.

## Follow-up audit

See [release parity and testing gaps](release-parity-audit.md) and the [BDD acceptance catalog](../features/README.md).

The proposed follow-up is the [CLI/MCP quality and transition roadmap](cli-mcp-quality-roadmap.md).

## OKF-1.1 implementation checkpoint

Local folder captures return a Markdown coverage receipt. Unreadable, oversized and indirect entries are identified with relative paths and bounded details. An incomplete review has no conformance verdict, returns CLI status 1, and can still provide best-effort graph evidence. An explicitly selected root without an index is reviewed with the pinned OKF 0.3 profile, without inventing a declared version. Supplied snapshots do not claim completeness. Asset byte inventory, policy verdicts and explicit snapshot tools for MCP remain future packages.

RC4 release-profile baseline pilot on Ryzen 7 5800HS / Windows x64: 401 Markdown files (779,746 bytes); p95 219.83 ms process-cold CLI validation (30 runs), 5.55 ms warm MCP search and 1.70 ms warm exact read (100 calls each). The first 3,601-file run hit the 30 s timeout. Treat that as a profiling target, not a completed near-limit benchmark. Host was not isolated, OS cache was uncontrolled, and peak memory was not measured. See [research](research.md) for the reproducible runner; no speedup claim is made.

Next: pin MCP review inputs and add policy separation (OKF-1.2), then complete the named-client/package checks (OKF-1.3). No archive, Git history or remote changed.

## Desktop release polish

Removed idle status chrome, redundant labels, and screen-visible snapshot digests; no console window or developer tools in Desktop. Diagnostics remain in CLI/MCP exports. Saved graphs remain selectable alongside live bundle graphs and cannot open local articles. Navigation-only graphs explain the empty view and hide unusable controls. A failed bundle selection preserves the existing library.

The native WebView2 smoke exercises library scope and search, card size, panel toggle, rendered and raw reader modes, references and back navigation, automatic and saved graphs, filters, panning, zoom, fit and selection. It substitutes results only at the OS dialog boundary for deterministic tests; the native Windows dialogs and external browser handoff still need end-to-end confirmation on a clean Windows machine. Release checks also include the unpacked package on clean Windows, a real MCP client, license/notice review, and signing if distributing an installer.

This is in the working tree and the locally rebuilt app (`just demo`); the existing RC4 ZIP, staging decisions, git history and remote remain unchanged. Pinning review inputs, policy verdicts, migration and large-bundle profiling are not exposed as Desktop features and remain on the [roadmap](cli-mcp-quality-roadmap.md).

## Action icons

Desktop and standalone Full Graph exports use offline SVG controls for zoom, fit, and clear. Desktop keeps words alongside less obvious actions such as opening a saved graph and changing the way links are drawn. Button tooltips, accessible names, keyboard focus and toggle states remain available. No icon font, dependency, or network access was added.
