---
id: test-quality
title: Test quality and assertions
enabled: true
severity: advisory
scope: diff
pass: design
paths:
  - "**/*.test.ts"
  - "**/test/**/*.ts"
  - "benchmarks/**/*.ts"
exclude: []
requires_issues: false
---

Evaluate test reliability, realism, and maintainability.

Look for:

- Fragile mocks or `as never`/`as any` fixture casts when real typed helpers or in-memory doubles (e.g. `InMemoryState`) exist.
- Deleted tests, test files, or assertions that drop coverage or turn tests vacuous (or assertions that enshrine broken placeholder `null`s as the expected contract).
- Hardcoded protocol constants that should come from `chainSpec`, or hardcoded sleeps/timeouts instead of test timeouts or signals.
- Multiple separate temp DB directories or unclosed test handles/ports instead of one shared parent temp dir and `try/finally`.
- Missing dual-backend (`BuiltIn` + `Ananas`), invalid-input (`base64`, bounds), or threaded/e2e coverage for cross-worker configuration wiring.

Cite existing test helpers found in the checkout.
Keep suggestions brief and concrete; do not nitpick test names, spelling, or extra permutations when a focused regression test already pins the behavior.
