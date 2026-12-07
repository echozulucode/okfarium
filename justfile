
# Keep the direct npm and Cargo commands in README as a fallback.
set windows-shell := ["pwsh.exe", "-NoLogo", "-NoProfile", "-Command"]

[default]
help:
    @just --list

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

# Open the already-built app without loading a bundle.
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
