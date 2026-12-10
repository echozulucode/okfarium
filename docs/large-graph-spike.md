# Full Graph scale: first engineering receipt

This work accompanies the [10x plan](large-graph-10x-plan.md). It does not remove a release guard or ship an experimental command in Desktop.

## Baseline: Windows 0.1.5 release build

The isolated run used the local Windows release executable whose SHA-256 is `396b64841affc2275999e4d11134b87f4137226e612a24031c125bef6d93fd08`, WebView2 158.0.4370.61 and viewport 1360 x 880 (DPR 1.25). This is a local release binary check, not a clean installer run.

| Fixture | Result |
| --- | --- |
| 599 / 600 captured files; fewer than 600 links | Rendered; compared all link paths, kinds and source lines with the fixture manifest |
| 601 captured files | Rejected with the Desktop size error |
| 501 files with 6,499 / 6,500 occurrences | Rendered; compared exact occurrences with the fixture manifest |
| 501 files with 6,501 occurrences | Rejected by projection validation; error text incorrectly implies a saved-graph problem |
 
The separate dense fixture was generated and checked: 6,600 files, 6,000 concepts, 65,000 occurrences, 60,000 distinct edges, 126,010,114 Markdown bytes. The test proved the fixture contract, not capture by the existing index. Source fixture digest: `a5960566f6287b84ba009515667b7221a8b7984836703296d5023562de95ae24`.

## Re-run on Windows

From the repository root (Node dependencies and cached Cargo prerequisites required):

```powershell
just test-graph-scale
$env:OKFARIUM_TEST_DENSE_GRAPH = "1"
just test-graph-scale
Remove-Item Env:\OKFARIUM_TEST_DENSE_GRAPH
just bench-graph-scale baseline <path-to-v0.1.5-release-exe>
just build-graph-scale-spike
just bench-graph-scale spike desktop/src-tauri/target/debug/graph-scale-spike.exe 30
cargo test --locked --offline --manifest-path desktop/src-tauri/Cargo.toml --features graph-scale-spike --bin graph-scale-spike
```

Use the dense-fixture switch for the 120 MiB run, not every fast CI pass. For manual fixtures, `node scripts/graph-scale-fixtures.mjs dense-10x` creates a fresh temporary directory, prints its root and leaves the bundle and truth manifest for the caller. The benchmark uses a disposable WebView2 profile, disabled shared app indexing and a loopback-only browser control connection. Send benchmark stdout to a local receipt outside the repository. The Rust spike uses a feature-gated, separate executable and exposes only generated topology and positions, not arbitrary file operations.

## Windows transport receipt

The standalone debug probe ran under the same WebView2 version and viewport as the baseline. Probe SHA-256: `4fbe6a0545928e48b7fdf37a182cbdb8a2650f7ec4f5111757e1ed04f1d2b760`.

| Measurement | Compact JSON | Raw binary |
| --- | ---: | ---: |
| Four-tile batches, 30 per transport | 3.0 ms median / 4.6 ms p95 | 2.8 ms median / 3.4 ms p95 |
| Payload bytes per tile, p95 | 1,344 | 1,200 |
| Single tile invoke + decode, p95 | 3.5 ms | 2.5 ms |

Every transferred position and ID was checked. The manifest request through first overview frame confirmation was **94.2 ms** (one observation, excludes application startup). The scripted four-detail-tile sweep recorded **8.1 ms p95 frame intervals** over 95 intervals, with one deliberately late tile batch discarded. Neither number is a packaged release benchmark. Adopt compact JSON as the starting protocol: the 1.2 ms p95 gain on these small batches does not yet justify a new codec. Revisit on production-shaped tiles that include realistic edge geometry and localized labels.

## Regression evidence

The six ordinary Desktop Rust tests, standalone probe Rust test, fixture test (fast and dense modes), and staged offline Desktop end-to-end test passed. The existing end-to-end suite now waits for the bundle filter to finish rather than treating a card already visible in All bundles as readiness. The five new Gherkin scenarios are marked planned; only the viewport race is exercised by this synthetic probe.

## Interpretation and follow-up

The isolated viewport uses precomputed synthetic geometry, a group overview and at most four loaded detail tiles. It checks stale viewport responses, and alternates JSON and raw-binary order for identical tiles over real Tauri IPC. The transport numbers cover application payload bytes and WebView invoke/decode, not wire bytes. Layout, exact edge-evidence reads, full indexing, generation rollback, memory ceilings, realistic viewport density and Ubuntu WebKitGTK remain unqualified. Do not use the synthetic frame result as the 10x release verdict. Next build the streamed exact graph schema and run the real bundle through the complete path.
