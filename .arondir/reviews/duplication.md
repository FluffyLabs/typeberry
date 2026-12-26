---
id: duplication
title: Avoid duplicated logic
enabled: true
severity: advisory
scope: diff
paths:
  - "**"
exclude: []
requires_issues: false
---

Search across sibling packages under `packages/jam/` and `packages/core/` before accepting a new algorithm or helper implementation.

Check for existing utilities and helpers such as:

- `merkleization`, `ticket-pool`, `collections`, `numbers`, `bytes`, and `utils`
- `Bytes.fill`, `sumU64`, `withAuxData`, `SortedArray`
- `chainSpec` constants and `@typeberry/utils` (`name`, `version`)
- Repeated payload/buffer builders across modified files

Only cite symbols and file paths you verified exist in the checkout.
Suggest reuse or extraction into a shared package/helper in 1-3 direct sentences.
