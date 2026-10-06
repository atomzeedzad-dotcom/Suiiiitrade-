# TA Phase 2 Training Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a causal, auditable TA feature and score research pipeline with purged chronological validation, multiple-testing correction, a frozen one-shot holdout, and a realistic portfolio comparison.

**Architecture:** Keep pure feature/label/split/statistics/portfolio functions in `services/ta/`; keep file I/O, data hashes, training orchestration, freezing, evaluation, and report generation in `scripts/ta-data/`. Store machine-readable output under ignored `data/ta/`; publish only research results, methodology, verdicts, and the proposed response contract in `docs/ta-training.md`. Do not add an API route, model artifact, UI change, production SQL, or deploy.

**Tech Stack:** Node.js CommonJS and `node:test`; existing Yahoo daily bars and Phase 1 adjusted-close label convention; deterministic seeded stationary bootstrap; no new runtime dependency.

---

## Locked research design

- Use the Phase 1 verified daily universe and raw checksums. Exclude `^SET`, `^SET50`, and QUBT as documented; also exclude a row from a calculation when its required price/volume inputs are invalid. Preserve survivorship caveats. Do not add unverified aliases or silently repair data.
- Build per-symbol/day causal features from bars through that close only. Use full history for warm-up; emit no feature until its own lookback is valid. Cross-sectional winsorization/ranks use only symbols observed on the same date. Fit correlation pruning and model weights using development data only.
- Labels preserve Phase 1 close-to-close adjusted-return, MFE/MAE semantics at 5/10/20 bars; add ATR-scaled returns and two forward triple-barrier variants (2 ATR target/1 ATR stop and 3 ATR/1.5 ATR, 20-bar time stop). When target and stop both fall inside one daily bar, classify conservatively as stop-first and record the rule.
- Development validation uses six expanding, calendar-time folds with two-year validation windows: 2012–13, 2014–15, 2016–17, 2018–19, 2020–21, and 2022–23. Training labels must end before the 20-trading-session purge boundary at each fold start. Final Phase 2 holdout is 2024-01-01 through the final available dataset date. Phase 1 previously reported results on overlapping historical dates; the Phase 2 score itself is not tuned on this holdout, but the report must not call it a wholly unseen market period.
- Primary score conditions are fixed before evaluation and interpretable: trend (close > EMA50 and EMA50 > EMA200), relative strength (63-bar asset/benchmark relative return > 0), momentum (RSI14 in [50,70]), volume (volume ratio20 >= 1.2), and structure (close above the prior 20-bar high). Compare equal weights with train-only L2 logistic weights, plus Phase 1 `relative_strength_63_cross` and matched random-entry/buy-and-hold baselines. Score labels are positive net forward returns at 5/10/20 bars and both triple barriers; report 1x and 2x cost sensitivity. Count the full 2 × 5 × 2 = 20 score/model/label/cost variants before evaluation; no post-test tuning.
- Correct development-fold HAC p-values across all 20 variants with Benjamini–Hochberg. Use at least 1,000 stationary-bootstrap resamples (expected block length 20 sessions) for the best development candidate's score-bucket spread and CI. A component is supported only if its predeclared criterion and adjusted test both pass. Final holdout reports the preselected primary candidate exactly once, with both cost scenarios in that same run.
- Portfolio simulation uses next-open entry, ATR-based stop/time exit, one active position per symbol, cooldown, max 20 holdings, target 1% NAV risk per trade with a 100% gross-exposure cap (report realized risk under the cap), turnover, exposure, CAGR, annualized volatility, Sharpe, and drawdown. Benchmark SPY when available. Do not label a Thai stock basket as SET; because Phase 1 has no usable SET index or verified Thai ETF series, explicitly report SET benchmark/Thai relative strength unavailable unless an existing verified series is identified before feature freeze. Point-in-time market cap is absent, so large/small cap is unavailable.
- No Git `HEAD` exists in the provided workspace. Before holdout evaluation, write a freeze record containing SHA-256 hashes for feature/label/training code, configuration, Phase 1 manifest and per-symbol data checksums. The final runner must verify these hashes before opening the holdout evaluator. Clearly identify this content hash as the freeze identifier, not a commit.
- Do not train a gradient-boosting benchmark or ship model weights unless a later explicit decision authorizes it. Report ML as not run; the train-only logistic score is part of the transparent-score comparison, not a shipped model.
- When no score survives multiple-testing correction, the report and proposed API are descriptive-only: score is null, conditions/indicator states and measured base rates may be shown, and the mandatory caveat is `ผลย้อนหลัง ไม่รับประกันอนาคต`.

## Planned files

