---
id: logging-naming
title: Logging levels, diagnostics, and naming
enabled: true
severity: advisory
scope: diff
pass: conventions
paths:
  - "**"
exclude: []
requires_issues: false
---

Check operational logging, diagnostic error messages, naming clarity, and CLI usability.

Look for:

- Log levels: use `trace` for per-peer/per-packet network traffic and `info` for meaningful state changes (e.g. item accepted/queued). Flag non-actionable `warn` logs triggered by normal async ordering or user-selected config modes.
- Diagnostic error messages: bounds, index, and range errors should include the actual offending values (e.g. `start`, `end`, `index`, `length`).
- Naming & versioned files: prefer specific domain parameter names over generic `id` (e.g. `streamId`, `serviceId`), explicit version names (`pre072`, `pre080`) over vague `legacy`, reserve `tryAs*` for lightweight casts/checks (name parsers `parse*`), and flag versioned workflow/config filenames (e.g. `.github/workflows/*.yml`) that no longer match the updated spec version.
- CLI usability: flag CLIs growing multiple options without help/usage output.

Skip clean files without meaningful logging or naming issues.
Keep comments to 1-2 direct sentences and include a short suggestion block when safe.
