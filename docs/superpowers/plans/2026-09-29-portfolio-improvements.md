# Portfolio and stock-analysis improvements — implementation plan

> **For implementation:** follow the repo collaboration protocol. Claim only the files/sections assigned to the active task; coordinate the frontend sections with Claude before editing. Do not deploy.

**Goal:** Improve held-stock presentation, portfolio allocation/table behavior, NVDA valuation, ticker-search password prompting, and the VOO statements response while preserving existing data integrity and portfolio actions.

**Architecture:** The live UI is the root `dashboard.html`; its named sections are `home`, `analysis`, `portfolio`, `financials`, and `scripts`. The API and valuation/statements logic live in `server.js` and `services/`. Ignore the non-deployed `frontend/` prototype. Use existing row calculations and data providers; make narrowly scoped changes and targeted edits only.

**Tech stack:** Express 5, plain JavaScript, static HTML/CSS/JS, existing Yahoo/SEC data adapters, Node test runner.

**Design:** [2026-09-29-portfolio-improvements-design.md](../specs/2026-09-29-portfolio-improvements-design.md)

## Task 1: Establish current behavior and safe edit claims

**Files:** `dashboard.html` sections `home`, `analysis`, `portfolio`, `financials`, `scripts`; `server.js`; `services/valuationEngine.js`; `services/statements.js`; relevant existing tests.

- [x] Recheck `node scripts/collab.js status` and `inbox codex`; claim the exact files/sections before edits. Coordinate dashboard sections with Claude because the project role assigns frontend UI to Claude.
- [x] Record the current NVDA failure response and valuation inputs from `/api/valuation` and `/api/valuation/v2`, without logging secrets.
- [ ] Reproduce the Chrome save-password prompt and identify the triggering form/input and browser condition. **Blocked:** only the Codex in-app browser is connected; the user’s Chrome password manager is unavailable. The analysis ticker inputs already use `autocomplete="off"` and are outside credential forms, so no speculative changes were made.
- [x] Capture current VOO `/api/statements` response and a supported company control response, bypassing caches.
- [x] Inspect existing portfolio `rows()` fields and logo/error handling so the table uses established values.

**Verification:** Findings identify exact active UI and API paths; no code changed during diagnosis.

## Task 2: Fix and cover valuation behavior for NVDA

**Files:** `services/valuationEngine.js`, `server.js`, `tests/valuationEngine.test.js`, and the active valuation display in `dashboard.html` (`analysis`/`scripts`).

- [x] Add a regression case for SEC/Yahoo quarter-end alignment and TTM continuity; existing valuation tests cover missing periods and unavailable inputs.
- [x] Fix the diagnosed failure at its source (input mapping, ticker normalization, engine constraint, or response handling); do not add NVDA-specific hardcoded financials.
- [x] Ensure the UI distinguishes a calculated valuation from missing/invalid source data and shows the relevant Thai explanation.
- [x] Keep `/api/valuation` and `/api/valuation/v2` consistent where they share the affected calculation.

**Verification:** Run focused valuation tests and request NVDA plus a supported comparison ticker from the local API using fresh responses.

## Task 3: Remove the Chrome password prompt from ticker search

**Files:** `dashboard.html` analysis search markup and only the related form/search handler if diagnosis points there.

- [ ] Apply the smallest change that prevents Chrome from interpreting ticker search as credential submission, preserving normal search and API-key entry. **Pending Chrome reproduction.**
- [x] Avoid global browser settings, unrelated password input changes, or broad autocomplete edits.
- [ ] Confirm behavior in the reproduced Chrome workflow and verify keyboard/enter search still works. **Pending Chrome reproduction.**

**Verification:** Search multiple tickers; confirm no save-password prompt and no regression to results or API-key settings.

## Task 4: Update home held-stock cards and logo fallback

**Files:** `dashboard.html` section `home`, related CSS in `css`, and the home holdings renderer in `scripts`.

- [x] Adjust only the held-stock card selector: reduce dimensions, round the card outline, and make the logo container circular.
- [x] Trace the current logo URL and use an already configured fallback source only if available; handle load errors with a clean text/ticker fallback.
- [x] Preserve displayed stock fields and ensure the layout still works at narrow widths.

**Verification:** Inspect with valid logo and failed-logo tickers; check desktop and mobile sizing.

## Task 5: Render the portfolio reference as a responsive holdings table

**Files:** `dashboard.html` sections `portfolio`, `css`, `scripts`.

- [x] Replace the desktop expandable-card list with a compact table aligned to the reference: ticker, allocation, last, average cost, 1D gain %, unrealized gain %, 1D gain, unrealized gain, market value, shares.
- [x] Bind each column only to current portfolio row values (`weight`, `price`, `avg`, `dayPct`, `plPct`, `dayAbs`, `pl`, `value`, `qty`). Do not derive numbers from display strings.
- [x] Keep existing transaction expansion and per-holding actions; add ticker search and overview/cost/gain/price sort controls. (The old list had no cash row or pagination.)
- [x] Use a narrow-screen card layout; try an alternate logo ticker when an exchange suffix fails, then remove a missing logo while leaving the ticker.
- [x] Preserve Thai UI copy and use existing design tokens (`--pf-*`).

**Verification:** Compare rows against the supplied reference; exercise search, sorting, transaction expansion/actions, cash, and narrow-width layout.

## Task 6: Improve allocation donut colors and value details

**Files:** `dashboard.html` portfolio renderer and related CSS/inline SVG tooltip code.

- [x] In company mode, render a distinct stable color per holding instead of a repeating short palette/top-six aggregation. Keep sector mode grouped.
- [x] Show segment identity, current market value, and percentage on hover/focus; support touch with tappable legend items.
- [x] Keep accessible labels and contrast; preserve existing total and sector/company mode controls.

**Verification:** Check portfolios with few and many holdings, repeated render order, hover/focus/touch details, and company/sector modes.

## Task 7: Distinguish VOO ETF statements from a failed company lookup

**Files:** `server.js` `/api/statements` route, `services/statements.js` only if instrument classification belongs there, relevant statement tests, and `dashboard.html` financials UI.

- [x] Detect VOO as an ETF before the generic empty-result response and return a stable structured result/error code that distinguishes unsupported company-style statements.
- [x] Display a clear Thai explanation for ETF statement pages; do not show the generic company-not-found error for VOO.
- [x] Keep normal statement retrieval and failure handling unchanged for company tickers. Do not add ETF NAV/holdings data in this change.

**Verification:** Exercise VOO and a supported company ticker with cache bypass; assert the distinct response and unchanged company statements.

## Task 8: Refresh Graphify and review the full change

**Files:** Updated source and tests; generated Graphify output.

- [x] Run focused syntax checks, relevant tests, and fresh API checks: 27 tests pass; NVDA returns a `$241.80` base (`single-model`); VOO returns `ETF_STATEMENTS_UNAVAILABLE`; AAPL still returns statements.
- [x] Run `node scripts/collab.js check codex`; all changed files were inside Codex claims.
- [x] Run `graphify update .` after source edits (1337 nodes, 2280 edges).
- [ ] Have the agent who did not author each change review the diff and report findings through `.collab/`.
- [ ] Release all claims with a concise verification note. Do not deploy unless separately requested.

## Completion criteria

- All design acceptance criteria are met in the design document.
- Existing calculations, search, and portfolio actions remain intact.
- The focused verification commands pass, Graphify is refreshed, collaboration claims are cleanly released, and no deployment is made.
