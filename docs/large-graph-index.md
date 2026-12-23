# OKF-G2.1: Exact SQLite graph storage

Status: implemented and verified on the Windows development host. The live large-bundle path in the [local Desktop build](large-graph-desktop.md) now uses this store; the MCP still uses the previous graph path. Packaged qualification is separate.

## Contract

- Uses the configured **private local index root**, with a separate per-bundle `*.graph-v1.sqlite3` cache alongside the old cache. It does not migrate or overwrite the old search/review database or the saved bundle registry. The exact graph uses one writer lock per bundle, WAL with short generation-bound reads, an atomic commit, and two retained generations. Unavailable/evicted generations fail explicitly. A cursor from a different generation, direction, or selection is rejected.
- Inventories paths first, stages bounded UTF-8 Markdown pages and digests through one ordered SQLite writer, with up to eight file readers and one queued page per reader, then resolves against the staged path inventory. It uses the existing snapshot digest (including the existing UTF-8 BOM normalization) and checks path, timestamp and size inventory before and after capture. This detects ordinary edits during capture; it is not a transactional filesystem snapshot. Only successful captures publish.
- Shares page classification, local reference extraction, target resolution and relationship kinds with legacy review. An edge is one directed source, target and kind. Every eligible occurrence remains separately inspectable with its original source line, field where applicable, clipped excerpt and source digest. Complete captured articles are fetched only on request. The manifest separates concept edges, navigation, logs, other files, invalid local references and candidates whose target was not a projected page. This is **not** validation: anchor checks, assets, external URLs, wiki-only diagnostics and structural conformance remain outside this graph contract. Existing review still handles its own diagnostics.
- Limits: 12,000 Markdown files, 50,000 filesystem entries, 192 MiB captured Markdown total, 512 KiB per file, 500,000 reference candidates examined and 300,000 resolved occurrence candidates staged before filtering. Exceeding a limit/incomplete capture fails rather than publishing an apparent success. The SQLite table store has a 196,608-page guard per bundle; transient WAL size and aggregate disk use across bundles are not bounded by that guard. Filesystem-wide eviction, layout caching and full-bundle search/jump are follow-ons.

## Run locally

```powershell
cargo build --release --offline --locked --manifest-path native/Cargo.toml
$cli = ".\native\target\release\okfarium.exe"
& $cli graph-index --help
$root = (Resolve-Path ".\examples\bench-notes").Path
$b = & $cli graph-index $root ensure | ConvertFrom-Json
& $cli graph-index $root edges $b.manifest.generation --limit 10
```

`ensure` builds on first use and reuses the current generation afterward. It does not check for source changes on a warm hit. Use `refresh` to rescan or `status` to read the current manifest without building. Bounded `pages`, `edges`, `incoming`, `outgoing`, and `evidence` pages accept a previously returned `nextCursor`; `article` reads one exact captured page. Windows and Linux are supported by the architecture; this receipt is Windows only.

```powershell
just test-index-store
just test-exact-graph native/target/release/okfarium.exe links-6501
just test-exact-graph native/target/release/okfarium.exe dense-10x 3
```

The last two commands use Node and Python 3 to verify the real CLI and on-disk SQLite data against independent fixture truth. They use isolated temporary bundles and caches and leave configured bundles alone.

## Evidence

- The combined fixture indexed **6,600 Markdown files**, including **6,000 concepts** and **600 navigation pages**, **126,010,114 Markdown bytes** (120.17 MiB), **60,000 distinct concept edges** and **65,000 resolved occurrences**. The verifier compared every source/target/kind/line and independent source SHA-256, including multiplicity, and checked CLI keyset paging and exact article retrieval. The 6,501-occurrence boundary fixture also passed independently.
- The 0.2 and 0.3 regression fixtures matched legacy pages and evidence, including same-line duplicates, legacy root fallback, navigation links and structured references. Tests exercised concurrent cold callers, cancellation, source changes during capture, incomplete capture, forced SQLite-full, killing the writer mid-refresh, and querying the previous generation through a publish and eviction. Existing Rust/Node CLI, MCP and Windows Desktop Rust regressions passed. The Gherkin records behavior and does not execute these checks itself.
- First Windows x64 optimized CLI probe (binary SHA-256 `4a2e83e4cccccac24906c336701f1401b329065cd0483f4e0e712f07f02a3774`): three application-cold builds took **70.55 s, 4.32 s, 4.90 s**; warm reopens **24.9–25.5 ms** including process launch; the completed database was **151,597,056 bytes** (144.57 MiB). OS file cache and host load were not controlled; the slow first trial was not assigned a cause and exceeds the proposed 30 s Desktop budget even before layout or rendering. Do not infer a p95, or that cold indexing has hit the goal.
- Follow-up stage profiling with serial reads (binary SHA-256 `8e0ba94978e23e2689d9b40c97544d41d341c5e1ea7c4b6202025d9b6d087b0d`): the first build on a newly generated tree was **68.51 s**, including **66.14 s** in source staging. The second clean-cache build on the same tree took **4.66 s** (staging **2.30 s**). This localizes the slow run, not its OS-level cause.
- After adding bounded parallel reads (binary SHA-256 `4d6a0882bb266bb5e3797e5a175d613930c4ce54e3b8ca7de54965e7d4d838b0`), three clean-cache builds took **21.35 s, 8.21 s, and 3.02 s**, in order, with **13.10 s, 0.66 s and 0.59 s** in staging and **6.57 s, 5.96 s and 0.86 s** in commit/last-connection checkpoint. Warm opens were **24.7–26.8 ms**. The first build in each series used a newly generated tree; the OS cache and host load were not controlled. Keep the slower serial controls and run the packaged matrix before treating 30 s as achieved.
- Fixture source-manifest SHA-256: `a5960566f6287b84ba009515667b7221a8b7984836703296d5023562de95ae24`. Bundled SQLite source ID: `2026-06-03 19:12:13 d6e03d8c777cfa2d35e3b60d8ec3e0187f3e9f99d8e2ee9cac695fd6fcdf1a24`. `ensure` and `refresh` builds can include per-phase timing to separate source inventory, staging, verification, resolution, consolidation and publication; no instrumentation result substitutes for end-to-end timing.

**Next:** qualify the local Desktop tile implementation in packages. Profile controlled cold runs and retain the slow trials. Packaged Windows/Ubuntu timing, peak application memory, full UI behavior, named-client MCP and the original failing bundle remain unverified.


## Multi-bundle work package (next release)

The exact graph index now uses a separate `*.graph-v2.sqlite3` file and lock, with a schema-2 FTS5 table for projected pages. Text rows publish and expire in the same transaction as their source graph revision. V1 cache files are retained; a new v2 index is rebuilt when needed. This does not change the external `okfarium-exact-local-graph/1` manifest/IPC contract or the saved bundle registry. Extra local cache usage is a deliberate compatibility tradeoff; no automatic deletion of v1 files. See [library scale plan](library-scale-plan.md).
