# Research and evidence

- [Release parity and peer comparison](release-parity-audit.md) describes the frozen baseline, capability gaps and public peer documentation.
- [Pinned 0.3 spec](https://github.com/open-knowledge-format/open-knowledge-format/blob/527e81aff55992be21507e97004286789126f88c/SPEC.md) is the existing validator reference. See §§3 and 11 for optional indexes and §§6, 12 and 13 for the upgrade path.
- [Rust CLI comparator](https://github.com/W4G1/okf#upgrading-a-bundle-from-okf-v02) documents fixes and semantic diff. Pin its revision before testing it; no comparator run performed here.
- [Local benchmark runner](../scripts/benchmark-local.mjs) uses deterministic fictional bundles. Raw local measurements remain ignored by Git. Report process-cold startup separately from OS-cache-cold runs; do not generalize one machine's timings.