- Create `services/ta/features.js`: feature manifest, causal feature rows, cross-sectional winsorized rank normalization, correlation pruning.
- Create `services/ta/trainingLabels.js`: forward return/ATR return/triple-barrier labels with explicit label end dates.
- Create `services/ta/training.js`: purged expanding folds, condition encoding, train-only L2 logistic fitting, scoring, bucket metrics, BH/HAC/bootstrap helpers.
- Create `services/ta/portfolio.js`: next-open, long-only equal-risk portfolio and benchmark metrics.
- Create `scripts/ta-data/train.js`: deterministic orchestration; dev folds; pre-test selection; freeze record; guarded single-shot holdout; costs, baselines, and JSON outputs.
- Create `scripts/ta-data/render-training-report.js`: report and API-contract rendering from machine output only.
- Create `tests/ta-feature-training.test.js` and `tests/ta-training.test.js`: causal prefix invariance, label windows, barrier tie handling, purging, deterministic transforms, score/bucket direction, BH, bootstrap determinism, freeze verification, portfolio constraints.
- Create `docs/ta-training.md`, `data/ta/training-results.json`, and `data/ta/training-freeze.json`.
- Create `knowledge-base/technical-analysis/models/README.md` documenting that no ML artifact is trained or shipped in this phase.

## Task 1: Causal feature definitions

1. Add failing tests for feature manifest completeness, prefix invariance, missing-volume handling, and current-day cross-sectional rank behavior.
2. Run the new test file and confirm failures are about the missing feature API.
3. Implement causal per-bar features with explicit lookbacks/NaN policy and a deterministic feature manifest.
4. Add cross-sectional clipping/ranking by date and train-only correlation pruning (`|corr| > 0.9`); return dropped-pair evidence.
5. Run the feature tests and existing indicator tests.

## Task 2: Labels and purge rules

1. Add failing fixtures for 5/10/20 close-to-close labels, ATR scaling, barrier outcomes, stop-first ambiguity, end dates, and purged boundaries.
2. Confirm the tests fail before implementation.
3. Implement Phase 1-compatible adjusted-close labels and triple barriers; ensure every returned label carries its actual end date/index.
4. Implement expanding calendar folds and remove training rows whose label end overlaps the 20-session gap.
5. Run label, purging, and no-lookahead tests.

## Task 3: Transparent score and inference

1. Add failing tests for five fixed conditions, equal weights, L2 logistic weights learned only on supplied training rows, rounded score output, decile assignment, bucket metrics, and deterministic bootstrap.
2. Add tests that mutate all rows after timestamp `t` and prove feature/score at `t` does not change; labels at `t` must change only when future bars change.
3. Implement fold predictions, 20-variant accounting, HAC score-spread p-values, Benjamini–Hochberg adjustment, and 1,000-resample stationary bootstrap.
4. Report monotonic bucket checks and base rates without selecting thresholds from the final period.
5. Run score/statistics tests and Phase 1 regression tests.

## Task 4: Portfolio and freeze-gated final evaluation

1. Add failing tests for next-open execution, ATR risk sizing, 20-position and 100%-gross limits, cooldown/no overlap, costs, SPY/SET availability states, and portfolio metrics.
2. Add failing tests that freeze hashes before test access and reject code/config/data hash changes afterward.
3. Implement daily mark-to-market portfolio, equal-risk sizing under the gross cap, 1x/2x cost scenarios, and baseline comparisons.
4. Implement a development-only runner that reports folds/variant selection and writes a content-hash freeze record.
5. Implement the final runner so it verifies the freeze record before evaluating 2024-01 onward exactly once; do not expose final metrics to model selection.
6. Run a fixture-only freeze test before running real holdout evaluation.

## Task 5: Reproducible execution and report

1. Implement `node scripts/ta-data/train.js` as the single reproducible command and record its exact invocation, Node version, source/data hashes, exclusions, and variant count.
2. Generate `data/ta/training-results.json` and render `docs/ta-training.md` only from that JSON.
3. Include each validation fold, corrected p-values, bootstrap CI, selected final candidate, score buckets, regime/year/market tables, delisted/loser robustness coverage, benchmark availability, portfolio stats, limitations, and a verdict per component.
4. Include a proposed descriptive-only `/api/technical` contract with Thai condition labels, `score: null` when unsupported, bucket stats/CI, sample size, regime note, and mandatory caveat.
5. Verify existing tests remain unmodified and all tests pass; run the training command twice on fixtures to confirm deterministic hashes/results, then one real-data run.
6. Run `node scripts/collab.js check codex`, release the claim, and hand off the result/verdict/contract to Claude.

---
