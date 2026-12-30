---
id: typeberry-idioms
title: Typeberry idioms, allocations, and browser compatibility
enabled: true
severity: advisory
scope: diff
pass: conventions
paths:
  - "**/*.ts"
exclude:
  - "**/*.test.ts"
  - "**/test/**/*.ts"
  - "benchmarks/**/*.ts"
requires_issues: false
---

Check conformance with Typeberry CODESTYLE conventions and engineering idioms on production code (skip test files and benchmarks).

Look for:

- Browser/web compatibility in `packages/core/**/*.ts` and `packages/jam/**/*.ts`: files without a `.node.ts` suffix must remain browser-compatible — flag Node.js-only APIs (`node:fs`, `node:path`, `node:worker_threads`, `Buffer`, `process.*`) added to non-`.node.ts` core or jam modules.
- Hot-path allocations and existing core helpers: prefer `Bytes.fill`, `.isEqualTo`, `SortedArray` binary search, `subarray` over `slice`, and direct iterators/tuples over eager `Array.from` or `{key, value}` wrappers.
- Domain types and error handling: use opaque types (`U8`/`U16`/`U32`/`U64`, `Epoch`, `ServiceId`, `ValidatorIndex`, `TimeSlot`) instead of raw `number`/`string` in public signatures, `readonly` on public data-model/array properties, `Result` instead of exceptions for expected control flow, and avoid unsafe `as any`/`as never`/`as unknown as` casts.
- Typeberry logging and naming conventions: use `trace`/`insane` for high-frequency per-packet logs, keep parsing/validation out of `tryAs*` helpers (use `parse*`), and keep debug/test-only CLI flags in `bin/test-runner/` rather than production `bin/jam/`.
- Leftover `console.log` statements and missed GP compatibility version call sites (`Compatibility.isGreaterOrEqual(...)`, `Compatibility.is(...)`, `Compatibility.isSuite(...)`).

Skip minor private-field `readonly` nits, linter/formatter rules, spelling typos, and clean code without clear convention violations.
Keep comments to 1-2 direct sentences and include a short GitHub suggestion block when a 1-5 line replacement is safe.
