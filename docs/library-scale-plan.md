# OKF-L1: Multi-bundle library scalability (0.1.8 candidate)

## Goal
Remove the eight-root restriction without exchanging it for unbounded startup time, RAM, or search latency. Source Markdown remains authoritative; registration is durable and independent of derived caches. Keep Desktop, CLI and MCP local-first.

## Database decision
Retain the existing bundled SQLite/FTS5, WAL and per-root generations for the first implementation. Avoid a second service or a vector store: this workload is exact path lookup, metadata, prefix/full-text search and bounded graph reads, not semantic embeddings. A single catalog-wide FTS database could avoid O(bundle count) connection fan-out but duplicates storage and introduces generation synchronization; consider it only after measuring the existing per-root design. Evaluate Tantivy for a consolidated text-only index if SQLite query fan-out/size targets fail; evaluate a server database only for a genuinely shared network service. Keep source, cache and registration separate.

## Work packages
| ID | Scope | Acceptance |
| --- | --- | --- |
| OKF-L1.1 | Registry and catalog identities | Remove count limit in load/add paths, preserve v1 settings and atomic concurrent edits, reject malformed/oversized files without rewriting; more than eight roots survive restart; duplicates and missing roots handled. Older versions cannot read a list over eight, so downgrade must not overwrite it. |
| OKF-L1.2 | Indexed library | Keep lightweight root, generation, count and title only for indexed bundles; query bounded candidates from SQLite and materialize cards/article metadata on demand; enable the existing Linux cache; retain explicit no-index compatibility. Preserve title-prefix ordering, descriptions, tags, links, exact scoped reading, refresh and small/tiled graph route. |
| OKF-L1.3 | Large-bundle full-text and responsive UI | Add generation-aware FTS to the exact graph store without overwriting sources or invalidating published graph generations. Retain cached roots on failed refresh; surface unavailable roots. Move blocking searches off the UI thread; bound frontend graph/reader caches, add sidebar filter if useful. Progressive startup must not claim indexing is complete before it is. |
| OKF-L1.4 | Verification | 100 saved roots and 50,000 concepts across varied sizes (including a >4,000-file root); cold/warm restore, entry beyond #8, prefix search, missing/reconnected root, duplicate add, refresh, read and graph. Record peak/steady RSS, index bytes, first visible library, complete restore and search latency. Target warm sidebar <=2s, ordinary scoped query <=200ms, all-bundle prefix p95 <=1s on development laptop; measure, do not declare a pass without evidence. Retain existing graph tests, CLI/MCP parity, source immutability. |
| OKF-L1.5 | Release qualification | Test actual Windows 0.1.7 installed upgrade with existing saved roots in disposable profile, then expand to 100; Ubuntu package smoke; update docs and lessons. No release publication without review. |

Implementation order: registry and existing store query contracts, Desktop lightweight catalog, large-index search and startup progression, synthetic benchmark and regression verification. Preserve immutable generation checks and bounded response sizes. No silent omission on search failures. No new arbitrary bundle-count maximum; serialized path file byte cap and per-bundle capture/disk policies remain safety bounds. Track measured deficits independently rather than confusing a fixture pass with release qualification.


## Implementation checkpoint — December 22–23, 2026

Implemented OKF-L1.1–L1.3 in the local checkout. Windows development build passed 100 registered roots / 300 concept pages, cold and warm restarts, late-root prefix hit, targeted refresh, exact article read and sidebar filtering. The new query path ranks only bounded SQL candidates then reads bodies for at most 100 winners. Tiled graph FTS is separately versioned; older graphs remain on disk and rebuild in v2 as needed. Cached Desktop paths are now shared with Linux too (Ubuntu packaging unverified). Index-disabled diagnostic mode retains its existing in-memory path.

Latest test suite: 17 native unit + 3 integration, 9 Desktop Rust, 23 Node passed; staged offline Windows Desktop and tiled graph smoke passed. The quick benchmark measured warm all-bundle searches 717–836 ms, scoped searches 19–31 ms and process-tree private memory about 399 MiB. First visible 7.9 s and full restore 9.6 s during competing build/index activity; the warm first-visible target is not yet demonstrated by this run. A full 100-root / 50,045-concept isolated optimized benchmark is queued; measure and record the final result separately. Do not publish or claim a clean-VM package gate from these debug tests.

## Optimized Windows qualification - December 22, 2026 (10:10 PM Central)

PASS: the release-profile Desktop in the local checkout restored 100 synthetic bundles and 50,045 concept pages (99 roots of 455 and one of 5,000 concepts). The fixture validated late-root prefix search, generation-aware refresh, exact Reader content, the bundle sidebar filter, the large tiled graph and unchanged persisted registry across a cold and warm launch. Binary SHA-256: E226C9B3FC55B224310BC080C6E602DECF8AE80EE29D13DCE41BE0B17BEFF2BA.

| Metric | Cold | Warm |
| --- | ---: | ---: |
| First visible saved library | 1.034 s | 1.324 s |
| All 100 restored/indexed | 280.849 s | 3.580 s |
| All-bundle broad prefix, five samples (ms) | 334, 319, 322, 303, 321 | 763, 518, 401, 386, 386 |
| Scoped large-bundle query, five samples (ms) | 32, 28, 28, 28, 28 | 46, 31, 31, 29, 31 |
| Desktop private memory at sample | 8 MiB | 7 MiB |
| Desktop + child process tree private memory at sample | 344 MiB | 365 MiB |
| Derived cache after cold refresh and warm launch | | 55 MiB |

All three timing targets are met on this fixture: warm first visible <=2 s, scoped results <=200 ms, all-bundle nearest-rank p95 <=1 s (five samples, preliminary; warm p95 763 ms). First-ever indexing took about 4 min 41 s but did not block visibility of the saved library. The memory measurement is end-of-run private bytes, not sampled peak RSS; more heterogeneous and larger actual content should be tested independently. The cache size is for short synthetic articles, not a universal storage estimate.

Decision: retain SQLite/FTS5 per-bundle generations. There is no demonstrated need for another database at this scale; optimize cold ingestion and consider a shared catalog-wide search index only if subsequent varied corpora reveal unacceptable latency, memory or disk cost. The eight-bundle limit is resolved in the local candidate. Release qualification OKF-L1.5 remains open: Windows clean-VM installed upgrade from 0.1.7, Linux packaged exercise, compatibility/downgrade and normal release gates. Existing 0.1.7 refuses registries containing over eight paths; use an isolated profile for preview until upgrading the installed application. No commit, push, installer replacement or release publication was performed.

### Repeated-search qualification (optimized Windows candidate)

PASS: 100 roots / 300 synthetic concepts; warm library visible 1.444 s and fully restored 3.028 s; five all-bundle samples 543–608 ms, scoped 15–21 ms. After warm startup, 30 alternating all-bundle queries passed. Process-tree private memory sampled at iteration 0/10/20/30 was 410/406/337/338 MiB; this is a bounded sample, not a proof of no long-term leak. Cold first-visible time of 7.239 s was under competing package builds, so the earlier quiet optimized 50,045-concept run remains the timing baseline. Reproduce with `node tests/library-scale-desktop.mjs --sustained` and an explicitly selected release-profile executable via OKFARIUM_SCALE_EXE.
