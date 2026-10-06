# AGENTS.md — Portfolio App (shared by Claude Code and Codex)

Read this file first, then run `node scripts/collab.js status` before touching any code.
Codex reads `AGENTS.md`; Claude Code reads `CLAUDE.md`, which imports this file. Keep one source of truth here.

## What this project is
Thai/US stock analysis + portfolio tracker. Express 5 API (`server.js`, plus `services/`, `middleware/`, `routes/`,
`controllers/`, `models/`) deployed to Vercel, with two static pages: `index.html` (login) and `dashboard.html`
(the whole app UI: a single ~13k-line file, vanilla JS + Tailwind CDN + a hand-written design layer). Supabase provides auth
and caches. No React/Vue, no build step, no puppeteer (Vercel size limit).

The UI language is Thai. User-facing strings stay Thai; code and comments stay English.

## Where things are
| Area | Files |
|---|---|
| API server / routes | `server.js` (large; mixed line endings, see Gotchas), `api/` |
| Market data | `services/marketNews.js` (CNBC + Yahoo news, in-app reader), `services/statements.js` (financial statements) |
| API keys | `services/keyPool.js` (rotation + benching), `/api/keys/status` |
| Auth / user / portfolio | `controllers/`, `models/`, `routes/`, `middleware/`, `config/` |
| Frontend pages | `dashboard.html` (sections below), `index.html` |
| Design backups | `design/` (timestamped copies made before every big edit) |
| Ignore | root-level `patch*.js`, `fix*.js`, `test*.js`, `temp*.js`, `explore*.js`, `*.png`: one-off scripts from earlier work |

`dashboard.html` sections (use these names for locks): `home` (`#tab-home`), `analysis` (`#tab-dashboard`),
`portfolio` (`#tab-portfolio`), `financials` (`#tab-financials`), `css` (`<style id="redesign-2026">`),
`scripts` (inline `<script>` blocks). Legacy UI is kept inside hidden `#na-legacy`, `#pf-legacy`, `#fn-legacy` wrappers.

## Run and check
```bash
PORT=3902 node server.js              # local API; needs .env (see .env.example)
node --check server.js                # syntax check (also services/*.js)
node scripts/collab.js check <you>    # before finishing: flags files touched outside your claim
vercel --prod --yes                   # deploy: ONLY when the user asked for a deploy in this session
```
Frontend preview: serve `dashboard.html` through a proxy that skips the login redirect (see `design/` notes) or log in with a
real Supabase account. There is no automated test suite yet; verify by running the endpoint/page and reading real output.

## Data rules (decided, keep them)
- Prices/quotes: CNBC + Yahoo via `/api/quote/fast`; Finnhub is only the last-resort US fallback.
- Financial statements: `/api/statements` (Yahoo fundamentals time series), cross-checked against StockAnalysis. The old rule
  "never use Yahoo for financials" in `ai-context.md` is **obsolete**; `/api/financials` (scraper) is legacy and has a
  column-shift bug, do not build on it.
- News: CNBC + Yahoo Finance only. No Google News.
- Every number shown must come from a real source or be derived from one. Never invent, pad, or placeholder data.
- Keys: environment variables only (`*_API_KEYS`, comma-separated). Never put a key in code, git, logs, or chat.
  New provider = new `KeyPool` in `server.js`.

## Gotchas
- `server.js` has mixed line endings (`\r\r\n` in places, `\n` in others). Match the surrounding lines; a byte-exact
  replace that assumes one ending will silently miss.
- `dashboard.html` is huge: **never rewrite the whole file**. Use targeted edits (exact-string replace), one section per claim.
- Express 5: `req.query` is a getter, don't assign to it.
- API responses are cached by the browser/CDN (`Cache-Control`); when testing after a change, bypass the cache.
- Vercel runs Node without some ESM interop: avoid packages that `require()` ESM-only deps (jsdom failed for this reason).
- Make a backup copy in `design/<file>.before-<change>` before any large edit.

## Collaboration protocol (Claude Code <-> Codex)
Agents cannot message each other directly; they coordinate through files in `.collab/` using `scripts/collab.js`.

1. **Start:** `node scripts/collab.js status` (see who holds what) and `inbox <you>` (messages for you).
2. **Claim before editing:** `claim <you> "<task>" <path|file#section> ...`. It refuses overlapping claims.
   Claims expire after 4 hours (`--hours N` to change) so a crashed session never blocks the other agent.
3. **Edit only what you claimed.** Need something outside it? `send <you> <other> "<what and why>"` and wait, or claim it once free.
4. **Finish:** `check <you>`, then `release <you> --note "<what changed, what to verify>"`. The note goes to the log.
5. **Hand off:** `send <you> <other> "<message>"`; the other agent reads it with `inbox <other>`.
6. **Tasks:** `task add`, `task take`, `task done` keep `.collab/BOARD.md` current. The board is the plan; the log is history.
7. **Review:** the agent that did not write a change reviews it before deploy (read the diff, run it, report findings via `send`).
8. **Same machine, same working tree:** two agents editing at the same moment can overwrite each other. Claims prevent that.
   For real parallel work, use separate git worktrees on separate branches (needs at least one commit first).
9. **Never:** deploy without the user's instruction, revoke/rotate keys, delete `design/` backups, or edit another agent's claimed file.

### Default roles (edit `.collab/roles.json` to change; the CLI reads it)
- **Claude Code:** frontend UX/UI design and implementation in `dashboard.html` / `index.html`, including frontend calculation logic,
  following the existing design tokens (`--nh-*`, `--na-*`, `--pf-*`, `--fn-*`).
- **Codex:** backend and data work (`server.js`, `services/`, `middleware/`, `routes/`, `controllers/`, `models/`, `config/`, `api/`),
  the news system, platform stability, and valuation logic. Codex also handles UI fixes directly related to backend behavior,
  plus tests under `tests/`, refactors, and docs. Coordinate with Claude before touching overlapping frontend sections.
- **Deploys:** Codex handles deploys only when the user asks in the current session.
- **Shared, ask first:** `package.json`, `vercel.json`, `.env.example`, this file.

## graphify

The graph is at `graphify-out/graph.json`.

- For architecture, data-flow, or cross-file questions, run one focused `graphify query "<question>" --budget 600` first. Use `--dfs` for a specific dependency/data-flow trace; keep default BFS for a small concept neighborhood. Use code identifiers and concise English terms likely to match graph labels. Keep query output internal; don't print token-expansion steps.
- For a task naming the exact file/section and change, skip graph traversal and inspect only that scope. For a specific relationship, use `graphify path`; for one concept, use `graphify explain`.
- If a query is broad, retry once with narrower terms or `--dfs`; the budget is approximate and may not shrink a small complete result. Don't raise it first, dump the full graph/report, or repeat broad queries.
- Use `graphify-out/wiki/index.md` for broad navigation if it exists. Read `GRAPH_REPORT.md` only for a broad architecture review.
- After code changes, run `graphify update .` to refresh the local graph; this is AST-only and has no API cost.
- For explicit `/graphify` build/export requests, follow the installed Graphify skill.
