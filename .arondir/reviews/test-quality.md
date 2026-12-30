---
id: test-quality
title: Typeberry test helpers and protocol coverage
enabled: true
severity: advisory
scope: diff
pass: design
paths:
  - "**/*.test.ts"
  - "**/test/**/*.ts"
  - "packages/jam/pvm/**/*.ts"
  - "packages/jam/in-core/**/*.ts"
  - "packages/jam/transition/**/*.ts"
  - "packages/jam/node/**/*.ts"
  - "bin/jam/**/*.ts"
  - "bin/test-runner/**/*.ts"
exclude: []
requires_issues: false
---

Typeberry-specific test checks (in addition to built-in `test-quality`):

- Prefer real typed helpers and in-memory doubles (such as `InMemoryState`) over fragile mocks or `as never`/`as any` casts, and read protocol constants from `chainSpec` instead of hardcoding them.
- Check for missing PVM/host-call edge-case coverage (guest memory bounds, pooled WASM cleanup), invalid-input (`base64`, bounds) cases, and e2e tests for node configuration/lifecycle wiring.
- Reuse one shared parent temp directory with `try/finally` cleanup instead of creating multiple independent temp DB directories per test.
