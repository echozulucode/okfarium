# OKFarium 0.1.6

[Public release notes for 0.1.6](releases/0.1.6.md).

## Windows candidate evidence

- Rust core and Desktop tests and the 22 Node tests passed. The small Windows installer payload passed Desktop and CLI/MCP smoke, including an offline graph-body read and optional Group map.
- The exact extracted app passed both previous cutoffs, the dense 6,000-concept workflow, and the read-only MATLAB/Game Dev comparison. The packaged CLI independently verified all 60,000 distinct concept edges and 65,000 source occurrences. One run took 20.1 s on a freshly generated fixture and 35.6 ms to reopen; this is not a latency percentile.
- The extracted 0.1.5 and 0.1.6 Desktop binaries both reopened an isolated saved bundle, leaving the registry and source file unchanged. This checks settings compatibility only. The optional native-menu automation stopped when the test lost window focus; the real Setup and folder picker still require the clean Windows VM checks.

## Installer gate result

Both Windows installer checksums and extracted payloads passed. The Ubuntu 24.04 DEB checksum passed, then dpkg upgraded the 0.1.5 package, launched 0.1.6 Desktop, exercised CLI and MCP graph retrieval, and uninstalled without changing the test registry or bundle files. The Ubuntu check ran without networking in a disposable container. It did not exercise the GUI folder picker or large-graph interaction.

The separate local Podman image localhost/okfarium-cli:0.1.6 printed 0.1.6 and passed the offline non-root smoke, including two MCP sessions reusing the same index and an actual graph body read. No image was pushed.

The report is at dist/release-qa/report-0.1.6.json (ignored build output). The installer gate remains blocked on the four clean Windows Setup receipts.

## Candidate checklist

Target artifacts: Windows x64 small and offline NSIS setups, Ubuntu 24.04 amd64 DEB (and separate local headless image). Build checksums alongside installers. Start with the small Windows setup when WebView2 is already installed; pick the full offline setup when there is no runtime and no internet. See [installer guide](desktop-installers.md).

1. Run the Rust, Node and Desktop suites. Use synthetic fixtures to check both old graph limits, dense graph navigation and source evidence, and Group map paging. A 6,000-concept / 60,000-edge / 65,000-occurrence fixture is a tested workload, not a universal size guarantee.
2. Run the [installer gate](release-verification.md) against this version's checksums: both Windows payloads, Ubuntu install/0.1.5 upgrade/uninstall, and the four clean Windows Setup receipts. In particular, re-open a bundle added with the 0.1.5 folder picker after upgrading without adding it again.
3. Collect packaged pan/zoom and memory evidence under a controlled workload. Qualify named MCP clients by actually calling a tool and retrieving the graph body, not merely seeing the server listed.
4. Confirm license notices, runtime inclusion, which Windows variants to distribute, and whether to sign. Review source and asset contents before creating the release tag. Publish to GitHub/itch.io only after approval; keep the 0.1.5 artifacts available as fallback.

The clean headless build reported a registry yank warning for the locked Serde 1.0.229 family, but the pinned dependencies were still downloadable. [Serde 1.0.230](https://github.com/serde-rs/serde/releases/tag/v1.0.230) updates the declared minimum Rust version to match its derive crate. Decide whether to refresh both lockfiles to the replacement before tagging. If changed, rebuild and retest; these checksums belong only to the original candidate.

Candidate artifacts are unsigned. Test reports and machine-specific fixture data do not belong in Git or the public installer.
