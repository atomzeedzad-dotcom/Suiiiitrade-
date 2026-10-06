# Portfolio App Knowledge Router

Last verified: 2026-09-27

Use this directory to load only the context needed for the current task.

## Source priority

1. Current user request
2. AGENTS.md
3. Current source code and configuration
4. This knowledge base
5. Historical notes and design backups

The root ai-context.md is obsolete. Do not use its data-source or architecture rules.

## Fast start

1. Read AGENTS.md.
2. Run node scripts/collab.js status and inbox for your agent name.
3. Read CAVEMAN_RULES.md.
4. Use the table below and read at most two task modules.
5. Search code with rg before opening large files.

## Task router

| Task | Read |
|---|---|
| Project layout, backend flow | [ARCHITECTURE.md](ARCHITECTURE.md) |
| Routes, request contracts | [API.md](API.md) plus the relevant route source |
| Quotes, statements, news | [DATA_SOURCES.md](DATA_SOURCES.md) |
| Valuation accuracy | [VALUATION.md](VALUATION.md) plus [DATA_SOURCES.md](DATA_SOURCES.md) |
| LINE, Messenger, alerts | [NOTIFICATIONS.md](NOTIFICATIONS.md) plus [AUTH_DATABASE.md](AUTH_DATABASE.md) |
| Login, user data, Supabase | [AUTH_DATABASE.md](AUTH_DATABASE.md) |
| Dashboard or login UI | [FRONTEND.md](FRONTEND.md) |
| Vercel, environment, release | [DEPLOYMENT.md](DEPLOYMENT.md) |
| Verification or debugging | [TESTING.md](TESTING.md) plus the relevant domain module |
| Known traps | [KNOWN_ISSUES.md](KNOWN_ISSUES.md) |
| Prompt for Claude Code | [CLAUDE_PROMPT.md](CLAUDE_PROMPT.md) |

## Rules that always apply

- UI text is Thai. Code and comments are English.
- Every displayed number must be sourced or derived from sourced data.
- Missing data stays missing. Never invent, pad, or convert it to zero.
- Secrets stay in environment variables. Never print values.
- Do not deploy unless the user explicitly asked in the current session.
- Keep answers and tool output short by default.
