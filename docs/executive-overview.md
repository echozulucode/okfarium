---
type: overview
project: OKFarium
status: draft
version: 1
updated: 2026-12-23
---

# OKFarium: executive overview

**OKFarium is ready for everyday use by individuals on Windows or Ubuntu who own Markdown knowledge bundles. A team can try it at low risk, but should wait for signed installers before a wide rollout.** It is a free, local program that lets people, scripts and AI assistants use the same knowledge. It never changes the files.

## The problem

More and more knowledge is kept as folders of linked Markdown files, because such folders are easy to own, version and share. The Open Knowledge Format (OKF) gives them a common structure. Using them is harder than owning them.

- **People see files, not knowledge.** A file explorer shows names. It does not show which pages belong together.
- **AI assistants guess.** Without a proper search, an assistant opens files by name and may miss the right one.
- **Mistakes stay hidden.** A broken link or a missing type is found late, often by a reader.

## Who it is for

| Setting | Main user | Use |
|---|---|---|
| Personal knowledge | AI assistants | Product and topic knowledge that grows over time, read through the MCP server |
| Any setting | People, in the desktop app | See and explore a bundle, both when it is healthy and when something in it is wrong |
| Organizations | Teams and their assistants | Bundles that are shared inside a company. This is the expected direction, not today's main use |

## What it does

| Need | Answer |
|---|---|
| Find a page | One search over all bundles while you type |
| Understand a subject | A reader with links and sources beside the text, and a graph |
| Give an AI assistant reliable access | A local server with read-only access to the folders you choose |
| Check quality | A review that names the rule, the page and the line |
| Share a view | A graph as one HTML file that works without OKFarium |
| Keep content private | No account, no hosted service, no telemetry |

## What adoption requires

| Topic | Requirement |
|---|---|
| Computers | Windows x64, or Ubuntu 24.04 |
| Rights | A normal user account on Windows |
| Content | A folder of Markdown. No conversion and no upload |
| Network | Needed for the download only. An offline installer exists |
| Cost | None. The license is Apache 2.0 |
| AI client | Optional. One entry in its settings |

## Why a trial is reasonable now

- **It cannot damage the content.** Every program opens the bundle for reading only. A trial ends with an uninstall.
- **It handles large collections.** In a synthetic test with 100 bundles and 50,045 concepts, the first bundle appeared after 1.3 seconds and a search over all bundles took 0.76 seconds at the 95th percentile.
- **It is tested where it matters.** Tests stop a program in the middle of a write, fill the disk and start eight clients at once. All seven automated release checks passed for version 0.1.8.
- **It is honest about old data.** Every answer from the index names the copy it came from and does not claim to be current.

The measurements come from one development computer. The [architecture overview](architecture-overview.md#quality-and-evidence) lists them with their conditions.

## What should hold back a wider rollout

| Gap | Effect |
|---|---|
| Installers are not signed | Windows shows a warning, and an IT department may block them |
| Four checks on clean Windows computers are open | The first start on a computer without WebView2 has not been confirmed there |
| No AI client is formally qualified | Search and reading use the standard protocol, but graph files may not open in every client |
| One bad file keeps a bundle from opening | The planned behavior is to open the rest and list what is wrong ([roadmap](roadmap.md)) |
| One person maintains it | Support and continuity depend on that person |

## Next steps on record

The project's plan names three: finish the Windows checks, qualify one named AI client, and build a safe way to move bundles from OKF 0.2 to 0.3. The [roadmap](roadmap.md) has the details.

## Recommended trial

1. One person installs version 0.1.8 and adds two or three existing bundles.
2. For a week, that person searches with OKFarium instead of the file explorer.
3. The same person connects one AI assistant and compares its answers with and without OKFarium.
4. Run the review once on each bundle and count the findings that were worth fixing.

The trial is a success if pages are found faster and the assistant names the right page and line.

## More

- [Product overview](product-overview.md): what it looks like in use
- [Architecture overview](architecture-overview.md): how it is built
- [Roadmap](roadmap.md): limits and planned work
- [One-page summary](one-page/okfarium-executive.pdf)
