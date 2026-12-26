
# Keep the direct npm and Cargo commands in README as a fallback.
set windows-shell := ["pwsh.exe", "-NoLogo", "-NoProfile", "-Command"]

[default]
help:
    @just --list

# Verify graph scale fixture counts and source lines.
test-graph-scale:
    node --test tests/graph-scale-fixtures.test.mjs

# Verify exact SQLite graph rows and CLI access (Python 3 is used only by the test).
test-exact-graph executable fixture="links-6501" repeats="1":
    node scripts/check-exact-graph.mjs "{{executable}}" {{fixture}} {{repeats}}

# Run the local tiled Full Graph through the native Windows WebView.
[windows]
test-tiled-desktop:
    node tests/tiled-desktop.mjs

# Run group map, paging, and Reader navigation in an isolated Windows profile.
test-group-map:
    node tests/group-map-desktop.mjs

# Build only the isolated prototype, not the production app.
[windows]
build-graph-scale-spike:
    cargo build --locked --offline --manifest-path desktop/src-tauri/Cargo.toml --features graph-scale-spike --bin graph-scale-spike

# Measure a supplied release or spike executable in Windows WebView2.
[windows]
bench-graph-scale mode executable iterations="24":
    node scripts/bench-graph-scale.mjs {{mode}} "{{executable}}" {{iterations}}

# Install the pinned Node build dependencies.
setup:
    npm ci

# Build the test baseline and reader assets (no Rust or WebView2 build).
build-tools:
    npm run build

# Build Desktop plus the native CLI/MCP; Cargo can fetch missing prerequisites.
[windows]
build:
    npm run build:desktop

# Same build, but use only cached Cargo dependencies.
[windows]
build-offline:
    npm run build:desktop -- --offline

# Build the debug app and launch Desktop with your saved library.
[windows]
dev: build run

# Launch the existing debug build with your saved library.
[windows]
run:
    & ./desktop/src-tauri/target/debug/okfarium-desktop.exe

# Open the already-built app with the synthetic example.
[windows]
demo:
    & ./desktop/src-tauri/target/debug/okfarium-desktop.exe --open-bundle (Resolve-Path ./examples/bench-notes).Path

# Validate the synthetic example with the already-built CLI.
[windows]
validate-demo:
    & ./native/target/debug/okfarium.exe validate ./examples/bench-notes

# Start the demo MCP process; stdout is reserved for the protocol.
[windows]
mcp-demo:
    @& ./native/target/debug/okfarium.exe mcp --bundle ./examples/bench-notes

# Run CLI and real stdio MCP tests, including graph-resource retrieval.
test-tools: build-native build-tools
    npm test

# Build the standalone native console tool.
build-native:
    cargo build --locked --manifest-path native/Cargo.toml

# Exercise the native app from a staged copy and run Rust tests.
[windows]
test-desktop:
    npm run test:desktop
    cargo test --locked --manifest-path desktop/src-tauri/Cargo.toml

# Rebuild and verify all three surfaces; no install or publication.
[windows]
check: build
    cargo test --locked --manifest-path native/Cargo.toml
    npm test
    npm run test:desktop
    cargo test --locked --manifest-path desktop/src-tauri/Cargo.toml

# Check the previous JavaScript package, used only as a comparison baseline.
check-package: build-tools
    node scripts/check-package.mjs

# Assemble the already-built Windows app, CLI, and MCP into a local ZIP.
[windows]
package-windows-local:
    npm run package:windows-local

# Verify the Rust MCP transport experiment; not part of the shipped candidate.
[windows]
rust-mcp-probe:
    cargo build --locked --manifest-path experiments/native-mcp/Cargo.toml
    node experiments/native-mcp/test.mjs

# Exercise the opt-in SQLite store, including multiprocess Windows tests.
[windows]
test-index-store:
    cargo test --locked --offline --manifest-path native/Cargo.toml --features sqlite-index

# Build the unsigned native Tauri installer for this x64 host.
package-installer:
    node scripts/build-installers.mjs

# Verify generated artifacts. Missing clean-VM receipts block the installer gate.
[windows]
verify-release:
    node scripts/verify-release.mjs; exit $LASTEXITCODE

[unix]
verify-release:
    node scripts/verify-release.mjs

# Slow release performance check: one fresh index per wave; does not run in just check.
[windows]
benchmark-release cli fixture="near-limit" trials="3":
    node scripts/benchmark-mcp-sessions.mjs "{{cli}}" "{{fixture}}" "{{trials}}" fresh

# Build and export the Ubuntu desktop DEB through an isolated builder.
package-ubuntu-desktop runtime="docker":
    node scripts/package-ubuntu-desktop.mjs {{runtime}}

# Compile the Typst quick-start and MCP examples without building an installer.
build-help:
    node scripts/build-help.mjs

# Synthetic 100-bundle native Desktop acceptance (use --full for 50,000 concepts).
[windows]
test-library-scale:
    node tests/library-scale-desktop.mjs --full

# One-time interactive signing key setup (private key stays outside the repo).
updater-key:
    node scripts/updater-key.mjs

# Sign the qualified online Windows NSIS package and create latest.json, without publishing.
[windows]
sign-updater:
    node scripts/sign-updater.mjs

# Install the pinned version-aware Tauri signing CLI; never installs a global package.
updater-tools:
    npm install --prefix .tmp/okfarium-updater-tool --ignore-scripts --no-audit --no-fund --no-package-lock --save-exact @tauri-apps/cli@2.12.5

# Launch the optimized OKF-L2 local trial with separate settings, cache and WebView profile.
[windows]
preview-library:
    pwsh -NoProfile -File scripts/run-library-preview.ps1

# Re-run local preview's UI and native checks (requires optimized Desktop build).
[windows]
test-library-reader-preview:
    node tests/reader-evidence.mjs
    node tests/library-paged-ui.mjs
    $env:OKFARIUM_HIERARCHY_EXE=(Resolve-Path desktop/src-tauri/target/release/okfarium-desktop.exe).Path; node tests/library-hierarchy-native.mjs
    $env:OKFARIUM_READER_EXE=(Resolve-Path desktop/src-tauri/target/release/okfarium-desktop.exe).Path; node tests/reader-evidence-native.mjs
    $env:OKFARIUM_REFRESH_EXE=(Resolve-Path desktop/src-tauri/target/release/okfarium-desktop.exe).Path; node tests/refresh-all-desktop.mjs
    $env:OKFARIUM_SCALE_EXE=(Resolve-Path desktop/src-tauri/target/release/okfarium-desktop.exe).Path; node tests/library-scale-desktop.mjs --sustained
