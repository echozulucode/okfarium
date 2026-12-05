# OKF-1.4: Shared local SQLite index

Status: shared index integrated into the development Windows x64 clients. Refresh optimization and packaged qualification remain open. Windows x64 first. This is a gate for the official installed and portable releases, not a prerequisite for testing basic MCP behavior on the current executable.

## Decision and scope

Keep local stdio MCP. Replace per-process eager Markdown capture with an on-demand, per-user cache shared by Desktop, CLI, and MCP through the Rust core. Use bundled SQLite with FTS5, subject to an actual packaged capability and dependency-notice check. Use one versioned database per bundle/cache format so unrelated bundles do not contend for the same SQLite writer. Markdown remains authoritative. No background service, watcher, vector store, hosted transport, or repo writes in this package. Defer those until benchmark results or search relevance evidence justify them.

## Windows storage contract

Resolve the Windows Local AppData known folder in the shared Rust path resolver and append the existing application ID, `com.echozed.okfarium`. Both binaries must resolve the same per-user path even when launched from different working directories. Do not hardcode a user profile, put databases next to the executable or source bundle, or place WAL databases on a network share or roaming profile. Detect unsupported locations and report a cache error rather than silently duplicating work.

```text
%LOCALAPPDATA%\com.echozed.okfarium\
  cache\okf-index\v1\                 Created by the app on first indexing, not by this plan
    <bundle-key>.sqlite3             Derived content and active generation
    <bundle-key>.sqlite3-wal         Managed by SQLite when present
    <bundle-key>.sqlite3-shm         Managed by SQLite when present
    <bundle-key>.lock                OS-backed single-writer coordination
```

Use the canonical explicitly approved root/worktree and capture policy for the opaque key; do not key by folder name, MCP slot, or content hash alone. Handle Windows case/alias/UNC behavior deliberately; do not lowercase paths blindly on case-sensitive directories. Include schema and pipeline compatibility in cache selection, and isolate incompatible builds. For isolated tests and portable/no-persistence users, provide an explicit cache root or no-cache switch; test and document which options apply to each client. Closing a session must not remove another client's cache. Cleanup must target derived index files only, honor writer/read coordination, and leave settings and source bundles untouched.

The cache contains actual Markdown and excerpts, not just hashes. Keep inherited private per-user permissions and exclude it from release bundles, telemetry, and support captures. An MCP process may only open entries for its configured roots; the cache is not a discoverable catalog or a security boundary between apps running as the same OS user. Refuse to serve a root that is no longer accessible or authorized. Indexed copies can outlive file-level ACL changes; for sensitive or permission-volatile workspaces use no-cache mode in v1, with documented purge behavior. Cloud model handling of returned excerpts is separate.

## Data, lifecycle, and consistency

- **Fast attach:** Initialize and discover tools using configuration only. No source-tree enumeration, body reads, or index build until a content request or explicit index command. A metadata/status call may read a cache header, but must not create a cache or trigger a scan. Show not indexed, indexing, cached (freshness not verified), checking, up to date at last verified time, stale, or unavailable as appropriate. Do not call cached content current merely because the database exists.
- **Build once:** On cache miss or explicit refresh, take an OS-owned lock per bundle, recheck published state after acquiring it, and let one process do the work. Set a bounded budget for other callers; return a retriable indexing/busy state instead of launching another build or hanging the handshake. Process death releases the lock; lockfile existence alone never proves ownership. Use short SQLite write transactions, busy handling, and bounded read transactions/checkpoint policy. Readers must remain usable during refresh when an eligible generation already exists.
- **Publish atomically:** In one DB transaction, activate the generation only once file inventory, exact text, parsed metadata, FTS rows, link graph and capture receipt agree. Use a stable content digest and separate pipeline/version stamp; a validation result also keys on explicit as-of and review rule/policy IDs. All related result envelopes carry the generation; exact read/graph follow-up can pin it. Keep the current and at least the previous complete generation where quotas permit. If evicted, return a clear unavailable result rather than silently reading current content. Graph resource links remain process-local in v1; CLI HTML/JSON remains the portable fallback.
- **Refresh by evidence:** User-triggered Desktop Refresh and proposed CLI/MCP maintenance operations share a single implementation. Record a sorted manifest of relative paths and content hashes, Markdown capture scope and omissions, pipeline/schema version, optional Git/worktree evidence, and UTC check/build times. Neither last index time nor HEAD alone proves freshness. Verified refresh enumerates and hashes source bytes to detect deletes, untracked changes, branch switches and same-size edits with restored mtimes. Reuse parsing for unchanged files; recompute affected link/backlink and index dependencies, with full projection as the correctness fallback. Detect unstable scans and retry or fail visibly; a working-tree scan is not an atomic Git revision. An explicit verified review cannot silently fall back to an older generation. Failed/partial refresh preserves the earlier eligible generation, visibly stale; no false conformance pass. Cold failure returns a diagnostic, not an empty successful index.
- **Maintain the cache:** Start with versioned schema rebuilds, bounded size/generations, explicit status/refresh/reset commands, and no automatic corpus scan. Detect disk-full, failed migrations, and malformed or corrupt DBs; never overwrite bundle sources. After coordinated inspection, allow explicit rebuild of derived state. Existing CLI deterministic snapshot input and capture receipts remain available; audits/CI retain an explicit source-verified or supplied-snapshot path. FTS applies to keyword search only: preserve exact-path lookup, stable ranking tie-breaks, and provide parity fixtures for tokenization and link counts.

