---
type: overview
project: OKFarium
status: draft
version: 1
updated: 2026-12-23
---

# OKFarium: product overview

**Your knowledge is already in Markdown. OKFarium lets you find it, read it and see how it connects.**

It is a free app for Windows and Ubuntu, with a command-line tool and a server for AI assistants. Assistants look things up in a bundle, and the app shows the same bundle to people. It works with bundles in the Open Knowledge Format: folders of Markdown pages that link to each other. Everything stays on your computer.

![Library with bundles on the left and result cards](../assets/screenshots/03-browse-a-bundle.png)

## Find the page while you type

Add your folders once. OKFarium remembers them and opens them again at the next start. Type `anim`, and pages about animation appear before you finish the word. Matches in titles come first. Each card shows the sentence that matched, so you can judge a result before you open it.

Search one bundle or all of them. There is no fixed number of bundles.

## Read without losing your place

![Article with its references beside the text](../assets/screenshots/02-read-and-follow-links.png)

The article is on one side. Its related pages and web sources are on the other. Follow a link, then go back to the same line. If a link leads nowhere, OKFarium says so instead of failing silently. The source view shows the Markdown with line numbers.

## See how ideas fit together

![Graph with colored groups and the links of one page](../assets/screenshots/01-explore-the-graph.png)

The graph draws a circle for each folder and a line for each link that someone wrote. It never invents a connection. Choose a line to see the sentence behind it.

Small bundles appear at once. Large ones open as an overview and show more as you zoom in. This was tested with 6,000 concepts and 60,000 links. If a bundle has folders but few links, the group map gives you a list view.

## Let your AI assistant look it up

Add OKFarium to an AI client that supports the Model Context Protocol (MCP). The assistant can then search your bundles, read the exact page and tell you the line. It can read only the folders you list, and it cannot change them.

```json
{
  "mcpServers": {
    "okfarium": {
      "command": "C:/Users/you/AppData/Local/OKFarium/okfarium.exe",
      "args": ["mcp", "--bundle", "C:/path/to/bundle"]
    }
  }
}
```

Repeat `--bundle` for up to eight folders.

## Check a bundle before others rely on it

```powershell
okfarium validate C:\path\to\bundle --format report > review.html
```

The review checks the structure against OKF 0.2 or 0.3 and lists what to repair, with the page and line. It separates broken rules from advice. In a build job, exit code 0 means that the structure is sound. The review does not judge whether the content is true.

## Share a graph with anyone

```powershell
okfarium graph C:\path\to\bundle --format html > graph.html
```

The result is one file that opens in a browser, even without a network. It contains page titles and the text around each link, so share it only with people who may read the bundle.

## Your files stay yours

- OKFarium never writes to a bundle.
- It has no account, no hosted service and no telemetry.
- For fast search it keeps a private copy of the text in your user folder. You can delete that copy at any time.
- For a sensitive bundle, set `OKFARIUM_NO_INDEX=1`. Then nothing is copied to the disk.

## Choose a download

| File | Choose it if |
|---|---|
| Windows online setup, 6.5 MB | You have Windows and a network connection |
| Windows offline setup, 306 MB | The computer has no network |
| Ubuntu package, 10.6 MB | You use Ubuntu 24.04 |

All are on the [releases page](https://github.com/echozulucode/okfarium/releases), each with a checksum.

## Before you install

- The installers are not signed yet, so Windows may show a warning.
- OKFarium reads and checks. It does not edit pages.
- The reader shows the description of an image, not the image.
- Search uses a saved copy. After you edit a page, refresh the bundle.
- A bundle cannot be added if one of its Markdown files is larger than 512 KiB, is not UTF-8 or is a link to another place. `okfarium validate` names the file.
- Very large bundles, above 4,000 files or 16 MiB, can be searched in the app but not from the command line or an assistant.

The [roadmap](roadmap.md) shows which of these are being worked on. The [installer guide](desktop-installers.md) has the details for setup and removal.
