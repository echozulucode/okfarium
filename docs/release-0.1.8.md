# OKFarium 0.1.8 candidate

[User-facing notes](releases/0.1.8.md). See [OKF-L1](library-scale-plan.md) for implementation and the 100-bundle scale benchmark.

## Qualification
- Synchronized native, desktop and local dependency lockfile versions; the private historical JavaScript comparison baseline remains unchanged.
- Build Windows online and offline Setup plus Ubuntu amd64 DEB, then run exact artifact checks and checksum validation.
- Run native and Desktop regression, concurrent stdio/CLI indexing tests, and dependency audits.
- Independently compare the v0.1.7 and v0.1.8 extracted Windows payloads on synthetic profiles. Restore eight registrations with an unavailable folder; verify a nine-root expanded list, prefix/title ranking across roots, old-reader rejection without modification, and recovery via a saved eight-root snapshot. The registry unit test verifies actual writes; seeded-profile tests are not Setup or picker evidence.
- On a disposable Windows VM, register eight using the real v0.1.7 picker, snapshot the registry and disconnect one fixture root; install v0.1.8 in place, restore the root, add ninth through the GUI, restart and search. Retain both registry versions. Test rollback only on a clone; old v0.1.7 cannot read >8 roots. Report missing clean-VM evidence as blocked.
- Preserve v0.1.7 as fallback. Prepare a draft only after automated checks; leave publication to the owner. Do not modify live workstation settings or install the candidate there.

## Current state

Candidate build and verification in progress. Installer gate and named-client acceptance are distinct from the previously passed optimized development benchmark.

### Local regression and security checkpoint (December 23, 2026 UTC)

- 17 native Rust unit tests, 3 native integration tests, 9 Desktop Rust tests and 23 Node tests passed, including eight concurrent stdio clients sharing one CLI generation. Rust formatting passed. The Node suite passed again after the Hono update.
- The development payload comparison passed eight-root load, unavailable registration preservation, nine-root reopen, exact-title and prefix ranking, v0.1.7 refusal of expanded registry without rewriting, recovery of the eight-root snapshot, and re-upgrade to all nine. Exact packaged payload verification remains separate.
- npm audit found GHSA-fchq-xxfc-3c5m (low; transitive dev dependency Hono); a compatible lockfile update from 4.13.23 to 4.13.28 resolved it and npm audit now reports zero vulnerabilities. RustSec audit of both lockfiles found no vulnerability advisories; two unmaintained dependency warnings (chrono and unsafe-libyaml) remain known migration considerations, not confirmed vulnerabilities.
- Added a manually dispatched GitHub-hosted Windows VM upgrade rehearsal for exact installer pairs. It uses real silent Setup and uninstall, launches installed versions with synthetic default-profile registrations, preserves an unavailable source, verifies the installed native CLI/MCP, and checks old/new payload compatibility. It does not manufacture a standard-user/real-picker/WebView2-absent receipt. No workstation Setup run.

### Windows package verification (December 23, 2026 UTC)

Both rebuilt 0.1.8 Windows installers passed SHA-256 verification and exact extracted Desktop, CLI and stdio MCP smoke. The small Setup passed 6,000-concept Full Graph and Group map, and exact v0.1.7 -> v0.1.8 payload compatibility (including nine-root rejection/recovery and rank checks). No Setup was run on this host.

| Artifact | Bytes | SHA-256 |
| --- | ---: | --- |
| OKFarium_0.1.8_x64-online-setup.exe | 6540166 | aa12c3d9c9807e53222c66ad70ab3f5620bca3f61f0763bc2a32e717634bb16c |
| OKFarium_0.1.8_x64-setup.exe | 305632410 | 4509bbed15f8b85dc4f8e7d521b8971a9ea4b4a20c7ebed1727e7efd1a4fcec3 |

The partial report dist/release-qa/report-0.1.8-windows-first.json has five passes. Ubuntu checksum was missing because the DEB was still compiling; this is not a tested Ubuntu failure. Four actual clean-VM Windows receipts remain blocked. Re-run the complete gate after the DEB is available. No tag or release yet.

### Full exact-package gate (December 23, 2026 UTC)

