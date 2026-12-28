---
id: defects
title: Correctness, overflow, and security defects
enabled: true
severity: blocking
scope: diff
paths:
  - "**"
exclude: []
requires_issues: false
---

Trace changed code through callers, tests, and config in the checkout.

Check specifically for:

- Resource lifecycle and cleanup on partial-initialization or error paths: when opening DB roots, partitions, files, `MessagePort` pairs, or child processes sequentially, verify that already-acquired handles are closed if a later step throws or rejects; prefer `close` over `exit` when draining child process `stdout`/`stderr`.
- Lower-bound, negative-index, and malformed-input guards: check both `< 0` and upper bounds on typed arrays and bitvecs (`BitVec`, `ArrayView`), handle startup/init exceptions cleanly instead of returning partially initialized handles, and validate untrusted external inputs (e.g. invalid `base64`, unbounded codecs).
- Unsafe error serialization inside `catch` blocks: flag `JSON.stringify(err)` (yields `{}` for `Error` instances) or `JSON.stringify(obj)` in error logs (throws on circular structures, masking the original failure).
- Integer overflow/underflow on `U8`/`U16`/`U32`/`U64` or `bigint` math. Search for checked helpers such as `sumU64` before accepting raw sums.
- Adversarial input handling, state/cache poisoning invariants, worker config/port wiring, and accidental leftover `console.log` or commented-out logic.
- Missed call sites when removing GP versions: grep the checkout for remaining `Compatibility.isGreaterOrEqual(...)`, `Compatibility.is(...)`, or `Compatibility.isSuite(...)` calls that name a GP version.

Skip mechanical errors caught by `tsc`, `rollup-plugin-dts`, `npm run check:cycles`, Biome/ESLint, failing tests, or spelling typos unless they mask a silent runtime bug.
Explain the trigger, impact, and focused fix or regression test.
Keep summaries crisp (1-3 direct sentences).
