---
id: api-encapsulation
title: API encapsulation and boundaries
enabled: true
severity: advisory
scope: diff
pass: design
paths:
  - "**/*.ts"
exclude:
  - "**/*.test.ts"
  - "**/test/**/*.ts"
requires_issues: false
---

Review exported public surface and cross-package module boundaries.

Check for:

- Internal classes, mutable state dicts, or implementation details exported across packages instead of adding an interface method.
- Inverted package dependency direction (e.g. a low-level interpreter or core utility package depending on higher-level host-calls or logger packages).
- Low-level transport details (such as peer IDs or raw quic IDs) leaking above their layer instead of using a globally unique domain identifier.
- Redundant re-exports or messages in the wrong worker protocol.
- Over-fragmented state maps or loops in one entrypoint that belong in a dedicated cohesive class or module with unit tests (e.g. `ticket-pool`-style extraction).

Skip minor package-private helper signatures or internal parameter preferences that do not leak across module boundaries.
Anchor each finding to the diff line where the boundary is introduced and cite the cleaner signature or interface briefly.
