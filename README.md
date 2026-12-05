# OKFarium

Local tools for reading, exploring, and validating Open Knowledge Format (OKF) bundles.

## Run the native Windows candidate

Extract the Windows x64 ZIP and open `open-demo.cmd`. The package contains **OKF-arium Desktop** and the native **okfarium** console executable. No Node runtime, network, or account is needed. Desktop requires Microsoft Edge WebView2. The ZIP is a local debug candidate, not a signed installer.

```powershell
.\okfarium.cmd validate .\examples\bench-notes
.\okfarium.cmd search .\examples\bench-notes "Cold Start"
.\okfarium.cmd graph .\examples\bench-notes --format html > bench-graph.html
```

For MCP, use `tools/okfarium.exe` as the command and `mcp --bundle <folder>` as separate arguments. Set absolute paths in your client. Both CLI and MCP run without opening Desktop. The archive includes `mcp.example.json`.

```json
{
  "mcpServers": {
    "okfarium": {
      "command": "C:/path/to/extracted/tools/okfarium.exe",
      "args": ["mcp", "--bundle", "C:/path/to/bundle"]
    }
  }
}
```

The local MCP exposes `list_bundles`, `search`, `read_page`, `validate` and `graph`. Use the ID from `list_bundles`, and call `resources/read` on a returned graph link. Bundle selection is opt-in and read-only, without Git fetch or remote sync. Desktop snapshots are session-only. Restart MCP or re-add the folder in Desktop to refresh it.

## Build from source

On Windows, use PowerShell 7, [just](https://just.systems/), a Rust MSVC toolchain, Visual Studio C++ build tools, WebView2 and Node.js 22+ for building the WebView assets and running test clients. Node is **build/test only** and is excluded from the release.

```powershell
just setup
just check
just demo
just package-windows-local
```

Use `just build-offline` for a build with cached Cargo dependencies, then `just run` for an empty Desktop library. The standalone console can also be built via `just build-native` or `cargo build --locked --manifest-path native/Cargo.toml`. `just build-tools` and `just check-package` support the previous JavaScript baseline for regression checks; they do not produce the native release. The local native ZIP and checksum are written to `dist/releases/`.

CLI validation and graph accept a bundle folder or snapshot JSON with `files` and `asOf`. Exit code 0 is a structural pass, 1 means failed structural checks or unsupported version (best-effort output), and 2 means the operation could not run. Advisory-only findings do not change the exit code. An incomplete local Markdown capture also exits 1: JSON and MCP report `reviewStatus: incomplete_capture` and an omission receipt rather than a conformance pass. A supplied snapshot does not establish filesystem completeness. An explicitly selected folder may omit the bundle index; the index-less default is OKF 0.3, not an inferred declaration. Reports and graphs may contain titles, local relative paths, and excerpts; keep exports of private bundles private.

Apache License 2.0. See [NOTICE](NOTICE), [source provenance](docs/source-provenance.md) and the [candidate status](docs/status.md).