## Work packages and exit criteria

| Work package | Owner role | Deliverable and exit criterion |
| --- | --- | --- |
| OKF-1.4.1 Baseline and storage spike | Lead + Rust core | Benchmark 1/4/8 processes with the same fixture and pin the baseline binary. Prove Desktop/MCP/CLI resolve the same per-user cache root, packaged SQLite exposes FTS5 and WAL on clean Windows, and isolated runs cannot write into the normal user cache. |
| OKF-1.4.2 Shared store and single writer | Rust core + QA | Add versioned inventory, immutable generation IDs, FTS, source text and link evidence. Eight cold simultaneous callers cause one capture/build, and readers see only A or B during publication. Writer crash or full disk never exposes a half-built generation. |
| OKF-1.4.3 Integrate Desktop/CLI/MCP | Desktop + protocol | Lazy MCP handshake, shared reads, status and explicit refresh; meaningful stale/expired/uncached feedback; supported direct/snapshot mode retained. Desktop opens the same live generation by default. Basic client configuration remains compatible. |
| OKF-1.4.4 Refresh, recovery and isolation | Rust core + QA | Same-size/matching-mtime edits, missing/reappearing targets, rename/delete, branch switch, and version mismatch match a clean rebuild. Recovery, purge, private root isolation and no-cache behavior pass on synthetic fixtures. |
| OKF-1.4.5 Release qualification | QA + lead | Run the benchmark and regression suite on the exact installer and portable release candidates. Verify named-client graph reads or documented fallback, clean Windows Desktop/CLI, no service or Node runtime requirement, notices and rollback to the prior candidate. Update project status, issues, and lessons. |

See [the baseline and probe evidence](research.md#okf-141-multi-process-rc4-receipt-windows-x64). Next is 1.4.4; the clean Windows packaged capability check remains part of 1.4.5. Coordinate schema, capture scope, review envelopes and generation IDs with OKF-1.2; finish the OKF-1.3 packaging and named-client gate on the indexed build. Extend the existing Gherkin features for assistant access, bundle quality and local scope; back each new scenario with an executable test.

## Release evidence

Run the fictional Bench Notes fixture, the 401-file synthetic benchmark and a near-limit synthetic bundle (record the cap, dataset and actual successful/failed runs). For 1, 4 and 8 clients, measure p50/p95 handshake, cold first-query plus wait, warm hit, incremental refresh, aggregate private memory, cache size/WAL growth, source-file reads, build executions and timeouts. Compare release-profile old/new on the same machine, document OS cache conditions, and set numeric budgets from the baseline before promotion. Required correctness gates: **zero source scans at idle startup; one successful build per compatible generation across concurrent cold clients; zero Markdown body reads for a warm cached query; no mixed or silently stale snapshot presented as current; no source modifications.** Capture supported limits and any timeout rather than implying unbounded scale.

## References

- [Windows known folders](https://learn.microsoft.com/en-us/windows/win32/shell/knownfolderid) for Local AppData.
- [SQLite write-ahead logging](https://sqlite.org/wal.html) for local filesystem, concurrency and checkpoint behavior.
- [SQLite FTS5](https://sqlite.org/fts5.html) for text indexing and query semantics.
