---
id: test-quality
title: Typeberry test helpers and dual-backend coverage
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

Typeberry-specific test checks (in addition to built-in `test-quality`):

- Prefer real typed helpers and in-memory doubles (such as `InMemoryState`) over fragile mocks or `as never`/`as any` casts, and read protocol constants from `chainSpec` instead of hardcoding them.
- Check for missing dual-backend (`BuiltIn` + `Ananas`) coverage on PVM/execution changes, invalid-input (`base64`, bounds) cases, and threaded/e2e tests for cross-worker configuration wiring.
- Reuse one shared parent temp directory with `try/finally` cleanup instead of creating multiple independent temp DB directories per test.
