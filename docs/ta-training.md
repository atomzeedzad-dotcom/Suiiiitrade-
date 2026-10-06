# TA Phase 2: training and validation

> ผลนี้เป็นการศึกษาข้อมูลย้อนหลัง ไม่ใช่คำแนะนำซื้อขาย และไม่ยืนยันว่า pattern ใดมีผลทำนายอนาคต

> **ขอบเขตและสิทธิ์ข้อมูล:** ผลทดลองนี้มีหุ้น SET 63 ตัวปนกับหุ้นสหรัฐฯ 204 ตัว (SPY แยกเป็น benchmark) จึงไม่ใช่ผลของ universe ปัจจุบันที่ตัดหุ้นไทยออก และยังไม่ใช่ผลระดับ global-equity คลัง Yahoo ที่ใช้มีเฉพาะ daily bars และสิทธิ์สำหรับการเก็บอัตโนมัติ, train โมเดล, เก็บ model artifact และแสดงผลในแอปยังไม่ยืนยัน อย่าใช้ผลนี้เป็นคะแนนทำนายหรือเป็นฐาน train สำหรับแอป ดู [audit corpus ปัจจุบัน](ta-data-readiness.md#machine-readable-local-corpus-audit-2026-10-04) และ [Yahoo Terms of Service](https://legal.yahoo.com/us/en/yahoo/terms/otos/index.html)

## Verdict

- Primary component: **not_supported** — No variant passed BH-adjusted alpha and the predeclared monotonic-fold rule.
- Final-period score status: **descriptive only; do not expose a predictive score**.
- Final candidate: equal\|forward_20\|base; final period status: exploratory_repeated_holdout_evaluation.
- The report must be read with survivorship, adjusted-close, daily-bar, and market-benchmark limitations below.

## Reproduction and frozen inputs

- Reproduce with: node scripts/ta-data/train.js.
- Node: v24.16.0; generated: 2026-10-01T16:03:26.060Z.
- Raw input hash: 2e8c5658158a3e9ca2115caeb12717bf0e893f8d881dfbc0a18a2aa7cacf0450; data source: Yahoo Finance chart via yahoo-finance2 and services/valuationData.js.
- Freeze identifier: a4e9640f495722a4fbd5fac8c0cdff2de46489f06daebb32ebef40fbe4693d92; code SHA-256: fa6a9ee87020a40a12b022909cb741f06d2ae35bec8e452c2350819249564396; configuration SHA-256: b2098456577070774459cc56d6057bb931a99cdf6fc75e4251b30e582ada5328.
- Git HEAD: unavailable; workspace has no initial commit. The content hash is the recorded freeze identifier.
- Final period: 2024-01-02 through 2026-10-01. The freeze record was written before label evaluation and the evaluator verified its hashes first. The report was rendered again after the evaluator to include measured results.
- Holdout integrity: **exploratory, not single-shot**. The same final period was successfully evaluated in 5 earlier implementation/debug runs; this is known evaluation 6. Repeated outputs were used to catch implementation/reporting defects, so these holdout figures must not be treated as an untouched final test or as evidence for deployment.
- Phase 1 previously reported rule results on overlapping dates. This holdout was not used to tune Phase 2 weights, but it is **not a wholly unseen market period** across the project.
- Source checksums are verified against the frozen manifest before use. QUBT and unusable/unavailable indices were excluded: ^SET (Yahoo returned bars but none have usable positive OHLC values), ^SET50 (No data found, symbol may be delisted), BTC-USD (crypto_excluded_from_equity_study), QUBT (unresolved_split_adjustment_jumps).

## Dataset and sampling

- Research universe: 267 verified symbols and 1,094,807 valid daily rows; date span 2006-10-02 to 2026-10-01.
- The source universe represents current listings. Historical constituents, delisted securities, and point-in-time market capitalization were not available; conclusions do not generalize beyond this sample.
- Robustness groups by each symbol's cumulative adjusted return through the frozen test start. This can expose poor-survivor sensitivity among current listings, but does not substitute for delisted histories.
- Market cap: not available because the dataset has no point-in-time market-cap series; large/small-cap results are omitted.
- SET benchmark and Thai relative strength: unavailable. Yahoo ^SET had unusable OHLC, ^SET50 had no history, and the frozen universe contained no verified Thai ETF proxy. SET results are not compared with a fabricated index or current-constituent basket.
- SPY is excluded from the stock cross-section and used as the US benchmark and global US-market regime reference.
- The source's adjusted-close quality varies. Raw bars/actions are retained under ignored local data; split anomalies are excluded instead of silently repaired.

## Features

One causal feature row is generated per valid symbol/session in memory. Each feature at t uses bars through t only. Continuous fields are winsorized at the same-date, same-market 1st/99th percentile and rank-normalized to [-1,1]; binary and ordinal fields remain unchanged. Missing inputs remain null/NaN; they are not imputed as observations.

| Family | Feature | Definition | Lookback | NaN policy | Transform |
|---|---|---|---:|---|---|
| trend | ema20_slope20 | EMA20[t]/EMA20[t-20]-1 | 40 | null_until_full_lookback | winsorized_rank_normalized_per_market_date |
| trend | close_ema20_atr | (adjustedClose[t]-EMA20[t])/ATR14[t] | 20 | null_until_full_lookback | winsorized_rank_normalized_per_market_date |
| trend | ema50_slope20 | EMA50[t]/EMA50[t-20]-1 | 70 | null_until_full_lookback | dropped_for_redundancy |
| trend | close_ema50_atr | (adjustedClose[t]-EMA50[t])/ATR14[t] | 50 | null_until_full_lookback | winsorized_rank_normalized_per_market_date |
| trend | ema100_slope20 | EMA100[t]/EMA100[t-20]-1 | 120 | null_until_full_lookback | winsorized_rank_normalized_per_market_date |
| trend | close_ema100_atr | (adjustedClose[t]-EMA100[t])/ATR14[t] | 100 | null_until_full_lookback | winsorized_rank_normalized_per_market_date |
| trend | ema200_slope20 | EMA200[t]/EMA200[t-20]-1 | 220 | null_until_full_lookback | winsorized_rank_normalized_per_market_date |
| trend | close_ema200_atr | (adjustedClose[t]-EMA200[t])/ATR14[t] | 200 | null_until_full_lookback | winsorized_rank_normalized_per_market_date |
| trend | adx14 | Wilder ADX14 from adjusted high/low/close | 28 | null_until_full_lookback | winsorized_rank_normalized_per_market_date |
| trend | plus_di14 | +DI14 | 14 | null_until_full_lookback | winsorized_rank_normalized_per_market_date |
| trend | minus_di14 | -DI14 | 14 | null_until_full_lookback | winsorized_rank_normalized_per_market_date |
| trend | ema50_ema200_distance_atr | (EMA50[t]-EMA200[t])/ATR14[t] | 200 | null_until_full_lookback | winsorized_rank_normalized_per_market_date |
| momentum | rsi14 | Wilder RSI14 of adjusted close | 15 | null_until_full_lookback | winsorized_rank_normalized_per_market_date |
| momentum | macd_hist_atr | MACD(12,26,9) histogram / ATR14 | 34 | null_until_full_lookback | winsorized_rank_normalized_per_market_date |
| momentum | roc21 | adjustedClose[t]/adjustedClose[t-21]-1 | 21 | null_until_full_lookback | dropped_for_redundancy |
| momentum | roc63 | adjustedClose[t]/adjustedClose[t-63]-1 | 63 | null_until_full_lookback | winsorized_rank_normalized_per_market_date |
| momentum | roc126 | adjustedClose[t]/adjustedClose[t-126]-1 | 126 | null_until_full_lookback | winsorized_rank_normalized_per_market_date |
| momentum | stochastic_k14 | Stochastic %K(14), raw close location in rolling range | 14 | null_until_full_lookback | winsorized_rank_normalized_per_market_date |
| volatility | atr14_pct | ATR14 / adjusted close | 14 | null_until_full_lookback | winsorized_rank_normalized_per_market_date |
| volatility | bb_width20 | Bollinger bandwidth20 with 2 standard deviations | 20 | null_until_full_lookback | winsorized_rank_normalized_per_market_date |
| volatility | bb_percent_b20 | Bollinger %B20 | 20 | null_until_full_lookback | winsorized_rank_normalized_per_market_date |
| volatility | squeeze20 | BB width20 below its trailing 120-bar 20th percentile | 139 | null_until_full_lookback | untransformed |
| volatility | atr_percentile252 | Current ATR% percentile rank in trailing 252 observations | 252 | null_until_full_lookback | winsorized_rank_normalized_per_market_date |
| volume | volume_ratio20 | volume[t] / mean(volume[t-19..t]) | 20 | null_if_any_volume_missing_or_nonpositive | winsorized_rank_normalized_per_market_date |
| volume | obv_slope20 | OBV change over 20 bars / (20 * mean volume20) | 40 | null_if_any_volume_missing_or_nonpositive | winsorized_rank_normalized_per_market_date |
| volume | cmf20 | Chaikin Money Flow20 | 20 | null_if_any_volume_missing_or_nonpositive | winsorized_rank_normalized_per_market_date |
| structure | distance_high20_atr | (adjustedClose[t]-rollingHigh20[t])/ATR14[t] | 20 | null_until_full_lookback | winsorized_rank_normalized_per_market_date |
| structure | distance_low20_atr | (adjustedClose[t]-rollingLow20[t])/ATR14[t] | 20 | null_until_full_lookback | winsorized_rank_normalized_per_market_date |
| structure | distance_high60_atr | (adjustedClose[t]-rollingHigh60[t])/ATR14[t] | 60 | null_until_full_lookback | winsorized_rank_normalized_per_market_date |
| structure | distance_low60_atr | (adjustedClose[t]-rollingLow60[t])/ATR14[t] | 60 | null_until_full_lookback | winsorized_rank_normalized_per_market_date |
| structure | distance_high252_atr | (adjustedClose[t]-rollingHigh252[t])/ATR14[t] | 252 | null_until_full_lookback | winsorized_rank_normalized_per_market_date |
| structure | distance_low252_atr | (adjustedClose[t]-rollingLow252[t])/ATR14[t] | 252 | null_until_full_lookback | winsorized_rank_normalized_per_market_date |
| structure | breakout20 | adjusted close[t] > highest adjusted high[t-20..t-1] | 21 | null_until_full_lookback | untransformed |
| structure | breakdown20 | adjusted close[t] < lowest adjusted low[t-20..t-1] | 21 | null_until_full_lookback | untransformed |
| structure | pivot_distance_atr | (adjusted close[t]-prior-day classic pivot)/ATR14[t] | 15 | null_until_full_lookback | winsorized_rank_normalized_per_market_date |
| relative_strength | rs21 | asset adjusted return over 21 bars minus same-date benchmark adjusted return | 22 | null_if_benchmark_missing | winsorized_rank_normalized_per_market_date |
| relative_strength | rs63 | asset adjusted return over 63 bars minus same-date benchmark adjusted return | 64 | null_if_benchmark_missing | winsorized_rank_normalized_per_market_date |
| relative_strength | rs126 | asset adjusted return over 126 bars minus same-date benchmark adjusted return | 127 | null_if_benchmark_missing | winsorized_rank_normalized_per_market_date |
| regime | adx_bucket | 0 if ADX<20, 1 if 20<=ADX<25, 2 if ADX>=25 | 28 | null_until_full_lookback | untransformed |
| regime | atr_percentile_bucket | 0 low (<33rd), 1 middle, 2 high (>=67th) trailing ATR% rank | 252 | null_until_full_lookback | untransformed |
| regime | spy_above_ema200 | SPY adjusted close above SPY EMA200 on the same date | 200 | null_if_spy_missing | untransformed |

Highly redundant features are dropped from the transformed manifest when absolute Spearman correlation exceeds 0.9. Correlation is measured only on the first fold's training dates.

| Dropped feature | Retained with | Correlation | Reason |
|---|---|---:|---|
| ema50_slope20 | ema20_slope20 | 0.944 | \|correlation\| > 0.9; retained earlier feature ema20_slope20 |
| roc21 | ema20_slope20 | 0.913 | \|correlation\| > 0.9; retained earlier feature ema20_slope20 |

The primary conditions are fixed: (1) close > EMA50 and EMA50 > EMA200; (2) 63-bar relative strength > 0; (3) RSI14 in [50,70]; (4) volume ratio20 >= 1.2; (5) close above the prior 20-bar high. For SET, condition 2 is unavailable and the equal-weight score renormalizes over available conditions; logistic rows require all five and therefore are unavailable when the benchmark is missing.

## Labels and class balance

- Forward labels preserve Phase 1 close-to-close adjusted-return/MFE/MAE windows at 5, 10, and 20 bars. ATR-scaled return divides forward return by ATR14 at signal time.
- Triple barrier uses target/stop 2/1 ATR and 3/1.5 ATR with a 20-bar time stop. A daily candle touching both target and stop is classified stop-first. Labels use future bars only; training labels crossing the holdout boundary are not calculated before freeze.
- Holdout class balance for the selected descriptive candidate (equal\|forward_20\|base): 176106 observations, 94080 positive, 82026 negative, positive rate 53.422%.
- Development label class balance (two-sided round-trip costs already applied to positive/negative class):

| Label | Cost | Observations | Positive | Negative | Positive rate |
|---|---|---:|---:|---:|---:|
| forward_5 | base | 667409 | 336021 | 331388 | 50.347% |
| forward_5 | double | 667409 | 311782 | 355627 | 46.715% |
| forward_10 | base | 667409 | 351187 | 316222 | 52.619% |
| forward_10 | double | 667409 | 334147 | 333262 | 50.066% |
| forward_20 | base | 667029 | 366029 | 301000 | 54.875% |
| forward_20 | double | 667029 | 354596 | 312433 | 53.161% |
| barrier_2_1 | base | 667389 | 255953 | 411436 | 38.351% |
| barrier_2_1 | double | 667389 | 254680 | 412709 | 38.161% |
| barrier_3_1_5 | base | 667335 | 279831 | 387504 | 41.933% |
| barrier_3_1_5 | double | 667335 | 275384 | 391951 | 41.266% |

## Purged expanding validation

Six chronological two-year validation windows use expanding training data. A 20-session gap is required between the last training signal and validation; each retained training label must also end before the validation start. The 2024+ holdout was excluded from development labels and model selection.

| Candidate | Fold | Train dates | Validation dates | Logistic fit rows | Decile spread | HAC p | Monotonic buckets |
|---|---|---|---|---:|---:|---:|---|
| equal|forward_20|base | fold_1 | 2006-10-02–2011-12-02 | 2012-01-03–2013-12-31 | equal | 0.0049 | 0.2367 | no |
| equal|forward_20|base | fold_2 | 2006-10-02–2013-12-03 | 2014-01-02–2015-12-31 | equal | 0.0013 | 0.7500 | no |
| equal|forward_20|base | fold_3 | 2006-10-02–2015-12-03 | 2016-01-04–2017-12-29 | equal | 0.0011 | 0.7813 | no |
| equal|forward_20|base | fold_4 | 2006-10-02–2017-12-01 | 2018-01-02–2019-12-31 | equal | 0.0006 | 0.8791 | no |
| equal|forward_20|base | fold_5 | 2006-10-02–2019-12-03 | 2020-01-02–2021-12-31 | equal | 0.0094 | 0.2789 | no |
| equal|forward_20|base | fold_6 | 2006-10-02–2021-12-03 | 2022-01-03–2023-12-01 | equal | -0.0069 | 0.2763 | no |
| equal|barrier_2_1|base | fold_1 | 2006-10-02–2011-12-02 | 2012-01-03–2013-12-31 | equal | -0.0032 | 0.0583 | no |
| equal|barrier_2_1|base | fold_2 | 2006-10-02–2013-12-03 | 2014-01-02–2015-12-31 | equal | -0.0016 | 0.2539 | no |
| equal|barrier_2_1|base | fold_3 | 2006-10-02–2015-12-03 | 2016-01-04–2017-12-29 | equal | -0.0027 | 0.0908 | no |
| equal|barrier_2_1|base | fold_4 | 2006-10-02–2017-12-01 | 2018-01-02–2019-12-31 | equal | -0.0008 | 0.5982 | no |
| equal|barrier_2_1|base | fold_5 | 2006-10-02–2019-12-03 | 2020-01-02–2021-12-31 | equal | -0.0015 | 0.6578 | no |
| equal|barrier_2_1|base | fold_6 | 2006-10-02–2021-12-03 | 2022-01-03–2023-12-01 | equal | -0.0009 | 0.6833 | no |

The primary evaluation reports decile-10 minus decile-1 daily mean net return. HAC standard errors use a 20-session lag to account for overlapping forward labels. Each fold is shown above for the selected candidate and the best raw-p development candidate.

## Multiple testing

Every predeclared combination was counted: 2 scoring methods × 5 labels × 2 cost profiles = **20 trials**. Cost profiles use Phase 1 assumptions (US 0.1% and SET 0.25% per side) and 2× those rates. Logistic weights are trained only on the corresponding fold's purged training rows. No final-period result was used for selection.

Benjamini–Hochberg is applied across all 20 HAC p-values at alpha 0.05. The best development candidate also receives 1000-resample stationary-bootstrap uncertainty with expected 20-session blocks.

| Variant | Mean daily decile spread | Raw HAC p | BH q | Monotonic folds | Supported |
|---|---:|---:|---:|---:|---|
| equal|forward_5|base | -0.0001 | 0.9056 | 0.9056 | 0/6 | no |
| equal|forward_5|double | -0.0001 | 0.9049 | 0.9056 | 0/6 | no |
| equal|forward_10|base | 0.0006 | 0.6559 | 0.9056 | 0/6 | no |
| equal|forward_10|double | 0.0006 | 0.6568 | 0.9056 | 0/6 | no |
| equal|forward_20|base | 0.0018 | 0.4339 | 0.9056 | 0/6 | no |
| equal|forward_20|double | 0.0018 | 0.4346 | 0.9056 | 0/6 | no |
| equal|barrier_2_1|base | -0.0018 | 0.0394 | 0.3943 | 0/6 | no |
| equal|barrier_2_1|double | -0.0018 | 0.0394 | 0.3943 | 0/6 | no |
| equal|barrier_3_1_5|base | -0.0010 | 0.4548 | 0.9056 | 0/6 | no |
| equal|barrier_3_1_5|double | -0.0010 | 0.4542 | 0.9056 | 0/6 | no |
| logistic|forward_5|base | -0.0010 | 0.2849 | 0.9056 | 0/6 | no |
| logistic|forward_5|double | -0.0005 | 0.5259 | 0.9056 | 0/6 | no |
| logistic|forward_10|base | -0.0008 | 0.6711 | 0.9056 | 0/6 | no |
| logistic|forward_10|double | 0.0010 | 0.5523 | 0.9056 | 0/6 | no |
| logistic|forward_20|base | -0.0006 | 0.8592 | 0.9056 | 0/6 | no |
| logistic|forward_20|double | 0.0009 | 0.7929 | 0.9056 | 0/6 | no |
| logistic|barrier_2_1|base | 0.0002 | 0.8796 | 0.9056 | 0/6 | no |
| logistic|barrier_2_1|double | 0.0001 | 0.8831 | 0.9056 | 0/6 | no |
| logistic|barrier_3_1_5|base | -0.0006 | 0.7026 | 0.9056 | 0/6 | no |
| logistic|barrier_3_1_5|double | -0.0007 | 0.6509 | 0.9056 | 0/6 | no |

Best raw-p variant: equal\|barrier_2_1\|base, spread -0.179%, 95% block-bootstrap CI -0.343% to -0.024%, BH q 0.3943.

## Final-period analysis (exploratory; repeated debug runs)

Final evaluator status: exploratory_repeated_holdout_evaluation; selected variant equal\|forward_20\|base. Evaluated symbol-day rows: 176106; bucket monotonicity: non-monotonic. Results are exploratory because this period was opened in multiple debug runs.

| Score decile | Observations | Hit rate | Mean R | Net expectancy | Profit factor | Max drawdown | 95% block-bootstrap CI |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 18400 | 51.560% | 0.302 | 1.655% | 1.455 | 95.618% | 0.540% to 2.708% |
| 2 | 17304 | 51.791% | 0.322 | 1.781% | 1.473 | 95.442% | 0.500% to 3.092% |
| 3 | 17649 | 53.334% | 0.407 | 1.877% | 1.512 | 97.503% | 0.604% to 2.990% |
| 4 | 17684 | 54.818% | 0.555 | 2.239% | 1.638 | 93.606% | 1.138% to 3.400% |
| 5 | 17304 | 54.646% | 0.543 | 2.310% | 1.666 | 93.329% | 0.926% to 3.593% |
| 6 | 17824 | 53.882% | 0.499 | 2.065% | 1.591 | 97.156% | 0.705% to 3.283% |
| 7 | 17684 | 54.049% | 0.516 | 1.850% | 1.542 | 96.088% | 0.723% to 2.944% |
| 8 | 17649 | 53.697% | 0.499 | 1.840% | 1.527 | 96.696% | 0.471% to 3.141% |
| 9 | 17304 | 53.132% | 0.496 | 1.901% | 1.533 | 96.358% | 0.421% to 3.268% |
| 10 | 17304 | 53.369% | 0.525 | 2.246% | 1.672 | 94.179% | 1.061% to 3.400% |

Top-minus-bottom expectancy: 0.591%; 95% bootstrap CI -0.506% to 1.736%. A monotonic final table is descriptive and does not override development correction.

### Baselines and portfolio simulation

Portfolio uses next-open entry, ATR stop/target/time exit, no same-symbol overlap, 10-session cooldown, max 20 positions, target 1% NAV risk subject to a 100% gross-exposure cap, and market-specific costs. Realized risk may be lower under the cap. Base and doubled costs are reported.

| Portfolio | CAGR | Volatility | Sharpe | Max drawdown | Turnover | Average exposure | Trades |
|---|---:|---:|---:|---:|---:|---:|---:|
| score | -18.179% | 27.114% | -0.572 | 49.421% | 380.871 | 99.697% | 782 |
| score (2x cost) | -33.074% | 28.355% | -1.218 | 69.202% | 382.456 | 99.701% | 774 |
| matchedRandomEntry | -5.968% | 24.505% | -0.119 | 35.422% | 333.150 | 99.860% | 791 |
| matchedRandomEntry (2x cost) | -19.871% | 25.022% | -0.729 | 50.358% | 332.118 | 99.860% | 793 |
| phase1RelativeStrength63 | -3.326% | 8.322% | -0.369 | 13.299% | 3.589 | 10.518% | 4 |
| phase1RelativeStrength63 (2x cost) | -3.460% | 8.327% | -0.386 | 13.343% | 3.590 | 10.527% | 4 |
| spyBuyAndHold | 20.416% | 15.551% | 1.276 | 18.755% | 2.000 | 100.000% | 1 |

SPY is the US passive benchmark. SET benchmark is unavailable for the frozen dataset. Individual-event expectancy and this long-only, exposure-capped simulation do not include borrow, taxes, FX conversion, market impact, or intraday ordering beyond conservative stop-first assumptions.

## Regime and failure table

Final holdout results for the evaluated top score bucket, grouped by global SPY regime, ADX trend/range, ATR-percentile volatility, market, training-return quintile and year. SET market regime inherits the SPY backdrop and is not a SET index regime.

| Group | Observations | Net expectancy | Hit rate | Profit factor |
|---|---:|---:|---:|---:|
| market_regime / bull | 16164 | 2.277% | 53.662% | 1.682 |
| market / US | 13380 | 2.639% | 53.670% | 1.727 |
| trend / trending | 7951 | 2.448% | 53.276% | 1.726 |
| volatility / low | 11428 | 2.176% | 54.296% | 1.672 |
| year / 2024 | 6498 | 2.584% | 54.078% | 1.851 |
| training_return_quintile / q1 | 3313 | 6.528% | 54.573% | 2.152 |
| training_return_quintile / q3 | 3823 | 0.925% | 52.786% | 1.370 |
| training_return_quintile / q4 | 3389 | 0.853% | 50.221% | 1.297 |
| volatility / unavailable | 183 | 21.644% | 60.656% | 4.510 |
| training_return_quintile / q2 | 3755 | 0.570% | 52.224% | 1.203 |
| training_return_quintile / q5 | 2734 | 1.671% | 58.010% | 1.613 |
| trend / ranging | 9323 | 1.915% | 53.438% | 1.576 |
| volatility / high | 5693 | 1.763% | 51.273% | 1.508 |
| market / SET | 3924 | 0.906% | 52.345% | 1.383 |
| market_regime / unavailable | 150 | 1.840% | 56.667% | 2.036 |
| trend / unavailable | 30 | 51.670% | 56.667% | 14.257 |
| training_return_quintile / unavailable | 290 | 14.153% | 55.172% | 3.206 |
| year / 2025 | 6452 | 2.116% | 52.852% | 1.592 |
| market_regime / bear | 990 | 1.799% | 48.081% | 1.490 |
| year / 2026 | 4354 | 1.935% | 53.078% | 1.558 |

| Year | Observations | Net expectancy | Hit rate | Profit factor |
|---|---:|---:|---:|---:|
| 2024 | 6498 | 2.584% | 54.078% | 1.851 |
| 2025 | 6452 | 2.116% | 52.852% | 1.592 |
| 2026 | 4354 | 1.935% | 53.078% | 1.558 |

### Baseline comparison

| Baseline | Observations | Hit rate | Mean R | Net expectancy | Profit factor | Max drawdown |
|---|---:|---:|---:|---:|---:|---:|
| matchedRandomEntry | 17304 | 53.392% | 0.478 | 2.008% | 1.571 | 93.771% |
| phase1RelativeStrength63 | 3485 | 57.159% | 0.821 | 3.136% | 1.950 | 94.530% |
| passiveBuyAndHoldSameSignalRows | 176106 | 53.422% | 0.466 | 1.975% | 1.558 | 94.247% |

## Component verdicts

| Component | Verdict | Reason |
|---|---|---|
| Causal feature pipeline | supported | Prefix and future-mutation tests enforce feature timestamp causality. |
| Forward/triple-barrier labels | supported | Future windows and stop-first same-day ambiguity are explicit and tested. |
| Transparent score | not supported | No variant passed BH-adjusted alpha and the predeclared monotonic-fold rule. |
| Multiple-testing evidence | not supported | 20 predeclared variants; only corrected evidence can support a score. |
| Gradient boosting benchmark | not run | Optional; no dependencies/artifacts shipped. |
| US portfolio | measured_descriptive | Single holdout simulation; not evidence of future performance. |
| SET-relative strength/index benchmark | not supported | Frozen data lacks usable SET index or verified SET ETF history. |
| Large/small-cap comparison | inconclusive | Point-in-time market cap is absent. |
| Delisted-symbol robustness | inconclusive | Delisted price histories are not present; current-list bottom-return quintile is a limited check. |

## Proposed UI response contract

Descriptive-only contract; do not add buy/sell actions. When no component passes correction, score and bucket are null while conditions and measured base rates can still render.

JSON example:
{
  "symbol": "AAPL",
  "asOf": "YYYY-MM-DD",
  "market": "US",
  "score": null,
  "bucket": null,
  "conditions": [
    {
      "id": "trend",
      "th": "แนวโน้มราคา",
      "state": "ข้อมูลตามเงื่อนไข EMA",
      "value": null,
      "available": true
    },
    {
      "id": "relativeStrength",
      "th": "ความแข็งแกร่งเทียบตลาด",
      "state": "มีข้อมูล benchmark SPY",
      "value": null,
      "available": true
    }
  ],
  "historicalStats": null,
  "measuredBaseRate": {
    "label": "equal|forward_20|base",
    "sampleSize": 176106,
    "positiveRate": 0.5342237061769616
  },
  "regimeNote": "แสดง regime จากข้อมูลที่มีและระบุเมื่อ benchmark ขาด",
  "caveat": "ผลย้อนหลัง ไม่รับประกันอนาคต",
  "mode": "descriptive_only"
}

Condition th labels must remain Thai. The mandatory caveat is ผลย้อนหลัง ไม่รับประกันอนาคต.

## Limitations

- Today's listings only; delisted histories and historical index membership are absent. Bottom-quintile survivor robustness is not a survivorship correction.
- Yahoo adjusted-close/action quality is provider-dependent; data remains internal-only. QUBT was excluded because split jumps were inconsistent with adjusted-close history.
- Daily bars only: no intraday volume profile, order-of-events reconstruction, VWAP, slippage model, market impact, borrowing, short availability, FX, taxes, or liquidity capacity model.
- No point-in-time fundamentals/market capitalization; large/small-cap analysis is unavailable.
- No usable SET index or verified SET ETF benchmark in the frozen data. Thai RS is unavailable; do not substitute an equal-weight current constituent list and call it SET.
- Reproduction uses the exact command and content hashes above. Raw files are stored under ignored data/ta/raw/; generated feature manifest and results are local research artifacts.
- ML gradient boosting was not run, and no model artifact or application endpoint was shipped. /api/technical remains a proposed contract only.

