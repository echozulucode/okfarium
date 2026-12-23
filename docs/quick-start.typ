#let version = sys.inputs.at("desktop-version", default: "development")
#let cli-version = sys.inputs.at("cli-version", default: "")
#set document(title: "OKFarium Getting Started", author: "OKFarium")
#let ink = rgb("#1a2940")
#let accent = rgb("#165cbd")
#let muted = rgb("#46586f")
#let pale = rgb("#edf4ff")
#set page(paper: "us-letter", margin: (x: 0.67in, top: 0.53in, bottom: 0.56in),
  footer: [
    #line(length: 100%, stroke: 0.45pt + rgb("#c8d6e6"))
    #text(size: 8pt, fill: muted)[OKFarium · Getting Started] #h(1fr)
    #text(size: 8pt, fill: muted)[#context counter(page).display() / 2]
  ],
)
#set text(font: "Libertinus Serif", size: 10.8pt, fill: ink)
#set par(leading: 0.56em, spacing: 0.61em)
#set heading(numbering: none)
#show heading.where(level: 1): set text(font: "Libertinus Serif", size: 17pt, fill: ink, weight: "bold")
#show heading.where(level: 2): set text(font: "Libertinus Serif", size: 12pt, fill: accent, weight: "bold")
#show raw: set text(font: "DejaVu Sans Mono", size: 8.4pt)
#let kicker(body) = text(size: 9pt, weight: "bold", tracking: 1.3pt, fill: accent, body)
#let box-note(title, body) = block(width: 100%, fill: pale, inset: 10pt, radius: 5pt)[
  #text(weight: "bold", fill: accent)[#title] #linebreak()
  #body
]

#kicker[01 / DESKTOP + COMMAND LINE]
#v(3pt)
#text(size: 31pt, weight: "bold")[#text(fill: accent)[OKF]arium]
#linebreak()
#text(size: 21pt, weight: "bold")[Getting started]
#v(4pt)
#text(size: 9pt, fill: muted)[Desktop #version#if cli-version != "" [ · CLI/MCP #cli-version]]
#v(7pt)
Browse Open Knowledge Format bundles on your computer. Use Desktop for reading and exploring, the CLI for repeatable checks, and local MCP to give an assistant access to explicitly selected folders.

= 1. Install and open
*Windows x64:* Run the setup executable and launch *OKFarium* from Start. The installer includes offline WebView2 for machines that need it.

*Ubuntu 24.04 x64:* Install the downloaded package with `sudo apt install ./<package>.deb` (replace `<package>` with the actual filename). APT may need access to GTK and WebKitGTK packages. Open *OKFarium* from the app menu.

= 2. Read and explore
+ In *Library*, choose *Add bundle* and select an OKF bundle directory. Choose a folder you want OKFarium to read, not its parent.
+ To stop opening a bundle, right-click it in *Bundles* and choose *Remove from library*. You can also select it and use *Forget*. Neither action changes the original files.
+ Search for a concept and open it. The reader separates the article from links and references.
+ Open *Full Graph* to explore relationships. For an older exported graph, use *Open saved graph* instead. It shows relationships, not the original articles.

= 3. Validate the same bundle
In PowerShell, use the installed console executable. If you chose a custom install folder, update the path.
```powershell
$okf = Join-Path $env:LOCALAPPDATA 'OKFarium\okfarium.exe'
& $okf --version
& $okf validate 'C:\Knowledge\Example Bundle'
```
On Ubuntu, use the installed command directly.
```sh
okfarium --version
okfarium validate "$HOME/knowledge/example-bundle"
```

#box-note[Find setup and help][
  *About & Setup* shows the installed version and effective cache settings. Open this PDF or the bundled MCP examples from that panel. Assistant configuration is managed in the assistant client.
]

#pagebreak()
#kicker[02 / CONNECT AN ASSISTANT]

= Use OKFarium as a local MCP server
Start with a fictional or approved bundle. The assistant launches the console executable over standard input/output (stdio). No port, service, API key, or manual server startup is needed for OKFarium.

#grid(
  columns: (1fr, 1.7fr),
  gutter: 9pt,
  [*Windows executable*], [`%LOCALAPPDATA%\OKFarium\okfarium.exe`],
  [*Ubuntu executable*], [`/usr/bin/okfarium`],
  [*Arguments, separately*], [`mcp`, `--saved` for bundles enabled in *Settings > Assistant access*. To restrict one client, use `mcp`, `--bundle` and an absolute folder instead.],
)

Resolve the Windows path to a full path before copying into JSON. Use forward slashes or escape backslashes. In a container, use the executable and bundle paths visible *inside* that container.

= Pick the example for your client
#table(
  columns: (1.05fr, 2.95fr),
  inset: (x: 8pt, y: 7pt),
  stroke: 0.45pt + rgb("#c8d6e6"),
  fill: (x, y) => if y == 0 { pale },
  table.header([*Client*], [*Where to configure it*]),
  [Claude Code], [Use the commands in `claude-code.example.txt` in the workspace. Check `/mcp` in a new session.],
  [Claude Desktop], [Use *Settings > Developer > Edit Config*. Merge under `mcpServers`, then fully quit and relaunch the app.],
  [Antigravity], [Open the MCP server manager and its raw config. Merge under `mcpServers`, then refresh and open a fresh chat.],
  [OpenCode], [Merge into project `opencode.json`. Version 2 uses `mcp.servers`; version 1 uses `mcp`. Run `opencode mcp list`, then retry once after a few seconds if startup is cold.],
)

= Prove the connection works
Ask the assistant to use *only OKFarium MCP*: list bundles, search one term, open the exact result and cite the path. Validate that bundle, then request its JSON graph and try the returned resource URI in the same connection. A successful graph tool call does not by itself show that the client read the resource.

#box-note[Index and privacy][
  Desktop, CLI and MCP can reuse a local index. Refresh after editing a bundle when you need current results. Set `OKFARIUM_NO_INDEX=1` for a process that should not use or write the persistent index. That does not erase earlier cache files. Your assistant may send tool results to its model provider.
]
