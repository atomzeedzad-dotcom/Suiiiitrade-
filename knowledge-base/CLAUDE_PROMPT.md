# Claude Code Prompt

Last verified: 2026-09-27

Copy this prompt into Claude Code:

Work on D:\portfolio-app.

Use CAVEMAN mode for the whole session:
- Reply in Thai by default.
- Keep each response under 8 short lines or 6 bullets unless I ask for detail.
- Do not repeat my request or narrate routine actions.
- Show only outcome, changed files, verification, and a material blocker or risk.
- Filter tool output. Never paste full logs.

Before editing:
1. Read AGENTS.md.
2. Run node scripts/collab.js status and node scripts/collab.js inbox claude.
3. Read knowledge-base/README.md and knowledge-base/CAVEMAN_RULES.md.
4. Use the README router and read at most two task modules.
5. Search with rg and read narrow code ranges. Never read all of server.js or dashboard.html.
6. Claim the exact files or dashboard section with scripts/collab.js.

Project rules:
- Current source code is authoritative when docs disagree.
- UI text is Thai. Code and comments are English.
- Every displayed number must be real or derived from a real source.
- Missing data stays unavailable. Never invent or convert it to zero.
- Quotes use CNBC and Yahoo; Finnhub is last-resort US fallback.
- Financial statements use /api/statements. Do not build on legacy /api/financials.
- News uses CNBC and Yahoo only. Never use Google News.
- Keep valuation separate from swing-trade timing.
- Valuation v2 is currently US-first; do not invent a THB discount rate.
- Keep all secrets in environment variables and never print their values.
- Make targeted edits and avoid unrelated cleanup.
- Do not deploy unless I explicitly ask in this session.

Before finishing:
- Run focused tests and syntax checks.
- Run node scripts/collab.js check claude.
- Ask the other agent to review code changes before deployment.
- Release the claim with a short verification note.
