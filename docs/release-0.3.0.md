# OKFarium v0.3.0 release evidence

Published as stable latest 2026-12-27 19:48:43 UTC. [Release](https://github.com/echozulucode/okfarium/releases/tag/v0.3.0), release ID 499940840. Annotated tag peels to exact release candidate `17e45dd2cbcbd1bf6a0115e10e1dc48b14cd2bd6`, main at publication. User-facing [release notes](releases/0.3.0.md).

## Qualification

- Fresh local locked native build, 22 Rust native tests, 3 integration tests, 23 Desktop tests, 39 Node CLI/MCP tests and both formatting checks passed. The signature-only test was intentionally omitted during ordinary Desktop testing, then passed independently against the exact signed artifact.
- Synthetic offline Chromium reader evidence and 860-card hierarchical/paged Library passed. Exact signed Windows extracted native WebView2 hierarchy, grouped search, reader source/evidence and refresh checks passed, including unchanged registry, same-timestamp forced refresh, unavailable-root retry and no-index incomplete capture preservation.
- npm audit returned zero vulnerabilities. Both cached Cargo audits returned no known vulnerabilities and the two existing unmaintained warnings (chrono, unsafe-libyaml).
- [Exact candidate CodeQL](https://github.com/echozulucode/okfarium/actions/runs/52160272591) succeeded for Actions, Rust and JS/TS.
- [Hosted signed Windows build and upgrade](https://github.com/echozulucode/okfarium/actions/runs/52160272356) tested, built and signed the exact commit. Actual silent Setup installed the published v0.2.0, refused replacement with connected MCP host (binary digests and registry unchanged; client survived), then upgraded with the host closed. Exact version/hash for installed binaries, CLI/MCP graph read, eight-root registry including unavailable root and uninstall preserving source and registry passed.
- Independently verified signed Windows installer against embedded key, the signature's signed application version, and latest.json. Pinned Tauri updater mock runtime using original 0.2.0 configuration checked/downloaded/verified the exact package over loopback; tampering, spoofed version, equal version and prerelease rejected.
- Isolated Ubuntu 24.04 Podman exact source build produced the v0.3.0 DEB. All five automated installer checks passed (Gherkin mapping, both package checksums, extracted Windows Desktop/CLI/MCP including 6,000-concept Full Graph, Group map, new Library/Reader/refresh flows and prior payload persistence; offline Ubuntu actual v0.2.0 to v0.3.0 DEB upgrade, Desktop launch, CLI/MCP, uninstall and unchanged fixture/registry).
- verify-release exited 2 for precisely the same three pre-existing manual clean-VM receipts as v0.2.0: WIN-02 (standard-user setup offline with WebView2 present), WIN-03 (setup online with WebView2 absent), WIN-04 (interactive prior-version install, actual folder picker, upgrade, reopen, uninstall). None were claimed passed. Published with all automated gates green on explicit owner release approval, following the prior release qualification decision.
- Draft release size and SHA-256 of each asset matched the qualified files. After publication all six assets and the latest.json production endpoint were downloaded anonymously and matched the exact tested bytes. Original v0.2.0 configuration and the pinned Tauri library in a mock runtime checked the actual production feed and downloaded/verified exact signed v0.3.0. This is not an interactive install or restart. No changes were made to the owner's installed profile or source bundles.

## Exact published assets

| Asset | Bytes | SHA-256 |
| --- | ---: | --- |
| OKFarium_0.3.0_x64-online-setup.exe | 7886110 | 28c84809d368ecc5f0701d2bdbf22b7f78d7a2320faef9dc4469b4640da52b0e |
| OKFarium_0.3.0_x64-online-setup.exe.sha256 | 102 | 399fedbf90ab9dda3d02f78a4a5da42caa5ed696682a1414dedce3f104addaca |
| OKFarium_0.3.0_x64-online-setup.exe.sig | 448 | 1adc5d192f1be676998f558649cc0e2d802a16689e4fda78020e0783f253d1cb |
| latest.json | 670 | 92c951033c8e68c84104c300aa0f9bc4f42ce598f648c07b019d50eedfe3fc0c |
| OKFarium_0.3.0_amd64.deb | 10984672 | d552afc706c0f2d064329ece6468893756a3a39ba229249ea7f8b5d5e7a3652d |
| OKFarium_0.3.0_amd64.deb.sha256 | 91 | 51fb31ee568be66861dbab1a1ccee542a3fac0168261f10203d1eece2f13bceb |

Windows setup is online/download-on-demand only; the Tauri signature authenticates updater payload and version, not Windows Authenticode. Linux remains package-managed.

## Open acceptance

WIN-02/03/04 manual receipts remain uncollected. OKF-I017: real installed-app About & Setup update from v0.2.0 to v0.3.0 with explicit user confirmation, restart and saved bundle/CLI/MCP checks. The hosted actual silent Setup and updater library download/verification do not fulfill interactive acceptance. Keep original installer available. Explicitly review saved-library assistant sharing permissions for mixed-trust roots. Local 50,045-concept measurements in the Library/Reader work package apply to the earlier preview fixture, not an exhaustive traversal or peak-memory/full-scale measurement of this exact package.
