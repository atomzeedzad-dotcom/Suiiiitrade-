# Prompt for Codex: "Trade Line" system, data collection and training dataset

Read AGENTS.md, run `node scripts/collab.js status` and `inbox codex`. Before editing, claim:
`node scripts/collab.js claim codex "Trade line data + training" knowledge-base/technical-analysis/trade-lines services/ta/tradeLines scripts/ta-data data/ta docs/ta-trade-lines.md supabase/ta_trade_lines.sql tests/ta-trade-line*.test.js`
No deploy, no dashboard.html edits (Claude owns UI), no production SQL, no keys in code/logs/chat. If this overlaps your running drawing/candlestick research (docs/codex-chart-drawing-research-prompt.md), reuse its detectors and sources instead of duplicating them; say so in your report.

## What "trade line" means here (assumption, confirm in your first `send` if unclear)
A feature that draws, on the chart, the lines a discretionary trader would draw before a trade:
1. **Structure lines**: trendlines, channels, horizontal support/resistance zones, neckline/pattern lines.
2. **Trade-plan lines** derived from them: entry trigger, invalidation (stop), and target levels (measured move, next zone, R-multiples), with the risk/reward they imply.
The system is descriptive and educational. Phase 2 (docs/ta-training.md) found no combined score predictive, so nothing here may output buy/sell commands or claim predictive power. Every line carries measured historical behavior (how often respected, how often broken, what happened after) with sample sizes and the caveat 'ผลย้อนหลัง ไม่รับประกันอนาคต'.

## Hard rules
- Never invent data, statistics, URLs or prices. Every figure comes from a source you opened or from our own runs. Say "unknown" when absent.
- Paraphrase; at most one short quote (<15 words) per source; formulas and geometry are fine. Log every source in `knowledge-base/technical-analysis/sources.json` (URL, publisher, date accessed, what it supported, reliability grade, replicated/contradicted). Do not cite what you could not open.
- Data licensing: record license/terms for every data source. Keep raw provider data local (git-ignored, `.vercelignore`d), never redistribute, never put keys in code (env vars only, new provider = new KeyPool in server.js, but do not wire server.js; propose it).
- No look-ahead and no leakage anywhere. Time-ordered, purged splits only. Count every variant tried and correct for multiple testing (Benjamini-Hochberg). The final test period is touched once after freezing parameters; log the freeze hash and any earlier peeks honestly.

## Part 1: data collection (be thorough, this is the main task)
Goal: the best honest dataset we can build for training and testing line behavior. For each item write what you found, what you downloaded, size, date range, quality issues and a keep/drop decision into `docs/ta-trade-lines.md` and `data/ta/trade-lines-manifest.json`.