All seven automated checks passed in dist/release-qa/report-0.1.8.json. Both Windows payload checks and hashes repeated successfully. Ubuntu 24.04 amd64 DEB upgraded from the exact 0.1.7 DEB in a network-disabled disposable container, launched Desktop, verified installed CLI and MCP search/resource retrieval and uninstalled without changing the seeded library or fixture data. Ubuntu artifact: OKFarium_0.1.8_amd64.deb, 10,563,678 bytes, SHA-256 7e8087cd30b15bfd07edf8e4ada09a9e462393cfaa7a8dbc61f1944d76f3b28c.

The command returned 2, because the four standard-user clean Windows VM receipts are still unavailable; no automated check failed. Draft staging is qualified, with hosted Windows actual silent Setup upgrade verification to follow against the exact uploaded candidate. Do not claim the full Windows installer gate or named-client/cold performance qualification. The owner's production installation and saved bundle list were not modified.

### Draft staging and hosted rehearsal (December 23, 2026 UTC)

Candidate commit and annotated tag v0.1.8: 0428244f8a41aea8ffa12bd963fb920f98f71deb. Main and tag pushed. The release remains a draft and all six remote asset names, byte lengths and SHA-256 digests were independently matched to verified local files. No candidate binaries were modified after the checks. GitHub hosted rehearsal [run 51258882644](https://github.com/echozulucode/okfarium/actions/runs/51258882644) completed checkout and npm install but failed fetching the unpublished draft assets with a read-only GitHub token (`release not found`); Setup was not run. [CodeQL run 51258657526](https://github.com/echozulucode/okfarium/actions/runs/51258657526) was in progress at the checkpoint. Do not claim a Windows installer pass. Leave the release unpublished and workflow permissions unchanged pending owner decision about scoped draft-read access or a separate disposable Windows VM. The four manual standard-user, WebView2 and real-picker receipts remain open.

### Hosted rehearsal authorization

The owner approved granting contents write to the manual Windows verification job solely to retrieve the unpublished draft. It is job-scoped, not a repository-wide setting, checkout does not persist credentials, and GH_TOKEN is supplied explicitly only during artifact retrieval. No personal PAT, publication action, tag rewrite, or asset modification. The pinned official checkout/setup-node actions are updated to v6 to avoid the Node 20 deprecation. Candidate CodeQL run 51258657526 completed successfully. Re-run the installer qualification against the unchanged exact assets.

The approved run 51325241457 downloaded both exact installers and successfully installed v0.1.7, including CLI version. Starting the old Desktop on the hosted runner failed to expose the isolated WebView/CDP endpoint; this occurred before upgrade. Separate the fast silent Setup lifecycle test from graphical verification, which already passed locally on the exact extracted installers. The revised hosted smoke verifies both installed executable digests against independently extracted archives, both installed versions, seeded registry preservation (including unavailable root), CLI/MCP behavior and actual uninstall/source preservation. It does not count as real installed Desktop UI restoration or the four manual clean-VM attestations. Use the full rehearsal when installer, schema or persistence changes merit it; document when the GUI is unverified.

### Hosted exact Windows installer smoke: PASS

[Run 51325647961](https://github.com/echozulucode/okfarium/actions/runs/51325647961) succeeded on a disposable hosted Windows VM. Actual silent NSIS installed 0.1.7 then 0.1.8 using the exact online Setup assets and verified both Desktop/CLI installed versions and SHA-256 digests against their independent archive extractions. The upgrade preserved the default-profile eight-root seeded registry (including an unavailable source), the installed CLI shared-index and stdio MCP graph body passed, and actual uninstall removed the programs while retaining registry and fixture Markdown bytes. The tag still points to 0428244f8a41aea8ffa12bd963fb920f98f71deb; all six draft asset digests remained unchanged. CodeQL for the release commit succeeded. The graphical restored-list/ninth-root checks passed previously against exact extracted payloads, not via installed Desktop on the runner. Real picker, standard-user, WebView2 provisioning and actual graphical restoration manual receipts remain open. Recommendation: use the fast silent installer lifecycle check routinely; reserve full interactive rehearsal for installer/persistence/schema changes. This draft is ready for owner review and publication decision. No production installation or draft publication was performed.
