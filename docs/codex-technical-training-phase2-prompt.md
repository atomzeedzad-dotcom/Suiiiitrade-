# Prompt for Codex, phase 2: train and validate the TA system

Read AGENTS.md, run `node scripts/collab.js status` and `inbox codex`, then claim:
`node scripts/collab.js claim codex "TA phase 2 training" services/ta scripts/ta-data docs/ta-training.md knowledge-base/technical-analysis/models tests/ta-*.test.js`
No deploy, no dashboard.html edits, no production SQL, no keys in code or logs.

## Starting point (already done by you in phase 1)
Dataset (269 symbols, 1.10M clean rows), 36 knowledge topics, services/ta/{indicators,patterns,structure,signals,labels,backtest}.js, 159 passing tests, docs/ta-dataset.md.
Phase 1 result: only `relative_strength_63_cross` held up in train/validation/test (test expectancy 0.43% over 3,544 trades vs random 0.16%). Everything else showed no stable edge. Phase 2 must try to improve on this honestly, not to manufacture an edge.

## Goal
Turn the rules into a validated scoring system the UI can show: a transparent confluence score per symbol/day with measured, out-of-sample statistics, plus an optional ML benchmark. "No reliable edge" is an acceptable result; overfitted results are not.

## Ground rules
- No look-ahead and no leakage. Every feature at bar t uses only data <= t. Labels use bars > t. Add tests that fail if a feature uses future data (shift the series and assert the output changes only as expected).
- Time-ordered splits only (never random). Use purged walk-forward: gap >= the label horizon between train and test so overlapping labels cannot leak. Report each fold, not just the average.
- Count every variant you try (rules x parameters x horizons). Correct for multiple testing: report the number of trials, apply a Bonferroni or Benjamini-Hochberg adjustment, and a deflated/bootstrap check of the best result (e.g. stationary bootstrap or random-entry permutation test with >= 1,000 resamples). A result is "supported" only if it survives the correction.
- Final test period is touched once, after everything is frozen (parameters, weights, thresholds, features). Record the freeze commit/hash in the report before running it.
- Costs: keep the phase-1 assumptions (0.1% US, 0.25% SET per side), also report with 2x costs. Exclude symbols/rows with split-adjustment problems (like QUBT) and list them.
- Survivorship: the universe is today's listings. State this bias and, where possible, check robustness on symbols that were delisted or lost most value; do not claim results generalize beyond the data.
- Do not invent numbers. Every figure in the report comes from a run you can reproduce with a single command; save the command and git/data hashes.

## Step 1: feature set (services/ta/features.js)
Build one feature row per symbol per day from the existing indicators/patterns/structure:
trend (EMA 20/50/100/200 slope and distance in ATR units, ADX, +DI/-DI), momentum (RSI, MACD hist, ROC 21/63/126, stochastic), volatility (ATR%, BB bandwidth/%B, squeeze flag, ATR percentile), volume (volume_ratio20, OBV slope, CMF), structure (distance to 20/60/252-bar high and low, swing breakout flags, pivot distance), relative strength vs SPY (US) or SET proxy/ETF (Thai) at 21/63/126 bars, regime (200-day slope, ADX bucket, ATR percentile bucket, SPY above/below 200-day). Winsorize and rank-normalize cross-sectionally per day where appropriate. Save a feature manifest (name, definition, lookback, NaN policy).
Drop highly redundant features (|corr| > 0.9) and report which were dropped and why.

## Step 2: labels
Forward return and ATR-scaled return at 5/10/20 bars, plus triple-barrier outcome (profit target 2 ATR, stop 1 ATR, time stop 20 bars; also test 3/1.5). Report class balance. Use the same label definitions as phase 1 where they exist.

## Step 3: transparent confluence score (primary deliverable)
- Start from interpretable rules: trend filter + relative strength + momentum + volume + structure/breakout. Score = weighted sum of binary or bucketed conditions.
- Fit weights/thresholds on the train folds only (logistic regression with L1/L2 or simple bucket tables). Keep weights human-readable and rounded; no black box in the primary score.
- Compare against: buy-and-hold, random entry with the same holding rule, phase-1 best rule (`relative_strength_63_cross`), and an equal-weight version of the same conditions.
- Output per score bucket (e.g. deciles): trades, hit rate, mean R, expectancy after costs, profit factor, max drawdown, 95% bootstrap CI. Monotonic improvement across buckets is the signal we want; flag non-monotonic results.
- Regime table: results by bull/bear market, trending/ranging, high/low volatility, US vs SET, large vs small cap, and by year. Report where it fails.

## Step 4: ML benchmark (optional, clearly separated; knowledge-base/technical-analysis/models/)
Only to test whether a flexible model finds structure the rules miss. Use gradient boosting (LightGBM/XGBoost via a small Python script or a pure-Node alternative; if Python is needed, keep it in scripts/ta-data/ml/ with a pinned requirements file and do not add it to the Vercel bundle). Same purged walk-forward, same features/labels, same costs, rank-IC and decile spread as metrics. Report feature importance (permutation-based) and check stability across folds. If the ML model does not beat the transparent score out of sample, say so and do not ship it. Never ship a model artifact to the web app without a separate decision from the user.

## Step 5: portfolio-level realism
Simulate a simple portfolio (equal risk per trade, max positions, 1% risk per trade as in common teaching, cooldown per symbol, no overlapping trades), report CAGR, volatility, Sharpe, max drawdown, turnover, exposure, versus SPY and SET benchmarks. Individual-trade expectancy is not enough.

## Step 6: report and handoff
- `docs/ta-training.md`: methodology, number of trials, multiple-testing results, fold tables, final single-shot test, regime failures, limitations (survivorship, Yahoo adjusted-close quality, daily bars only, no intraday volume profile), and a plain verdict per component: supported / not supported / inconclusive.
- Machine-readable `data/ta/training-results.json` and a proposed `/api/technical` response contract for the UI: score, bucket, contributing conditions with Thai labels (`th` fields), measured historical stats for that bucket with CI, sample size, regime note, mandatory caveat text ("ผลย้อนหลัง ไม่รับประกันอนาคต"). Show descriptive states only; no buy/sell commands.
- Acceptance: `node --test tests/*.test.js` green (existing 159 untouched, new tests for features/leakage/purging/score), `node scripts/collab.js check codex` clean, `release codex --note "..."`, then `send codex claude "<summary>"` with the verdict and API contract so Claude can build the Technical Analysis tab.
- If nothing survives the corrections, deliver the descriptive-only design (indicators, patterns, regime, levels, with measured base rates) instead of a score, and say so plainly.