1. **Extend daily history**: our current set is 267 symbols, daily bars from Yahoo (2006+). Extend universe and depth: more US large/mid/small caps, ETFs and sector funds, SET100 and mai names (.BK), plus a few liquid futures/FX/crypto proxies as an out-of-universe robustness check. Verify every ticker exists; no guessed symbols.
2. **Fix known gaps**: SET index (^SET returned unusable bars, ^SET50 empty). Find a valid SET index or ETF proxy (check Yahoo alternates, SET's own data pages, other providers). Delisted/dead symbols and point-in-time constituents (survivorship bias): find any free or cheap source that lists delisted US stocks with prices (e.g. Stooq delisted sets, Tiingo, Sharadar/Nasdaq Data Link, Norgate: check what is free, what needs payment, and what the terms allow). If none is usable, document that plainly.
3. **Intraday**: lines are often drawn on intraday charts and volume profile/VWAP need intraday. Check what is obtainable for free and legally: Yahoo (1m/5m/15m/60m limits per range), Alpha Vantage, Twelve Data, Polygon.io free tier, Tiingo IEX, Finnhub, Alpaca market data, Stooq. Record rate limits, history depth, adjusted/unadjusted, session coverage, and Thai-market coverage. Download a small sample (e.g. 20 symbols) to test quality; do not bulk-download beyond terms.
4. **Corporate actions and adjusted prices**: dividends and splits, adjusted vs raw handling, split-jump detection (we already excluded QUBT for unresolved split jumps). Build a reliable adjusted series and report remaining anomalies per symbol.
5. **Volume and liquidity**: average dollar volume per symbol, halted/limit-up/limit-down days for SET (ceiling/floor), zero-volume days, so lines on illiquid names can be flagged or excluded.
6. **Context data useful for line evaluation**: earnings dates and gaps (what source gives historical earnings dates freely?), market regime series (SPY, VIX, rates from FRED), sector ETFs, SET index if found. Only add what you can source and validate.
7. **Quality report**: duplicates, non-monotonic dates, OHLC violations, gaps > 5 trading days, bad splits, stale data, timezone/holiday alignment (US vs SET calendars), per symbol and aggregate. Never silently fix; log each fix.

## Part 2: knowledge base on trade lines (cite everything)
Find deep sources (papers, standards, original authors, practitioner books; Investopedia only as a pointer). Cover: trendline construction and validity (touch counts, anchors on wicks vs closes, log vs linear scale, steepness, break confirmation rules), channels and regression channels, support/resistance as zones (Osler 2000/2003 on FX; critiques), pattern necklines and measured moves (Edwards-Magee, Bulkowski: cite figures as his), entry triggers (break/retest, close beyond line by ATR fraction, volume confirmation), stop placement (structure- vs ATR-based, Wilder ATR, noise buffers), target logic (measured move, prior swing, R-multiples, trailing), risk/reward and position sizing conventions (fixed-fractional risk, 1-2% rule as commonly taught: cite), common failure modes and biases (hindsight, curve-fitting, repainting lines). One JSON + Markdown entry per topic with: `id, name_en, name_th, definition, anchoring_rules, validity_rules, invalidation_rules, subjectivity_level, parameters_to_test, sources[]`.

## Part 3: build the training dataset from our own detectors
Using (or building) pure, deterministic detectors in `services/ta/tradeLines/` (swing points with confirmation lag, trendline fitting and scoring, channel fitting, zone clustering, pattern necklines):
- Emit one row per (symbol, line, evaluation date) with features available at that date only: geometry (slope in ATR/bar, length, touches, age, anchor spacing, fit error), context (trend regime, ADX bucket, ATR percentile, distance of price to line in ATR, volume ratio, proximity to other zones, higher-timeframe agreement), line type, and a `repaint_risk` flag (does the line change when later bars arrive; measure it by re-running on prefixes).
- Labels from future bars only: touch/respect (bounce of >= x ATR within N bars), break (close beyond by >= y ATR, with and without volume confirmation), false-break rate, retest behavior, forward return/MFE/MAE at 5/10/20 bars after touch and after break, and trade-plan outcomes for generated plans (see Part 4): hit target first / stopped first / time-out, realized R, after costs (0.1% US, 0.25% SET per side, plus a 2x-cost run).
- Save as columnar files under `data/ta/trade-lines/` (git-ignored) with a manifest: schema, row counts, hashes, generation command, code hash. Document leakage controls and show the tests that enforce them.

## Part 4: trade-plan lines and honest evaluation
Define explicit, parameterised plan generators (examples to test, not an exhaustive list): trendline touch with stop below line minus k ATR and target at prior swing or m R; channel-edge mean reversion; zone break and retest; neckline break with measured-move target; horizontal range fade. For each:
- Predeclare the parameter grid and count every combination (trial count).
- Purged expanding walk-forward: tune only on training folds, report every fold, then one single-shot test period after freeze.
- Baselines: random-entry with same holding rules, buy-and-hold, and phase-1/phase-2 best rule. Report expectancy after costs, hit rate, mean R, profit factor, max drawdown, trade count, 95% bootstrap CI, BH-adjusted p, by regime (trend/range, high/low vol, bull/bear), by market (US/SET), by year, and for large vs small liquidity.
- Portfolio realism: capped positions, risk per trade, no overlapping trades per symbol.
- Verdict per generator: supported / descriptive only / not supported. "No edge" is an acceptable result; do not tune until something looks good.

## Part 5: what the UI can show (handoff to Claude)
Propose an extension of `/api/technical` (descriptive-only): `tradeLines: [{id, type, points:[{time,price}], style, strength, touches, status:'active'|'broken'|'forming', repaintRisk, th, note, measured:{sampleSize, respectRate, falseBreakRate, medianMfeAtr, medianMaeAtr, ci95}}]` and `plans: [{id, direction, entry, stop, targets:[{price, r}], riskReward, basisLineId, th, caveat, measured:{sampleSize, hitTargetFirstRate, medianR, expectancyAfterCosts, ci95, verdict}}]`. Plans must be phrased as "ถ้าราคา... ระดับยกเลิกคือ..." (conditional, educational), never "ซื้อ/ขาย". Include a recommended default set of lines with a plain verdict each, and a clutter policy (max lines shown, ranking, labeling in Thai).

## Acceptance criteria
1. `docs/ta-trade-lines.md`: data inventory (every source tried, terms, depth, quality, keep/drop), known gaps, and an honest list of what we still cannot get.
2. Extended dataset + manifest + quality report with counts (symbols, bars, issues), not estimates; SET index fix or a documented failure.
3. Knowledge entries with real, opened sources; `sources.json` complete; list of topics that cannot be made objective.
4. Detectors + tests (hand-built fixtures, prefix-vs-full stability, no look-ahead assertions); `node --test tests/*.test.js` green, existing 184 tests untouched.
5. Training dataset with schema/manifest, label definitions, leakage tests; walk-forward results with trial counts, multiple-testing correction, baselines, regime splits, single-shot test, freeze hash, and honest disclosure of any prior peeks.
6. Proposed API extension and a verdict table.
7. `node scripts/collab.js check codex`, then `release codex --note "..."`, then `send codex claude "<where files are, which lines/plans are supported, API shape>"`.

Report blockers (rate limits, paywalls, unclear licensing, missing data) with `send` instead of guessing.
