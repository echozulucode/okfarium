# OKFarium 0.1.6

[Public release notes for 0.1.6](releases/0.1.6.md).

## Windows candidate evidence

- Rust core and Desktop tests and the 22 Node tests passed. The small Windows installer payload passed Desktop and CLI/MCP smoke, including an offline graph-body read and optional Group map.
- The exact extracted app passed both previous cutoffs, the dense 6,000-concept workflow, and the read-only MATLAB/Game Dev comparison. The packaged CLI independently verified all 60,000 distinct concept edges and 65,000 source occurrences. One run took 20.1 s on a freshly generated fixture and 35.6 ms to reopen; this is not a latency percentile.
- The extracted 0.1.5 and 0.1.6 Desktop binaries both reopened an isolated saved bundle, leaving the registry and source file unchanged. This checks settings compatibility only. The optional native-menu automation stopped when the test lost window focus; the real Setup and folder picker still require the clean Windows VM checks.

## Candidate checklist

Target artifacts: Windows x64 small and offline NSIS setups, Ubuntu 24.04 amd64 DEB (and separate local headless image). Build checksums alongside installers. Start with the small Windows setup when WebView2 is already installed; pick the full offline setup when there is no runtime and no internet. See [installer guide](desktop-installers.md).

1. Run the Rust, Node and Desktop suites. Use synthetic fixtures to check both old graph limits, dense graph navigation and source evidence, and Group map paging. A 6,000-concept / 60,000-edge / 65,000-occurrence fixture is a tested workload, not a universal size guarantee.
2. Run the [installer gate](release-verification.md) against this version's checksums: both Windows payloads, Ubuntu install/0.1.5 upgrade/uninstall, and the four clean Windows Setup receipts. In particular, re-open a bundle added with the 0.1.5 folder picker after upgrading without adding it again.
3. Collect packaged pan/zoom and memory evidence under a controlled workload. Qualify named MCP clients by actually calling a tool and retrieving the graph body, not merely seeing the server listed.
4. Confirm license notices, runtime inclusion, which Windows variants to distribute, and whether to sign. Review source and asset contents before creating the release tag. Publish to GitHub/itch.io only after approval; keep the 0.1.5 artifacts available as fallback.

Candidate artifacts are unsigned. Test reports and machine-specific fixture data do not belong in Git or the public installer.
