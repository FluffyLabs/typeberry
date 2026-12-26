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

- Integer overflow/underflow on `U8`/`U16`/`U32`/`U64` or `bigint` math. Search for checked helpers such as `sumU64` before accepting raw sums.
- Bounds checks in slices and views (e.g. `ArrayView`).
- Adversarial input handling and state/cache poisoning invariants.
- Worker config/port wiring and missing integration coverage.
- Accidental edits: commented-out caching, leftover `console.log`.
- Missed call sites when removing GP versions: grep the checkout for remaining `Compatibility.isGreaterOrEqual(...)`, `Compatibility.is(...)`, or `Compatibility.isSuite(...)` calls that name a GP version.

Explain the trigger, impact, and focused fix or regression test.
Keep summaries crisp (1-3 direct sentences).
