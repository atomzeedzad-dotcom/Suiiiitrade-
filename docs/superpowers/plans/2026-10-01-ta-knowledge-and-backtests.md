# Technical Analysis Knowledge and Backtests Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Create a cited technical-analysis knowledge base, auditable Yahoo daily-bar dataset, deterministic indicators/labels/backtests, and a truthful results report for the upcoming TA UI.

**Architecture:** Keep provider acquisition and dataset validation in `scripts/ta-data/`, pure indicator functions in `services/ta/`, and research definitions in per-topic JSON/Markdown files under `knowledge-base/technical-analysis/`. Raw Yahoo responses stay under ignored `data/ta/raw/`; generated manifest and reports record actual source data and dates. Backtests consume stored bars and knowledge rules, use chronological splits, and never imply results not measured from that data.

**Tech Stack:** Node.js CommonJS, `node:test`, existing `yahoo-finance2` client and `services/valuationData.js`, JSON/Markdown, proposed Supabase SQL.

---

### Task 1: Define verified universe and source-cited knowledge

**Files:**
- Create: `knowledge-base/technical-analysis/universe.json`
- Create: `knowledge-base/technical-analysis/<topic>.json` and `.md` for each topic
- Create: `knowledge-base/technical-analysis/README.md`

- [ ] Verify candidate Yahoo symbols using the existing Yahoo client with low concurrency; exclude failures with a recorded reason rather than inventing aliases.
- [ ] Build the universe from the 232 unique `peerGroups` members, prompt-named ETFs/benchmarks/sector SPDRs, and SET50 constituents verified from an official SET source; include `^SET` only if Yahoo returns daily history and `BTC-USD` if verified.
- [ ] Record each candidate's market, group/source, Yahoo verification date/status, and inclusion reason in `universe.json`.
- [ ] Add knowledge topics as one machine-readable JSON and one human-readable Markdown file per topic; each JSON item uses the complete required schema and citations include title, publisher, URL, and accessed date.
- [ ] Cite only claims supported by the cited source; mark discretionary topics subjective/low-objectivity and mark missing objective sourcing explicitly.
- [ ] Add formula and testable bullish/bearish/neutral conditions for every rule; use Thai only in `name_th` and other dedicated `th` fields.

### Task 2: Implement historical acquisition and validation

**Files:**
- Create: `scripts/ta-data/fetch.js`
- Create: `scripts/ta-data/validate.js`
- Create: `scripts/ta-data/lib.js`
- Create: `tests/ta-data.test.js`
- Create: ignored runtime outputs under `data/ta/raw/`, `data/ta/manifest.json`, and `data/ta/validation.json`

- [ ] Write `node:test` fixtures for normalization, duplicate/non-monotonic dates, invalid OHLC, volume zero, long gaps, split-associated jumps, and manifest checksums; run them to observe expected failures.
- [ ] Implement a Yahoo chart fetcher that requests max available daily history, actions, and adjusted close through the existing Yahoo client/data service, with concurrency 2, retry/backoff for transient failures, and no secrets in logs.
- [ ] Preserve source rows; report every issue without silently deleting or repairing a bar. Record any explicit normalization/fix in the report.
- [ ] Write raw JSON per verified symbol and manifest metadata (`first/last`, bars, gaps, source, fetched time, SHA-256); store fetched split/dividend events alongside bars.
- [ ] Run the fetch once, then report exact symbol/bar/issue counts and any Yahoo or licensing limitations.

### Task 3: Add tested pure indicators and objective signals

**Files:**
- Create: `services/ta/indicators.js`
- Create: `services/ta/patterns.js`
- Create: `services/ta/signals.js`
- Create: `tests/ta-indicators.test.js`
- Create: `tests/ta-patterns.test.js`
- Create: `tests/ta-signals.test.js`

- [ ] Write hand-computed fixture tests before implementation for SMA/EMA, RSI, MACD, ATR, Bollinger, stochastic, CCI, Williams %R, MFI, OBV, CMF, ADX/+DI/-DI, Parabolic SAR, Keltner, Donchian, BandWidth/%B, Supertrend, pivots, Ichimoku, Heikin-Ashi, and daily-computable volatility/relative-strength measures.
- [ ] Verify EMA/RSI/ATR/MACD compatibility against `services/swingTrade.js` and document max numeric deviation against independent fixture values.
- [ ] Implement deterministic swing-point matching, regular/hidden divergence, objectively defined candle patterns, and measurable chart-pattern checks; return explicit unavailable/subjective statuses for concepts requiring intraday data or discretionary judgement.
- [ ] Add tests for edge inputs (short arrays, flat prices, missing volume, gaps, malformed OHLC) and ensure functions do not mutate input.

### Task 4: Implement labels, walk-forward backtests, and baselines

**Files:**
- Create: `services/ta/labels.js`
- Create: `services/ta/backtest.js`
- Create: `scripts/ta-data/backtest.js`
- Create: `tests/ta-backtest.test.js`

- [ ] Write tests proving 5/10/20-bar return and MFE/MAE labels only use bars after the signal and do not expose future values to a signal function.
- [ ] Implement no-overlap-per-symbol execution, both-side transaction cost (US 0.1%, SET 0.25%), stop/target execution ordering, R-multiple statistics, max drawdown, expectancy, profit factor, hit rate, and annualized signal frequency.
- [ ] Split each symbol chronologically into 60% train, 20% validation, 20% final test; select parameters only on train/validation and evaluate test once.
- [ ] Compare every tested rule with buy-and-hold and a seeded random-entry baseline using the same holding period and costs.
- [ ] Add market regime breakdown using ADX trend/range, ATR high/low percentile, and 200-day slope bull/bear. Include every rule, even failures.

### Task 5: Publish schema proposal and reproducible report

**Files:**
- Create: `supabase/ta_dataset.sql`
- Create: `docs/ta-dataset.md`
- Modify only if necessary: `knowledge-base/technical-analysis/README.md`

- [ ] Propose `ta_daily_bars` primary key `(symbol,date)`, RLS, and revoke anon/authenticated access; do not execute SQL against any database.
- [ ] Document a daily-only `pg_cron` + `pg_net` incremental update proposal that fits Vercel Hobby execution limits and keeps service-role credentials server-side.
- [ ] Generate the report from fetched artifacts with actual counts, validation findings, data range, source/licensing note, reference-deviation measurements, in/out-of-sample tables, baselines, regime breakdowns, and all caveats.
- [ ] Recommend a UI rule only when measured results justify it; write “no edge found” where applicable. Suggest a Thai API response shape to Claude without editing the UI or adding a route.
- [ ] Run `node --test tests/*.test.js`, `node --check` on new JavaScript, `node scripts/collab.js check codex`, refresh Graphify, release claims, and send the result summary to Claude.

---
