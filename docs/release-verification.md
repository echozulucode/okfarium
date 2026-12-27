# Verify release installers

Run `just verify-release` on Windows x64 with Node, the project dependencies, 7-Zip and Podman. No installer runs on the Windows host. The command checks the exact versioned files and SHA-256 receipts under `dist/installers`, exercises the extracted Windows payload (including the dense Full Graph and Group map from the small installer), and runs the Ubuntu DEB in an offline disposable container if the QA image is present. It writes a JSON report to `dist/release-qa/report.json`. Exit 0 means the **installer gate only** passed; 1 means a check failed; 2 means one or more required checks could not run. The command does not sign, tag, push or publish.

For custom options, run `node scripts/verify-release.mjs` directly with `--artifacts <dir>`, `--receipts <dir>`, `--report <file>`, `--seven-zip <exe>`, `--runtime docker|podman` and `--ubuntu-image <local-image>`. With Podman, absolute or drive-letter paths work from PowerShell. The default Ubuntu QA image is `localhost/okfarium-ubuntu-installer-qa:local`. To build it locally:

    podman build -t localhost/okfarium-ubuntu-installer-qa:local -f container/Dockerfile.qa-ubuntu .

The image build can download Ubuntu packages, but verification uses the local image with networking disabled. The previous release DEB (0.1.9 for 0.2.0; 0.2.0 for 0.3.0) is the upgrade baseline. For 0.3.0 the exact prior DEB and checksum are required. The 0.3.0 extracted Windows payload additionally exercises the native hierarchical browse, evidence reader and refresh workflows. The automated Ubuntu upgrade check seeds the saved list and checks its bytes, starts the Desktop window and exercises the real installed CLI and stdio MCP. It does not automate GTK's folder picker.

## Windows Setup receipts

Run each row on a reset, supported x64 VM under a standard account. Do not remove WebView2 from the host to create a test condition. Observe the actual networking state and WebView2 machine and user registrations before Setup. A fresh Windows image may already have WebView2. Leave missing cases blocked instead of treating extracted binaries or a different starting state as equivalent.

| Scenario ID | Installer | Starting WebView2 | Setup networking |
| --- | --- | --- | --- |
| OKF-REL-WIN-02 | Small setup | Present | Off |
| OKF-REL-WIN-03 | Small setup | Absent | On; disconnect before opening the bundle |
| OKF-REL-WIN-04 | Small setup over the previous version | No special prerequisite | Record actual condition |

Before and after Setup, run the read-only PowerShell 7 helper in the **guest**. It measures the setup hash, OS build, Evergreen registrations and optional saved-list/fixture hashes. It does not infer network state or claim a test passed.

    pwsh -File scripts/read-windows-qa-state.ps1 -Setup PATH-TO-SETUP -Bundle PATH-TO-FICTIONAL-BUNDLE

Use the real Start shortcut and folder picker. In the guest, with the QA checkout and Node dependencies available, verify the installed native CLI using `node scripts/test-installed-cli.mjs PATH-TO-INSTALLED-OKFARIUM`; that runs real stdio calls and reads the graph body. Record the installer exit code and verify the actual Desktop and CLI versions. For WIN-04, add Bench Notes in the old app with the real folder picker, exit the app and record the settings and fixture hashes. Repeat those hashes after Setup but before first launch, after checking the restored bundle from Start, and again after uninstall for the fixture. Leave app-data cleanup unchecked and verify the programs were removed. The test is incomplete unless the new app reopens the bundle without adding it again.

As a supplemental compatibility check, extract the current and previous Desktop executables and run node tests/desktop-bundle-persistence.mjs CURRENT-DESKTOP.exe PREVIOUS-DESKTOP.exe. The test opens the same synthetic saved registry with each binary and checks the registry and source file bytes. It does not run Windows Setup or the real folder picker and does not satisfy WIN-04.

Write one JSON receipt per scenario into `dist/release-qa/<scenario-id>.json`. The following field list uses placeholders; populate it from observed evidence, never from expectations.

- Common: `schema: "okfarium-windows-qa/1"`, `caseId`, `artifactSha256`, `recordedUtc` (ISO UTC), `platform: "Windows x64"`, `osBuild`, `environment: "disposable-vm"`, `account: "standard-user"`, `setupExitCode`, `startedFromMenu`, `openedFictionalBundle`, `installedDesktopVersion`, `installedCliVersion`, `installedCliMcpSmokePassed`.
- WIN-02/03: `networkDuringSetup` ("on" or "off"), `webviewBefore` and `webviewAfter` (each an object with `machine` and `user` version strings or null), plus `openedAfterDisconnect` for WIN-03.
- WIN-04: `previousDesktopVersion`, `addedWithRealPickerBeforeUpgrade`, `restoredWithoutAdding`, `uninstallExitCode`, `installedBinariesRemoved`, `savedListHashes` (three hashes, in checkpoint order), `externalBundleHashes` (four hashes, in checkpoint order).

Keep receipts and logs as QA artifacts, not tracked source. Receipts are operator attestations checked for correct IDs, artifact hashes and outcomes, not cryptographic proof of guest execution. See [Microsoft WebView2 detection](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution#detect-if-a-webview2-runtime-is-already-installed) and the [current release review](initial-release-review.md).

## Checks outside the installer gate

Run `just check` for the Rust, CLI/MCP and Desktop suite and `just benchmark-release PATH-TO-CLI near-limit 3` for slow cold/warm tests. The latter starts each trial with a separate cache. A timeout is a failed wave and does not count toward a latency percentile. Do not benchmark while builds are running.

For named-client acceptance, use the installed executable and fictional Bench Notes. Record the client version, candidate hash and outcomes for list, search (`cold sta`), exact page read, graph tool call and graph **body** retrieval. A resource handle in the model response or a successful tool listing alone is not a pass. This check and the cold performance release decision remain separate from the installer command.


### Expanded saved-library compatibility (0.1.8)

The automated small-installer check compares exact v0.1.7 and v0.1.8 Desktop payloads with `tests/library-upgrade-desktop.mjs`: eight seeded registrations, a disconnected root, nine saved roots, cross-bundle exact-title and prefix results, rejection by v0.1.7 without overwriting the registry, recovery from the eight-root snapshot and re-upgrade. For 0.1.8 keep the previous online Setup and its checksum beside the candidate. This does not satisfy WIN-04: the official VM test must use the actual installed previous version, eight real picker registrations, upgrade, reconnect the unavailable root, add the ninth via the real picker, restart, and verify article search. Test downgrade only on a cloned profile; retain the expanded list and the pre-upgrade snapshot. No source bundle files should change. The previous release cannot open nine registered roots; do not silently truncate or overwrite the expanded list.

### Hosted regression for actual Windows Setup

The manually dispatched [Verify Windows installer upgrade](../.github/workflows/verify-windows-upgrade.yml) workflow downloads the exact previous and candidate online Setup files and verifies their SHA-256 sidecars. Use release tags (e.g. v0.1.7 and v0.1.8). It installs both in the same isolated GitHub-hosted Windows VM directory, verifies the installed CLI and real stdio MCP, checks installed Desktop and CLI executable versions and exact hashes, preserves a seeded registry including an unavailable source, and uninstalls. Graphical expanded-registry behavior is verified separately on the exact extracted payloads; a hosted Windows runner could not expose the WebView endpoint. The workflow must not be run against a self-hosted or personal machine. This is silent Setup with seeded registrations and a hosted account; it does not fulfill the three manual scenario attestations that require a standard user, real picker, and controlled WebView2/network state.
