---
id: spec-traceability
title: Specification traceability and version tags
enabled: true
severity: advisory
scope: diff
pass: conventions
paths:
  - "packages/jam/**/*.ts"
  - "packages/core/**/*.ts"
  - "packages/workers/**/*.ts"
exclude:
  - "**/*.test.ts"
  - "**/test/**/*.ts"
  - "benchmarks/**/*.ts"
requires_issues: false
---

Verify Gray Paper specification references, version tags, and data-structure documentation.

Check for:

- Protocol logic, host calls, and externalities missing Gray Paper section/equation comments or `graypaper.fluffylabs.dev` links matching the updated Gray Paper version.
- Existing Gray Paper formula, encoding (`E(...)`), or version doc comments that no longer match the edited code.
- Compatibility paths or legacy methods kept for future removal missing explicit version tags (e.g. `Pre-0.8.0`, `pre072`).
- New reusable `packages/core/` data structures or views missing a brief purpose and invariant doc comment.

Skip trivial glue code, thin wrappers, and minor wording preferences; do not invent spec-link nitpicks on non-protocol code.
Keep comments to 1-2 direct sentences.
