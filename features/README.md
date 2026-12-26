# OKFarium acceptance catalog

The Gherkin describes externally visible behavior. It does not drive the existing tests. The `@planned` feature is a proposed contract for gaps identified in the [release parity audit](../docs/release-parity-audit.md), not behavior promised by the current candidate. Other scenarios describe the intended current product; an evidence pointer does not mean every scenario in a file is automated. The @manual @release tags identify clean-VM checks still required for Windows Setup; extracting the payload is not equivalent.

| Capability | Feature | First evidence or automation starting point |
| --- | --- | --- |
| Capture and browse | [Local bundle library](local_bundle_library.feature) | `tests/desktop.mjs`; `tests/desktop-bundle-persistence.mjs` and Desktop Rust registry tests; versioned extracted payload compatibility: `tests/library-upgrade-desktop.mjs`; `tests/library-scale-desktop.mjs --full` for 100 roots and 50,000 concepts |
| Find exact pages | [Find bundle pages](find_bundle_pages.feature) | `tests/native-parity.test.mjs`, `tests/desktop.mjs`; add same-title across roots |
| Read and follow references | [Read concept articles](read_concept_articles.feature) | `tests/desktop.mjs`; add unavailable reference, source and scroll restore cases |
| Explore and import | [Explore bundle relationships](explore_bundle_relationships.feature) | `tests/desktop.mjs`, frozen graph parity; saved import and graph controls are exercised after the picker boundary |
| Build and read the exact graph index | [Exact graph index](exact_graph_index.feature) | Rust storage tests; local CLI and independent dense fixture verification with scripts/check-exact-graph.mjs |
| Explore large graphs | [Large graph scale](large_graph_scale.feature) | Rust geometry tests and native WebView checks; the installer gate runs tests/tiled-desktop.mjs and tests/group-map-desktop.mjs against the extracted small setup payload |
| Verify capture scope | [Verify capture scope](verify_capture_scope.feature) | Native CLI/MCP contract tests; Desktop uses the shared capture receipt |
| Validate structure and evidence | [Review bundle quality](review_bundle_quality.feature) | `native/tests/core_contract.rs`, frozen parity and public test fixtures |
| Script local reports and exports | [Automate bundle workflows](automate_bundle_workflows.feature) | `tests/native-parity.test.mjs`; add operational status and offline export navigation |
| Use local MCP | [Access bundles from an assistant](access_bundles_from_an_assistant.feature) | `tests/native-mcp-contract.test.mjs`, `tests/native-parity.test.mjs`, `tests/native-index.test.mjs`; named client smoke remains open |
| Know how current an answer is | [Work with saved knowledge](work_with_saved_knowledge.feature) | `tests/native-index.test.mjs` and the Rust storage tests; add the missing-folder and index-location cases |
| Limit access | [Protect local bundle scope](protect_local_bundle_scope.feature) | Core tests and native MCP tests; keep platform-specific filesystem cases separate |
| Install Windows and Ubuntu packages | [Install Desktop and local tools](install_desktop_and_local_tools.feature) | scripts/test-installed-cli.mjs; the Ubuntu DEB lifecycle was checked in a disposable runtime; Windows Setup requires a clean VM and four scenario-specific receipts; see the [installer gate](../docs/release-verification.md) |
| Run the Windows ZIP | [Run the portable candidate](run_the_portable_candidate.feature) | `tests/desktop.mjs`, package scripts and prior unpacked smoke; clean VM remains open |
| Restore high-value portable workflows | [Portable review and discovery](portable_review_and_discovery.feature) | Proposed; implement and automate each behavior before removing `@planned` |

A scenario tagged `@planned` with an issue ID, such as `@OKF-I010`, describes the expected behavior for an open issue in [issues.yaml](../docs/issues.yaml). The current release does not meet it.

Use the fictional Bench Notes bundle or purpose-built synthetic fixtures. Never require a personal knowledge repository or network for these tests. Limits, format versions, fixture counts, CLI status values and protocol field names belong in the harness or fixture data rather than prose. The original two extraction smoke features were consolidated here so scenarios have one maintained home. Surface tags identify the boundary under test; they do not imply step definitions exist.

### OKF-L2 local trial traceability (not yet published)

| Scenarios | Executable local evidence |
|---|---|
| I027, I028, I031: refresh all, startup, complete snapshot retention, alphabetical order | tests/refresh-all-desktop.mjs, Rust refresh/catalog unit tests |
| I029, I030: provenance, claim citations, ordinary notes and unresolved sources | tests/reader-evidence.mjs, tests/reader-evidence-native.mjs |
| I032, I033: grouped browse, complete paged traversal, cancellation and reader return | tests/library-paged-ui.mjs, tests/library-hierarchy-native.mjs, Rust catalog and store tests, tests/library-scale-desktop.mjs |

@local_trial marks implemented behaviors exercised in local preview, not a published release or Cucumber execution.
