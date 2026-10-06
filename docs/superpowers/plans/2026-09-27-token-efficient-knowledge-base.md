# Token-Efficient Knowledge Base Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (- [ ]) syntax for tracking.

**Goal:** Replace stale project documentation with a routed, current Knowledge Base that reduces Claude and Codex context and response tokens.

**Architecture:** A small README acts as the only entry point and routes each task to at most two focused modules. CAVEMAN_RULES controls reading, editing, tool output, and final-answer size. Each module owns one domain and names its authoritative code.

**Tech Stack:** Markdown, ripgrep, Node.js repository, Express 5, Supabase, Vercel.

---

### Task 1: Verify current sources

**Files:**
- Read: AGENTS.md
- Read: server.js
- Read: services/
- Read: routes/
- Read: models/
- Read: supabase/*.sql
- Read: vercel.json
- Read: package.json

- [x] Extract current routes with: rg -n "app\.(get|post|put|patch|delete)\(" server.js routes
- [x] Extract current tables with: rg -n "create table" database.sql supabase -g "*.sql"
- [x] Confirm providers and valuation flow from services/marketNews.js, services/statements.js, services/valuationSnapshot.js, services/valuationEngine.js, and services/valuationData.js.
- [x] Confirm notification flow from services/notifications.js, Messenger and LINE services, and vercel.json cron configuration.

Expected: notes contain only facts supported by current code.

### Task 2: Replace stale files and create router

**Files:**
- Delete: knowledge-base/project-overview.md
- Delete: knowledge-base/folder-structure.md
- Delete: knowledge-base/development-guide.md
- Delete: knowledge-base/database-reference.md
- Delete: knowledge-base/components-reference.md
- Delete: knowledge-base/coding-patterns.md
- Delete: knowledge-base/business-rules.md
- Delete: knowledge-base/api-reference.md
- Create: knowledge-base/README.md
- Create: knowledge-base/CAVEMAN_RULES.md

- [x] Remove the eight user-approved stale files.
- [x] Create README.md with source priority, task router, maximum initial module count, and update rules.
- [x] Create CAVEMAN_RULES.md with compact read, edit, verification, and response rules.
- [x] Keep the default answer contract to outcome, changed files, verification, and one risk or blocker.

Expected: an agent can choose relevant context without reading every module.

### Task 3: Create system modules

**Files:**
- Create: knowledge-base/ARCHITECTURE.md
- Create: knowledge-base/DATA_SOURCES.md
- Create: knowledge-base/AUTH_DATABASE.md
- Create: knowledge-base/API.md
- Create: knowledge-base/FRONTEND.md

- [x] Document the current Express, static frontend, Supabase, and Vercel architecture.
- [x] Document CNBC/Yahoo quote and news rules, Yahoo statements, FRED rates, FMP estimates, and key pools.
- [x] Document auth middleware, account isolation, portfolio routes, notification tables, Messenger tables, and LINE tables.
- [x] List important current API endpoints by domain; link server.js as the exhaustive source.
- [x] Document dashboard sections, Thai UI language, design tokens, targeted edits, and legacy wrappers.

Expected: all architecture statements match current code and AGENTS.md.

### Task 4: Create feature and operations modules

**Files:**
- Create: knowledge-base/VALUATION.md
- Create: knowledge-base/NOTIFICATIONS.md
- Create: knowledge-base/DEPLOYMENT.md
- Create: knowledge-base/TESTING.md
- Create: knowledge-base/KNOWN_ISSUES.md

- [x] Document valuation v2 sources, TTM rules, FX and share validation, model eligibility, confidence, and null policy.
- [x] Document notification settings, watchlist, price rules, Messenger linking, LINE OAuth/webhook, commands, and cron.
- [x] Document Vercel deployment, environment-variable naming without values, and production smoke checks.
- [x] Map change types to focused test commands and full-suite verification.
- [x] Record confirmed constraints: US-first valuation, THB discount-rate gap, legacy financial route, large dashboard, mixed line endings, and no initial Git commit.

Expected: feature work can load one domain module plus TESTING or DEPLOYMENT when needed.

### Task 5: Create Claude prompt

**Files:**
- Create: knowledge-base/CLAUDE_PROMPT.md

- [x] Write one copy-ready English prompt.
- [x] Require AGENTS.md and README.md first.
- [x] Require at most two routed modules initially.
- [x] Require rg before broad reads, minimal patches, focused checks, and short Thai final answers.
- [x] Prohibit secret exposure, invented financial values, unrelated changes, and deploy without instruction.

Expected: the prompt works without pasting the rest of the Knowledge Base into Claude.

### Task 6: Validate documentation

**Files:**
- Check: knowledge-base/*.md

- [x] Run stale-rule scan:
  rg -n "mock auth|mock_users|Google News|NEVER.*Yahoo|StockAnalysis.*primary|login\.html|localStorage.*primary" knowledge-base
  Expected: no obsolete claim; mentions only appear as explicit legacy warnings.
- [x] Run placeholder scan:
  rg -n "TBD|TODO|PLACEHOLDER|fill in|implement later" knowledge-base
  Expected: no output.
- [x] Run path and endpoint review with rg against repository files.
- [x] Run secret-pattern scan without printing values:
  rg -l "sk-[A-Za-z0-9]|AIza[A-Za-z0-9_-]|Bearer [A-Za-z0-9._-]{20,}" knowledge-base
  Expected: no output.
- [x] Run node scripts/collab.js check codex.

Expected: documentation is current, routed, compact, and contains no secrets.

### Task 7: Finish

- [x] Review the spec against every created module.
- [x] Release the collaboration claim with verification notes.
- [x] Do not deploy because documentation changes do not affect runtime.
- [x] Do not commit because the repository has no initial commit and first-commit task T1 belongs to Claude.
