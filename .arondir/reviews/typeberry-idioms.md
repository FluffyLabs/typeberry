---
id: typeberry-idioms
title: Typeberry idioms and allocations
enabled: true
severity: advisory
scope: diff
pass: conventions
paths:
  - "**/*.ts"
exclude: []
requires_issues: false
---

Check conformance with Typeberry CODESTYLE conventions and engineering idioms.

Look for:

- Unnecessary allocations and copies: `Array.from`, `{key, value}` wrappers instead of direct iterators/tuples, `slice` instead of `subarray`, hex string equality instead of `.isEqualTo`.
- Raw `number`/`string` where opaque domain types (`U8`/`U16`/`U32`/`U64`, `Epoch`, `ServiceId`) belong.
- Forbidden `as` casts, missing `readonly` on immutable fields or array properties (`readonly T[]`), or exceptions used where `Result` fits.
- Private constructors with `static` builders; plain data separate from functions.
- Loop-bound and parameter-order consistency with neighboring functions.
- Leftover `console.log` debug lines.
- Remaining repo call sites missed when removing a GP compatibility version (`Compatibility.isGreaterOrEqual(...)`, `Compatibility.is(...)`, `Compatibility.isSuite(...)`).

Skip clean code without clear convention violations; do not emit micro-nitpicks.
Keep comments to 1-3 direct sentences.
Include a short GitHub suggestion block when a 1-5 line replacement is safe.
