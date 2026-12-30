---
id: defects
title: Typeberry correctness and protocol invariants
enabled: true
severity: blocking
scope: diff
paths:
  - "**"
exclude: []
requires_issues: false
---

Typeberry-specific defect checks (in addition to built-in `defects`):

- Bounds on custom views/bitfields: check both `< 0` and upper bounds on `BitVec`, `ArrayView`, and typed array wrappers, and validate untrusted `base64` or unbounded codec inputs.
- Checked integer math: watch for overflow/underflow on `U8`/`U16`/`U32`/`U64` and `bigint` arithmetic; use existing checked helpers such as `sumU64` instead of raw sums.
- Worker/channel lifecycle: when opening DB roots, partitions, `MessagePort` pairs, or child processes sequentially, close already-acquired handles if a later step throws; prefer `close` over `exit` when draining child `stdout`/`stderr`.
- Gray Paper version sweeps: when removing or bumping GP compatibility versions, grep the checkout for remaining `Compatibility.isGreaterOrEqual(...)`, `Compatibility.is(...)`, or `Compatibility.isSuite(...)` branches.

Skip mechanical errors already caught by `tsc`, `rollup-plugin-dts`, `check:cycles`, `biome`, `eslint`, or failing tests unless they mask a silent runtime bug.
