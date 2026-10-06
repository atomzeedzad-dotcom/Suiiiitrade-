# Known Issues and Traps

Last verified: 2026-09-27

- Root ai-context.md is obsolete and contains incorrect source rules.
- /api/financials has a column-shift bug. Use /api/statements.
- server.js contains mixed line endings. Match the local section.
- dashboard.html is about 13,000 lines. Use targeted replacements only.
- Express 5 req.query cannot be assigned.
- Browser and CDN caching can hide a valid fix.
- Some ESM-only dependencies fail under Vercel CommonJS interop.
- Missing valuation input must stay unavailable. Zero is a real value.
- Valuation v2 is US-first and currently requires USD. THB needs a defensible local discount-rate path before it can be enabled.
- Valuation models must match the company type. Do not force DCF, PEG, or EV/EBITDA.
- LINE Login channel credentials differ from LINE Messaging API credentials.
- LINE callback URL and Messaging API webhook URL are different settings.
- Messenger delivery is constrained by Meta's messaging window.
- Vercel environment changes require a new deployment to affect production.
- The repository has no initial commit yet. Do not depend on worktrees or commit diffs until task T1 is completed.
- No production deployment without an explicit current-session request.
