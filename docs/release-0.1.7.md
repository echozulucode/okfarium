# OKFarium 0.1.7 candidate

[User-facing release notes](releases/0.1.7.md).

Source baseline: 43ff313, after v0.1.6. Version declarations for the native CLI/MCP and Tauri desktop are synchronized; local path dependency lockfile entries follow the native version. The private JavaScript comparison package has its own historical RC version.

## Release gate

1. Run the current Rust, Node, Desktop and exact-package regression tests following the dependency updates.
2. Rebuild Windows x64 small/offline NSIS and Ubuntu amd64 DEB from this revision; verify checksums and exact version.
3. Run the [installer verification gate](release-verification.md), preserving the 0.1.6 DEB as upgrade baseline. Report unavailable clean Windows VM receipts as blocked, not passed.
4. Prepare a draft with checksums and release notes only after the automated package checks; do not claim full stable qualification without the remaining lifecycle and client checks. Keep v0.1.6 as fallback.
5. Signing and automatic update support are separate from this maintenance release.

## Candidate evidence (2026-12-22)

- Native Rust suite (16 unit tests and 3 integration tests), 23 Node tests (including exact emitted CSP hash), and 8 Desktop Rust tests passed.
- Both exact Windows installer payloads passed Desktop and CLI/MCP smoke. The small installer also passed the 6,000-concept Full Graph and Group map checks. The first run read About & Setup before its asynchronous response arrived; the test now waits for the completed response or explicit setup error before verifying the same exact values. No shipped code or installer bytes changed in that correction.
- Ubuntu 24.04 amd64 DEB passed the offline 0.1.6 upgrade, Desktop launch, CLI/MCP graph retrieval, and uninstall with the test registry and bundle unchanged.
- All three SHA-256 sidecars matched their exact artifacts in dist/installers:

| Artifact | Bytes | SHA-256 |
| --- | ---: | --- |
| OKFarium_0.1.7_x64-online-setup.exe | 6511854 | e329323f4461605ff7ca46785bf53407c1c63c4b9863fdd30738248e660f691a |
| OKFarium_0.1.7_x64-setup.exe | 305588457 | 6cea907499d9ffe139f25984fd8a5cf5d0398e9816e7a8528078133acb91862b |
| OKFarium_0.1.7_amd64.deb | 10475676 | 14770af133f0caae0c477f6c776fa3162987cfd39a352a997e33bc57a6edfd31 |

The ignored report is dist/release-qa/report-0.1.7.json. Seven automated checks passed, four clean Windows VM receipts remain blocked (exit 2, not a full gate pass). The actual in-place Windows upgrade must verify a bundle added via the real picker in 0.1.6 reappears in 0.1.7 before any re-add, plus the known page and graph export. Named-client qualification remains separate. Candidate is ready for draft staging, not unqualified stable publication. No Git tag or release was created.
