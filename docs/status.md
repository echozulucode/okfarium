# OKFarium candidate status

## 0.3.0 published (December 27, 2026)

[0.3.0 release notes](releases/0.3.0.md) and [release evidence](release-0.3.0.md): public stable latest; exact signed Windows Setup upgrade with active MCP refusal, extracted Desktop/CLI/MCP and new native Library/Reader workflows, Ubuntu offline upgrade/uninstall, automated tests, CodeQL, and anonymous public bytes plus production updater check/download passed. Three pre-existing clean-VM manual receipts and interactive installed-app updater acceptance remain open.

## Owner toolbar/search feedback (December 24, 2026)

OKF-L2 preview revision 3 has adjacent refresh/check and segmented Flat/Auto/Grouped icons, default grouped search for new profiles, persisted explicit settings, and unchanged native ranking/paging. Windows native hierarchy and 860-item browser checks passed. 100-root/300-match warm IPC median first page: flat 314 ms, grouped 269 ms; continuation flat 99 ms, grouped 53 ms. Both returned the exact same 300 matches. Full 100-root/50,045-match comparison passed: warm median 671/564 ms first page and 87/14 ms continuation (flat/grouped), 0.872 s first visible, 2.468 s all restored. Both modes returned the full count and sampled pages were unique; no exhaustive 50k traversal or end-to-end rendering claim. No commit, push or installation. See [work package](library-reader-work-package.md).

## Owner review of grouping prototype (December 23, 2026, 21:18 Central)

Owner prefers natural nested group headers (title and disclosure only, no counts or color) and indented cards. Revised optimized local preview rebuilt and passed actual Windows hierarchy and independent 860-result browser tests. Reopen just preview-library after closing the old window; source and preview settings preserved. Original 50,045-concept run ended before metrics (WebView target closed at 99/100 restore progress during startup check; no cause proved). No push/release. Preserve earlier qualified functional receipt separately from the new layout.

## OKF-L2 local trial ready (December 23, 2026)

