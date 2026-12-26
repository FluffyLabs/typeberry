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
requires_issues: false
---

Review exported surface and module boundaries.

Check for:

- Internal classes, state dicts, or helper types exported instead of adding an interface method.
- Low-level transport details (such as peer IDs or raw quic IDs) leaking above their layer instead of using a globally unique domain identifier.
- Redundant re-exports or messages in the wrong worker protocol.
- Over-fragmented state maps or loops that belong in a dedicated cohesive class or module with unit tests (e.g. `ticket-pool`-style extraction).
- Ambiguous boundary or constructor parameter designs (e.g. `(start, length)` vs `(start, end)` or missing a clear `fromTo` helper).
- Two-way request/response worker protocols where one-way ownership announcements are simpler.

Anchor each finding to the diff line where the boundary is introduced.
Cite the alternative signature or interface briefly.
