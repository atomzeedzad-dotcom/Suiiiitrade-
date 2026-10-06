# Prompt for Codex: technical-analysis knowledge base + training dataset

You are Codex working in D:\portfolio-app (Portfolio Pro: Thai/US stock analysis, Express 5 on Vercel, Supabase).
Read AGENTS.md first, run `node scripts/collab.js status` and `inbox codex`, then `claim codex "TA knowledge base + dataset" knowledge-base/technical-analysis scripts/ta-data docs/ta-dataset.md supabase/ta_dataset.sql tests/ta-*.test.js` before editing.
Do NOT deploy, do NOT touch dashboard.html (Claude owns UI), do NOT rotate or print keys, do NOT run SQL against production.

## Goal
Build the data and knowledge foundation for a professional-grade Technical Analysis tab. "Train" here means:
1. a curated, source-cited knowledge base of technical-analysis skills (basic -> professional chart reading), written as structured rules the engine can implement;
2. a clean historical OHLCV dataset for a defined stock universe;
3. a deterministic labeling + backtest harness that measures whether each rule actually works on our data.
No model fine-tuning is required. Rules must be explicit, testable and explainable in Thai on the UI.

## Hard rules
- Never invent data, statistics, win rates or prices. Every number comes from a fetched source or from our own computation on the stored dataset. If a source gives no figure, write "unknown".
- Every knowledge item cites at least one source URL (title, publisher, accessed date). Prefer primary/official: Wilder (RSI/ATR/ADX definitions), CMT Association, StockCharts ChartSchool, SET (set.or.th) education, exchange/index methodology docs, peer-reviewed papers (e.g. Brock-Lakonishok-LeBaron 1992; Lo-Mamaysky-Wang 2000; Park-Irwin 2007 survey), well-known books (Murphy, Bulkowski, Pring, Nison, Elder) cited by title only.
- Do not copy copyrighted text. Paraphrase in your own words; at most one short quote (<15 words) per source. Formulas are facts and may be written out.
- Note licensing: Yahoo data is for personal/analytical use; do not redistribute. Record the data source and fetch date in every dataset manifest.
- Code and comments in English. Any user-facing strings (names, explanations) in Thai in separate `th` fields.
- Keys only from env vars; use the existing `services/valuationData.js loadDailyBars` / Yahoo client rather than new scrapers. Respect rate limits (small concurrency, backoff).

## Part A: knowledge base (knowledge-base/technical-analysis/)
One JSON (machine-readable) + one Markdown (human) per topic. Each item must contain:
`id, tier, name_en, name_th, what_it_measures, formula (exact, with default parameters), inputs, interpretation_rules (bullish / bearish / neutral conditions as testable expressions), confirmations_needed, common_failure_modes, best_market_regime (trend / range / high-vol), timeframe_notes, parameters_to_test, sources[]`.

Tiers and required topics:

**Tier 1 - Basic**
- Candle anatomy, OHLC, gaps, timeframes; adjusted vs raw close (splits/dividends).
- Trend definition: higher highs / higher lows, swing points, trendlines, channels.
- Support/resistance: horizontal zones, role reversal, round numbers, prior highs/lows.
- Volume basics: volume vs price, volume ratio vs 20-day average, climax / dry-up.
- SMA/EMA (20/50/100/200), golden/death cross and their lag.
- RSI(14) levels, MACD(12/26/9) line/signal/histogram, ATR(14), Bollinger Bands(20,2).

**Tier 2 - Intermediate**
- Stochastic (14,3,3), CCI, Williams %R, MFI, OBV, CMF, ADX/+DI/-DI, Parabolic SAR.
- Keltner, Donchian channels, Bollinger squeeze (BandWidth, %B), Supertrend.
- Fibonacci retracement/extension (how to pick swings objectively), pivot points (Classic/Camarilla/Woodie).
- Candlestick patterns with objective definitions: engulfing, hammer/hanging man, shooting star, doji family, morning/evening star, inside/outside bar, pin bar.
- Classic chart patterns with measurable rules: flags, pennants, triangles (asc/desc/sym), wedges, double top/bottom, head & shoulders, cup & handle, rectangles; include breakout confirmation, volume behaviour, measured-move target, invalidation level.

**Tier 3 - Advanced**
- Divergence (regular + hidden) for RSI/MACD/OBV with an objective swing-matching algorithm.
- Multi-timeframe analysis (weekly trend -> daily trigger), relative strength vs index (SPY/QQQ, SET/SET50), sector rotation.
- Volatility regimes (ATR percentile, realized vs implied if available), market regime filters (ADX, 200-day slope, breadth).
- Volume Profile / Value Area / POC / VWAP (anchored), Market Profile basics - state clearly which parts need intraday data we do not have.
- Wyckoff phases (accumulation/distribution, spring, upthrust, SOS/SOW), VSA concepts - as checklists, flagged "subjective" where rules cannot be made objective.
- Ichimoku (all five lines, cloud rules), Heikin-Ashi, Renko/Point&Figure (note limitations).
- Elliott Wave and harmonic patterns: document, but mark as "low objectivity, do not auto-trade".

