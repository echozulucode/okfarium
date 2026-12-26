---
type: roadmap
project: OKFarium
status: draft
version: 1
updated: 2026-12-23
---

# OKFarium roadmap

## Next Desktop work package (OKF-L2, planned)

| Limit today | Work on record | Where | State |
|---|---|---|---|
| Refresh one bundle; warm startup reuses old capture | Refresh all and conditional background change check | OKF-I027, OKF-I028, [L2.1–2](library-reader-work-package.md) | Local trial verified |
| Source metadata and claim references flattened / raw | Source cards, claim attribution and compact evidence mode | OKF-I029, OKF-I030, L2.3–4 | Local trial verified |
| Sidebar uses insertion order | Natural alphabetical display-title order | OKF-I031, L2.1 | Local trial verified |
| Flat card grid and first 100 results only | Group headers, paged/windowed browsing and verified rank continuity | OKF-I032, OKF-I033, L2.6–7 | Local trial; full scale/user feedback pending |

This page collects today's limits and the work that is on record for them. It has no dates, because the project has set none. "Recorded" means that a plan, an issue or a feature file names the work. "Not planned" means that nothing was found.

## Limits people meet first

| Limit today | Work on record | Where | State |
|---|---|---|---|
| Installers are not signed | Signing is a separate release step | [Active plan](plan.md) | Open |
| Interactive update verification | Test two advancing signed builds | OKF-I017 | Open |
| Unreadable pages | Open the rest with an omission notice and protect complete indexes | OKF-I010, OKF-I015 | Implemented |
| Edits appear only after a refresh | Incremental refresh | [Quality roadmap](cli-mcp-quality-roadmap.md), OKF-3.2 | Recorded |
| Default review page of 100 findings | Page with offset and limit or request the complete maintenance report | OKF-1.2, OKF-I011 | Implemented |

## Bad files and upkeep

The goal is to be as flexible as possible: a bundle with problems should still be useful, and the problems should be easy to repair. The steps below are the owner's wishes of 23 December 2026. Version 0.2.0 keeps all bundle files read-only.

| Step | What it gives | Depends on |
|---|---|---|
| Open with a notice | The readable pages, and the names of the files that were left out | OKF-I010, OKF-I015 |
| A complete list of issues | A list that a language model can work through from time to time | Implemented in CLI and MCP (OKF-I011) |
| Suggested repairs | Every issue includes an action for the maintainer | Read-only by design |

## Search and graphs

| Limit today | Work on record | Where | State |
|---|---|---|---|
| Large bundles cannot be searched from the command line or an assistant | Share the exact graph index | [Graph plan](large-graph-10x-plan.md), OKF-G3.2, and OKF-I012 | Recorded |
| Page neighbors | `links` and `trace_links` with paged line evidence | Quality roadmap, OKF-3.1 | Implemented |
| Body matches previously sorted by path | Shared relevance ranking across bundles | [0.2.0](releases/0.2.0.md) | Implemented |
| Page inventory and advisory checks | Page facts and configurable bundle health | [0.2.0](releases/0.2.0.md) | Implemented |
| Generated category labels | Use the category index title or heading | [0.2.0](releases/0.2.0.md) | Implemented |
| No filters for type or tag | Filtered browsing | Quality roadmap, OKF-3.1 | Recorded |
| Speed was measured on development builds only | Measurements of the installed packages | [Large graphs](large-graph-desktop.md) | Recorded |

## AI client examples

The [connection examples](../examples/mcp-configs/README.md) cover Claude Code, Claude Desktop, Antigravity and OpenCode 1 and 2. Two clients are missing.

| Step | What it gives | State |
|---|---|---|
| Codex | An example configuration, a row in the guide and a smoke test | Wanted by the owner, not scheduled |
| Devin | An example configuration, a row in the guide and a smoke test | Wanted by the owner, not scheduled |

## Quality and migration

| Goal | Work on record | Where | State |
|---|---|---|---|
| Compare two versions of a bundle | `diff` | Quality roadmap | Recorded |
| Move a bundle from OKF 0.2 to 0.3 | Plan, stage and verify, never in place | Quality roadmap, OKF-2.1 to 2.3 | Recorded |
| Results for build systems | SARIF output | Quality roadmap, OKF-1.2 | Recorded |

## Release checks still open

- Four receipts from clean Windows computers (OKF-I005)
- One named AI client that opens a graph (OKF-I002). The candidates are Codex, Claude, Devin and OpenCode. Codex and Devin need their examples first
- Large graphs confirmed in the installed packages (OKF-I006 and OKF-I008)

## Not on the roadmap

These are choices, not gaps:

- Editing pages. The maintenance report suggests repairs for an external editor
- A hosted service, accounts or syncing
- Links that nobody wrote, such as guesses from similar text
- A judgment about whether content is true

Repository discovery and inexpensive assistant listing are implemented (OKF-I018 and OKF-I014).

Live Desktop sharing is available through **mcp --saved**. Explicit configurations keep their own folder limits (OKF-I019).
