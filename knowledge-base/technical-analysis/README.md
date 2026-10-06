# Technical Analysis Knowledge Base

This directory stores source-cited, implementable technical-analysis rules. Each topic has a JSON record and a human-readable Markdown rendering under `topics/`. The files paraphrase the cited sources; formulas and threshold rules are explicit engine conventions and remain hypotheses until backtested.

The SET50 universe currently uses the official H1 2026 constituents PDF because the H2 2026 member download is gated behind SET member login. This is stated in `universe.json` and the dataset report; it is not presented as the current H2 list.

Yahoo Finance bars are retained in ignored local data files for personal/analytical work only, subject to Yahoo and upstream provider terms. They are not redistributed. Daily OHLCV cannot establish intraday volume-at-price, exact VWAP/Market Profile, or within-bar sequencing.

## Topics

- [Candles, OHLC, gaps, timeframes, and adjusted prices](topics/market-data-bars.md) — Tier 1.
- [Trend, swing points, trendlines, and channels](topics/trend-swings.md) — Tier 1.
- [Support and resistance zones](topics/support-resistance.md) — Tier 1.
- [Volume, relative volume, climax, and dry-up](topics/volume-basics.md) — Tier 1.
- [SMA, EMA, and moving-average crossovers](topics/moving-averages.md) — Tier 1.
- [Wilder RSI](topics/rsi.md) — Tier 1.
- [MACD line, signal, and histogram](topics/macd.md) — Tier 1.
- [True range and Average True Range](topics/atr.md) — Tier 1.
- [Bollinger Bands](topics/bollinger-bands.md) — Tier 1.
- [Stochastic, CCI, Williams %R, and MFI](topics/intermediate-oscillators.md) — Tier 2.
- [OBV and Chaikin Money Flow](topics/volume-indicators.md) — Tier 2.
- [DMI, ADX, and Parabolic SAR](topics/dmi-adx-sar.md) — Tier 2.
- [Keltner, Donchian, squeeze, and Supertrend](topics/channels-squeeze-supertrend.md) — Tier 2.
- [Fibonacci retracement/extension and pivot points](topics/fibonacci-pivots.md) — Tier 2.
- [Objective candlestick pattern definitions](topics/candlestick-patterns.md) — Tier 2.
- [Measurable classic chart patterns](topics/classic-chart-patterns.md) — Tier 2.
- [Regular and hidden divergence](topics/divergence.md) — Tier 3.
- [Multi-timeframe trend, relative strength, and rotation](topics/multi-timeframe-relative-strength.md) — Tier 3.
- [Volatility and market regime filters](topics/volatility-market-regimes.md) — Tier 3.
- [Volume Profile, Value Area, POC, VWAP, and Market Profile](topics/volume-profile-vwap-market-profile.md) — Tier 3.
- [Wyckoff phases and Volume Spread Analysis checklist](topics/wyckoff-vsa.md) — Tier 3.
- [Ichimoku five lines and cloud](topics/ichimoku.md) — Tier 3.
- [Heikin-Ashi, Renko, and Point & Figure limitations](topics/heikin-renko-pnf.md) — Tier 3.
- [Elliott Wave and harmonic patterns](topics/elliott-harmonic.md) — Tier 3.
- [Top-down professional chart-reading workflow](topics/professional-top-down.md) — Tier 4.
- [Setup playbook: trend pullback to EMA](topics/playbook-trend-pullback.md) — Tier 4.
- [Setup playbook: base breakout with volume](topics/playbook-breakout-base.md) — Tier 4.
- [Setup playbook: failed breakout reversal](topics/playbook-failed-breakout.md) — Tier 4.
- [Setup playbook: range mean reversion](topics/playbook-range-mean-reversion.md) — Tier 4.
- [Setup playbook: gap fill and gap-and-go](topics/playbook-gap.md) — Tier 4.
- [Setup playbook: squeeze breakout](topics/playbook-squeeze.md) — Tier 4.
- [Setup playbook: divergence reversal](topics/playbook-divergence.md) — Tier 4.
- [R-multiples, risk budget, ATR sizing, correlation, and concentration](topics/risk-position-sizing.md) — Tier 4.
- [Transparent confluence score](topics/confluence-scoring.md) — Tier 4.
- [Backtest errors, biases, and rule redundancy](topics/biases-and-validation.md) — Tier 4.
- [Thai market mechanics and data caveats](topics/thai-market-notes.md) — Tier 4.
