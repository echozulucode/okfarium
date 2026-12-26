# Research and evidence

- [Release parity and peer comparison](release-parity-audit.md) describes the frozen baseline, capability gaps and public peer documentation.
- [Pinned 0.3 spec](https://github.com/open-knowledge-format/open-knowledge-format/blob/527e81aff55992be21507e97004286789126f88c/SPEC.md) is the existing validator reference. See §§3 and 11 for optional indexes and §§6, 12 and 13 for the upgrade path.
- [Rust CLI comparator](https://github.com/W4G1/okf#upgrading-a-bundle-from-okf-v02) documents fixes and semantic diff. Pin its revision before testing it; no comparator run performed here.
- [Local benchmark runner](../scripts/benchmark-local.mjs) uses deterministic fictional bundles. Raw local measurements remain ignored by Git. Report process-cold startup separately from OS-cache-cold runs; do not generalize one machine's timings.


## OKF-1.4.1 multi-process RC4 receipt (Windows x64)

Pinned release-profile console SHA-256: 8d3d71c3b381485a603f55010092360a21f160b8a717d4a92fe362d9194f6b30. Ryzen 7 5800HS / Windows 10.0.26300. The [runner](../scripts/benchmark-mcp-sessions.mjs) rotates the 1/4/8 order, validates search hits and snapshot agreement, and samples aggregate process-private bytes before search. Numbers are whole-wave time to all clients ready/results returned, not per-request averages. Sampled memory is not peak RSS. OS cache state and other host activity were uncontrolled. Source-open counts were not instrumented.

| Synthetic fixture | Clients | Waves passed | Attach median / p95 (ms) | First search median (ms) | Idle private median (MiB) |
| --- | ---: | ---: | ---: | ---: | ---: |
| 401 Markdown files | 1 | 12/12 | 132 / 3,334 | 5.7 | 2.58 |
| 401 Markdown files | 4 | 12/12 | 180 / 257 | 7.2 | 10.40 |
| 401 Markdown files | 8 | 12/12 | 277 / 547 | 9.2 | 20.77 |
| 3,601 Markdown files | 1 | 5/6 | 885 / 1,003 | 47.2 | 17.29 |
| 3,601 Markdown files | 4 | 6/6 | 1,142 / 12,183 | 64.1 | 69.16 |
| 3,601 Markdown files | 8 | 6/6 | 1,839 / 2,102 | 89.6 | 138.42 |

The medium fixture had 779,746 bytes, hash 8579ccff551ac72d4ac847b36e77732d6725fa1544670b1337c13af5028753de; the near-limit fixture had 12,168,346 bytes, hash 3f95c4e33b3a6249f0fd6863419e11ccac3099d99f0fe80242b27bad22cec027. One near-limit one-client wave timed out during the handshake at the SDK's 15-second deadline. Latency statistics exclude failed waves and p95 at these sample sizes is the slowest successful wave, not a stable tail estimate. This is independent of the earlier near-limit CLI validation timeout. Raw histories are ignored; reproduce with:

    node scripts/benchmark-mcp-sessions.mjs .tmp/okf-1.1/okfarium-rc4.exe medium 12
    node scripts/benchmark-mcp-sessions.mjs .tmp/okf-1.1/okfarium-rc4.exe near-limit 6

## Windows storage spike

The isolated native release probe uses locked rusqlite 0.40.2 with bundled SQLite 3.53.2. It demonstrated FTS5 queries, WAL, a separate read-only process seeing only the committed generation, a competing writer receiving SQLITE_BUSY, and rollback retaining the last published generation. PE import inspection found no SQLite DLL; VCRUNTIME140 was imported. The shared Rust resolver uses the Windows Local AppData API through dirs; the compiled Desktop test verifies the same application ID and path suffix. The experiment printed the resolved path without opening it and created its database only under the ignored scratch tree. This is development-host evidence, not a clean Windows package test or a validation of OKFarium's future cross-process build lock.

    cargo run --release --locked --offline --manifest-path experiments/sqlite-index/Cargo.toml -- (Join-Path (Resolve-Path .tmp) ('sqlite-spike-' + [guid]::NewGuid().ToString('N')))

References: [Windows known folders](https://learn.microsoft.com/windows/win32/shell/known-folders), [WAL](https://sqlite.org/wal.html), and [FTS5](https://sqlite.org/fts5.html).

## OKF-1.4.2 store acceptance

The independent Windows process tests in [sqlite index tests](../native/src/sqlite_index/tests.rs) synchronize the cold wave before the first request and count callbacks at the source capture boundary. Eight clients produced one capture and the same published generation. A warm request cannot invoke capture. A reader observed the prior generation while a second process held an uncommitted update; terminating the writer preserved the old result and released the build lock. A separate first-build termination left no published generation. Disk-full behavior was induced with SQLite's page limit, not by filling the system disk. The test confirmed that the old snapshot remained readable. No conclusion yet about large-bundle speed, network source latency, or clean Windows distribution.

FTS search intentionally uses token matching and stable tie-breaks instead of the legacy substring matcher. Client-facing ranking parity, refresh freshness signaling, review pagination, and a no-cache option are integration work, not implied by storage API tests.

## OKF-1.4.3 integrated Windows evidence

The [stdio integration test](../tests/native-index.test.mjs) started eight actual server processes, confirmed that discovery did not create the configured index directory, and verified those processes and the CLI use one generation. It also checked CLI refresh without restarting MCP, an exact read pinned to the previous generation, incomplete-refresh preservation, and pagination after the first hundred stored findings. The [offline Desktop smoke](../tests/desktop.mjs) staged the rebuilt binaries in an isolated directory, matched the Desktop graph generation to CLI search, and edited a copied bundle before verifying the Desktop refresh made the new content readable via CLI. No named external client or clean machine was tested. Desktop still holds the open bundle's article data in memory for the library and reference UI; indexed search and live graph use the shared store. Memory and latency comparisons are release-gate work, not established by these tests.

## Ubuntu local CLI/MCP evidence

The Ubuntu 22.04 development WSL distro built the current native source with Rust 1.95.0 and the locked dependencies. Seven store unit tests and three core contract tests passed. Raw stdio MCP initialization, tool discovery with no cache directory, an indexed search matching CLI generation, and graph resource read passed using a temporary cache and the fictional Bench Notes bundle. No normal user cache, existing WSL toolchain, or OpenCode configuration was modified.

The Ubuntu 24.04 image built from container/Dockerfile and was tagged localhost/okfarium-cli:local (linux/amd64, image ID 5fe7f6cba5a25262a91dbb2b5dea5b68d4d3d4e4625145031b116310e77b38e8). The isolated host-side smoke ran with the container network disabled and UID 10001, verified lazy discovery, shared CLI/MCP generations and graph retrieval over stdio, then removed the temporary container. It did not mount or change a real organization bundle or run OpenCode itself.


## Bundled SQLite WAL qualification

Both native and Desktop lockfiles pin rusqlite 0.40.2 and libsqlite3-sys 0.38.2. An isolated indexed search using the Windows console build and the Ubuntu 24.04 Podman image produced WAL database headers (read/write format 2/2) written by SQLite 3.53.2. Both executables contain the same source ID: `2026-06-03 19:12:13 d6e03d8c777cfa2d35e3b60d8ec3e0187f3e9f99d8e2ee9cac695fd6fcdf1a24`. The Windows production store test `production_store_uses_fixed_sqlite_in_wal_mode` additionally queried sqlite_version(), sqlite_source_id() and journal_mode, confirming those values. Its mainline version floor guards against regressing below the [SQLite WAL-reset fix](https://sqlite.org/wal.html#the_wal_reset_bug). No dependency change was needed. Rerun the check on the exact distribution binaries during release qualification.


## OpenCode 2.4.5 Ubuntu qualification

The official linux-x64-baseline archive (SHA-256 51a439e5522d4dd05c2ac8e97cf3cfddeffdc3d4116f644acb901741d940fdff) ran as UID 10001 with networking disabled in the same Ubuntu 24.04 image. In a disposable project, the checked-in OpenCode V2 config with the baked Bench Notes path produced "No MCP servers configured" initially and "okfarium connected" on retry after a four-second delay. The connected check did not create the index directory. This resembles [OpenCode's cold discovery race](https://github.com/anomalyco/opencode/issues/54192); it does not establish the internal cause or require config changes. No provider credentials or agent tool calls were used. The OpenCode tool chain, including the exact graph resource read, remains to be qualified in a model-backed session. The independent direct stdio test already reads that resource from the exact container build.

## Desktop installer qualification

The final NSIS x64 setup extracted cleanly, included the 294,666,976-byte offline WebView2 installer and both native executables, and the extracted CLI matched the final statically linked release console binary. The extracted Windows Desktop passed the staged WebView2 smoke without Node on PATH. The extracted CLI/MCP passed validation, indexed search, generation sharing, and a real stdio graph resource read. This does not qualify interactive install/uninstall or WebView2 provisioning on a pristine Windows VM. The local installer is unsigned.

Artifact SHA-256:
- Windows NSIS: 486dd7926adfa6f3bbe6211b0200ced2f8c835cccb1b624836030ba1d2816ec9
- Ubuntu DEB: c3902fc3f123595da1bba2eb04b1cdee8aca6c5887cefaf3fb81b6282d824e86

The Ubuntu 24.04 amd64 DEB installed and uninstalled using dpkg in a fresh disposable runtime container with networking disabled and GTK/WebKit dependencies preinstalled. Verified the installed Desktop launcher file and icon, the non-root native Desktop window under Xvfb, the installed CLI validation/search and real MCP graph content with a shared index generation. The uninstall removed both executables and preserved the external synthetic bundle fixture. Native interactive desktop dialogs, upgrade/rollback, signed distribution and public release are separate.

The generated NSIS script for the Windows candidate checks okfarium-desktop.exe before install/uninstall and copies/deletes okfarium.exe separately. Verify the active MCP child case in a disposable Windows VM. Template inspection is not a runtime failure or a lifecycle pass.

## Desktop 0.1.1 setup and help qualification

Both installers contain the same help layout. The PDF compiled offline with Typst 0.14.2 using bundled fonts and is exactly two US Letter pages; its build stamps Desktop 0.1.1 and console/MCP 0.1.0-rc.4. All eight JSON templates parse. The help staging builder refuses unexpected entries.

The extracted Windows NSIS binaries passed the WebView2 smoke without Node on PATH, including separate versions, configured cache path, help resource availability, rejecting arbitrary file targets, layout persistence across reload, and reset. Packaged CLI and stdio graph read passed. On the Ubuntu 24.04 runtime image, the actual DEB installed offline with system libraries provisioned; the non-root Desktop passed both bundled resource paths to a test-only desktop opener, and CLI/MCP plus uninstall passed. Native viewer UI, clean VM Windows installer lifecycle, and external model-backed client tests remain separate acceptance checks.

- Windows 0.1.1 NSIS SHA-256: c399e45fdee395985e6f3e4403256ea4f6e676339d47c4ccc10491dc0f679357
- Ubuntu 0.1.1 DEB SHA-256: b23645ec0f4bd24fa74ca1068180a9c4a379264dffde8fee34afa44a18b46bc1


## 2026-12-23: Library freshness and reader UX review (v0.2.0)

Source inspection at 208141d (release source 02b28a7); new user observations confirmed by named code paths in OKF-I027–I033. Existing 100-root/50,045-concept Windows benchmark is documented in library-scale-plan.md; cold 280.849s is not a warm change-check measurement. Direct isolated MarkdownIt (same version/settings as desktop reader, no application or files modified) rendered synthetic `The measured value is 7.[^lab]` and `[^lab]: Bench report` as literal paragraphs rather than linked footnotes. Actual interactive UI not rerun. Research library's authored study pages use an optional x-research-claims profile and custom doc: locators, neither is a core OKF claim field. No original source content is copied into this product repository.

Primary references consulted for the design:
- [OKF v0.3 specification §5.1–5.5](https://github.com/open-knowledge-format/open-knowledge-format/blob/main/SPEC.md): distinguish source identity, optional credibility signals, stable footnote attribution, independently recorded verification and lifecycle; source records can also describe a non-navigable scope. Renderer choice does not define conformance or truth.
- [SQLite row-value scrolling queries](https://www.sqlite.org/rowvalue.html): offset scanning grows with offset; keyset query can resume on ordered keys. Current computed score and per-root merge still need qualification; not a benchmark for this application.
- [Intersection Observer API](https://developer.mozilla.org/en-US/docs/Web/API/Intersection_Observer_API) and [CSS containment](https://developer.mozilla.org/en-US/docs/Web/CSS/Guides/Containment/Using): sentinel loading and offscreen layout reduction are options, not automatic bounds on retained DOM or IPC. Test shipped WebView2 and WebKitGTK rather than assume identical performance or focus behavior.