**Tier 4 - Professional chart reading (playbooks, not just indicators)**
- Top-down workflow: market regime -> sector -> stock -> setup -> trigger -> stop -> targets -> position size.
- Setup playbooks, each with entry, stop (ATR/structure based), targets, R:R minimum, invalidation, and "when NOT to take it": trend pullback to EMA, breakout from base with volume, failed breakout/reversal, range mean reversion, gap fill/gap and go, squeeze breakout, divergence reversal.
- Risk: R-multiples, risk per trade (0.5-2% rules as commonly taught - cite), position sizing from ATR stop, correlation/concentration.
- Confluence scoring: how professionals combine trend + momentum + volume + structure; propose a transparent scoring scheme (weights justified by backtest in Part C, not by opinion).
- Common mistakes and biases: look-ahead, overfitting, survivorship bias, indicator redundancy (RSI/Stoch/CCI are highly correlated), ignoring regime.
- Thai-market notes: SET price limits (ceiling/floor), tick sizes, lunch break, lower liquidity small caps, .BK symbol handling, foreign-flow caveats.

## Part B: historical dataset (scripts/ta-data/, docs/ta-dataset.md, supabase/ta_dataset.sql)
- Universe (write to `knowledge-base/technical-analysis/universe.json`, reuse `services/peerGroups.js` members where they fit): US mega/large caps + the themed groups already in peerGroups, ETFs (SPY, QQQ, IWM, GLD, TLT, sector SPDRs), top ~40 SET stocks (SET50, `.BK`) plus SET index if Yahoo provides it, BTC-USD. Justify membership; no invented tickers - verify each exists on Yahoo.
- Pull daily OHLCV, max available history (target >= 5 years, 10 if available), include adjusted close, splits and dividends events.
- Store raw files under `data/ta/raw/<symbol>.json` (gitignore them) and a manifest `data/ta/manifest.json` (symbol, first/last date, bars, gaps, source, fetched_at, checksum).
- Validation report: duplicates, non-monotonic dates, zero/negative prices, high<low, OHLC outside range, zero-volume days, gaps > 5 trading days, unadjusted split jumps (> 40% daily move with a split event). Report every issue; never silently fix. Fixes must be explicit and logged.
- Propose (do not run) `supabase/ta_dataset.sql`: `ta_daily_bars(symbol, date, open, high, low, close, adj_close, volume, primary key(symbol,date))`, RLS enabled with revoke from anon/authenticated (server-side service role only, same pattern as our notification tables), plus an incremental nightly update design that fits the Vercel Hobby limits (pg_cron + pg_net, daily only).

## Part C: labeling and rule backtests (scripts/ta-data/, tests/ta-*.test.js, docs/ta-dataset.md)
- Implement each Tier 1-3 rule as a pure function in `services/ta/` (reuse `services/swingTrade.js` ema/rsi/atr/macd; add the rest). Unit tests with hand-computed fixtures; compare indicator output against an independent reference (e.g. known published example values, or a second implementation) and report the maximum deviation.
- Labeling: forward returns and forward MFE/MAE at 5/10/20 bars, using only data after the signal bar. Zero look-ahead (assert it in a test).
- Backtest every rule per symbol and pooled: signals, hit rate, average R, expectancy, profit factor, max drawdown, signals per year. Include transaction cost (assume 0.1% US, 0.25% SET per side, state it), no overlapping trades per symbol.
- Walk-forward split: train/tune on the first 60% of time, validate on the next 20%, test once on the last 20%. Report in-sample vs out-of-sample side by side; flag rules whose edge disappears out of sample. Compare against buy-and-hold and a random-entry baseline with the same holding period.
- Regime breakdown: results by trending vs ranging (ADX), high vs low volatility, bull vs bear (200-day slope).
- Output `docs/ta-dataset.md` with the results table, honest conclusions ("no edge found" is a valid result), and the list of rules recommended for the UI with their measured stats and caveats. Do not claim predictive power the data does not show.

## Acceptance criteria
1. Knowledge base files for all four tiers, every item with formula + testable rules + >= 1 real source URL; list of topics you could not source objectively.
2. `node --test tests/*.test.js` passes (existing 66+ tests untouched), new `tests/ta-*.test.js` cover indicators and the no-look-ahead check.
3. Dataset manifest and validation report exist; counts of symbols/bars/issues stated, not estimated.
4. Backtest report with out-of-sample numbers and baselines; no cherry-picking (report all rules tested, including the bad ones).
5. `node scripts/collab.js check codex`, then `release codex --note "<what changed, how to verify>"`, then `send codex claude "<summary: where files are, which rules passed out-of-sample, API shape you suggest for /api/technical>"` so Claude can build the UI tab from your output.

Work in small commits-worth steps, report blockers (rate limits, missing data, license questions) via `send` instead of guessing.
