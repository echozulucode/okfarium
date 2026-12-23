---
type: reference
project: OKFarium
status: draft
version: 1
updated: 2026-12-23
---

# OKFarium architecture overview

This page describes how OKFarium 0.1.8 is built: its parts, how a question travels through them, and the decisions behind that. It describes commit `e29f39d`. If this page and the code disagree, trust the code.

In short, one Rust library reads, searches, checks and graphs a bundle. The desktop app, the command-line tool and the MCP server are thin programs around it. They share one private SQLite index for each user. The bundle itself is only read.

The [developer one-pager](one-page/okfarium-developer.pdf) shows the same design on one large sheet.

The diagrams follow the [C4 model](https://c4model.com/). Each image links to its full-size version.

## Words used here

| Word | Meaning |
|---|---|
| Bundle | A folder of Markdown files in the Open Knowledge Format |
| Concept | A page with a type. Index and log pages are not concepts |
| Capture | Reading a folder into one snapshot, with a receipt of what was left out |
| Generation | One complete, published copy of a bundle in an index |
| Occurrence | One place where a page links to another |
| Edge | All occurrences with the same source, target and kind |
| Direct mode | Reading the folder now, without the index |

## System context

[![System context](architecture/system-context.svg)](architecture/system-context.svg)

OKFarium has no server and no account. An AI client starts it as a child process and talks to it over standard input and output.

## Containers

[![Containers](architecture/containers.svg)](architecture/containers.svg)

| Container | Technology | Source |
|---|---|---|
| Desktop page | HTML and plain JavaScript | `desktop/ui` |
| Desktop program | Rust, Tauri 2 | `desktop/src-tauri` |
| Command-line tool | Rust | `native/src/main.rs`, `graph_cli.rs` |
| MCP server | Rust, `rmcp` | `native/src/mcp.rs`, started with `okfarium mcp` |
| Shared index | SQLite with FTS5 | `native/src/sqlite_index.rs` and `sqlite_index/graph.rs` |
| Saved library | One JSON file | `desktop/src-tauri/src/registry.rs` |

The command-line tool and the MCP server are the same executable.

## Two ways to read

This is the most important distinction in the code. The same command can give different results in the two ways.

| | Direct | Indexed |
|---|---|---|
| Source | The folder, now | The last published generation |
| Default for | `validate`, `graph` | `search`, `get`, the desktop app, the MCP server |
| Search | Any part of a word | The beginning of each word |
| File that cannot be read | Left out and reported | The whole build is refused |
| Freshness | Current | Marked `not-verified` until a refresh |
| Switch | `OKFARIUM_NO_INDEX=1` | `--indexed` for `validate` and `graph` |

## Components

### Core library

[![Core library](architecture/components-core-library.svg)](architecture/components-core-library.svg)

| Component | Responsibility | Source |
|---|---|---|
| Capture | Reads files without following links, with limits and a receipt | `native/src/lib.rs` |
| Direct search | Searches a snapshot in memory | `native/src/lib.rs` |
| Review engine | Checks the format, resolves links, builds the graph | `native/src/review.rs` |
| HTML writers | Self-contained graph, report and explorer | `native/src/review.rs` |
| Cache location | Finds and checks the private folder | `native/src/cache_runtime.rs` |

The ordinary graph and the exact graph use the same functions to resolve and classify links. Keep it that way: it is the reason that the app and an assistant agree.

### Shared index

[![Shared index](architecture/components-index.svg)](architecture/components-index.svg)

Each bundle has up to two databases. The first holds the text, the words, and one finished review and graph. The second exists only for large graphs and holds each link as rows. Each keeps its two newest generations.

### Desktop program and page

[![Desktop program](architecture/components-desktop.svg)](architecture/components-desktop.svg)

[![Desktop page](architecture/components-ui.svg)](architecture/components-ui.svg)

The page can call 20 commands and nothing else. The catalog holds names, counts and generations, but no text. It chooses the graph view by size:

| Bundle | View |
|---|---|
| Up to 600 pages and 6,500 links | The whole graph in one frame |
| Larger, or with links left out | Tiles, loaded as the reader moves |

### MCP server

[![MCP server](architecture/components-mcp.svg)](architecture/components-mcp.svg)

| Tool | Purpose |
|---|---|
| `list_bundles` | Ids and index state |
| `search`, `read_page` | Find a page and read it exactly |
| `validate`, `graph` | Findings, and a link to the graph |
| `index_status`, `index_refresh` | See and renew the index. Not offered in direct mode |

## Main flows

### A question from an assistant

[![Assistant question](architecture/runtime-assistant-question.svg)](architecture/runtime-assistant-question.svg)

The arguments are checked before the index is opened, so a wrong request never starts a build. A request that names a generation never builds one.

### Refreshing an index

[![Refresh](architecture/runtime-refresh.svg)](architecture/runtime-refresh.svg)

Readers continue with the old generation until the new one is committed. If the process ends early, the old generation stays. The date is part of a generation's identity, so the first refresh on a new day publishes a new one even if no file changed.

### Searching all bundles

[![Library search](architecture/runtime-library-search.svg)](architecture/runtime-library-search.svg)

The search asks for scores first and reads the text of the best 100 pages last. That is why the number of bundles has no limit.

## Where data lives

[![Deployment](architecture/deployment.svg)](architecture/deployment.svg)

| Data | Windows | Linux | Can it be deleted? |
|---|---|---|---|
| Index | `%LOCALAPPDATA%\com.echozed.okfarium\cache\okf-index\v1` | `$XDG_CACHE_HOME/okfarium/index/v1` | Yes. It is built again |
| Saved library | `bundles.json` in the app's local data folder | `bundles.json` in the app's configuration folder | Yes, but folders must be added again |
| Bundles | Where you keep them | Where you keep them | They are the originals |

`OKFARIUM_INDEX_HOME` and `OKFARIUM_CONFIG_HOME` select other folders. The index refuses network drives and any folder that contains, or is inside, a bundle.

## Limits

| Area | Limit | Then |
|---|---|---|
| One Markdown file | 512 KiB | Reported in direct mode. The index refuses the bundle |
| Ordinary bundle | 4,000 files, 16 MiB, 20,000 entries | Error. The desktop app changes to the graph index |
| Graph index | 12,000 files, 192 MiB, 300,000 occurrences | Error |
| Interactive HTML graph | 1,000 concepts, 80 folders, 10,000 links | Error |
| Graph through MCP | 8 MiB | Error |
| Bundles for one MCP server | 8 | Error |
| One tile | 72 concepts, 160 line pieces, 96 KiB | Marked as limited |

## Key decisions

| Decision | Reason | Cost |
|---|---|---|
| One Rust core for all programs | The same link means the same everywhere, and no Node on the user's computer | A rewrite. The old JavaScript engine stays as a test reference |
| SQLite with FTS5 | No service, many readers, one writer | Search by word beginnings only |
| The index is only a copy | Files stay the authority, and formats can change without migration | Text exists twice, and a copy can be old |
| A separate database for exact graphs | Links can be read page by page | More disk space: 145 MiB for the dense test |
| Name the generation, do not claim freshness | Fast answers that can be repeated | Someone must refresh |
| Draw large graphs in tiles | A useful overview without 60,000 lines | A tile may leave out lines, and says so |

## Security

| Risk | Answer |
|---|---|
| Script or HTML in a page | Markdown is rendered without raw HTML, and images are not loaded |
| Script in an exported graph | The page allows one script with a known hash |
| A link that leaves the bundle | Links and junctions are not followed |
| The graph frame | It runs in a sandbox and can send seven kinds of requests |
| An assistant that asks for too much | Fixed folders, strict arguments and limits |
| Attested computations | The form is checked. The code is never run |

The installers are not signed. Each has a SHA-256 file.

## Quality and evidence

Recorded for 0.1.8: 17 Rust unit tests, 3 integration tests, 9 desktop tests and 23 Node tests passed. All seven automated package checks passed. Four receipts from clean Windows computers are missing ([release checks](release-verification.md)).

| Measurement | Result | Source |
|---|---|---|
| 100 bundles, first visible from a saved index | 1.324 s | [Library scale](library-scale-plan.md) |
| 100 bundles, all restored from a saved index | 3.580 s | Same |
| 100 bundles, first indexing | 280.849 s | Same |
| Search over 50,045 concepts, 95th percentile of five | 763 ms | Same |
| 6,000 concepts and 60,000 links, overview | About 1.0 s | [Large graphs](large-graph-desktop.md) |
| Same bundle, three first builds | 21.35 s, 8.21 s, 3.02 s | [Graph index](large-graph-index.md) |

These are synthetic bundles on one development computer.

## Known limits

- A file that cannot be read keeps the whole bundle out of the index, also at the first opening (OKF-I010).
- The command line lists the first 100 findings only (OKF-I011).
- Only the desktop app can search a bundle above the ordinary limits (OKF-I012).
- Wiki links are checked but are not links in the graph.

The [roadmap](roadmap.md) lists the planned work.

## Where a change belongs

| Change | Start in | Check with |
|---|---|---|
| Link or format rule | `native/src/review.rs` | `cargo test`, `tests/native-parity.test.mjs` |
| Search or index schema | `native/src/sqlite_index.rs`. A schema change needs a new version | `just test-index-store` |
| MCP tool | The table in `native/src/mcp.rs` | `tests/native-mcp-contract.test.mjs` |
| Desktop command | `desktop/src-tauri/src/main.rs` and its handler list | `just test-desktop` |
| Large graph | `large_graph.rs` and `desktop/ui/tiled-graph.js` | `just test-tiled-desktop` |

## Updating the diagrams

The `.puml` files in [architecture](architecture) are the sources. After a change, run PlantUML in that folder:

```powershell
java -jar plantuml.jar -tsvg *.puml
```
