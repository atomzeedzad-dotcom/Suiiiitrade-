# Valuation and Decision Engine Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the fragile PEG-led blended valuation with a data-aware, outlier-resistant valuation range and separate long-term investment and short-term trading decisions.

**Architecture:** Add a pure `services/valuationEngine.js` module that receives normalized real financial inputs, classifies the company, evaluates eligible models, applies reliability and outlier controls, and returns scenarios, scores, decisions, and explanations. Keep the existing `/api/valuation` data collection and compatibility fields, but delegate model calculations and decisions to the new engine. Update the analysis UI to render the richer response without requiring AI commentary.

**Tech Stack:** Node.js CommonJS, Express 5, Node built-in test runner, vanilla JavaScript, static HTML/CSS.

---

### Task 1: Pure engine contract and regression tests

**Files:**
- Create: `tests/valuationEngine.test.js`
- Create: `services/valuationEngine.js`

- [ ] Write failing Node tests for PEG outlier control, missing EBITDA, single-model confidence, tapered hyper-growth, financial-company model eligibility, ordered scenarios, and decision confidence gates.
- [ ] Run `node --test tests/valuationEngine.test.js` and confirm failures occur because the engine module or required behavior is absent.
- [ ] Implement exported pure helpers: `assessDataQuality`, `classifyCompany`, `buildGrowthPath`, `calculateMultiStageDcf`, `calculateConservativePeg`, `buildComparableModel`, `blendModels`, `buildDecision`, and `evaluateValuation`.
- [ ] Run `node --test tests/valuationEngine.test.js` and confirm all engine tests pass.

### Task 2: Data quality, company classification, and model eligibility

**Files:**
- Modify: `services/valuationEngine.js`
- Test: `tests/valuationEngine.test.js`

- [ ] Add failing tests for inconsistent share count, missing inputs, and low model coverage.
- [ ] Implement field-level states (`available`, `missing`, `inconsistent`) and a 0–100 data-quality score.
- [ ] Implement mutually exclusive company classes and exclude EV/EBITDA for banks and insurance companies.
- [ ] Verify the focused tests pass.

### Task 3: Conservative growth and multi-stage DCF

**Files:**
- Modify: `services/valuationEngine.js`
- Test: `tests/valuationEngine.test.js`

- [ ] Add failing tests proving growth uses the conservative median/lower supported estimate and fades monotonically toward terminal growth.
- [ ] Implement a 7-year base DCF with bear/base/bull WACC and growth assumptions, terminal-growth validation, terminal-value share warning, and a small sensitivity grid.
- [ ] Implement PEG with a maximum 25% base weight, sustainable-growth cap, historical/peer P/E cap when supplied, and no one-year-growth-only extrapolation.
- [ ] Verify tests pass.

### Task 4: Robust blend and decision scores

**Files:**
- Modify: `services/valuationEngine.js`
- Test: `tests/valuationEngine.test.js`

- [ ] Add failing tests for winsorized weighted blending, outlier exclusion, model-level reliability, and strong-signal blocking.
- [ ] Implement reliability from applicability, data coverage, distance from model median, and scenario width.
- [ ] Return ordered bear/base/bull/central values plus each model's requested weight, effective weight, reliability, and exclusion reason.
- [ ] Implement valuation, quality, financial-risk, and market/catalyst scores; require sufficient confidence and at least two reliable models before `accumulate`.
- [ ] Produce three supporting facts, three risks where data supports them, long-term zones, and a separate technical trading plan whose entry is disabled when technical inputs are absent.
- [ ] Verify all engine tests pass.

### Task 5: Integrate the Express valuation endpoint

**Files:**
- Modify: `server.js`
- Modify: `services/valuationEngine.js`
- Test: `tests/valuationEngine.test.js`

- [ ] Import the engine in `server.js`.
- [ ] Build a normalized engine input only from current quote, fundamentals, and statement values already obtained by `/api/valuation`; mark fallback-derived values explicitly.
- [ ] Replace the legacy model blend and intrinsic-value decision with `evaluateValuation`, while retaining `intrinsicValue`, `intrinsic`, `models`, `dynamicMoS`, and `convictionScore` compatibility fields.
- [ ] Run `node --check server.js`, `node --check services/valuationEngine.js`, and the valuation tests.

### Task 6: Render the valuation range and decisions in Thai

**Files:**
- Modify: `dashboard.html` analysis section and `redesign-2026` styles
- Backup: `design/dashboard.html.before-valuation-engine-2026-09-26`

- [ ] Replace the single-value verdict with bear/base/bull/central values, model confidence, and data-quality badges.
- [ ] Render a model contribution table with value, effective weight, reliability, and Thai exclusion reason.
- [ ] Render a deterministic “เหตุผลของคำแนะนำ” block with supporting facts and risks from the API.
- [ ] Split the current signal card into “แผนลงทุนระยะกลาง–ยาว” and “แผนเทรดระยะสั้น”; show unavailable rather than inventing support, volatility, or position size.
- [ ] Preserve the existing Thai UI and API compatibility fallback for older responses.
- [ ] Parse every inline script with `vm.Script` and visually inspect the deployed page after deployment.

### Task 7: Full verification and production deployment

**Files:**
- Verify: `server.js`, `services/valuationEngine.js`, `dashboard.html`, `tests/valuationEngine.test.js`

- [ ] Run `node --test tests/*.test.js` and record the pass/fail totals.
- [ ] Run Node syntax checks for all modified JavaScript files and parse all inline dashboard scripts.
- [ ] Run `node scripts/collab.js check codex` and obtain independent review before deployment.
- [ ] Deploy with `vercel --prod --yes` because the approved request explicitly requires production deployment after checks pass.
- [ ] Smoke-test `/dashboard.html` and `/api/valuation` behavior, then report the production deployment URL and remaining data limitations.

