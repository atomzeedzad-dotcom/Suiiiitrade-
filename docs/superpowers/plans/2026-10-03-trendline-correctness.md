# Trendline Correctness Plan

**Goal:** Audit and correct technical trendline construction on actual stock data.
**Sources:** https://chartschool.stockcharts.com/table-of-contents/chart-analysis/trend-lines ; https://www.fidelity.com/learning-center/trading-investing/technical-analysis/basic-concepts-trend
**Principles:** Higher pivot lows define rising support; lower pivot highs define falling resistance. Two confirmed points define a tentative line; a third independent confirmed touch validates its geometry. Keep log geometry consistent with display. Do not force a line when no valid construction exists. Break is a warning, not proof of trend reversal.
**Implementation choices, not universal TA rules:** width5 pivots,180bar candidate lookback,last20pivots per side,8bar minimum spacing,0.5ATR touches/break and0.3ATR body/0.75ATR wick tolerance while constructing. End lifecycle at first confirmed close break; current unfinished bar cannot confirm pivot/touch/break. Calendar-bar completion conservative until period boundary; multi-day needs full trading-session count. Candidate selection is descriptive ranking, not trained/predictive. Existing prototype detector and historical measurement formulas remain unchanged; new candidate search supplies presentation choices.

- [x] Reproduce confirmed-touch, invalid anchor, pending-close, alternative candidate failures.
- [x] Search actual pivot pairs before selection, validate geometry/lifecycle and recompute touch status/channel/plan values.
- [x] Mark source bucket completion and use only closed bars for confirmations/breaks.
- [x] Align explanatory UI and docs; meaningful regression and actual Yahoo checks.
- [x] Independent review; refresh graph and version forward freeze if required; collab release. Current request authorizes local correction, no new deployment requested.

Review: independent reviewer found pre-ATR validation gap; reproduced and fixed with observed ATR fallback. Final targeted suite34passing. Live Yahoo cases and UI checked. Freeze-v9 preserves v1-v8; no predictions existed. Models/formulas unchanged. No deployment in this scope.
