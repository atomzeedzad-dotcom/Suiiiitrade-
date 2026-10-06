# Prompt for Codex: advanced chart drawing and candlestick analysis research

Read AGENTS.md, run `node scripts/collab.js status` and `inbox codex`, then claim:
`node scripts/collab.js claim codex "TA drawing/candlestick research" knowledge-base/technical-analysis/drawing knowledge-base/technical-analysis/candles services/ta/drawing services/ta/candles scripts/ta-data docs/ta-drawing.md tests/ta-drawing*.test.js`
No deploy, no dashboard.html edits (Claude owns UI), no production SQL, no keys in code/logs.

## Goal
Build a deep, source-cited knowledge base plus objective, testable algorithms for (A) drawing lines on a chart (trendlines, channels, support/resistance zones, patterns, Fibonacci) and (B) advanced candlestick reading. Output must let the UI draw lines automatically and explain them in Thai, and must be measured honestly on our dataset (data/ta, 267 symbols, daily bars). Phase 2 already showed no combined score is predictive, so this work is descriptive: where a line/pattern is, how it is defined, how often it was respected in the past. Do not claim predictive power the data does not show.

## Hard rules
- Never invent data, statistics, win rates or URLs. Every claim has a source (title, publisher, URL, accessed date); numbers come from sources or from our own runs. Say "unknown" when a source gives no figure.
- Do not copy copyrighted text. Paraphrase; at most one short quote (<15 words) per source. Formulas and geometric definitions are fine.
- Prefer primary and deep sources, in this order: peer-reviewed papers and working papers (SSRN, NBER, journals), standards bodies and curricula (CMT Association, CFA Institute, SET Investment Academy), original authors' definitions (Nison for candles, Wilder, Edwards and Magee, Murphy, Bulkowski, Pring, Wyckoff, Elder, Grimes, Brooks), exchange and index methodology, then StockCharts ChartSchool/Fidelity/TradingView docs. Investopedia only as a secondary pointer, never the sole source.
- Academic evidence to find and summarize honestly (support and contradiction): Osler (2000, 2003) support/resistance in FX; Lo-Mamaysky-Wang (2000) kernel regression pattern recognition; Brock-Lakonishok-LeBaron (1992); Park-Irwin (2007) survey; Caginalp-Laurent (1998) candlestick patterns; Marshall-Young-Rose (2006) candlesticks on Dow stocks; Duvinage et al. on candlesticks; Bulkowski's pattern statistics (cite book, report his figures as his, not ours); work on Fibonacci retracement validity. Note replication problems and data-snooping critiques.
- Thai UI strings go in `th` fields; code, comments and filenames in English.

## Part A: line-drawing knowledge and algorithms
For each topic write a JSON + Markdown entry with: `id, name_en, name_th, definition (geometric, unambiguous), how_to_anchor (which points qualify), validity_rules, invalidation_rules, common_mistakes, subjectivity_level (objective / semi / subjective), timeframe_notes, parameters_to_test, sources[]`.

Topics:
1. Swing points: fractal/pivot definitions (N-bar left/right), ZigZag with percent and ATR thresholds, why different definitions change every downstream line. Compare at least three and pick a default with evidence from our data (stability when new bars arrive, repainting behavior).
2. Trendlines: how many touches, which anchors (wicks vs closes), linear vs log scale, slope limits, steepness/angle myths, break criteria (close beyond line by ATR fraction, N closes, volume), trendline retests, fan lines, internal vs major trendlines.
3. Channels: parallel channel construction, regression channel (linear regression + standard deviation bands), Andrews pitchfork, Raff channel. Define each precisely.
4. Horizontal support/resistance as zones, not lines: clustering of swing highs/lows (e.g. DBSCAN or ATR-width bins), touch counting, role reversal, round numbers, gap levels, anchored levels from earnings/high-volume bars (note data limits).
5. Chart patterns with measurable geometry: triangles (asc/desc/sym), wedges, flags/pennants, rectangles, double/triple tops and bottoms, head and shoulders (and inverse), cup and handle, rounding bottom, broadening formations. For each: required swing sequence, tolerance rules, minimum duration, breakout definition, volume behavior, measured-move target, failure rule, and Bulkowski's published failure/throwback rates (cited).
6. Fibonacci tools: retracement, extension, projection, time zones, clusters; objective anchor selection (largest confirmed swing in window), which ratios are used and where the evidence for them is weak. Report an honest test on our data: how often price reacts near 38.2/50/61.8 versus random levels with matched spacing.
7. Gaps and island reversals, measured moves, Gann-style angles (document, mark as low objectivity), Anchored VWAP (state what needs intraday data).
8. Market structure: BOS/CHoCH, higher-high/higher-low sequencing, supply/demand zones, order blocks and "smart money" concepts. Document, mark subjectivity, and test only versions with an objective definition.
9. Drawing hygiene for a UI: how many lines to show, how to avoid clutter, how to rank lines (touches, recency, length, volume), how to label in Thai, how to avoid repainting (lines that move when new bars arrive) and how to disclose that.

