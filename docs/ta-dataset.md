# Technical Analysis dataset and walk-forward results

Generated from the local fetched dataset on 2026-10-01. These are historical research measurements, not a prediction or promise of future returns. Yahoo Finance data and derived analytics remain for internal personal/analytical use only and must not be redistributed.

> **ขอบเขตปัจจุบัน:** รายงานย้อนหลังนี้มีหุ้น SET 63 ตัวรวมกับหุ้นสหรัฐฯ และจึงไม่ตรงกับขอบเขต train ปัจจุบันที่ผู้ใช้ระบุว่าไม่รวมหุ้นไทย ผลรวม/สถิติในเอกสารนี้ไม่ใช่ผลของชุด non-Thai-only หรือชุดข้อมูลทั่วโลก อีกทั้งสิทธิ์ใช้ข้อมูล Yahoo สำหรับ automated collection, model training และแสดงผลในแอปยังไม่ยืนยัน โปรดอย่านำ raw data หรือผลย้อนหลังนี้ไปใช้เป็นชุด train ของผลิตภัณฑ์จนกว่าจะมีสิทธิ์ที่ชัดเจนและสร้างชุดใหม่ตาม allowlist ที่อนุมัติ ดู [audit ขอบเขตและ corpus](ta-data-readiness.md#machine-readable-local-corpus-audit-2026-10-04)

## Dataset

- Source: Yahoo Finance chart via yahoo-finance2 and services/valuationData.js; fetch completed 2026-10-01T13:16:31.040Z.
- Candidate universe: 272 Yahoo symbol candidates (270 verified; 1 returned unusable data; 1 unavailable). It contains 63 distinct .BK symbols. Daily bars fetched: 1,109,345; valid bars used in backtests: 1,104,235 across 269 symbols.
- Raw fetch date span: 2006-10-02 to 2026-10-01. Individual symbol histories vary. The request targeted 20 years; provider history can be shorter.
- SET50 membership is the official SET H1 2026 list; it is not presented as the H2 2026 list because the H2 file was gated behind member login at fetch time.
- `^SET` returned one malformed quote; `^SET50` returned no history. No Thai index benchmark is available in this Yahoo fetch, so SET relative-strength versus SET/SET50 was not tested.
- Yahoo Finance chart data is provided through the existing `yahoo-finance2` client. Its chart endpoint is unofficial/undocumented; provider availability and adjustments can change.
- All original Yahoo rows, split/dividend events, checksum manifest and validation issues are retained locally under ignored `data/ta/`; invalid rows were not modified. Backtest excluded malformed OHLC rows explicitly: 162 rows ({"invalid_ohlc_range":122,"invalid_or_nonpositive_price":40}). Zero/missing volume rows remain for price-only analysis; volume-dependent rules are unavailable when recent required volume is absent or zero.

## Validation report

Validation covered 272 candidate symbols and 1,109,345 stored rows: 7,980 issue occurrences. Counts are occurrences and may overlap on the same bar. Gaps over five weekdays, duplicate dates and non-monotonic dates: 0.

| Issue type | Occurrences |
|---|---:|
| non_positive_price | 3 |
| ohlc_outside_range | 123 |
| zero_volume | 7652 |
| invalid_price | 160 |
| missing_volume | 40 |
| split_day_jump_over_40_percent | 2 |

The 7,652 zero-volume observations are not deleted or imputed. Split-associated raw price jumps are preserved and marked for review. QUBT has two split-day jumps (2007-08-29: 1:100; 2018-07-03: 1:200) while provider adjusted close equals raw close near the events, so QUBT was excluded from research pending resolved adjusted history. No split or dividend adjustment was applied to OHLC.

| Excluded symbol | Reason |
|---|---|
| ^SET | Yahoo returned bars but none have usable positive OHLC values |
| ^SET50 | No data found, symbol may be delisted |
| QUBT | unadjusted_split_jumps_with_actions |

## Reproducible method

- Rules use fixed defaults; there was no parameter tuning. Each symbol is split chronologically by its valid-bar count: first 60% train, next 20% validation, final 20% test. The final segment was evaluated once after rules were frozen.
- A rule at close of bar t enters at bar t+1 open. Default exit is close after 10 holding-day intervals, or stop first. One position per symbol at a time; same-day stop fills assume adverse opening gaps. When a daily bar also reaches a stop, the stop is applied before any later target logic.
- Signals without enough remaining bars for the full 10-bar horizon are excluded at each split boundary; no trade is silently shortened. Random entries follow the same rule.
- Returns use entry notional: long return = exit/entry - 1; short return = 1 - exit/entry. Each side's percentage fee is applied to that side's adjusted notional, so round-trip cost is fee × (entry notional + exit notional). Portfolio sleeves mark linear P&L against entry notional and charge fees at entry and exit.
- Both-side transaction costs: US 0.1% per side and SET 0.25% per side. The SET rate is the assumption explicitly supplied in the prompt, not an official exchange fee quotation. No slippage, taxes, borrow fees, FX conversion, short availability or market-impact model is added.
- Labeling separately produces 5/10/20-bar forward returns and MFE/MAE using adjusted-close ratios when present; adjusted factors scale future OHLC for labels. Backtest fills use raw OHLC, while measured P&L and daily portfolio marking use provider adjusted-price ratios where present; this does not change executable fill prices.
- Average R uses net trade return divided by a fallback 2% entry-price risk because these indicator rules do not supply rule-specific structural stops. This is a study convention, not an optimized stop.
- Pooled portfolio drawdown/equity return uses daily marked positions in equal-weight symbol sleeves, with cash flat when a sleeve has no position. Per-symbol CSV drawdown is measured on closed-trade equity, so it does not show interim mark-to-market drawdown inside an open trade.
- Random-entry baseline is deterministic per symbol/rule and uses the same side, nominal holding period and target signal count, subject to no-overlap. Buy-and-hold baselines use the same holdout window; the 10-bar passive baseline is also reported for horizon comparability. These baselines are descriptive, not significance tests.
- Regimes use ADX14 >=25 versus <25, realized volatility20 above/below its trailing 120-observation median, and close versus SMA200. Unknown warm-up periods are left unknown.
- The table evaluates the exact fixed event predicates in `services/ta/signals.js`. In particular, ADX directional events require a +DI/-DI cross with ADX >=25, and confirmed double-top/bottom neckline breaks also require valid recent volume and volume_ratio20 >=1.2. A listed rule name alone does not imply a broader textbook setup.
- No broad market statistics are inferred from current constituents as if they were historical membership. Current-list survivorship means individual-symbol and pooled results can be biased.

## Independent implementation check

Existing EMA/RSI/ATR/MACD are compared with a second implementation using a deterministic 301-bar fixture. Maximum absolute deviation: {"ema20":0,"rsi14":0,"atr14":0,"macdLine":0,"macdSignal":0,"macdHistogram":0}. The test fixture uses SMA-seeded EMA and Wilder smoothing; this confirms arithmetic consistency, not market predictiveness.

## Baselines

| Baseline | Trades/symbols | Hit rate | Average net return | Profit factor | Max drawdown | Equity return |
|---|---:|---:|---:|---:|---:|---:|
| Buy and hold through each symbol's full test segment | 269 | 75.09% | 102.54% | 17.05 | 18.18% | 102.54% |
| Passive 10-bar hold per symbol | 269 | 50.93% | -0.09% | 0.97 | 3.25% | -0.09% |

## Pooled results by rule

Net expectancy and hit rate include transaction costs. Profit factor is gross positive trade returns divided by absolute gross negative trade returns. Pooled drawdown is daily marked equal-weight sleeve portfolio drawdown. Random entry expectation is shown as a comparator. Results below include every automatically testable rule; patterns marked unavailable below are not counted as zero-edge evidence.

| Rule | Train signals | Train expectancy | Validation signals / expectancy | Test signals | Test expectancy | Avg R | Hit rate | Profit factor | Max drawdown | Signals / symbol-year | Random expectancy |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| ema20_50_bull_cross | 5990 | -0.06% | 2183 / -0.02% | 2131 | 0.18% | 0.09 | 31.07% | 1.11 | 1.67% | 2.41 | 0.11% |
| ema20_50_bear_cross | 5988 | -0.61% | 2223 / -0.30% | 2084 | -0.51% | -0.26 | 23.99% | 0.71 | 4.02% | 2.36 | -0.54% |
| rsi_oversold_recovery | 6715 | -0.19% | 2522 / 0.04% | 2529 | -0.19% | -0.09 | 26.73% | 0.89 | 2.90% | 2.86 | -0.08% |
| rsi_overbought_fall | 11252 | -0.73% | 3428 / -0.34% | 3723 | -0.64% | -0.32 | 23.37% | 0.65 | 8.57% | 4.21 | -0.61% |
| macd_bull_cross | 24949 | -0.04% | 8198 / -0.13% | 8477 | -0.04% | -0.02 | 28.23% | 0.98 | 4.11% | 9.59 | 0.02% |
| macd_bear_cross | 25086 | -0.52% | 8238 / -0.18% | 8511 | -0.67% | -0.33 | 22.76% | 0.63 | 19.04% | 9.62 | -0.55% |
| bollinger_lower_reentry | 16731 | -0.08% | 6131 / 0.03% | 5780 | -0.14% | -0.07 | 28.03% | 0.92 | 4.67% | 6.54 | -0.05% |
| bollinger_upper_reentry | 20868 | -0.60% | 6638 / -0.31% | 6872 | -0.56% | -0.28 | 24.17% | 0.68 | 12.95% | 7.77 | -0.60% |
| donchian_20_breakout | 21285 | -0.10% | 7042 / -0.18% | 7096 | -0.03% | -0.01 | 27.61% | 0.98 | 3.81% | 8.02 | 0.01% |
| donchian_20_breakdown | 16094 | -0.53% | 5949 / -0.44% | 5807 | -0.72% | -0.36 | 20.94% | 0.61 | 14.80% | 6.57 | -0.48% |
| volume_confirmed_breakout | 9935 | -0.14% | 2992 / -0.31% | 2770 | 0.07% | 0.04 | 25.78% | 1.04 | 1.19% | 3.13 | 0.06% |
| stochastic_bull_cross | 17668 | 0.00% | 6608 / -0.02% | 6491 | -0.01% | -0.00 | 26.98% | 1.00 | 3.63% | 7.34 | 0.07% |
| stochastic_bear_cross | 24200 | -0.57% | 8059 / -0.33% | 8034 | -0.55% | -0.28 | 24.46% | 0.69 | 15.21% | 9.08 | -0.65% |
| supertrend_bull_flip | 9200 | -0.06% | 3191 / -0.16% | 3226 | 0.02% | 0.01 | 28.08% | 1.01 | 1.99% | 3.65 | 0.03% |
| supertrend_bear_flip | 9308 | -0.69% | 3225 / -0.32% | 3201 | -0.64% | -0.32 | 23.62% | 0.64 | 7.46% | 3.62 | -0.48% |
| bullish_engulfing | 22206 | -0.03% | 7131 / -0.07% | 7321 | -0.06% | -0.03 | 27.17% | 0.96 | 5.62% | 8.28 | -0.07% |
| bearish_engulfing | 24856 | -0.58% | 8302 / -0.51% | 7859 | -0.56% | -0.28 | 24.07% | 0.69 | 14.52% | 8.89 | -0.57% |
| double_bottom_breakout | 4358 | -0.14% | 1439 / -0.27% | 1384 | 0.33% | 0.17 | 28.11% | 1.20 | 0.95% | 1.57 | -0.01% |
| double_top_breakdown | 4334 | -0.49% | 1689 / -0.01% | 1296 | -0.67% | -0.34 | 21.76% | 0.63 | 3.27% | 1.47 | -0.73% |
| adx_directional_trend | 4059 | -0.30% | 1338 / 0.03% | 1366 | -0.16% | -0.08 | 28.26% | 0.90 | 1.39% | 1.54 | 0.16% |
| adx_bearish_directional_trend | 4694 | -0.72% | 1495 / -0.50% | 1546 | -0.53% | -0.26 | 23.67% | 0.71 | 2.98% | 1.75 | -0.61% |
| cci_oversold_recovery | 27010 | 0.01% | 9478 / -0.00% | 9334 | -0.02% | -0.01 | 27.37% | 0.99 | 3.56% | 10.56 | -0.01% |
| cci_overbought_fall | 32254 | -0.57% | 10696 / -0.33% | 10647 | -0.55% | -0.27 | 24.06% | 0.69 | 19.38% | 12.04 | -0.57% |
| williams_oversold_recovery | 36319 | -0.03% | 12786 / 0.01% | 12380 | -0.10% | -0.05 | 26.74% | 0.94 | 7.08% | 14.00 | -0.02% |
| williams_overbought_fall | 41509 | -0.56% | 13672 / -0.27% | 13723 | -0.55% | -0.28 | 23.72% | 0.69 | 24.75% | 15.52 | -0.53% |
| mfi_oversold_recovery | 5028 | -0.17% | 1807 / 0.03% | 1505 | -0.07% | -0.04 | 25.65% | 0.96 | 1.64% | 1.70 | -0.24% |
| mfi_overbought_fall | 8365 | -0.75% | 2497 / -0.45% | 2308 | -0.64% | -0.32 | 23.48% | 0.64 | 5.44% | 2.61 | -0.60% |
| cmf_bull_cross | 23886 | -0.02% | 8471 / -0.09% | 7861 | -0.08% | -0.04 | 26.68% | 0.95 | 4.49% | 8.89 | 0.04% |
| cmf_bear_cross | 24004 | -0.51% | 8419 / -0.36% | 7886 | -0.65% | -0.33 | 22.31% | 0.64 | 17.79% | 8.92 | -0.56% |
| obv_bull_slope_cross | 24669 | 0.03% | 8489 / 0.07% | 8061 | 0.01% | 0.01 | 27.89% | 1.01 | 4.10% | 9.12 | 0.05% |
| obv_bear_slope_cross | 24763 | -0.51% | 8570 / -0.36% | 7991 | -0.52% | -0.26 | 23.45% | 0.70 | 14.40% | 9.04 | -0.50% |
| psar_bull_flip | 27721 | -0.02% | 9267 / -0.06% | 9308 | -0.03% | -0.01 | 27.84% | 0.98 | 4.79% | 10.53 | -0.02% |
| psar_bear_flip | 27391 | -0.53% | 9178 / -0.18% | 9209 | -0.58% | -0.29 | 23.61% | 0.68 | 17.97% | 10.41 | -0.56% |
| keltner_upper_breakout | 14676 | -0.11% | 4705 / -0.28% | 4925 | 0.08% | 0.04 | 28.49% | 1.05 | 1.85% | 5.57 | 0.14% |
| keltner_lower_breakdown | 10496 | -0.58% | 3981 / -0.45% | 3703 | -0.76% | -0.38 | 20.77% | 0.59 | 10.20% | 4.19 | -0.50% |
| squeeze_up_breakout | 7087 | -0.02% | 2297 / 0.06% | 2307 | -0.11% | -0.05 | 28.31% | 0.93 | 1.68% | 2.61 | 0.13% |
| squeeze_down_breakout | 5307 | -0.47% | 1967 / -0.43% | 2085 | -0.60% | -0.30 | 23.84% | 0.66 | 5.12% | 2.36 | -0.45% |
| ichimoku_bull_cloud_break | 7424 | 0.01% | 2674 / -0.05% | 2597 | 0.17% | 0.09 | 29.80% | 1.11 | 1.23% | 2.94 | 0.12% |
| ichimoku_bear_cloud_break | 7507 | -0.49% | 2635 / -0.41% | 2450 | -0.59% | -0.30 | 23.76% | 0.67 | 5.72% | 2.77 | -0.60% |
| hammer_after_decline | 14641 | 0.04% | 4774 / 0.02% | 4555 | 0.02% | 0.01 | 28.87% | 1.01 | 2.75% | 5.15 | 0.04% |
| shooting_star_after_rally | 14124 | -0.58% | 4732 / -0.48% | 4826 | -0.59% | -0.29 | 23.93% | 0.67 | 10.32% | 5.46 | -0.65% |
| morning_star | 29590 | 0.01% | 10051 / -0.14% | 9599 | -0.04% | -0.02 | 27.83% | 0.98 | 4.97% | 10.85 | 0.11% |
| evening_star | 27798 | -0.48% | 9378 / -0.46% | 9321 | -0.59% | -0.30 | 22.92% | 0.67 | 18.71% | 10.54 | -0.60% |
| rsi_regular_divergence_bull | 3980 | -0.01% | 1443 / 0.18% | 1455 | 0.02% | 0.01 | 27.35% | 1.01 | 0.89% | 1.65 | 0.15% |
| rsi_regular_divergence_bear | 7310 | -0.52% | 2451 / -0.32% | 2584 | -0.54% | -0.27 | 24.07% | 0.69 | 5.29% | 2.92 | -0.52% |
| relative_strength_63_cross | 10765 | 0.01% | 3749 / 0.01% | 3544 | 0.43% | 0.21 | 30.19% | 1.27 | 1.08% | 4.01 | 0.16% |
| weekly_trend_ema20_cross | 4421 | -0.09% | 1611 / 0.02% | 1581 | 0.30% | 0.15 | 32.19% | 1.20 | 1.30% | 1.79 | 0.02% |
| weekly_trend_ema20_bear_cross | 3953 | -0.60% | 1552 / -0.25% | 1442 | -0.54% | -0.27 | 23.93% | 0.70 | 2.92% | 1.63 | -0.63% |
| vwap_intraday | Not objectively testable from daily OHLCV | — | — | — | — | — | — |
| volume_profile | Not objectively testable from daily OHLCV | — | — | — | — | — | — |
| sector_rotation | Not objectively testable from daily OHLCV | — | — | — | — | — | — |
| breadth_regime | Not objectively testable from daily OHLCV | — | — | — | — | — | — |
| elliott_wave | Not objectively testable from daily OHLCV | — | — | — | — | — | — |
| wyckoff_vsa | Not objectively testable from daily OHLCV | — | — | — | — | — | — |

## Rule data availability

The harness generated 54 rule definitions. 48 could be computed on at least one symbol; rules with a market-specific or data limitation are explicitly reported below and in the symbol-level CSV.

| Rule | Tested symbols | Unavailable symbols | Statuses |
|---|---:|---:|---|
| relative_strength_63_cross | 206 | 63 | benchmark_missing: 63 |
| vwap_intraday | 0 | 269 | unavailable_daily_ohlcv: 269 |
| volume_profile | 0 | 269 | unavailable_daily_ohlcv: 269 |
| sector_rotation | 0 | 269 | requires_historical_sector_membership: 269 |
| breadth_regime | 0 | 269 | requires_point_in_time_breadth_universe: 269 |
| elliott_wave | 0 | 269 | low_objectivity_no_auto_trade: 269 |
| wyckoff_vsa | 0 | 269 | subjective_checklist_no_auto_trade: 269 |

## Regime results (final test)

Each row reports all trades for that rule in the indicated regime bucket; small sample sizes and selection effects are not adjusted.

| Rule | Dimension | Regime | Trades | Net expectancy | Hit rate | Profit factor |
|---|---|---|---:|---:|---:|---:|
| adx_bearish_directional_trend | market | bear | 432 | -0.39% | 23.38% | 0.79 |
| adx_bearish_directional_trend | market | bull | 1114 | -0.58% | 23.79% | 0.67 |
| adx_bearish_directional_trend | trend | trending | 1546 | -0.53% | 23.67% | 0.71 |
| adx_bearish_directional_trend | volatility | high_volatility | 916 | -0.53% | 22.16% | 0.71 |
| adx_bearish_directional_trend | volatility | low_volatility | 630 | -0.52% | 25.87% | 0.70 |
| adx_directional_trend | market | bear | 682 | 0.08% | 30.35% | 1.05 |
| adx_directional_trend | market | bull | 684 | -0.40% | 26.17% | 0.76 |
| adx_directional_trend | trend | trending | 1366 | -0.16% | 28.26% | 0.90 |
| adx_directional_trend | volatility | high_volatility | 929 | -0.06% | 28.96% | 0.96 |
| adx_directional_trend | volatility | low_volatility | 437 | -0.37% | 26.77% | 0.78 |
| bearish_engulfing | market | bear | 3355 | -0.64% | 23.16% | 0.65 |
| bearish_engulfing | market | bull | 4504 | -0.50% | 24.76% | 0.71 |
| bearish_engulfing | trend | ranging | 4740 | -0.54% | 23.84% | 0.70 |
| bearish_engulfing | trend | trending | 3119 | -0.59% | 24.43% | 0.67 |
| bearish_engulfing | volatility | high_volatility | 3739 | -0.60% | 23.29% | 0.67 |
| bearish_engulfing | volatility | low_volatility | 4120 | -0.52% | 24.78% | 0.70 |
| bollinger_lower_reentry | market | bear | 3597 | -0.18% | 27.19% | 0.89 |
| bollinger_lower_reentry | market | bull | 2183 | -0.07% | 29.41% | 0.96 |
| bollinger_lower_reentry | trend | ranging | 3394 | -0.02% | 29.64% | 0.99 |
| bollinger_lower_reentry | trend | trending | 2386 | -0.31% | 25.73% | 0.82 |
| bollinger_lower_reentry | volatility | high_volatility | 3081 | -0.08% | 27.62% | 0.95 |
| bollinger_lower_reentry | volatility | low_volatility | 2699 | -0.20% | 28.49% | 0.88 |
| bollinger_upper_reentry | market | bear | 1704 | -0.45% | 24.59% | 0.75 |
| bollinger_upper_reentry | market | bull | 5168 | -0.59% | 24.03% | 0.66 |
| bollinger_upper_reentry | trend | ranging | 3875 | -0.52% | 24.75% | 0.70 |
| bollinger_upper_reentry | trend | trending | 2997 | -0.61% | 23.42% | 0.66 |
| bollinger_upper_reentry | volatility | high_volatility | 3383 | -0.61% | 22.29% | 0.66 |
| bollinger_upper_reentry | volatility | low_volatility | 3489 | -0.51% | 26.00% | 0.71 |
| bullish_engulfing | market | bear | 3199 | -0.09% | 25.32% | 0.95 |
| bullish_engulfing | market | bull | 4122 | -0.04% | 28.60% | 0.98 |
| bullish_engulfing | trend | ranging | 4448 | 0.05% | 27.86% | 1.03 |
| bullish_engulfing | trend | trending | 2873 | -0.24% | 26.11% | 0.86 |
| bullish_engulfing | volatility | high_volatility | 3617 | -0.11% | 25.99% | 0.93 |
| bullish_engulfing | volatility | low_volatility | 3704 | -0.01% | 28.32% | 0.99 |
| cci_overbought_fall | market | bear | 3199 | -0.62% | 22.51% | 0.67 |
| cci_overbought_fall | market | bull | 7448 | -0.52% | 24.73% | 0.70 |
| cci_overbought_fall | trend | ranging | 6044 | -0.49% | 24.62% | 0.72 |
| cci_overbought_fall | trend | trending | 4603 | -0.63% | 23.33% | 0.66 |
| cci_overbought_fall | volatility | high_volatility | 5113 | -0.59% | 22.30% | 0.67 |
| cci_overbought_fall | volatility | low_volatility | 5534 | -0.51% | 25.70% | 0.71 |
| cci_oversold_recovery | market | bear | 5266 | -0.10% | 26.34% | 0.94 |
| cci_oversold_recovery | market | bull | 4068 | 0.07% | 28.71% | 1.05 |
| cci_oversold_recovery | trend | ranging | 5591 | 0.13% | 28.26% | 1.08 |
| cci_oversold_recovery | trend | trending | 3743 | -0.25% | 26.05% | 0.86 |
| cci_oversold_recovery | volatility | high_volatility | 4878 | 0.05% | 27.84% | 1.03 |
| cci_oversold_recovery | volatility | low_volatility | 4456 | -0.11% | 26.86% | 0.94 |
| cmf_bear_cross | market | bear | 3372 | -0.75% | 20.67% | 0.60 |
| cmf_bear_cross | market | bull | 4514 | -0.58% | 23.53% | 0.68 |
| cmf_bear_cross | trend | ranging | 5313 | -0.61% | 23.04% | 0.66 |
| cmf_bear_cross | trend | trending | 2573 | -0.74% | 20.79% | 0.61 |
| cmf_bear_cross | volatility | high_volatility | 4106 | -0.79% | 20.34% | 0.58 |
| cmf_bear_cross | volatility | low_volatility | 3780 | -0.50% | 24.44% | 0.72 |
| cmf_bull_cross | market | bear | 3404 | 0.02% | 26.32% | 1.01 |
| cmf_bull_cross | market | bull | 4457 | -0.15% | 26.95% | 0.91 |
| cmf_bull_cross | trend | ranging | 5375 | 0.05% | 27.55% | 1.03 |
| cmf_bull_cross | trend | trending | 2486 | -0.36% | 24.78% | 0.79 |
| cmf_bull_cross | volatility | high_volatility | 4302 | -0.08% | 26.43% | 0.95 |
| cmf_bull_cross | volatility | low_volatility | 3559 | -0.08% | 26.97% | 0.95 |
| donchian_20_breakdown | market | bear | 3763 | -0.78% | 20.33% | 0.59 |
| donchian_20_breakdown | market | bull | 2044 | -0.61% | 22.06% | 0.66 |
| donchian_20_breakdown | trend | ranging | 3849 | -0.61% | 21.82% | 0.67 |
| donchian_20_breakdown | trend | trending | 1958 | -0.92% | 19.20% | 0.52 |
| donchian_20_breakdown | volatility | high_volatility | 3079 | -0.87% | 18.64% | 0.55 |
| donchian_20_breakdown | volatility | low_volatility | 2728 | -0.55% | 23.53% | 0.70 |
| donchian_20_breakout | market | bear | 1643 | 0.04% | 26.54% | 1.03 |
| donchian_20_breakout | market | bull | 5453 | -0.05% | 27.93% | 0.97 |
| donchian_20_breakout | trend | ranging | 4549 | 0.14% | 29.08% | 1.09 |
| donchian_20_breakout | trend | trending | 2547 | -0.33% | 24.97% | 0.81 |
| donchian_20_breakout | volatility | high_volatility | 3620 | 0.17% | 28.51% | 1.10 |
| donchian_20_breakout | volatility | low_volatility | 3476 | -0.23% | 26.67% | 0.86 |
| double_bottom_breakout | market | bear | 355 | 0.01% | 23.94% | 1.01 |
| double_bottom_breakout | market | bull | 1029 | 0.44% | 29.54% | 1.28 |
| double_bottom_breakout | trend | ranging | 1007 | 0.38% | 28.80% | 1.23 |
| double_bottom_breakout | trend | trending | 377 | 0.20% | 26.26% | 1.12 |
| double_bottom_breakout | volatility | high_volatility | 778 | 0.30% | 28.66% | 1.19 |
| double_bottom_breakout | volatility | low_volatility | 606 | 0.37% | 27.39% | 1.22 |
| double_top_breakdown | market | bear | 831 | -0.88% | 19.86% | 0.54 |
| double_top_breakdown | market | bull | 465 | -0.31% | 25.16% | 0.82 |
| double_top_breakdown | trend | ranging | 917 | -0.51% | 23.77% | 0.72 |
| double_top_breakdown | trend | trending | 379 | -1.08% | 16.89% | 0.44 |
| double_top_breakdown | volatility | high_volatility | 801 | -0.93% | 17.85% | 0.51 |
| double_top_breakdown | volatility | low_volatility | 495 | -0.25% | 28.08% | 0.85 |
| ema20_50_bear_cross | market | bear | 1089 | -0.55% | 23.42% | 0.70 |
| ema20_50_bear_cross | market | bull | 995 | -0.48% | 24.62% | 0.72 |
| ema20_50_bear_cross | trend | ranging | 1652 | -0.44% | 24.58% | 0.75 |
| ema20_50_bear_cross | trend | trending | 432 | -0.78% | 21.76% | 0.57 |
| ema20_50_bear_cross | volatility | high_volatility | 1152 | -0.67% | 21.96% | 0.63 |
| ema20_50_bear_cross | volatility | low_volatility | 932 | -0.32% | 26.50% | 0.81 |
| ema20_50_bull_cross | market | bear | 809 | -0.10% | 27.56% | 0.95 |
| ema20_50_bull_cross | market | bull | 1322 | 0.34% | 33.21% | 1.23 |
| ema20_50_bull_cross | trend | ranging | 1783 | 0.17% | 31.18% | 1.10 |
| ema20_50_bull_cross | trend | trending | 348 | 0.23% | 30.46% | 1.14 |
| ema20_50_bull_cross | volatility | high_volatility | 1191 | 0.15% | 31.82% | 1.10 |
| ema20_50_bull_cross | volatility | low_volatility | 940 | 0.21% | 30.11% | 1.13 |
| evening_star | market | bear | 3937 | -0.68% | 21.13% | 0.64 |
| evening_star | market | bull | 5384 | -0.53% | 24.22% | 0.70 |
| evening_star | trend | ranging | 5768 | -0.51% | 23.73% | 0.71 |
| evening_star | trend | trending | 3553 | -0.73% | 21.59% | 0.61 |
| evening_star | volatility | high_volatility | 4641 | -0.68% | 21.14% | 0.63 |
| evening_star | volatility | low_volatility | 4680 | -0.51% | 24.68% | 0.71 |
| hammer_after_decline | market | bear | 2166 | 0.07% | 28.81% | 1.04 |
| hammer_after_decline | market | bull | 2389 | -0.04% | 28.92% | 0.98 |
| hammer_after_decline | trend | ranging | 2748 | 0.10% | 29.59% | 1.06 |
| hammer_after_decline | trend | trending | 1807 | -0.11% | 27.78% | 0.94 |
| hammer_after_decline | volatility | high_volatility | 2171 | -0.01% | 27.73% | 0.99 |
| hammer_after_decline | volatility | low_volatility | 2384 | 0.04% | 29.91% | 1.02 |
| ichimoku_bear_cloud_break | market | bear | 1232 | -0.65% | 23.30% | 0.64 |
| ichimoku_bear_cloud_break | market | bull | 1218 | -0.53% | 24.22% | 0.70 |
| ichimoku_bear_cloud_break | trend | ranging | 2085 | -0.55% | 23.93% | 0.69 |
| ichimoku_bear_cloud_break | trend | trending | 365 | -0.81% | 22.74% | 0.55 |
| ichimoku_bear_cloud_break | volatility | high_volatility | 1344 | -0.80% | 20.98% | 0.57 |
| ichimoku_bear_cloud_break | volatility | low_volatility | 1106 | -0.34% | 27.12% | 0.80 |
| ichimoku_bull_cloud_break | market | bear | 930 | 0.13% | 28.82% | 1.08 |
| ichimoku_bull_cloud_break | market | bull | 1667 | 0.20% | 30.35% | 1.12 |
| ichimoku_bull_cloud_break | trend | ranging | 2299 | 0.13% | 29.58% | 1.08 |
| ichimoku_bull_cloud_break | trend | trending | 298 | 0.53% | 31.54% | 1.33 |
| ichimoku_bull_cloud_break | volatility | high_volatility | 1448 | 0.17% | 30.25% | 1.10 |
| ichimoku_bull_cloud_break | volatility | low_volatility | 1149 | 0.18% | 29.24% | 1.11 |
| keltner_lower_breakdown | market | bear | 2813 | -0.76% | 20.73% | 0.60 |
| keltner_lower_breakdown | market | bull | 890 | -0.76% | 20.90% | 0.58 |
| keltner_lower_breakdown | trend | ranging | 2157 | -0.62% | 21.97% | 0.66 |
| keltner_lower_breakdown | trend | trending | 1546 | -0.95% | 19.08% | 0.50 |
| keltner_lower_breakdown | volatility | high_volatility | 2248 | -0.93% | 18.91% | 0.52 |
| keltner_lower_breakdown | volatility | low_volatility | 1455 | -0.50% | 23.64% | 0.72 |
| keltner_upper_breakout | market | bear | 823 | -0.10% | 25.39% | 0.95 |
| keltner_upper_breakout | market | bull | 4102 | 0.11% | 29.11% | 1.07 |
| keltner_upper_breakout | trend | ranging | 2861 | 0.33% | 30.37% | 1.21 |
| keltner_upper_breakout | trend | trending | 2064 | -0.28% | 25.87% | 0.84 |
| keltner_upper_breakout | volatility | high_volatility | 2725 | 0.20% | 29.06% | 1.12 |
| keltner_upper_breakout | volatility | low_volatility | 2200 | -0.08% | 27.77% | 0.95 |
| macd_bear_cross | market | bear | 3484 | -0.79% | 21.41% | 0.58 |
| macd_bear_cross | market | bull | 5027 | -0.59% | 23.69% | 0.67 |
| macd_bear_cross | trend | ranging | 5257 | -0.61% | 23.34% | 0.66 |
| macd_bear_cross | trend | trending | 3254 | -0.76% | 21.82% | 0.59 |
| macd_bear_cross | volatility | high_volatility | 4273 | -0.74% | 20.99% | 0.60 |
| macd_bear_cross | volatility | low_volatility | 4238 | -0.60% | 24.54% | 0.66 |
| macd_bull_cross | market | bear | 3601 | -0.04% | 27.02% | 0.97 |
| macd_bull_cross | market | bull | 4876 | -0.04% | 29.12% | 0.98 |
| macd_bull_cross | trend | ranging | 5541 | 0.02% | 28.64% | 1.01 |
| macd_bull_cross | trend | trending | 2936 | -0.16% | 27.45% | 0.91 |
| macd_bull_cross | volatility | high_volatility | 4571 | 0.05% | 28.86% | 1.03 |
| macd_bull_cross | volatility | low_volatility | 3906 | -0.14% | 27.50% | 0.92 |
| mfi_overbought_fall | market | bear | 463 | -0.57% | 25.05% | 0.68 |
| mfi_overbought_fall | market | bull | 1845 | -0.66% | 23.09% | 0.63 |
| mfi_overbought_fall | trend | ranging | 766 | -0.60% | 24.93% | 0.65 |
| mfi_overbought_fall | trend | trending | 1542 | -0.66% | 22.76% | 0.63 |
| mfi_overbought_fall | volatility | high_volatility | 1091 | -0.81% | 20.53% | 0.56 |
| mfi_overbought_fall | volatility | low_volatility | 1217 | -0.49% | 26.13% | 0.72 |
| mfi_oversold_recovery | market | bear | 1098 | -0.14% | 24.32% | 0.92 |
| mfi_oversold_recovery | market | bull | 407 | 0.09% | 29.24% | 1.06 |
| mfi_oversold_recovery | trend | ranging | 527 | 0.41% | 29.60% | 1.25 |
| mfi_oversold_recovery | trend | trending | 978 | -0.34% | 23.52% | 0.81 |
| mfi_oversold_recovery | volatility | high_volatility | 822 | -0.27% | 24.57% | 0.84 |
| mfi_oversold_recovery | volatility | low_volatility | 683 | 0.17% | 26.94% | 1.10 |
| morning_star | market | bear | 3859 | 0.04% | 27.08% | 1.02 |
| morning_star | market | bull | 5740 | -0.10% | 28.33% | 0.94 |
| morning_star | trend | ranging | 5954 | 0.06% | 28.65% | 1.04 |
| morning_star | trend | trending | 3645 | -0.20% | 26.47% | 0.88 |
| morning_star | volatility | high_volatility | 4792 | 0.07% | 28.63% | 1.04 |
| morning_star | volatility | low_volatility | 4807 | -0.15% | 27.02% | 0.91 |
| obv_bear_slope_cross | market | bear | 3445 | -0.58% | 22.03% | 0.68 |
| obv_bear_slope_cross | market | bull | 4546 | -0.48% | 24.53% | 0.72 |
| obv_bear_slope_cross | trend | ranging | 5830 | -0.54% | 23.10% | 0.69 |
| obv_bear_slope_cross | trend | trending | 2161 | -0.47% | 24.39% | 0.73 |
| obv_bear_slope_cross | volatility | high_volatility | 4070 | -0.65% | 21.13% | 0.65 |
| obv_bear_slope_cross | volatility | low_volatility | 3921 | -0.40% | 25.86% | 0.77 |
| obv_bull_slope_cross | market | bear | 3583 | 0.13% | 27.41% | 1.08 |
| obv_bull_slope_cross | market | bull | 4478 | -0.09% | 28.27% | 0.95 |
| obv_bull_slope_cross | trend | ranging | 5960 | 0.15% | 28.69% | 1.09 |
| obv_bull_slope_cross | trend | trending | 2101 | -0.37% | 25.61% | 0.79 |
| obv_bull_slope_cross | volatility | high_volatility | 4295 | 0.06% | 27.85% | 1.04 |
| obv_bull_slope_cross | volatility | low_volatility | 3766 | -0.05% | 27.93% | 0.97 |
| psar_bear_flip | market | bear | 3765 | -0.64% | 22.34% | 0.65 |
| psar_bear_flip | market | bull | 5444 | -0.53% | 24.49% | 0.70 |
| psar_bear_flip | trend | ranging | 5514 | -0.52% | 24.34% | 0.70 |
| psar_bear_flip | trend | trending | 3695 | -0.67% | 22.52% | 0.63 |
| psar_bear_flip | volatility | high_volatility | 4369 | -0.66% | 21.31% | 0.64 |
| psar_bear_flip | volatility | low_volatility | 4840 | -0.51% | 25.68% | 0.71 |
| psar_bull_flip | market | bear | 3801 | -0.01% | 26.57% | 0.99 |
| psar_bull_flip | market | bull | 5507 | -0.04% | 28.71% | 0.98 |
| psar_bull_flip | trend | ranging | 5756 | -0.03% | 27.64% | 0.98 |
| psar_bull_flip | trend | trending | 3552 | -0.03% | 28.15% | 0.98 |
| psar_bull_flip | volatility | high_volatility | 4722 | 0.06% | 28.23% | 1.04 |
| psar_bull_flip | volatility | low_volatility | 4586 | -0.12% | 27.43% | 0.93 |
| relative_strength_63_cross | market | bear | 1060 | 0.51% | 26.04% | 1.30 |
| relative_strength_63_cross | market | bull | 2484 | 0.40% | 31.96% | 1.26 |
| relative_strength_63_cross | trend | ranging | 2682 | 0.39% | 29.34% | 1.25 |
| relative_strength_63_cross | trend | trending | 862 | 0.56% | 32.83% | 1.37 |
| relative_strength_63_cross | volatility | high_volatility | 1867 | 0.37% | 30.85% | 1.24 |
| relative_strength_63_cross | volatility | low_volatility | 1677 | 0.49% | 29.46% | 1.31 |
| rsi_overbought_fall | market | bear | 315 | -0.47% | 23.17% | 0.75 |
| rsi_overbought_fall | market | bull | 3408 | -0.66% | 23.39% | 0.63 |
| rsi_overbought_fall | trend | ranging | 693 | -0.58% | 24.82% | 0.67 |
| rsi_overbought_fall | trend | trending | 3030 | -0.66% | 23.04% | 0.64 |
| rsi_overbought_fall | volatility | high_volatility | 1880 | -0.65% | 22.02% | 0.65 |
| rsi_overbought_fall | volatility | low_volatility | 1843 | -0.64% | 24.74% | 0.64 |
| rsi_oversold_recovery | market | bear | 2210 | -0.24% | 26.06% | 0.86 |
| rsi_oversold_recovery | market | bull | 319 | 0.19% | 31.35% | 1.13 |
| rsi_oversold_recovery | trend | ranging | 510 | -0.29% | 26.86% | 0.83 |
| rsi_oversold_recovery | trend | trending | 2019 | -0.16% | 26.70% | 0.91 |
| rsi_oversold_recovery | volatility | high_volatility | 1675 | -0.15% | 27.52% | 0.91 |
| rsi_oversold_recovery | volatility | low_volatility | 854 | -0.26% | 25.18% | 0.85 |
| rsi_regular_divergence_bear | market | bear | 553 | -0.76% | 21.52% | 0.58 |
| rsi_regular_divergence_bear | market | bull | 2031 | -0.48% | 24.77% | 0.72 |
| rsi_regular_divergence_bear | trend | ranging | 1348 | -0.66% | 23.07% | 0.63 |
| rsi_regular_divergence_bear | trend | trending | 1236 | -0.42% | 25.16% | 0.76 |
| rsi_regular_divergence_bear | volatility | high_volatility | 1244 | -0.58% | 23.39% | 0.68 |
| rsi_regular_divergence_bear | volatility | low_volatility | 1340 | -0.51% | 24.70% | 0.70 |
| rsi_regular_divergence_bull | market | bear | 1035 | -0.01% | 27.54% | 0.99 |
| rsi_regular_divergence_bull | market | bull | 420 | 0.11% | 26.90% | 1.06 |
| rsi_regular_divergence_bull | trend | ranging | 829 | -0.06% | 25.93% | 0.97 |
| rsi_regular_divergence_bull | trend | trending | 626 | 0.13% | 29.23% | 1.08 |
| rsi_regular_divergence_bull | volatility | high_volatility | 894 | 0.02% | 26.85% | 1.01 |
| rsi_regular_divergence_bull | volatility | low_volatility | 561 | 0.03% | 28.16% | 1.02 |
| shooting_star_after_rally | market | bear | 1814 | -0.69% | 22.44% | 0.64 |
| shooting_star_after_rally | market | bull | 3012 | -0.53% | 24.83% | 0.70 |
| shooting_star_after_rally | trend | ranging | 2888 | -0.59% | 24.24% | 0.67 |
| shooting_star_after_rally | trend | trending | 1938 | -0.59% | 23.48% | 0.68 |
| shooting_star_after_rally | volatility | high_volatility | 2368 | -0.68% | 21.88% | 0.63 |
| shooting_star_after_rally | volatility | low_volatility | 2458 | -0.51% | 25.92% | 0.71 |
| squeeze_down_breakout | market | bear | 1169 | -0.64% | 23.78% | 0.65 |
| squeeze_down_breakout | market | bull | 916 | -0.54% | 23.91% | 0.69 |
| squeeze_down_breakout | trend | ranging | 1609 | -0.56% | 23.68% | 0.68 |
| squeeze_down_breakout | trend | trending | 476 | -0.74% | 24.37% | 0.59 |
| squeeze_down_breakout | volatility | high_volatility | 627 | -0.88% | 19.78% | 0.53 |
| squeeze_down_breakout | volatility | low_volatility | 1458 | -0.48% | 25.58% | 0.73 |
| squeeze_up_breakout | market | bear | 525 | -0.01% | 27.05% | 0.99 |
| squeeze_up_breakout | market | bull | 1782 | -0.14% | 28.68% | 0.92 |
| squeeze_up_breakout | trend | ranging | 1748 | -0.05% | 28.55% | 0.97 |
| squeeze_up_breakout | trend | trending | 559 | -0.28% | 27.55% | 0.83 |
| squeeze_up_breakout | volatility | high_volatility | 631 | 0.23% | 29.79% | 1.14 |
| squeeze_up_breakout | volatility | low_volatility | 1676 | -0.24% | 27.74% | 0.86 |
| stochastic_bear_cross | market | bear | 1856 | -0.68% | 22.31% | 0.64 |
| stochastic_bear_cross | market | bull | 6178 | -0.51% | 25.11% | 0.71 |
| stochastic_bear_cross | trend | ranging | 4064 | -0.49% | 25.12% | 0.72 |
| stochastic_bear_cross | trend | trending | 3970 | -0.61% | 23.78% | 0.66 |
| stochastic_bear_cross | volatility | high_volatility | 4008 | -0.59% | 22.98% | 0.67 |
| stochastic_bear_cross | volatility | low_volatility | 4026 | -0.52% | 25.93% | 0.70 |
| stochastic_bull_cross | market | bear | 4270 | -0.02% | 26.02% | 0.99 |
| stochastic_bull_cross | market | bull | 2221 | 0.02% | 28.82% | 1.01 |
| stochastic_bull_cross | trend | ranging | 3573 | -0.03% | 26.95% | 0.98 |
| stochastic_bull_cross | trend | trending | 2918 | 0.02% | 27.00% | 1.01 |
| stochastic_bull_cross | volatility | high_volatility | 3396 | 0.12% | 27.77% | 1.07 |
| stochastic_bull_cross | volatility | low_volatility | 3095 | -0.15% | 26.11% | 0.91 |
| supertrend_bear_flip | market | bear | 1331 | -0.55% | 24.19% | 0.69 |
| supertrend_bear_flip | market | bull | 1870 | -0.70% | 23.21% | 0.60 |
| supertrend_bear_flip | trend | ranging | 2292 | -0.53% | 24.26% | 0.69 |
| supertrend_bear_flip | trend | trending | 909 | -0.90% | 22.00% | 0.52 |
| supertrend_bear_flip | volatility | high_volatility | 1814 | -0.86% | 20.01% | 0.54 |
| supertrend_bear_flip | volatility | low_volatility | 1387 | -0.35% | 28.33% | 0.79 |
| supertrend_bull_flip | market | bear | 1312 | -0.11% | 25.99% | 0.94 |
| supertrend_bull_flip | market | bull | 1914 | 0.11% | 29.52% | 1.07 |
| supertrend_bull_flip | trend | ranging | 2572 | 0.02% | 27.72% | 1.01 |
| supertrend_bull_flip | trend | trending | 654 | 0.03% | 29.51% | 1.02 |
| supertrend_bull_flip | volatility | high_volatility | 2037 | 0.09% | 29.75% | 1.05 |
| supertrend_bull_flip | volatility | low_volatility | 1189 | -0.09% | 25.23% | 0.95 |
| volume_confirmed_breakout | market | bear | 559 | -0.11% | 21.29% | 0.94 |
| volume_confirmed_breakout | market | bull | 2211 | 0.12% | 26.91% | 1.07 |
| volume_confirmed_breakout | trend | ranging | 1723 | 0.18% | 26.18% | 1.11 |
| volume_confirmed_breakout | trend | trending | 1047 | -0.10% | 25.12% | 0.94 |
| volume_confirmed_breakout | volatility | high_volatility | 1581 | 0.13% | 25.87% | 1.07 |
| volume_confirmed_breakout | volatility | low_volatility | 1189 | 0.00% | 25.65% | 1.00 |
| weekly_trend_ema20_bear_cross | market | bear | 889 | -0.52% | 23.51% | 0.72 |
| weekly_trend_ema20_bear_cross | market | bull | 553 | -0.56% | 24.59% | 0.68 |
| weekly_trend_ema20_bear_cross | trend | ranging | 1094 | -0.47% | 24.50% | 0.74 |
| weekly_trend_ema20_bear_cross | trend | trending | 348 | -0.75% | 22.13% | 0.59 |
| weekly_trend_ema20_bear_cross | volatility | high_volatility | 807 | -0.67% | 21.69% | 0.64 |
| weekly_trend_ema20_bear_cross | volatility | low_volatility | 635 | -0.36% | 26.77% | 0.79 |
| weekly_trend_ema20_cross | market | bear | 455 | 0.19% | 29.89% | 1.11 |
| weekly_trend_ema20_cross | market | bull | 1126 | 0.35% | 33.13% | 1.23 |
| weekly_trend_ema20_cross | trend | ranging | 1306 | 0.27% | 32.08% | 1.18 |
| weekly_trend_ema20_cross | trend | trending | 275 | 0.46% | 32.73% | 1.30 |
| weekly_trend_ema20_cross | volatility | high_volatility | 894 | 0.40% | 34.12% | 1.27 |
| weekly_trend_ema20_cross | volatility | low_volatility | 687 | 0.18% | 29.69% | 1.11 |
| williams_overbought_fall | market | bear | 4390 | -0.64% | 22.23% | 0.65 |
| williams_overbought_fall | market | bull | 9333 | -0.51% | 24.42% | 0.71 |
| williams_overbought_fall | trend | ranging | 8071 | -0.54% | 23.75% | 0.70 |
| williams_overbought_fall | trend | trending | 5652 | -0.57% | 23.67% | 0.68 |
| williams_overbought_fall | volatility | high_volatility | 6949 | -0.60% | 22.49% | 0.67 |
| williams_overbought_fall | volatility | low_volatility | 6774 | -0.50% | 24.98% | 0.71 |
| williams_oversold_recovery | market | bear | 6773 | -0.12% | 26.00% | 0.93 |
| williams_oversold_recovery | market | bull | 5607 | -0.08% | 27.64% | 0.95 |
| williams_oversold_recovery | trend | ranging | 7465 | 0.06% | 28.00% | 1.04 |
| williams_oversold_recovery | trend | trending | 4915 | -0.35% | 24.84% | 0.80 |
| williams_oversold_recovery | volatility | high_volatility | 6687 | -0.08% | 26.36% | 0.95 |
| williams_oversold_recovery | volatility | low_volatility | 5693 | -0.13% | 27.19% | 0.92 |

## Rules not automatically backtested

- `vwap_intraday`: unavailable_daily_ohlcv (269 symbols)
- `volume_profile`: unavailable_daily_ohlcv (269 symbols)
- `sector_rotation`: requires_historical_sector_membership (269 symbols)
- `breadth_regime`: requires_point_in_time_breadth_universe (269 symbols)
- `elliott_wave`: low_objectivity_no_auto_trade (269 symbols)
- `wyckoff_vsa`: subjective_checklist_no_auto_trade (269 symbols)

Intraday Volume Profile, value-area/POC, anchored VWAP and Market Profile require intraday price-volume observations not present in these daily bars. Elliott Wave and harmonic patterns remain low-objectivity, no-auto-trade concepts. Wyckoff/VSA remains a subjective checklist. Confluence score remains unweighted: weights are unknown and no final-test-based scoring model was fit. Fibonacci extensions, many multi-candle/chart patterns, Renko/Point-and-Figure and full multi-timeframe weekly/daily playbooks are documented but not represented as tested standalone signals in this rule set.

## Conclusion and UI use

No rule is recommended as a proven predictive signal from this study. A positive final-test expectancy by itself is insufficient when training/validation performance is weak, random-entry comparisons are similar, drawdown is large, and the universe has survivorship/market-data limitations. Rules can be shown in the UI as descriptive indicator states with formulas, as-of dates, missing-data status and caveats; keep trade advice and automated ranking disabled until a pre-registered strategy clears an independent later period and realistic market-specific execution costs.

The exhaustive per-symbol results are in [ta-backtest-per-symbol.csv](ta-backtest-per-symbol.csv), generated from `data/ta/backtest-results.json`. The underlying Yahoo data stays in ignored local storage.

## Supabase proposal

See [ta_dataset.sql](../supabase/ta_dataset.sql). It is a proposal only and has not been executed. It defines a server-only table with RLS and revoked browser grants plus an idempotent daily `pg_cron` + `pg_net` design for a protected Vercel endpoint. The proposed rotating batch updates priority portfolio/watchlist names before the wider universe; 40 symbols/day takes up to seven runs for 272 candidates, so the proposal tracks backlog instead of promising a nightly full-universe refresh. Vercel Hobby cron timing is hourly-window rather than minute-precise, and function duration must be checked against the deployed compute configuration.
