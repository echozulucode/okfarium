# OKFarium v0.2.0 release evidence

Published as stable latest at 2026-12-23 22:00:43 UTC. [Release](https://github.com/echozulucode/okfarium/releases/tag/v0.2.0), release ID 495288916. Annotated tag peels to `02b28a789398a034ad592bebbca9f5aebe050d2f` (main at publication). User-facing changes: [release notes](releases/0.2.0.md).

## Qualification

- Windows local: 21 native unit, 3 integration, 12 Desktop Rust and 39 Node tests passed; 1 signature-only test intentionally omitted from the ordinary suite, then run successfully with the hosted signed artifact. Isolated native Desktop/WebView2 walkthrough, formatting and Git diff checks passed.
- npm audit returned zero vulnerabilities. Cached Cargo audit returned no known vulnerabilities and two previously recorded unmaintained warnings (chrono, unsafe-libyaml).
- [CodeQL](https://github.com/echozulucode/okfarium/actions/runs/51441474185) succeeded for Rust, JavaScript/TypeScript and Actions.
- [Signed Windows workflow](https://github.com/echozulucode/okfarium/actions/runs/51444773784) built and signed the exact main commit. The actual hosted silent Setup installed v0.1.9, refused replacement with a connected MCP client (binaries and registry unchanged), then upgraded after client closure; exact installed binary version/hash, CLI/MCP graph read, eight-root registry and uninstall preserving source and registry passed.
- Local independent embedded-key and signed-version verification passed. Pinned Tauri updater mock-runtime loopback test verified the exact package and rejected tampering, spoofed version, equal version and prerelease. Exact signed Windows extracted Desktop/CLI/MCP, dense 6,000-concept Full Graph, Group map and prior-version payload tests passed. Ubuntu 24.04 DEB upgrade, Desktop launch, CLI/MCP, uninstall and unchanged fixture/registry passed in an offline disposable container.
- All five automated package checks passed. Three clean-VM manual scenario receipts (WIN-02, WIN-03, WIN-04) remain uncollected. The signed release was published after the automated qualification and owner approval, not as a claim of a complete manual qualification.
- After publication, every public asset was anonymously downloaded and matched the verified SHA-256, including the production latest.json endpoint. Original v0.1.9 updater configuration with the pinned Tauri library in a mock runtime checked the actual production endpoint and downloaded/verified the signed v0.2.0 installer. No actual interactive installation, restart or upgrade on the owner's profile was performed.

## Exact published assets

| Asset | Bytes | SHA-256 |
| --- | ---: | --- |
| OKFarium_0.2.0_x64-online-setup.exe | 7793906 | 969675402f9cd1d265477ee0943a0784bd549294c99c08eb6d9ca7f7f55e91e3 |
| OKFarium_0.2.0_x64-online-setup.exe.sha256 | 102 | 9b2fdf74a0e7065614a85793a5bb1414648701eaae9c91cec220118a79d1ea4a |
| OKFarium_0.2.0_x64-online-setup.exe.sig | 448 | efbb74bf7d044a94cda98523432944b327483a01b79518dcecc94722329da3bc |
| latest.json | 670 | 057db7894ce6bc6f8dbb95171a5c919e17a1ea987f781a1ed9cc3c801c4c0b40 |
| OKFarium_0.2.0_amd64.deb | 10849456 | 90b684a71a9b6a649e8f88343adc2e6885ef14323a17627013241f0d3c04d507 |
| OKFarium_0.2.0_amd64.deb.sha256 | 91 | e10a9dc87d9feb0f75242a856eb07f6e1b09c107e8de5166b8a14a86800c0778 |

No offline Windows installer is offered for v0.2.0. The online setup reuses WebView2 if installed; Linux remains package-managed. The signature authenticates the updater package, not Windows Authenticode.

## Open acceptance

OKF-I017 remains open: perform About & Setup > Check for updates on an unchanged installed v0.1.9, explicitly confirm, relaunch v0.2.0, verify saved library, article read and CLI/MCP. Do not claim production UI acceptance from a library mock runtime or silent Setup. Keep previous installer available. For mixed private/public libraries, use explicit approved `--bundle` roots, or deliberately review Settings > Assistant access before opting into `--saved`; saved mode includes all new and existing roots by default.