Deliverable code (services/ta/drawing/*.js, pure functions, no I/O): swing detection, trendline fitting and scoring, channel fitting, zone clustering, pattern detectors, Fibonacci builder. Each returns plain geometry the chart can draw: `[{type, points:[{time,price}], style, strength, touches, th, note, status:'active'|'broken'|'forming'}]`. Include a `repainting` flag per output and tests that run the detector on a prefix of the series and on the full series to quantify how many past lines changed.

## Part B: advanced candlestick analysis (knowledge-base/technical-analysis/candles, services/ta/candles)
1. Anatomy and measurement: body/shadow ratios, relative size versus ATR and versus recent bodies, gap definitions for stocks (daily gaps) versus 24h markets, Heikin-Ashi and why it hides information.
2. Single-candle: doji family (long-legged, dragonfly, gravestone), hammer/hanging man, inverted hammer/shooting star, marubozu, spinning top, pin bar. Objective thresholds (state Nison's descriptive rules and one explicit numeric version used in code, with the parameter ranges tested).
3. Two- and three-candle: engulfing, harami, piercing/dark cloud, tweezer, kicking, morning/evening star, three white soldiers/black crows, three inside/outside, abandoned baby, rising/falling three methods.
4. Context rules that professionals stress: prior trend requirement (how to define "prior trend" objectively), location at support/resistance/zone, volume confirmation, confirmation candle, follow-through window, higher-timeframe agreement. Build the context filter as explicit code.
5. Price action concepts: inside/outside bars, failed breakouts, climax bars, trend bars versus range bars, bar-by-bar reading (Brooks, Grimes: cite, paraphrase), wick rejection at levels.
6. Evidence: for every pattern in code, measure on our dataset the base rate of the next 1/3/5/10 bars (return, hit rate, MFE/MAE), with and without the context filter, versus a matched random-bar baseline, split by regime (trend/range, high/low vol, bull/bear), with 2x costs for the 5-10 bar horizons, bootstrap CI, and Benjamini-Hochberg correction across all patterns tested. Count every variant tried. Report patterns with no edge plainly. Compare with the published literature numbers and say where they disagree.

## Part C: reading charts like a professional (docs/ta-drawing.md)
Write the playbook our UI explanations will be based on: a step-by-step top-down chart reading routine (regime, major levels, trend structure, momentum context, pattern/candle evidence, invalidation and risk), worked examples built from real bars in data/ta (pick 8-12 symbols/dates automatically by rule, not by cherry-picking, include failures), a glossary in Thai and English, and a list of what cannot be done objectively (and therefore is not auto-drawn).

## Data and sourcing log
Maintain `knowledge-base/technical-analysis/sources.json`: every source used, URL, publisher, date accessed, what it supported, reliability grade (primary / academic / practitioner / secondary), and whether the claim was replicated or contradicted elsewhere. Flag dead or paywalled links; do not cite what you could not open. If you cannot open a paper, cite only what its abstract states.

## Acceptance criteria
1. Knowledge entries for every topic above, each with real sources; list the topics you could not source objectively.
2. Detectors implemented as pure functions with unit tests (hand-built fixtures for each geometry, edge cases, no look-ahead, prefix-vs-full stability test). `node --test tests/*.test.js` green, existing tests untouched.
3. Measured results table for every pattern/line type with sample sizes, CI, multiple-testing adjustment, baselines and regime splits, plus the repainting statistics.
4. `docs/ta-drawing.md` with methodology, results, limitations (survivorship, daily bars only, Yahoo adjusted-close quality, no intraday volume profile), and a recommended default set of lines/patterns for the UI with a plain verdict each: supported / descriptive only / not supported.
5. A proposed extension to the `/api/technical` response: `drawings[]` (the geometry format above) and `candles[]` (pattern id, th, date, context flags, measured base rate with sampleSize), both descriptive-only with the caveat 'ผลย้อนหลัง ไม่รับประกันอนาคต'.
6. `node scripts/collab.js check codex`, `release codex --note "..."`, then `send codex claude "<where files are, which tools are objective, API shape>"` so Claude can render the drawings in the technical tab.

Report blockers (rate limits, paywalls, unclear licensing, missing data) with `send` instead of guessing.
