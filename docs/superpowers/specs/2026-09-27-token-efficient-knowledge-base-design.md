# Token-Efficient Knowledge Base Design

## Goal

Replace the eight stale files in knowledge-base/ with a current, modular source of truth for Claude and Codex. Optimize for small context, fast file discovery, and short answers.

## Chosen approach

Use a router plus focused modules.

- README.md is the only mandatory first read.
- The router maps task types to one or two modules.
- Modules contain verified rules, file locations, commands, and hard constraints.
- Agents search code with rg when detail is absent. They do not load every module.

This uses fewer tokens than one large handbook and avoids the ambiguity of many overlapping documents.

## Files

| File | Purpose |
|---|---|
| README.md | Router, reading budget, source priority |
| CAVEMAN_RULES.md | Short-answer and minimal-context rules |
| ARCHITECTURE.md | Runtime, directories, ownership, important files |
| DATA_SOURCES.md | Current provider rules, fallbacks, prohibited sources |
| VALUATION.md | Valuation v2 inputs, models, confidence, null policy |
| NOTIFICATIONS.md | Messenger, LINE, commands, cron, delivery |
| AUTH_DATABASE.md | Supabase auth, account isolation, key tables |
| API.md | Current important endpoints and response behavior |
| FRONTEND.md | dashboard.html sections, design tokens, safe edit rules |
| DEPLOYMENT.md | Vercel, environment rules, production verification |
| TESTING.md | Focused checks and full verification commands |
| KNOWN_ISSUES.md | Confirmed limitations and obsolete paths |
| CLAUDE_PROMPT.md | Copy-ready English prompt for Claude Code |

## Source priority

When sources disagree:

1. User instruction in the current task.
2. AGENTS.md.
3. Current code and tests.
4. New Knowledge Base.
5. Old plans and design backups.
6. ai-context.md, which is obsolete.

The Knowledge Base does not duplicate the collaboration protocol from AGENTS.md. It links to it.

## Caveman protocol

Every agent response and work cycle follows:

1. Read AGENTS.md.
2. Read knowledge-base/README.md.
3. Read only modules named by the router.
4. Search with rg before opening large files.
5. Read narrow ranges and relevant functions.
6. Make the smallest targeted edit.
7. Run focused verification, then broader checks only when risk requires it.
8. Final answer uses at most:
   - outcome;
   - changed files;
   - verification;
   - blocker or risk.

Default final answers are short. Detailed explanations are provided only when requested.

## Token budget rules

- Initial context: AGENTS.md, router, and at most two modules.
- Do not read all Knowledge Base files automatically.
- Do not paste full large files, API payloads, logs, or test output.
- Summarize tool output. Keep only errors and decisive evidence.
- Reuse verified facts from the current task.
- Avoid repeating plans, completed work, and unchanged code.
- Prefer focused tests to the entire suite during iteration.

## Accuracy rules

- User-facing text remains Thai; code and comments remain English.
- Every displayed financial number is sourced or derived.
- Missing, zero, and negative values remain distinct.
- No API keys or secret values appear in docs, code, logs, or chat.
- Knowledge Base records behavior; code and tests remain final technical evidence.
- Dates and production status must be explicit.

## Maintenance

Each module contains:

- Last verified date;
- authoritative files;
- current rules;
- known limits.

When behavior changes, update only affected modules. Do not duplicate the same rule across modules; link to the owner module.

## Replacement

Delete these stale files:

- project-overview.md
- folder-structure.md
- development-guide.md
- database-reference.md
- components-reference.md
- coding-patterns.md
- business-rules.md
- api-reference.md

Create the module set above in their place.

## Validation

- Scan for stale statements: mock auth, login.html, Google News, financial statements forbidden from Yahoo, and localStorage as the primary database.
- Scan for secrets and token-like values.
- Confirm every path and endpoint against current code with rg.
- Confirm Markdown links resolve.
- Confirm the Claude prompt instructs Claude to use the router and Caveman protocol.

## Non-goals

- No runtime behavior changes.
- No database migration.
- No deployment.
- No API key rotation.
- No rewrite of AGENTS.md, CLAUDE.md, or application source.
