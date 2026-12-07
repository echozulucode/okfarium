# Initial release review: OKFarium 0.1.5

**Decision:** Local candidate ready for hands-on testing. Hold public release for clean Windows installer lifecycle, named MCP client acceptance, and large-bundle cold-search qualification. Nothing has been installed on the working Windows profile or published.

## Changes worth calling out

- Library search finds a title before you finish typing it. In the indexed search, each input word matches a word beginning. A full title still ranks above matches only in the article body. This changes the query, not the index storage format; users do not need to clear the cache. The SQLite behavior is described in the [FTS5 prefix query documentation](https://www.sqlite.org/fts5.html#fts5_prefix_queries).
- The native bundle menu removes a saved entry without deleting its files. The existing Forget control still works.
- Desktop, CLI, MCP and the bundled quick-start use the same candidate number. The public scope is the local Desktop, native CLI and local stdio MCP, not a hosted server or the JavaScript comparison harness.
- Windows setup can download Microsoft WebView2 only if the runtime is missing, or carry the full offline runtime installer. Both variants have the same product identifier, so pick one. See the [installer guide](desktop-installers.md).

## Evidence

| Surface | Checked on the candidate | Not inferred |
| --- | --- | --- |
| Library search | Reproduced an old indexed miss on a fictional title. The new Windows CLI, MCP, and WebView2 tests find partial and full titles. On Game Development, Animation Systems appeared for each query from anim through animation and for animation syst. | Arbitrary mid-word matches are not promised by indexed search. Results may narrow as the query gets longer. |
| CLI and MCP | 16 Node tests passed using the Windows release CLI. Eight Rust core tests and six Desktop Rust tests passed. Stdio tests read the actual graph resource body and check shared index reuse across eight clients. | No named host result is inferred from the SDK tests or from discovery alone. |
| Windows offline setup | Extracted the exact 0.1.5 NSIS package and verified the checksum, two application binaries, PDF, eight JSON examples, license material and WebView2 payload. Extracted Desktop passed the isolated offline WebView2 smoke, including the search regression, without Node on PATH. Extracted CLI/MCP passed the package smoke. | Neither the Windows Setup lifecycle nor a machine without WebView2 was exercised by extraction. |
| Windows smaller setup | Exact package is 5.86 MiB (6,145,444 bytes), versus 290.57 MiB offline. Extraction found no embedded WebView2 executable. The generated NSIS recipe uses Microsoft's bootstrapper URL when the runtime is missing. The extracted Desktop and CLI/MCP passed the same smoke checks; the CLI is byte-identical to the offline package. | The Windows download-and-install branch has not been executed in a VM with WebView2 absent. |
| Ubuntu 24.04 amd64 | In a network-disabled disposable runtime, the exact DEB installed, launched Desktop under a virtual display, and passed non-root CLI/stdio MCP including the graph body. Actual dpkg upgrade from 0.1.4 to 0.1.5 and uninstall preserved a seeded saved list and all fixture hashes. Prefix and complete CLI queries passed. | The Linux window startup test is not a visual UX pass or a live GTK folder-picker test. The headless container distribution is separate. |
| Distributable content | Setups have no private bundles, SQLite state, or Node runtime. The source check found no matches for the retired product name or common literal credential patterns; generated dependency notices and Apache-2.0 files are present. | This was a targeted scan, not a comprehensive secret or licensing audit. |

## Before tagging and publishing

Run [the installer gate](release-verification.md) with `just verify-release`. Checks that depend on actual Windows Setup remain blocked without independent, installer-hash-bound VM receipts.

1. **Clean Windows install and upgrade:** Use a disposable standard-user Windows VM, not the working profile. Test the small installer with WebView2 already present and with it absent (network on); test offline setup from a no-WebView2 state with the network disabled. Use the actual real folder picker and Start shortcut. Add fictional Bench Notes with the 0.1.4 app, check the saved-list hash after closing it, after an in-place 0.1.5 install, and after opening from Start. Verify native Remove from library, a browser link, and optional app-data cleanup separately. On uninstall, compare fixture hashes.
2. **Named MCP client:** Point at the installed native executable and fictional Bench Notes. In Claude Code and at least one other client being advertised, run a real list, partial search, exact read and graph resource read. Record the versions and whether the resource body was returned. Document CLI graph export as a fallback for clients that do not support resource reads. See the shipped examples.
3. **Qualify first search on a large bundle.** The 3,601-file synthetic benchmark had one first-search timeout at the 20-second client deadline. The repeat with a fresh cache passed but its first large-bundle search took 17.05 seconds; the fresh 401-file fixture took 2.55 seconds. Subsequent indexed searches passed, including eight-client waves (median warm wave 34.76 ms on the repeat). These are development-host observations, not platform-wide response-time guarantees. Keep cold and warm measurements separate, start with a fresh cache for each cold trial, and record capture, projection, and SQLite publication timings if another cold trial times out. An existing cache is not a substitute for a first-run check.
4. **Freeze the ship source:** Review the working diff and freeze a clean source revision, then verify checksums from that revision. The current main and local origin/main tracking ref point to 4f06cb6, with three commits on main; the release fixes are in the working tree. If a single-commit public history is still desired, decide explicitly before rewriting any remote history. No Git history, tags, or remote were changed during this pass.
5. **Distribution decisions:** Complete notices review; choose whether to sign Windows setup or clearly disclose unsigned status and publish SHA-256 checksums. Keep Windows online/offline and Ubuntu x64 as the named desktop targets; do not advertise the old RC4 debug ZIP as current.

The fresh-cache harness was also exercised with the exact release CLI, one independent cache per 3,601-file wave. The one-client first search timed out at 20 seconds. The four- and eight-client waves built their separate indexes in 2.14 and 2.07 seconds, respectively. This is one wave per count, not a concurrency comparison; the ordering and OS cache are uncontrolled. The command returned failure and excluded the timeout from latency statistics.

The offline setup is 304,689,576 bytes, of which the extracted Microsoft Evergreen WebView2 installer is 294,666,976 bytes. The Ubuntu package is 9,787,764 bytes. SHA-256 receipts are beside each installer under `dist/installers/`.

The Tauri build emits a static VC runtime configuration deprecation warning. Builds and dependency checks continue to pass; migrate that configuration in maintenance rather than combining it with release acceptance.
