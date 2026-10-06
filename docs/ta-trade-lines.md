# Trade-line research and data inventory

Accessed/reported 2026-10-02. This is a descriptive research artifact for chart context and education. It does not issue buy/sell instructions and does not establish predictive power. Any displayed historical frequency must carry **ผลย้อนหลัง ไม่รับประกันอนาคต**.

## Scope and reuse

The detector reuses the existing causal pivot and pattern code in `services/ta/patterns.js`, market structure in `services/ta/structure.js`, zone generation in `services/ta/technical.js`, and Claude's in-progress `services/ta/tradeLinesPrototype.js`. This avoids duplicating the earlier chart-drawing research. The prototype is already attached to `/api/technical`; no dashboard edits or server wiring were made here. Historical rows below are research output, not yet API measurements.

## Data inventory and decisions

### Existing daily corpus

Only the already-cached `data/ta/raw` files were read. No new Yahoo requests or raw-data redistribution were made. The source corpus is Yahoo-derived, with daily dates spanning 2006-10-02 to 2026-10-01 (US bars end 2026-09-30; SET bars end 2026-10-01), has unresolved legal entitlement for this cached use, and Yahoo's current terms require express permission for automated collection. The source files and derived training artifacts remain local, git-ignored, and `.vercelignore`d. Do not expand this corpus through automated Yahoo collection without written permission.

| Item | Found and tested | Decision |
|---|---|---|
| Verified US/SET daily symbols | 205 US and 63 SET symbols; 1,099,837 raw-clean daily bars in the equity universe. The complete included set also has 1 BTC-USD robustness series, for 269 symbols and 1,104,235 bars total. Per-symbol rows, average/median close×volume, gaps, volume, split-jump and validation counts are in `data/ta/trade-lines/quality-report.json`. Existing coverage is daily only. | Keep valid existing rows locally; this is not an expanded or point-in-time universe. |
| SPY | Existing US ETF series used as US bull/bear proxy and adjusted-close buy-and-hold baseline. | Keep as benchmark; not a Thai-market proxy. |
| BTC-USD | Existing daily history included only as a separate out-of-universe robustness subset. | Keep separate; never pool it with US/SET equity results. |
| QUBT | Existing Phase 2 identified unresolved split-adjustment jumps. | Drop from trade-line rows; do not silently repair. |
| `^SET` and `^SET50` | `^SET` has rows but no usable positive OHLC; `^SET50` has no data. | Drop. No valid free proxy established. |
| New US/SET tickers, historical delisted names, point-in-time constituents | Not downloaded. A symbol's present existence cannot establish historical membership; guessed symbols are not admitted. | No universe expansion claimed. See providers below. |

The generator audits every source-manifest symbol before exclusions, validates without overwriting raw data, and explicitly counts rejected rows. Its weekday-gap measure is a proxy, not an exchange calendar. In the included 269-symbol universe, source event files contain 158 split events and 10,701 dividend events across 221 symbols. Adjusted closes are preserved for return labels; raw OHLC is used for chart geometry and stop/target simulation. This keeps split/dividend-adjusted return labels separate from levels used to draw/trade raw-price lines; no inferred adjustment is applied. QUBT has two >40% split-day jumps and is excluded. Average close×volume is in each instrument's quote currency (not comparable across USD and THB without FX conversion); zero volume and gaps are flags, not inferred halts. SET limit-up/down and historical earnings-date coverage are unavailable in this corpus.

### Provider and licensing checks

Pages opened and their scoped findings are recorded in [`knowledge-base/technical-analysis/sources.json`](../knowledge-base/technical-analysis/sources.json). No API key, account, trial, paid download, or provider sample was used. Intraday quality sample acquired: **0 symbols, 0 bytes**. Therefore actual symbol coverage, timestamp alignment, adjustment behavior and quality from these vendors remain unknown.

