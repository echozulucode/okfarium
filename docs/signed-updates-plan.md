# OKF-U1: Signed updates (v0.1.9)

Scope: Windows x64 NSIS, including both existing online and offline WebView2 installer variants. The feed always chooses the smaller online NSIS package; installed WebView2 is reused. Ubuntu DEB and container CLI/MCP remain package-managed/manual. All three native surfaces retain the same app identity and version. No new draft or tag during implementation.

## Work packages
- OKF-U1.1: fixed stable GitHub endpoint, pinned Rust Tauri updater, strict newer stable numeric version and version-bound signature.
- OKF-U1.2: About & Setup check, startup badge, explicit download/restart, errors without blocking local browsing. Offline opt-out: OKFARIUM_UPDATE_DISABLED=1.
- OKF-U1.3: one-time public key setup and local offline/online packaging, sign an independently qualified online installer, verify embedded key and signature, generate latest.json.
- OKF-U1.4: isolated signed and tampered update test, exact installed lifecycle, real manually confirmed update/relaunch with saved registry, shared SQLite cache, CLI/MCP reopened. Mandatory before declaring updater release-ready.

## One-time setup
Run `just updater-key` interactively. Choose a passphrase, back up ~/.tauri/okfarium-updater.key and its passphrase separately. Never commit the private key. Only the embedded public key is committed. Do not reuse a key from another app. Until configured, source builds show an explanatory disabled state.

For local signing set TAURI_OKFARIUM_PASS and either TAURI_OKFARIUM_KEY_PATH (defaults to ~/.tauri/okfarium-updater.key) or TAURI_OKFARIUM_KEY (literal private key). Do not put keys/passwords in command history; use a protected environment or secret manager. GitHub Actions can use repository secrets TAURI_OKFARIUM_KEY and TAURI_OKFARIUM_PASS in a dedicated signing step only. Run `just updater-tools` to install pinned Tauri CLI 2.12.5 locally for version-bound signatures. The signing recipe detects that path automatically; optionally set OKFARIUM_TAURI_CLI to another compatible CLI tauri.js path.

## Release procedure (no publication in this work package)
1. Test exactly the release revision; build unchanged standard installers with `just package-installer` and `node scripts/build-installers.mjs --online-webview`; build the Ubuntu DEB separately.
2. Qualify authentic installer files using existing release gate and disposable Windows install/upgrade. Confirm running CLI/MCP processes are closed before upgrading.
3. Run `just sign-updater` to sign the online NSIS file, verify matching SHA-256, public key, signed version and tamper rejection, and emit latest.json. It signs only the online installer.
4. When explicitly preparing the release, attach installers, checksums, online .sig and latest.json to the draft. Publish only after the full lifecycle acceptance. Once v0.1.9 is installed manually, the next newer signed stable release can be discovered by installed v0.1.9. Older unsigned builds cannot upgrade themselves. Do not overwrite the existing published assets or reuse a version number.

See [Tauri updater documentation](https://v2.tauri.app/plugin/updater/). Updater signing does not replace Windows Authenticode.

## Implementation and evidence (2026-12-23)
- OKF-U1.1 and U1.2 implemented in Rust and the native WebView; version 0.1.9 matches desktop and CLI/MCP. Startup does not block local browsing; the native confirmation precedes installation.
- OKF-U1.3 implemented as separate local setup/signing recipes. Pinned CLI 2.12.5 produced a version-bound signature with a disposable key; the independent fixture accepted the original and rejected a changed payload, incorrect key, missing signature and wrong advertised version. The fixture private key was removed.
- 20 native Rust tests (17 unit, 3 integration), 10 Desktop tests, 28 Node tests and the staged native Windows WebView2 suite passed. The exact-release signature gate is intentionally ignored by ordinary test runs and is invoked explicitly by sign-updater. Offline GUI suite asserts the update controls are disabled for the test session. Cached Cargo audit returned no known vulnerabilities and the two pre-existing unmaintained-package warnings (chrono, unsafe-libyaml). Formatting and diff checks passed.
- OKF-U1.4 is pending owner key setup and actual signed installer rehearsal (including CLI/MCP closed before installation, relaunch, retained saved bundles, index reuse and rollback). The first updater-enabled installation must be manual. No release, tag, commit, push, installer replacement or document edits outside this dedicated handoff were performed.

## Release outcome (2026-12-23)

v0.1.9 was published as a manual updater bootstrap from the exact tested commit. See [release evidence](release-0.1.9.md). Actual Tauri library check/download and signature verification against the exact signed package, hosted installer refusal/retry with a connected MCP host, local extracted suites and Ubuntu lifecycle passed. The first real interactive installed-app advancement to a newer signed release remains the next-release acceptance case; manual clean-VM receipts remain separate.
