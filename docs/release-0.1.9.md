# OKFarium 0.1.9 release evidence

## Candidate and scope

Tag v0.1.9, source commit `8d3a6b5045a558ffa399b1c85c989d40a6348e6d`. First Windows signed-update bootstrap: users of 0.1.8 or older install it manually once. Later Windows updates are user-initiated, version-bound and signed. Linux remains package-managed. The updater signature is not Windows Authenticode.

## Tested assets

| File | SHA-256 |
| --- | --- |
| OKFarium_0.1.9_x64-online-setup.exe | 70e66fd46a411712224ce5b3efdb1c2c96f75deae952da2a3a6f384da4d64ba3 |
| OKFarium_0.1.9_x64-setup.exe | 5fa4bd2ea580892a9c94744b15fc106a2a083ae71b1145fa9f3eb44f68b595e8 |
| OKFarium_0.1.9_amd64.deb | 9700a5b17e261ea01f6b480bb3582cf4856bd7b59b45aa90fa559cf03f87d9ab |

The signed online installer and latest.json were produced by [the exact Windows CI run](https://github.com/echozulucode/okfarium/actions/runs/51360167745), using Tauri CLI 2.12.5. No signing key or passphrase is distributed. The offline and Ubuntu installers have SHA-256 sidecars; the online installer also has the Tauri .sig.

## Passing automated checks

- 17 native Rust unit, 3 integration, 10 Desktop Rust and 28 Node tests; formatting. The exact signature test ran separately and passed.
- [CodeQL](https://github.com/echozulucode/okfarium/actions/runs/51360168505) successful for the candidate.
- Real Windows Setup on disposable GitHub-hosted runner: v0.1.8 to v0.1.9 with an active MCP host refused the upgrade before replacing either binary, preserved the registry and left the host alive. Closing the host normally and retrying succeeded. Exact installed binaries matched the extracted payloads; CLI/MCP and uninstall passed; source files and seeded registry unchanged.
- The pinned Tauri updater library, configured with the candidate public key in a disposable test-only loopback feed, checked and downloaded the exact signed online installer, validated its bytes and signed version, and rejected tampered payloads, a spoofed announced version, equal version and prerelease. No production feed or policy was altered. This is not an interactive installed-app update.
- All seven automated exact-package checks in `dist/release-qa/report-0.1.9.json` passed: Gherkin mapping, Windows online/offline SHA and extracted Desktop/CLI/MCP, dense 6,000-concept Full Graph and Group map, previous-patch payload compatibility; Ubuntu SHA, offline DEB previous-version upgrade, launch, CLI/MCP and uninstall with seeded data unchanged.
- Additional exact extracted v0.1.6 to v0.1.9 test passed: eight saved roots, unavailable root, nine-root restart and cross-bundle title relevance, old version refusal without registry rewrite, eight-root recovery and nine-root re-upgrade, source files unchanged. This does not establish a real v0.1.6 Setup or picker receipt.

## Remaining user acceptance

The four clean-VM operator receipts were not supplied; the complete installer gate therefore exits 2 (blocked manual receipts, zero automated failures). Standard-user interactive picker, fresh WebView2 provisioning, and a real user-confirmed in-app update to a later signed build including relaunch remain separate. The first official release with the updater is a manually installed bootstrap; the first real public in-app advancement can only occur when a newer signed release exists. Do not claim that an actual interactive update was exercised. No change was made to the owner's installed application or bundle directories.

See [signed updater plan](signed-updates-plan.md), [release verification](release-verification.md) and [release notes](releases/0.1.9.md).

## Published distribution

Published as [v0.1.9](https://github.com/echozulucode/okfarium/releases/tag/v0.1.9) on 2026-12-23 at 15:06:58 UTC. All eight remote asset sizes and GitHub SHA-256 digests matched the local tested files. Anonymous `/releases/latest/download/latest.json` matched the tested manifest (SHA-256 b5cbc6437dc3b631af4949f3828930301737c20977f92c1527d748e66154ad4f); the anonymously downloaded linked signed online installer matched the tested SHA above. Tag was not changed.
