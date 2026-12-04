# WP-001: Standalone extraction

## Goal

From a clean checkout and with no external credentials or source tree, open a synthetic local OKF bundle in Desktop, validate and export its graph with the CLI, and search, read and graph the same captured snapshot through local stdio MCP.

## Scope and sequence

1. **Inventory and provenance.** Allowlist specific source files and tests; record origin, revision, license, rights and retained notices. Do not transplant private history, real bundles, reports, screenshots, secrets, generated graph captures or machine-specific paths. No publication until the source and packaged artifacts are reviewed.
2. **Shared core.** Extract bundle capture, version-aware validation, portable link resolution, citation identity and graph projection. Keep standard conformance separate from profiles. Version tool-owned JSON schemas and check legacy graph import compatibility explicitly.
3. **Local CLI and MCP.** Add read-only filesystem sources and optional local Git working-tree provenance. Do not run fetch or pull. Remove hosted REST source, token configuration and product-specific types from the distribution. No generic remote adapter in this package.
4. **Desktop.** Preserve the article reader, references and automatic Full Graph. Build from this repository, with a packaged graph worker/runtime or a native equivalent. The installer preview must not assume a developer's Node installation or another checkout. Preserve opt-in source access and avoid changing the existing application.
5. **Acceptance and handoff.** Use synthetic bundles with exact-version, broken-link, duplicate-path and navigation-only cases. Pin inputs and compare CLI/MCP/Desktop graph and link evidence for the same snapshot. On clean Windows, install, launch offline, read an article, follow a citation, and build Full Graph without importing JSON. Inspect package contents, dependencies, licenses and release notices. Publish only as a separate decision.

## Out of scope

Hosted server, web UI, HTTP MCP, auth, database, sync, and deployment. No GitHub remote, package publication, signing key creation, or installer publication in repository setup.