| Provider/source | Published access/depth or terms found | Decision |
|---|---|---|
| [Yahoo Finance terms](https://legal.yahoo.com/us/en/yahoo/terms/otos/index.html) | Existing local daily corpus; terms require express permission for automated collection. | No new requests; legal entitlement for cached corpus remains unverified. |
| [Alpha Vantage docs](https://www.alphavantage.co/documentation/) / [terms](https://www.alphavantage.co/terms_of_service/) | Docs describe 1/5/15/30/60-minute intervals and extended US session; historical intraday is premium. Default terms are personal/non-commercial. | No key/sample; no free history entitlement assumed. |
| [Twelve Data pricing](https://twelvedata.com/pricing) / [US equities support](https://support.twelvedata.com/en/articles/9935903-us-equities-market-data) | Basic pricing describes request-credit and internal-use limits; pages describe global coverage incl. Thailand, while symbol/plan entitlements and claimed intraday depth vary between product/support pages. Request limit and history claims require account-level verification. | No key/sample; drop from measured dataset. |
| [Massive pricing](https://massive.com/pricing?product=stocks) / [historical coverage](https://massive.com/knowledge-base/article/how-much-historical-stock-data-does-massive-have) | Free Stocks tier page and help pages distinguish archive depth from plan-accessible history; historical US aggregate bars are advertised from 2003, with free-tier historical minute availability described separately. Venue/data terms apply. | No key/sample; no Thai coverage established. |
| [Tiingo EOD docs](https://www.tiingo.com/documentation/end-of-day) / [IEX product](https://www.tiingo.com/products/stock-api) | EOD docs include raw/adjusted prices, splits and dividends; Starter terms advertise individual internal use and monthly symbol/request limits. IEX minute product describes history from 2017, IEX-only. | No token/sample; no consolidated tape assumption. |
| [Alpaca market-data FAQ](https://docs.alpaca.markets/us/docs/market-data-faq) | Free live feed is IEX-only; historical SIP access has a delayed end-time/plan entitlement. | No key/sample; no SET access established. |
| Finnhub | Official documentation page did not render verifiable API/market coverage terms in this review. | Unknown; excluded rather than infer limits. |
| Stooq | Official API/terms could not be verified in this review. | Unknown; excluded rather than infer delisted coverage or license. |
| SET historical/EOD and tick services | SET advertises paid historical/index and EOD services; tick histories are paid and use-restricted. SET50/SET100 half-year constituent archives are listed back to 2005 but downloads require login. | No subscription/login download. Best direct route to validate SET index and constituent history, but not an acquired dataset. |
| Norgate Data | Paid daily US packages include delisted securities/historical constituents; Platinum advertises back to 1990. A three-week trial advertises delisted/constituent history but only two years. | Most directly relevant paid survivorship-safe candidate; not trialled or purchased. Verify export/derived-use terms before research. |
| Sharadar / Nasdaq Data Link | Terms restrict some entity/commercial use and publication of evaluation findings without written approval. | No data; not suitable for publishing this study without written clearance. |
| FRED | Rights vary by underlying series; API key and series-specific attribution/rights review are required. | No VIX/rates series downloaded; context remains unknown. |

This review did not validate pricing/access by creating accounts or requesting samples. Current plan pages are not proof of legal entitlement for this project. Additional opened-page details: [Twelve Data Basic](https://twelvedata.com/pricing) advertises 8 credits/minute and 800/day for internal/non-display use; its 5,000-record request cap and one-minute history claims vary between product/support pages (2020+ vs 2022+) and require account verification. [Massive Stocks Basic](https://massive.com/pricing?product=stocks) advertises 5 calls/minute; its archive help page starts US aggregate bars at 2003-09-10, while the free-tier historical-minute window is described as two years in its free-tier material. [Tiingo Starter](https://www.tiingo.com/about/pricing) advertises 500 unique symbols/month, 50 requests/hour and 1,000/day, internal use; its [IEX minute product](https://www.tiingo.com/products/stock-api) begins in 2017 and is IEX-only. [Alpha Vantage](https://www.alphavantage.co/documentation/) describes 1/5/15/30/60-minute bars, extended US hours (04:00–20:00 ET), raw/adjusted options and 25+ years on some endpoints, but historical intraday is premium; the docs do not establish a free project entitlement. [Alpaca](https://docs.alpaca.markets/us/docs/market-data-faq) free live data is IEX-only; SIP history has plan conditions and a 15-minute delay cutoff. SET tick history begins Sep 2012 for SET and Nov 2014 for TFEX and is paid/internal-use. [Norgate](https://norgatedata.com/stockmarketpackages.php) listed US Platinum at $346.50/6 months or $630/12 months and Diamond at $433.13/6 months; this is an access-date snapshot, not a purchase quote. For every provider above, actual intraday sample count remains zero, so timestamp alignment, adjustment behavior, Thai-market coverage and usable history for specific symbols are **unknown** until a licensed sample is obtained. Yahoo alternate symbols were not probed because its current terms require permission for automated collection. Daily SET data expansion, point-in-time membership, delisted-symbol prices, consolidated intraday trades, historical earnings dates, VIX and rates remain open data requirements.

## Quality and limitations

The quality report audited 272 source symbols and 1,109,345 rows; 1,109,182 rows passed the non-mutating clean filter. It recorded 7,652 zero-volume bars, 123 OHLC-outside-range observations, 160 invalid-price fields, 40 missing-volume observations, 3 non-positive prices, and 2 >40% split-day jumps; no >5-weekday gaps were flagged by the weekday proxy. The clean-row difference (163) is the explicit dropped research-row count, not a source rewrite. Excluded observations are counted, not silently altered. Exchange holidays, US/SET timezone alignment, intraday session boundaries, SET price ceilings/floors, delisted history, survivorship bias and historical sector membership cannot be resolved from these files. Turnover buckets are retrospective proxies, not point-in-time size classifications.

## Definitions and detector behavior

Topic-level JSON and readable Markdown entries live under `knowledge-base/technical-analysis/trade-lines/`: trendlines, channels, support/resistance zones, necklines/measured moves, entries/stops/targets, risk sizing/costs, and repainting/validation. Each JSON entry contains the requested definition, anchoring/validity/invalidation rules, subjectivity, test parameters and opened source IDs. Wick/close anchors, log/linear scale, steepness, touch threshold, break confirmation, measured-move endpoint and pattern selection remain partly subjective. Operational thresholds are explicit test conventions, not universal charting standards.

The engine in `services/ta/tradeLines/engine.js` emits one row per symbol/line/evaluation date, sampled every 20 daily bars after 220 initial-history bars; this is a compact research sample, not a daily exhaustive archive. The gzip dataset is 52.5 MB compressed / 1,027,758,632 bytes uncompressed, with 526,947 records. Geometry records line value, ATR/bar slope, age/length, touch count, anchor spacing, fit error, anchors, distance and status. Context includes SMA regime, ATR and percentile, volume ratio, average-turnover proxy and nearest-zone distance. ADX bucket and higher-timeframe agreement are explicitly null; no intraday volume profile/VWAP is claimed. Features use only the prefix through that date; later-prefix anchor changes are stored in a separate repaint diagnostic. Labels use later bars for 5/10/20-session forward return, MFE/MAE, touch/respect, break, volume-confirmed break, false break, retest and post-event behavior. Costs are charged in plan simulation; descriptive forward-return labels do not include costs unless their field states so. Daily OHLC cannot establish the sequence of intraday stop/target touches, so a same-bar collision is conservatively resolved as stop first. These proxy labels are not recommendations.

Leakage controls: confirmed pivots carry a confirmation lag; features are generated from date-bounded prefixes; validation windows are chronological and purged by 20 per-symbol sessions; final parameters and data/code hashes are written to a freeze before the one permitted final evaluation attempt. Tests include prefix stability and a future-data mutation check. This result overlaps the Phase 2 final dates (2024-01-02–2026-10-01), already reviewed in five earlier project runs; call it the sixth known exploratory look, not an untouched holdout.

## Training protocol and results

Training rows are local-only gzip CSV under `data/ta/trade-lines/`; the manifest records the exact command, schema, source/code/data hashes and row counts. Five plan generators are predeclared: trendline touch, channel-edge mean reversion, zone break/retest, neckline break and horizontal range fade. Each has 3 stop buffers × 3 target multiples (45 total variants). Costs are 0.1% per side US and 0.25% per side SET, with a 2× sensitivity run. Validation uses expanding calendar folds from 2012–2023, a 20-session purge, per-fold training-only selection, and Benjamini–Hochberg adjustment over the declared validation grid. Bootstrap uses 1,000 circular blocks of up to 20 trades. Portfolio simulation risks 1% per position, caps concurrent positions at 20 and prevents overlapping positions per symbol. Random-date/direction, Phase 1 relative-strength, and SPY adjusted buy-and-hold are reported separately; Phase 2 was previously not supported and its score is not an apples-to-apples per-trade baseline.

The frozen one-shot run read 524,781 equity feature rows plus 51,923 unique symbol/date baseline samples (BTC excluded from equity evaluation), tried all 45 variants, ran six validation windows, and completed exactly one final evaluation attempt. Freeze hash: `18526393521e2b26e40781c3b5cdbe483eac1383c984a76bc94b6092e67963c5`. Final window is 2024-01-01–2026-10-01; actual SPY benchmark coverage is 2024-01-02–2026-09-30.

| Generator | Selected stop / target | Validation trades; expectancy R (95% CI); BH q | Final trades | Final expectancy R (95% CI) | Hit rate | Profit factor | Max drawdown | 2× cost expectancy | Verdict |
|---|---:|---|---:|---|---:|---:|---:|---:|---|
| Trendline touch | 1.5 ATR / 3R | 2,819; -0.086 (-0.148, -0.022); q=1.000 | 744 | -0.056 (-0.165, +0.062) | 34.8% | 0.92 | -50.2% | -0.142 | `not_supported` |
| Channel-edge mean reversion | 1 ATR / 2R | 35; +0.329 (+0.029, +0.631); q=0.539 | 6 | +0.419 (too few trades for a useful CI) | 50.0% | 1.78 | -2.2% | +0.337 | `descriptive_only` |
| Zone break/retest | 0.75 ATR / 1.5R | 0; unavailable | 0 | unavailable | — | — | — | unavailable | `descriptive_only` |
| Neckline break | 0.75 ATR / 3R | 882; +0.013 (-0.113, +0.141); q=1.000 | 217 | +0.159 (-0.068, +0.390) | 39.2% | 1.25 | -13.6% | +0.068 | `not_supported` |
| Horizontal range fade | 1.5 ATR / 3R | 3,566; -0.087 (-0.133, -0.038); q=1.000 | 934 | -0.061 (-0.135, +0.020) | 37.6% | 0.90 | -52.7% | -0.121 | `not_supported` |

The most favorable raw grid q was 0.539 for channel mean reversion (45-variant BH family), so no variant cleared 0.05. The final values are exploratory because of the earlier Phase 2 peeks; this study labels no generator `supported`. For example, neckline final US expectancy was positive but its validation q was 1.000 and SET expectancy was negative. Final baselines by generator (trades / mean R after costs) were: trendline random 413/-0.096 and Phase 1 1,130/+0.264; channel random 6/+0.924 and Phase 1 2,186/+0.094; zone random 0/unavailable and Phase 1 3,127/+0.018; neckline random 168/-0.174 and Phase 1 2,426/+0.110; horizontal fade random 483/-0.075 and Phase 1 1,130/+0.264. These are not one-to-one matched trade paths. SPY adjusted buy-and-hold returned +66.6% over its available final window; it is shown separately and is not comparable with per-trade R. Per-market/year/trend/range/bull-bear/volatility/liquidity breakdowns, all six folds and all 45 variant statistics are recorded in `data/ta/trade-lines-training-results.json`. The selected line plans did not consistently beat matched-random or Phase 1 across generators. Group bootstrap intervals with fewer than 20 trades are descriptive only; large/small liquidity uses average turnover proxy. A small sample is descriptive only. No edge is a valid conclusion.

## Proposed API and display policy

Claude's current `/api/technical` prototype already returns a basic `tradeLines`, `plans` and `tradeLineStats` shape. Proposed measured extension (no route edit in this work):

```js
tradeLines: [{
  id, type, points: [{ time, price }], style, strength, touches,
  status: 'active' | 'broken' | 'forming', repaintRisk, th, note,
  measured: { sampleSize, respectRate, falseBreakRate, medianMfeAtr, medianMaeAtr, ci95 }
}]
plans: [{
  id, direction, entry, stop, targets: [{ price, r }], riskReward, basisLineId,
  th, caveat,
  measured: { sampleSize, hitTargetFirstRate, medianR, expectancyAfterCosts, ci95, verdict }
}]
```

Every plan is conditional Thai phrasing: **“ถ้าราคา… ระดับยกเลิกคือ…”**; do not render “ซื้อ/ขาย”. Attach **ผลย้อนหลัง ไม่รับประกันอนาคต** beside historical statistics. Recommended default is to show only active, near-price support/resistance and at most one relevant structure/channel/neckline plus one conditional plan, with a hard cap of five lines. Rank by distance in ATR, then anchor strength/touches, and penalize high repaint risk and stale/broken status. Show each line's plain verdict (`supported`, `descriptive only`, `not supported`) and sample size; thin/unknown samples must say “ข้อมูลไม่พอ”. Do not make a bullish/bearish score from these descriptive lines.

## Database proposal

`supabase/ta_trade_lines.sql` is proposal-only and was not executed. No production SQL, API-key use, deployment, or dashboard edit occurred.
