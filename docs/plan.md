# Active plan

## Next Desktop work package: OKF-L2

[Library freshness, evidence reader, and scalable browsing](library-reader-work-package.md) records confirmed OKF-I027–I033. Prioritize Refresh all, background startup change checks, source/claim presentation, and alphabetical bundle sorting (L2.1–5). Retain SQLite and previous qualification gates. The owner subsequently approved the grouped headers and virtualized paging trial (L2.6–7) along with L2.1–5 on local branch codex/okf-l2-library-reader. Local preview implemented and functionally qualified; full-size benchmark underway. No push/release; owner trial before publication.

[0.3.0 is published](release-0.3.0.md) following exact signed Windows Setup, Ubuntu offline upgrade and production updater check/download qualification. Interactive installed-app update from v0.2.0 remains the outstanding OKF-I017 acceptance, not established by the automated tests. The roadmap below does not imply that experimental migration or hosted features ship.

[Rust CLI/MCP quality and transition roadmap](cli-mcp-quality-roadmap.md) is the milestone and work-package baseline. The current gate is OKF-1.1 plus the benchmark baseline portion of OKF-1.3. The capture receipt is scoped to Markdown. Asset identity and evidence-preserving migration remain OKF-2.1–2.3, not implied by a complete Markdown capture.

Next: OKF-1.2, with explicitly pinned CLI/MCP review inputs and a separate policy verdict. Qualify resource retrieval through a named real client as part of the remaining OKF-1.3 work. Then migrate a synthetic 0.2 bundle to 0.3 without writing its source; include unchanged concept text plus changed cited asset bytes.

## Shared SQLite release gate

[OKF-1.4: Shared local SQLite index](sqlite-index-plan.md) is required before official release. The baseline and development-host storage spike are recorded. The opt-in store and one-build tests are in place. OKF-1.4.3 wires the three surfaces together. Next is OKF-1.4.4: refresh evidence, recovery and parity; keep aligning generation and review contracts with OKF-1.2. Perform the remaining OKF-1.3 packaging and named-client qualification on the indexed candidate. The current candidate remains useful for protocol testing. Migration can follow this release.

## Initial installer verification work package

1. Run the exact-package and isolated Ubuntu checks with [just verify-release](release-verification.md).
2. Collect the three Windows receipts on reset disposable VMs. Do not sign off on a different WebView2 path or on extraction alone.
3. Record named-client acceptance and cold-cache benchmark evidence independently of the installer status. Extend scenario-to-test IDs and wire the fast suite into CI next.

## Native installer handoff

The [desktop installer guide](desktop-installers.md) covers Windows x64 NSIS and Ubuntu 24.04 amd64 DEB. Keep the existing Windows portable workflow and Linux headless container separate. For OKF-1.4.5, check the exact recipients' artifacts on clean Windows and Ubuntu, including package contents, shortcuts, uninstall, rollback, CLI and stdio graph read. Verify runtime reuse offline and download on a connected machine without WebView2. Retain checksums and record the build source; signing and release publication remain separate.

## Full Graph scalability

[Full Graph scalability plan](large-graph-10x-plan.md) defines the 10x Desktop capacity gate, staged implementation, and packaged benchmark matrix. See the [Windows phase-one receipt](large-graph-spike.md). [OKF-G2.1](large-graph-index.md) implements exact storage and generation-bound read APIs. The [local G2.2/G3.1 build](large-graph-desktop.md) routes oversized live bundles to bounded viewport tiles. The Group map prototype is the first navigation-first view; the circular Windows preview covers the MATLAB workflow and preserves Game Dev as the visual reference. Keep more advanced relationship-driven positioning as a separate experiment for dense graphs. Next: complete packaged performance/upgrade acceptance, including the original failing bundle, and wire the tiled query contract to CLI/MCP in OKF-G3.2.

## Multi-bundle library scalability
[OKF-L1](library-scale-plan.md) removes the eight-root limitation and builds a lightweight indexed Desktop library. Measure the existing SQLite architecture before considering a new database.