Local branch codex/okf-l2-library-reader implements refresh all/startup check, alphabetic list, source/claim reader and grouped/paged Library. Optimized Windows preview built and tested; use just preview-library with isolated settings/cache. 22 native core, 22 Desktop (1 ignored signed installer), 39 Node checks passed plus synthetic and native UI tests; actual 100 roots/300 concepts paged traversal passed. Full 50,045-concept qualification running, user trial and release qualification pending. See [receipt](library-reader-work-package.md#local-implementation-and-qualification--december-23-2026) and I034/I035. No commits, push, tag or release.

## 2026-12-23: Next Desktop planning

Reviewed v0.2.0 code and a synthetic Markdown renderer fixture. Added OKF-I027–I033 and [OKF-L2 work package](library-reader-work-package.md): refresh all, conditional startup refresh, provenance/source and claim UX, alphabetical sidebar. Grouped Library and unlimited-via-paging UX are deferred options with design/effort and test gates, not implemented. Existing I020–I026 working-tree entries preserved. Next action: owner review and approval of L2.1–5, then qualification by roles. No code, binary, cache, test execution beyond the isolated renderer probe, or release changed.

## 0.2.0 published

[Changes and compatibility notes](releases/0.2.0.md) cover the combined release. [Release evidence](release-0.2.0.md): stable latest published 2026-12-23, signed hosted Windows Setup upgrade, exact package checks, anonymous public assets and production updater library check passed. Interactive installed-app update and clean-VM manual receipts remain open; the user can test About & Setup > Check for updates.

## Earlier OKF-L1 work on larger saved libraries

0.1.7 was published on 2026-12-22. Development now follows the [multi-bundle work package](library-scale-plan.md). The hard-coded registry/catalog limit is removed. Indexed Desktop catalogs hold root/count/title/generation, not resident Markdown or search copies; cross-bundle queries rank bounded SQLite candidates and fetch only the global top 100 bodies. Cold saved roots are displayed while a background worker opens/builds their indexes. Large graph v2 adds transactional FTS, retaining old v1 files for safe downgrade/rebuild. Existing v1 bundle settings are unchanged. The native/CLI/MCP regression suites and optimized 100-root / 50,045-concept Windows benchmark passed. Warm saved library visible in 1.324 s, all roots restored in 3.580 s; five-sample cross-bundle p95 763 ms, scoped maximum 46 ms. First-ever indexing took 280.849 s in the background. Retain SQLite/FTS5. End-of-run private memory and cache measurements are in the plan; peak and diverse real corpus costs are unmeasured. Exact installer and Ubuntu package gates remain open; no new release is published.

The **0.1.7** patch candidate is built. All automated package checks passed, including both Windows extracted payloads and Ubuntu 0.1.6 upgrade/uninstall. The clean Windows Setup receipts and named-client qualification remain open; draft staging can proceed, not an unconditional stable sign-off. See [0.1.7 release notes and acceptance](release-0.1.7.md). The [0.1.5 review](initial-release-review.md) and earlier entries below are historical.

The [installer gate](release-verification.md) now runs extracted Windows smoke tests and an offline Ubuntu package lifecycle. Four Windows Setup scenarios require individual clean-VM receipts. This is local release evidence, not publication approval.

## Library cards

Desktop Library cards lead with title and use the same folder color as Desktop Full Graph. They show authored tags, a highlighted matching sentence for keyword results, and description or opening prose when there is no body match. Search ordering and saved bundle/index formats are unchanged. The full filename and source line remain in the card tooltip. These changes are included in the 0.1.6 candidate source.

## Large Full Graph work

The Windows phase-one [fixture and IPC spike](large-graph-spike.md) verifies both current cutoff boundaries and compares bounded JSON with binary synthetic tiles. It is a standalone development example, not a Desktop feature or an installer. The exact SQLite generation store is implemented and available through the local CLI. See the [OKF-G2.1 storage receipt](large-graph-index.md). The local Windows Desktop build now routes oversized live bundles to a [tiled Full Graph](large-graph-desktop.md). Small bundles and saved-graph imports use the existing renderer. The 0.1.6 candidate includes this path; see the release checklist for package evidence.

The [Group map prototype](large-graph-desktop.md#group-map-prototype) is an optional browsable overview. Full Graph opens the graph canvas for every bundle. The Windows tiled preview now uses circular clusters, readable screen-space labels and progressively revealed concept dots. The small graph is unchanged.

## 0.1.0-rc.4 native local candidate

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

## Shared-index decision

OKF-1.4 is planned, not implemented. On-demand, per-user SQLite replaces eager per-process capture once implemented and qualified. Next: record the baseline for 1, 4, and 8 connections and prove local cache path and bundled FTS5/WAL behavior. No database, source build, or release archive changed in this planning step.

## OKF-1.4.1 baseline and storage spike

The development-host baseline and bundled SQLite capability probe are complete. The near-limit RC4 fixture used 138.42 MiB median private memory across eight idle connections and one single-client attach timed out. Bundled FTS5, WAL publication visibility, competing writer behavior and rollback passed in the isolated probe. The Windows cache resolver and Desktop identity check passed. See [research](research.md) for exact runs and limitations.

Next: OKF-1.4.2, implement the versioned store and one-build coordination. Clean Windows packaged verification belongs to OKF-1.4.5. No live cache was created; Desktop/CLI/MCP still use the existing capture behavior, and release archives are unchanged.

## OKF-1.4.2 versioned shared store

Implemented the opt-in Rust SQLite store behind the sqlite-index feature. One file lock per bundle coordinates initial captures; publication atomically stores the manifest, exact text, FTS rows, report and graph. The active and previous generations are retained. Search, exact read and graph can use a specific retained generation; missing generations are explicitly unavailable. Incomplete capture cannot replace the active generation.

On Windows, eight real test processes started together; one executed the capture and all eight read the same generation. Separate tests stop a first build and a refresh before commit, force SQLite's disk-full error, and verify recovery. Reachability and incompatible database checks keep a cached bundle from silently replacing or shadowing other data. Run just test-index-store to reproduce. These are storage-layer tests, not yet measurements of indexed MCP clients.

Next: OKF-1.4.3 wires lazy startup and the shared store into Desktop, CLI, and MCP. Runtime behavior and release archives remain unchanged. User AppData was not written.

## OKF-1.4.3 client integration

The Windows source build now defaults to one local cache across Desktop, CLI search/get and MCP. Idle MCP discovery works without a source scan or a cache directory. Cached read results identify their generation and do not assert freshness. Added explicit cache status and refresh, optional pinned-generation reads, indexed graph/review options, and no-index mode. Direct CLI validation and graph are still fresh or caller-pinned, not implicitly cached.

Desktop reads the shared generation, reuses its graph, and includes a refresh button for the selected bundle. Tests use isolated directories, not normal AppData. The existing published/local RC4 archives were not changed. Next: OKF-1.4.4 covers refresh optimization, recheck evidence, recovery controls and stronger safety/parity; qualify the exact portable artifact and realistic concurrency in OKF-1.4.5.

## Ubuntu CLI/MCP and OpenCode

Added the Ubuntu 24.04 container build and [installation guide](ubuntu-opencode.md), with separate OpenCode 1.x and 2.x examples. The Linux source build passed on Ubuntu 22.04 x86-64 under WSL, including the eight-process store test and a stdio smoke against a synthetic bundle. Windows regression tests remained green. The OpenCode instructions were checked against its documentation, not a live client login. Ubuntu 24.04 linux/amd64 built in Podman and passed the non-root, network-disabled CLI and stdio smoke. No image was published. Test any organization-specific OpenCode setup and persistent volume permissions in the target container.

OpenCode 2.4.5 discovered and connected to OKFarium in a disposable offline Ubuntu 24.04 container after one cold-start retry; discovery created no index. Agent tool calls and graph-resource reads through OpenCode itself remain an acceptance gate. Windows and the Ubuntu container were also verified to use bundled SQLite 3.53.2 in WAL mode. The Windows index suite passed all eight tests, including the new linkage/WAL regression. See [evidence](research.md). Nothing was published.

## Native installer candidates

Built Windows x64 NSIS and Ubuntu 24.04 amd64 DEB using host-native Tauri bundling, with SHA-256 receipts under dist/installers/. Both deliver Desktop plus the native CLI/stdio MCP executable. Windows setup bundles offline WebView2; the extracted payload passed Desktop/CLI/MCP checks. Ubuntu passed install, launch, CLI/MCP, and uninstall checks in a disposable offline container. See [build and install instructions](desktop-installers.md) and [evidence](research.md). Windows clean-machine installer lifecycle, publication, and signing remain open; no live workstation install or publication was performed.

## Desktop 0.1.1: About & Setup

The information icon opens the app and CLI/MCP versions, configured index mode and location, local layout reset, and two installed-help actions. Card size and Bundles panel visibility persist locally. Connection configuration remains client-owned. Both installers now include the two-page Typst quick-start and connection examples for Claude Code, Claude Desktop, Antigravity, and OpenCode 1.x/2.x. The 0.1.1 packages and checksums are under dist/installers/; the manual can also be built alone with just build-help. See [installer guide](desktop-installers.md). No publication or existing client settings changes.

## Desktop 0.1.2 and 0.1.3: app icon and saved bundles

Desktop 0.1.2 shipped locally with the new icon in the Windows app and setup executable and in the Ubuntu launcher. Desktop 0.1.3 retains that icon and saves folders selected with Add bundle to per-user configuration, separately from the SQLite index. It restores available paths, preserves unavailable ones, and can forget an entry without changing the bundle files. Command-line folders are session-only. Versions 0.1.2 and earlier had no saved list to migrate.

Both 0.1.3 installers and their SHA-256 files are under dist/installers/. The extracted Windows 0.1.3 app passed the offline restart and Forget suite, including moving the executable to a different install location, and the packaged CLI/MCP test. Six Desktop Rust tests passed. A disposable Ubuntu 24.04 install upgraded from 0.1.2 to 0.1.3 and started with a seeded per-user saved list whose bytes were unchanged. The unattended GTK picker test was inconclusive. A clean Windows in-place installer test is still open. No workstation installation, publication, or Git push was performed.

## Desktop 0.1.4: Aquarium File Search icon

Local Windows x64 and Ubuntu 24.04 amd64 installers and SHA-256 files are in dist/installers/. All six Windows ICO sizes match the `Aquarium File Search Icon.png` source-generated set in both Setup and the app, and all four Ubuntu launcher PNGs match. The 0.1.3 installers remain unchanged. The extracted Windows 0.1.3 and 0.1.4 apps used the same isolated saved library successfully, and a disposable Ubuntu 0.1.3 to 0.1.4 package upgrade preserved a seeded profile. Packaged CLI and local MCP smoke tests passed. A true Windows installer upgrade in a disposable profile and drive-letter reuse remain untested; the workstation installation was not changed.

## 0.1.8 release qualification in progress

Native and Desktop Rust suites, formatting, Node/CLI/MCP regression, and the isolated development payload compatibility test passed. The npm Hono advisory was fixed and re-audited; RustSec reports no vulnerabilities and two unmaintained dependencies. Windows installers and the Ubuntu DEB are being rebuilt with the corrected lockfile. A hosted Windows installer upgrade rehearsal is planned for the exact draft assets; manual clean-VM acceptance remains separate. See [release-0.1.8.md](release-0.1.8.md).

Windows candidate online and offline installer payload checks passed, including the exact previous-patch expanded registry test and large graph checks. Ubuntu build still in progress. See the release checklist for checksums and evidence scope.

All seven exact-package automated checks passed for v0.1.8, including Ubuntu offline upgrade/uninstall. Four clean Windows VM receipts remain blocked (gate exit 2). Ready for draft staging; dispatch the hosted exact-installer upgrade rehearsal after uploading the draft. See release-0.1.8.md for exact digests.

Draft v0.1.8 staged with all six asset digests verified; tag 0428244. Hosted Windows upgrade verification is blocked before Setup by read-only access to the unpublished draft. Await owner decision; no broadened workflow permissions, publication, or local installation. CodeQL is still in progress.

Hosted actual Windows silent installer lifecycle passed (run 51325647961), with exact binaries/version checks, registry preservation, CLI/MCP and uninstall. CodeQL candidate passed. Draft v0.1.8 remains unpublished for owner review. Interactive actual-installed GUI and four standard-user clean-VM receipts remain open; exact extracted GUI regression passed separately.

## 0.1.9 published (2026-12-23)

[Release evidence](release-0.1.9.md): first signed Windows updater bootstrap published at tag v0.1.9 / 8d3a6b5. All 58 source tests, all seven automated package checks, CodeQL, exact Tauri signature and real pinned updater check/download of the signed artifact passed. Actual hosted Windows Setup v0.1.8 to v0.1.9 safely refused an active MCP host, then completed after close/retry; exact Desktop/CLI bytes, saved registry and source files preserved. Exact staged v0.1.6 to v0.1.9 migration passed. All eight remote asset digests and anonymous public feed/download verified. Four manual clean-VM receipts and the first real interactive installed-app update to a newer signed release remain separate; do not infer them from these results. User installs 0.1.9 manually once. No owner installed application/profile or website changes.
