# Tiled Full Graph in the local Desktop build

The Windows development build now opens live bundles that exceeded either old limit (600 files or 6,500 link occurrences). The ordinary small-bundle graph and saved-graph import are unchanged. An installed version does not pick up local source or binaries automatically.

From the repository root after building Desktop:

```powershell
just run
```

Open **Graph**, choose the bundle, and click a category or zoom to reveal concepts. **Find a concept** matches titles or paths across the entire concept graph, not just the visible area. Select a concept for exact incoming and outgoing links, then select a link for original occurrence excerpts. **Open source line** opens the captured article at the selected line. **Refresh graph** checks source changes and preserves the last complete graph if a refresh cannot publish.

## Design

- The Desktop makes a deterministic circular cluster layout in Rust from a single short, generation-bound SQLite read. It caches up to two derived layouts in memory. Large bundles that exceeded the legacy library intake limit can still register and browse indexed page titles and paths. This fallback does not have the normal Library's full-text card search and previews.
- The same category colors as the Library distinguish folder groups. The overview shows weighted category connections, and hovering a category emphasizes its connections. Selection prioritizes that concept's links in crowded tiles. The detail path clips actual line geometry across viewport tile seams; every piece carries one exact edge ID. It deliberately caps drawing and reports when the visible geometry is limited, independently of the full counts. Exact relationships and their evidence are paged, not sampled. Self-links stay inspectable.
- The sandboxed WebView receives a compact overview first. Detail transfers up to eight tiles per request, with at most 96 KiB, 72 nodes and 160 segments per tile. A bounded browser cache keeps a small number of recent tiles. Results from a different graph or refresh generation cannot replace current data. A title search can select and pin a concept even if the tile omitted it visually.
- The existing SQLite intake limits still apply. No large saved-graph import, unchanged-layout persistence across source changes, or large tiled MCP export is claimed here.

## Reproduce and verify

```powershell
cargo build --offline --locked --manifest-path desktop/src-tauri/Cargo.toml --bin okfarium-desktop
just test-tiled-desktop
$env:OKFARIUM_TILED_DENSE = '1'
just test-tiled-desktop
```

The dense run uses the native optimized CLI executable from `native/target/release` to prepare the exact shared index. It drives the actual Desktop development executable, WebView2 offline, with an isolated bundle and profile. Override either executable with `OKFARIUM_TILED_EXE` or `OKFARIUM_TILED_CLI`. To review real pixels, the optional `OKFARIUM_TILED_CAPTURE=1` writes synthetic overview/detail images to ignored `dist/`.

- The 601-file and 6,501-occurrence old boundaries both opened. The dense live view opened **6,000 concepts**, **60,000 distinct concept links** and **65,000 occurrences**, with title search, viewport detail, evidence and exact article source navigation.
- Refresh published a changed occurrence count and rejected a deliberately delayed search result from the previous generation; a subsequent oversized file did not corrupt the previous view. The Windows Rust tests exercise a cross-tile stroke with both endpoints off-screen, a disjoint re-entry stroke, a crowded tile, and stable layout. Existing small graph, saved import, and Library/Reader offline smoke passed.
- A Windows development-build warm-index observation showed the dense overview in about **1.0 s**. A six-tile sample near a crowded category transferred in about **81 ms** with a maximum serialized tile of **11,058 bytes**; several tiles reached the drawing cap, as intended. These are single observations on the development host, not percentile/installer claims. The earlier [independent storage receipt](large-graph-index.md) verifies every occurrence against source fixture truth.

Next: repeat actual Desktop builds and controlled Windows/Ubuntu package performance, collect p95 pan and zoom timings and application memory, and confirm the original user bundle. Then qualify installer upgrades and the shared client-facing CLI/MCP path separately.

## Group map prototype

Full Graph always opens the graph canvas. **Group map** is an optional toolbar view for large live bundles, useful when the material is organized by folder with few or no authored relationships. This is a containment view, not a dependency graph. Group names come from top-level folders and the cards show exact concept counts. Choose a group, then a concept to read it. **All groups** restores the scroll position. Concept search runs over the entire bundle, even when scoped to a group on screen; selecting a result jumps to its group and opens the concept inspector. The Reader's back action returns to the same group. **Back to full graph** or the main **Graph** tab returns to the existing tiled renderer. Small bundles and saved graph imports are unchanged.

Group and concept lists query the same published SQLite generation through the Tauri bridge. Chunk limits are 144 groups or 48 concepts and 96 KiB per reply. Group lists are not clipped to the canvas overview's group cap. Nothing here infers links from a folder, tag, or block record. It does not alter or combine the MATLAB toolbox exports.

Run `just test-group-map` on Windows for the synthetic map and pager (146 groups, 630 concepts). Add `$env:OKFARIUM_MAP_REAL='1'` to run the local read-only MATLAB and Game Development comparison instead (124/556 and 315 respectively). Set OKFARIUM_MAP_TOOLBOX_BUNDLE and OKFARIUM_MAP_GAME_BUNDLE to the respective bundle directories; neither corpus is shipped. Each run uses disposable local settings and indexes. The synthetic and local bundle tests passed in the isolated Windows WebView2 preview. The MATLAB check traversed Motor Control Blockset → Controllers → Reader → the same group. The Game Development check followed an authored link between two different folders in the original renderer. These are task completion checks, not a claim about relative task time or usability.

To compare the development build with a collection of toolbox exports:

    .\desktop\src-tauri\target\debug\okfarium-desktop.exe --open-bundle 'C:\path\to\toolbox-kb'

The original Windows development measurements are separate from installer evidence; see the [candidate checklist](release-0.1.6.md).

## Circular cluster preview

Full Graph stays on a single canvas. Top-level folders are circles with a minimum footprint; concept points are packed inside their own circle. The same point coordinates back the fit view, zoomed tiles, hit testing, and evidence selection. The graph keeps authored links only. The existing Game Development/small renderer was not changed.

At fit-to-window, fixed-size, non-overlapping labels prioritize larger groups. Hover a circle for its full title and count, or find a group by name in graph search. Click a circle or its label to glide toward it; the transition honors reduced motion. Nearby detail tiles start loading before the dots fade in; concept labels are revealed at closer zoom and always available on hover. **Fit graph** restores the original overview; **Group map** remains available separately.

The Windows acceptance test records canvas draws as it moves from the overview into Motor Control Blockset, opens Controllers, and fits back to the same circle. This checks the user workflow, not a packaged frame-rate or hardware claim.
