---
id: alternatives
title: Alternative approaches
enabled: true
severity: advisory
scope: pr
paths:
  - "**"
exclude: []
requires_issues: false
---

Look for simpler, faster, or cleaner approaches to the changed logic.

Actively inspect callers and sibling files in the checkout before suggesting.
Check for:

- Convoluted nested loops that can be inverted via a lookup `Map` or `Set`.
- Slow fallback paths that are unnecessary when data can be precomputed at startup.
- Linear scans where an existing structure (`SortedArray` + binary search) fits.
- Two-way request/response worker protocols replaceable by one-way state ownership announcements (and removing redundant consumer-side validators).
- Debug- or test-only CLI flags exposed on production node entrypoints (`bin/jam/`) instead of test tooling (`bin/test-runner/`).
- Split sources of truth (passing two overlapping representations of the same payload that can silently diverge).

Anchor line-specific suggestions in `findings` and broader ones in `pr_findings`.
Present concise trade-offs only when the alternative is clearly better; avoid pure stylistic rewrites on clean code.
