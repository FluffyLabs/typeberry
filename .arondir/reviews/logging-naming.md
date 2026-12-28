---
id: logging-naming
title: Logging levels, error diagnostics, and domain naming
enabled: true
severity: advisory
scope: diff
pass: conventions
paths:
  - "**/*.ts"
  - ".github/workflows/*.yml"
exclude:
  - "**/*.test.ts"
  - "**/test/**/*.ts"
  - "benchmarks/**/*.ts"
requires_issues: false
---

Check operational logging, diagnostic error messages, naming clarity, and CLI usability on production code (skip test files and benchmarks).

Look for:

- Log levels: use `trace`/`insane` for per-peer/per-packet network traffic and `info` for meaningful state changes (e.g. item accepted/queued). Flag non-actionable `warn` logs triggered by normal async ordering or user-selected config modes.
- Safe error logging: flag `JSON.stringify(err)` or `JSON.stringify(msg)` in `catch`/error logs (loses `Error` message/stack as `{}` or throws on circular objects) and raw object interpolation yielding `[object Object]`.
- Diagnostic error messages: bounds, index, range, and decode errors should include the actual offending values (e.g. `start`, `end`, `index`, `length`, `kind`).
- Naming & versioned files: prefer specific domain parameter names over generic `id` (e.g. `streamId`, `serviceId`), explicit version names (`pre072`, `pre080`) over vague `legacy`, reserve `tryAs*` for lightweight casts/checks (name parsers `parse*`), and flag versioned workflow/config filenames (e.g. `.github/workflows/*.yml`) that no longer match the updated spec version.
- CLI usability: flag CLIs growing multiple options without help/usage output or missing default documentation.

Do not report spelling typos in comments, identifiers, or strings, and skip clean files without meaningful logging or naming issues.
Keep comments to 1-2 direct sentences and include a short suggestion block when safe.
