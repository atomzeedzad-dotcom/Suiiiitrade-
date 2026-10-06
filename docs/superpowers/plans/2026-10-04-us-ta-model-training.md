# U.S. Multi-Timeframe Technical Direction Model — Execution Plan

**Date:** 2026-10-04  
**Status:** User requested a $0 path and explicitly authorized a local exploratory training run on the existing corpus. That run completed on 2026-10-04; it did not support forecasts and retained no model weights. This plan does not authorize data purchases or deployment.
**Scope:** U.S.-listed common equities only. SET, other markets, crypto, OTC, ETFs, futures, options, preferreds, and warrants stay outside the target universe unless separately approved. A permitted benchmark may be held outside the stock cross-section.

## Objective

Build separate, auditable direction forecasts for short-term trading, primary trend, and the long-term picture. Train only on a frozen dataset whose provider, provenance, storage, ML-training, and model-retention rights are documented. Improve candidates using chronological development/validation data only. Keep final forward outcomes inaccessible to model selection until the model, labels, features, and gates are frozen. Expose no probability or trading claim unless that specific forecast passes every data and out-of-sample gate.

The complete design draft is in docs/superpowers/specs/2026-10-04-us-ta-forecast-design.md. This plan makes its data and execution dependencies explicit.

## Current evidence and decision gates

1. The local data/ta/manifest.json currently contains 206 verified U.S. rows, 63 SET rows, one crypto row, and two unusable index entries. Its source is Yahoo Finance. The current directional runner reads mixed US/SET data and writes the existing training artifacts. The cache is not eligible for a new training run while collection/training/model rights remain unresolved.
2. The existing directional freeze records scoreSupported=false and model=null. Its 2024+ final period was evaluated repeatedly and cannot be reused as an untouched final holdout.
3. There is no frozen intraday training corpus in the repository. Existing intraday chart support is not evidence of historical trainable data.
4. MarketParquet's current public pages advertise a $0 account tier with about one year of daily bars and a no-account, one-week intraday sample for 30 symbols. The provider says the sample is for schema/session QA. The license expressly allows internal ML use and retention for archive owners, but its grant is worded as applying "on payment for an archive" while the free-tier guide says the same license covers both tiers. The free-tier license scope is unresolved. The complete archive is listed at $79 one-time, includes daily and 1/5/30/60-minute data back to 2000, and the public license permits internal model training/storage after archive purchase. Customer-facing fintech signal rights remain a written clarification gate.
5. Nasdaq WIKI is designated public domain but was last actively supported in 2018, requires a Nasdaq Data Link account/key for export, and is not current enough to establish today's-market performance.
6. No provider has been contacted, no account or purchase has been made, and no eligible data has been downloaded. Never put API credentials in source, logs, or chat.
7. Nasdaq's public WIKI page confirms public-domain daily prices/dividends/splits for 3,000+ U.S. tickers, but its provider-reported history starts January 1996 and export needs a free account/API key. Third-party mirrors report 1962–2018 and delisted issuers, but neither start date nor delisted completeness is confirmed by Nasdaq. This is a possible historical daily prototype only after inspecting the delivered file.
8. Alpaca Basic advertises $0 access to U.S. stock/ETF data and historical data since 2016; its docs allow querying historical SIP bars ending at least 15 minutes earlier with an authenticated Basic account. Its published terms restrict use to personal/non-commercial purposes and require 30-day advance notice before making content available through another application. The public terms do not expressly address retained ML weights. Treat this as a private-research candidate requiring user-owned credentials and local-only use; it does not clear app-facing forecasts.
9. IEX HIST is free and no-registration, but is IEX-only raw exchange data. Its terms call it a reference point rather than a basis for trading decisions and do not expressly grant retained ML-model use. Exclude it from direction-model training unless its permitted purpose and model rights are clarified.
10. At the user's explicit instruction, one local-only exploratory run used the existing Yahoo daily corpus. It excluded SET and manifest-declared ETFs, used 185 of 190 remaining US-listed candidates, fit separate binary up/down logistic models for 5/20/60/126 sessions across six expanding validation windows through 2023, purged 126 sessions, did not read 2024 onward, and saved metrics only. The existing mixed-market runner and all existing freeze/results artifacts were left untouched. See `scripts/ta-data/train-us-direction-exploratory.js` and `data/ta/us-model-exploratory/training-report.json`.

Source pages reviewed:

- https://marketparquet.com/guides/free-historical-stock-data
- https://marketparquet.com/license
- https://marketparquet.com/pricing
- https://marketparquet.com/data-quality
- https://data.nasdaq.com/databases/WIKIP
- https://docs.data.nasdaq.com/v1.0/docs/in-depth-usage-1
- https://docs.alpaca.markets/us/v1.1/docs/about-market-data-api
- https://docs.alpaca.markets/us/docs/market-data-faq
- https://files.alpaca.markets/disclosures/library/TermsAndConditions.pdf
- https://www.iex.io/legal/hist-data-terms
- https://legal.yahoo.com/sg/en/yahoo/terms/otos/index.html

## Forecast products and labels

Each target/horizon is its own artifact and status. Do not pool unlike horizons into one probability.

| View | Inputs | Initial horizon grid | Interpretation |
|---|---|---|---|
| Short-term entry/exit | Licensed 1-minute or finer regular-session OHLCV; aggregate causally to chart intervals | 5, 15, 30 completed bars | Direction after signal bar; entry simulation begins at the next executable bar. No intraday score until adequate licensed history and costs exist. |
| Primary trend and lines | Completed daily bars | 5 and 20 sessions | General direction is separate from line events. Trendline/support/resistance uses only pivots confirmed by the prediction timestamp. |
| Long-term picture | Completed daily bars, with weekly/monthly context aggregated from completed sessions | 60 and 126 sessions | Long-horizon market direction; incomplete current week/month is never treated as complete. |

Targets use up / sideways / down. For horizon h, define the neutral band from a training-only volatility estimate and a documented round-trip cost schedule. If reliable historical execution costs are not available, evaluate direction skill only and mark after-cost trade expectancy unavailable. Do not turn an indicator score or a line-touch probability into a general direction probability. Keep line-respect and breakout-hold as separate event labels.

## Data acquisition and acceptance

1. **Honor the $0 budget.** Do not buy a dataset or activate a paid subscription. First assess the no-cost, public-domain Nasdaq WIKI daily route for a historical-only research prototype; actual download requires a free user-owned Nasdaq Data Link account/API key, and user must place credentials locally rather than share them in chat. Separately assess Alpaca Basic only for a private local research experiment after the user accepts its personal/non-commercial terms; do not expose those data or model outputs to other users. MarketParquet free-tier terms remain ambiguous; its one-week intraday sample is for schema/session QA, not for training. No current free source found so far clears all three timeframes for app forecasts.
2. **Freeze the delivered source snapshot.** Record provider/product, exact terms and order-form version, retrieval date, exchange/MIC and instrument scope, stable security IDs, active/delisted status, timestamp timezone, session coverage, adjustment method, dividends, symbol changes, source revision, and raw file hashes.
3. **Require a complete rights manifest per data snapshot.** Separate permissions for local/cloud storage, model training, backtesting, retaining weights after termination, internal use, and user-visible derived signals. A missing or ambiguous permission rejects that use. Keep raw market data out of Git and customer responses.
4. **Audit the declared universe.** Verify U.S. primary listings and common-stock security types; exclude funds and non-equity instruments. Check stable IDs and ticker reuse. A vendor claim of delisted coverage alone does not establish point-in-time security identity or index membership. Limit claims to the auditable universe.
5. **Run data quality review before labels.** Validate OHLC invariants, duplicate/out-of-order timestamps, missing sessions/minutes, halts, DST/session boundaries, split adjustment and volume adjustment, symbol continuity, and daily-vs-intraday reconciliation. Preserve missing bars; never synthesize price/volume. Produce per-symbol and per-session counts with explicit reject reasons.
6. **Do not silently mix sources.** If a benchmark, corporate-action schedule, fee schedule, or spread input has a different provider, version and rights gate it separately. Vendor methodology and coverage descriptions are claims until confirmed by the received sample.

## Modeling and training sequence

1. Create a new isolated source root under data/ta/approved/ and new output root under data/ta/us-model/. Never read SET or crypto rows and never overwrite training-freeze.json, training-results.json, feature-manifest.json, trade-line results, or the existing documentation report.
2. Build an ingestion manifest/normalizer that reads local files only; training must never trigger an API fetch. The normalized table keeps source IDs, timestamps, bar interval, market session, OHLCV, adjustment metadata, and rejection codes.
3. Build only causal features: trailing returns, volatility, trend/momentum, volume and price structure, benchmark-relative features where eligible, and confirmed line geometry. Fit transforms inside each training fold. Remove cross-sectional ranks unless historical universe membership is available and point-in-time correct.
4. Construct the label at each prediction timestamp with no future information in features. Use next-bar entry assumptions for trading evaluation. For OHLC bars where target and stop are both touched in one bar, use conservative ordering or mark the event ambiguous; never assume the favorable fill.
5. Establish non-ML baselines first: class-prior, persistence, and simple trailing-trend rules. Fit a transparent logistic model and one small gradient-boosted-tree candidate against the same labels/features. Add complexity only if it improves out-of-sample validation.
6. Train each view/horizon separately. Save source/data/code/feature/label hashes, split boundaries, hyperparameters, calibration artifacts, sample counts, per-fold metrics, and support status. Store unsupported outputs with a reason, not a numeric probability.

## Validation and leakage controls

1. Use expanding chronological development folds with common date boundaries across symbols. Purge every training label whose outcome reaches the validation start and embargo at least the maximum label horizon.
2. Fit feature transforms, neutral-band multipliers, class weights, feature selection, thresholds, hyperparameters, and probability calibration on development/validation windows only. Cross-sectional operations must use data available as of that historical date.
3. Compare against class-prior, persistence, and simple-trend baselines on identical observations. Report per-horizon class balance, Brier score, log loss, calibration, balanced accuracy, and date-clustered uncertainty. For entry/exit strategy claims, additionally report net expectancy, turnover and drawdown under an evidenced cost schedule.
4. Correct for multiple comparisons over tried variants. Log every development run. Do not use the already-repeated 2024+ holdout for selection or final claims.
5. Freeze code, labels, feature list, parameters, and data version before collecting a **new prospective final holdout**. Append predictions and realized labels immutably. Do not inspect final metrics until enough outcomes have matured for every horizon. This avoids choosing another historical window after its results are already known.

## Proposed support gates (must be frozen before the first development run)

- Rights and data quality pass for the exact view/horizon; required sample depth and mature-label counts are met. Suggested history floors are 10 years for daily forecasts and 2 years for intraday forecasts, subject to actual source coverage and identity QA.
- On development folds, a candidate must beat the strongest naive baseline on both Brier score and log loss, with date-block-bootstrap 95% confidence interval for Brier skill above zero, false-discovery-adjusted q < 0.05, and positive improvement in at least 5 of 6 folds.
- Probability outputs additionally require calibration slope from 0.8 to 1.2 on separate chronological calibration data and no material calibration failure by year/regime.
- Trade/entry claims require positive after-cost expectancy with the date-block-bootstrap 95% lower bound above zero, using an evidenced execution-cost schedule. If costs or intraday path are unavailable, this gate cannot pass.
- After final prospective holdout is opened once, the same criteria must pass there without retuning. A failed gate means no numeric forecast in the app for that horizon; collect new future observations or redesign using development data, then reserve a new final period.

These are proposed thresholds, not measured results or current project guarantees. Review them before model selection begins.

## Exploratory run outcome (2026-10-04)

This was a diagnostic experiment on daily adjusted-close direction, not a production model. The validation labels were binary sign-of-return targets, so this first run did not model a sideways class. It used 595,773 eligible signal rows before walk-forward splitting. The 2024-onward period remained unopened.

| Horizon | Validation rows | Balanced accuracy | ROC-AUC | Predicted up at 0.5 | Model Brier | Class-prior Brier | Model log loss | Class-prior log loss |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 5 sessions | 455,927 | 0.5034 | 0.5033 | 81.2% | 0.2490 | 0.2484 | 0.6912 | 0.6899 |
| 20 sessions | 442,741 | 0.4994 | 0.4945 | 90.5% | 0.2471 | 0.2458 | 0.6874 | 0.6847 |
| 60 sessions | 405,436 | 0.4900 | 0.4646 | 94.0% | 0.2430 | 0.2399 | 0.6790 | 0.6730 |
| 126 sessions | 343,725 | 0.4840 | 0.4842 | 94.6% | 0.2347 | 0.2295 | 0.6623 | 0.6517 |

The model lost to the class-prior baseline on Brier score and log loss at every horizon; balanced accuracy and ROC-AUC stayed near chance, with ROC-AUC below 0.5 at 20/60/126 sessions. At the 0.5 threshold it labeled 81–95% of validation rows as up. No forecast is supported, and no fitted weights were retained. This run only establishes that the current local corpus and this fixed baseline model did not pass the first diagnostic; review label construction and training behavior before another candidate run.

## Three-state follow-up experiments (2026-10-04)

The follow-up kept the same 185-symbol current-listed universe, feature set, six chronological development windows, 126-session purge, 6,000-row fit cap, and pre-2024 cutoff. No fitted weights were retained. The target used a fixed neutral band of `0.5 * ATR14 / adjusted close * sqrt(horizon)`; although it was not tuned separately within folds, the 0.5 multiplier followed an earlier class-distribution diagnostic on this same pre-2024 corpus. It therefore is not independent target-selection evidence. This is a label-definition experiment and excludes transaction costs.

The unweighted multinomial logistic candidate collapsed to the sideways class: it predicted no down labels at any horizon and 78–100% sideways. Its balanced accuracy was 0.333–0.349. It failed the class-prior score comparison at every horizon except for a small 20-session Brier improvement whose date-block-bootstrap interval crossed zero. The 5-session and 126-session Brier/log-loss intervals were below zero.

One predeclared inverse-square-root class-weighted candidate modestly improved minority-state classification but did not clear the forecast gate. After dividing the weighted posterior by the training-fold class weights and renormalizing, paired date-block-bootstrap results were:

| Horizon | Brier model vs prior | Brier skill 95% CI | Log-loss model vs prior | Log-loss skill 95% CI | Folds beating prior (Brier / log loss) |
|---:|---:|---:|---:|---:|---:|
| 5 sessions | 0.19614 vs 0.19649 | +0.000022 to +0.000686 | 0.98856 vs 0.98958 | -0.000543 to +0.002507 | 4 / 3 of 6 |
| 20 sessions | 0.20034 vs 0.20142 | +0.000306 to +0.001811 | 1.00414 vs 1.00748 | -0.000185 to +0.006755 | 4 / 3 of 6 |
| 60 sessions | 0.19891 vs 0.20017 | -0.000254 to +0.002850 | 0.99390 vs 0.99587 | -0.005395 to +0.009050 | 5 / 4 of 6 |
| 126 sessions | 0.19684 vs 0.19831 | -0.001324 to +0.003947 | 0.97607 vs 0.97583 | -0.011620 to +0.010434 | 5 / 3 of 6 |

No horizon had both Brier and log-loss intervals above zero while also winning at least 5 of 6 folds on both scores. Raw class-weighted decision balanced accuracy was only 0.336–0.358, and remained below the simple momentum-state baseline at 126 sessions. The majority of the corrected probability forecasts still assigned the top class to sideways. These are repeated development folds with multiple tried variants, not independent final evidence. Neither candidate can be exposed in the app as a forecast.

The run initially exceeded Node's heap while retaining per-row predictions across folds. The evaluator now aggregates per-fold confusion and scoring statistics and keeps only date-level paired score differences for uncertainty estimation. The rerun completed all six windows and wrote separate reports; the binary baseline and earlier candidate reports were preserved.

## Free-source rights scan (2026-10-04)

This scan used provider documentation and terms, not third-party summaries:

- [Alpaca Market Data docs](https://docs.alpaca.markets/us/v1.1/docs/about-market-data-api) describe a no-cost Basic plan and historical equity bars since 2016; [the FAQ](https://docs.alpaca.markets/us/docs/market-data-faq) distinguishes IEX real-time from historical SIP bars at least 15 minutes old. Its [terms](https://files.alpaca.markets/disclosures/library/TermsAndConditions.pdf) limit use to personal, non-commercial purposes and require 30 days' advance written notice before making content available through a user's own application to others. This may be a candidate for a private daily shadow study after account eligibility and the current account terms are checked; it does not establish model-weight retention or a right to expose outputs to other users.
- [Tiingo's free Starter plan](https://www.tiingo.com/about/pricing) advertises long EOD history and capped API usage. Its [Terms of Use, section 1.6](https://app.tiingo.com/tos/) prohibit durable storage of raw data on Starter/Trial plans. They list non-reconstructable forecasts and model parameters as possible Derived Products, but explicitly say this is not a safe harbor and Tiingo decides whether a particular output qualifies. The API is for internal consumption; redistribution of Tiingo data needs separate permission. This could permit an ephemeral research job in principle, but no Tiingo key/account was supplied and a retained model has not been approved against those conditions.
- [Alpha Vantage's free API](https://www.alphavantage.co/support/api-key/) currently documents 25 requests per day. Its [Terms of Service](https://www.alphavantage.co/terms_of_service/) define free individual use around private, non-commercial research and restrict use beyond it. The terms found here do not resolve retention of model weights or use in a shared app, so it is not selected for this run.

No new provider was fetched from or added to the project. The environment and `.env` contain no Alpaca, Tiingo, or Alpha Vantage API key. The Yahoo corpus remains the only local corpus used in the experiments, with rights unresolved for retaining weights or customer-facing results. A free provider account/key and an explicit permitted-use route are still required before a new provider can be used. Any new historical source must also address current-constituent survivorship bias; a better API alone will not create a point-in-time U.S. listing universe.

## Rights scan follow-up (2026-10-04)

A second read-only scan compared additional free and low-cost sources against the intended use: a durable U.S. equities training corpus, locally retained model weights, and eventual Portfolio Pro web output. Public download access alone does not grant these rights.

The user has confirmed that forecasts are intended to be visible to other users in the web app. Therefore personal/non-commercial-only rights are insufficient. Any selected provider must explicitly cover model training, durable local data handling, retained weights, and displaying derived per-symbol direction signals to multiple app users. This also applies if the forecasts are labelled as research or probabilities rather than trade instructions.

- [MarketParquet's license](https://marketparquet.com/license) explicitly permits internal model training and retained qualifying weights for archive owners, but the archive costs $79. Its free sample is limited and its license scope is ambiguous. It is the clearest documented route for privately retained model development if paid, but customer-facing fintech output rights still require written clarification; it conflicts with the user's $0 constraint and is not approved for this app; no purchase or download was made.
- [EODHD's terms](https://eodhd.com/financial-apis/terms-conditions) limit free access to personal, non-commercial research; its [free EOD API](https://eodhd.com/financial-apis/api-for-historical-data-and-volumes) provides only one year, which is insufficient for the proposed daily history floor. Its free route is not cleared for Portfolio Pro model development.
- [Tiingo's free plan](https://www.tiingo.com/about/pricing) offers longer EOD history, while [section 1.6 of its terms](https://app.tiingo.com/tos/) bars durable raw-data storage on Starter/Trial. Retaining non-reconstructable model parameters may be possible for personal use at Tiingo's discretion; this does not clear persistent training data or a shared app.
- [QuantRocket's free learning data](https://www.quantrocket.com/pricing/) is a point-in-time-aware U.S. daily sample for 2007–2011. Its [terms](https://www.quantrocket.com/terms/) restrict use to QuantRocket software and do not expressly grant post-termination model-weight retention, so it is not a durable source for this web application.
- [DoltHub's post-no-preference/stocks dataset](https://www.dolthub.com/blog/2024-09-27-dolt-post-no-preference/) is publicly cloneable and documents daily U.S. OHLCV, dividends, and splits. This scan did not verify a dataset-specific license granting training and retained-weight rights; treat it as unlicensed for this use until the maintainer confirms otherwise.
- [Nasdaq WIKI](https://data.nasdaq.com/databases/WIKIP) is described by Nasdaq as public-domain daily data, but the feed is discontinued/unsupported since 2018 and is explicitly not recommended for investment or analysis. The [Kaggle mirror](https://www.kaggle.com/datasets/marketneutral/quandl-wiki-prices-us-equites) could avoid needing a Nasdaq API key, but its public dataset metadata endpoint returns `licenseName: Unknown` (last updated 2022-02-02; 1,797,003,576 bytes). The mirror's exact terms and source provenance are unverified, so it is not selected for training until its license and upstream rights are confirmed.
- [HF Data Library's IEX HIST archive](https://hfdatalibrary.com/pages/data) offers recent one-minute bars, but those bars contain IEX-only activity (about 2–3% of consolidated volume, with substantial missingness in lower-liquidity names). [IEX's own terms](https://www.iex.io/legal/hist-data-terms) describe the data as a reference point rather than a basis for trading decisions; exclude it from a direction model intended to inform trades.
- The [Kaggle S&P 500 dataset](https://www.kaggle.com/camnugent/sandp500/data) declares CC0 and covers historical S&P 500 names, but its own provenance notes Google Finance/IEX sources and its constituents are not a point-in-time full U.S. universe. CC0 on a contributor-uploaded file does not establish upstream exchange/provider permissions; do not use it as a training corpus for this app without verified provenance and rights.
- Other free routes remain excluded for this application: [FRED's terms](https://fred.stlouisfed.org/legal/) prohibit ML training; [Polygon's market-data terms](https://polygon.io/terms/market_data_terms.pdf) restrict free data to non-business use; and Alpha Vantage's [terms](https://www.alphavantage.co/terms_of_service/) do not grant commercial model-output rights.

The conclusion is unchanged: no $0 source found in this scan explicitly clears persistent raw data, model training, retained weights, and web-facing derived outputs together. No source was downloaded, and no account or purchase was made. A local presence-only check found no `NASDAQ_DATA_LINK_API_KEY`, `QUANDL_API_KEY`, `ALPACA_API_KEY`, `TIINGO_API_KEY`, or `ALPHA_VANTAGE_API_KEY`; credential values were never printed.

### Provider clarification required before any free-tier training

MarketParquet's guide says its license covers both tiers and allows products built on derived results, while its license page says the grant is per account "on payment for an archive" and specifically asks fintech products to contact the provider. The user has no budget for a paid archive. A written answer is required before using even the free one-year daily files to train or retain weights for a multi-user app. The one-year limit would in any case support pipeline QA or prospective collection only; it does not satisfy this plan's ten-year daily-history floor for a supported forecast.

Draft for the user to send; no message has been sent:

> Subject: License clarification for free market data in a multi-user stock analysis app
>
> I am developing Portfolio Pro, a U.S.-stock analysis web app that will show derived direction forecasts to other users. For a free MarketParquet account, do the last-365-days daily bars permit (1) local retention, (2) training and backtesting a three-state up/sideways/down model, (3) retaining non-reconstructable model weights, and (4) displaying the model's per-symbol derived direction probabilities/signals to app users? Does this require a paid archive, a separate commercial license, attribution, or other fees? Please confirm which written license terms govern the free-tier data and derived model outputs. The free one-week intraday sample is not being proposed for training.

### Model objective audit

The unweighted logistic/softmax objective's `l2/N` gradient is consistent with a mean-loss objective and L2 strength equivalent to scikit-learn `C=1`; no correction is warranted for that mode. In class-weighted mode, data loss is normalized by the sum of row weights while L2 is normalized by row count, so its effective regularization differs from `C=1` unless `weightSum=N`. This is a protocol detail, not evidence that the candidate will improve. No code was changed and no additional training was run because the local Yahoo corpus has unresolved training and retention rights.

## Phases, outputs, and stop conditions

| Phase | Deliverable | Stop condition |
|---|---|---|
| 0. Free source access | User-owned no-cost API key/export and source-specific rights evidence | No paid subscription or purchase. Do not train from an API/source whose terms do not cover the proposed private research use. |
| 1. Data sample audit | Frozen schema sample, security map, coverage and QA report | Reject any source lacking rights, provenance, stable identity or usable history. |
| 2. Isolated US-only pipeline | New source loader, labels, causal features, manifests, isolated output root | No original mixed-market artifacts overwritten; no leakage found. |
| 3. Development training | Per-horizon baselines, model candidates and walk-forward report | If candidate does not beat naive baselines, do not promote it. |
| 4. Prospective shadow holdout | Immutable predictions and matured outcomes across every horizon | Do not view/retune against final metrics before maturity. No app forecasts during shadow period. |
| 5. Support decision | Reproducible gate report for each horizon | Only passing horizons may be proposed for app integration; user must separately request deployment. |

## Explicitly unresolved inputs

- A user-provided eligible free dataset/export or free-account API key stored locally; do not send credentials in chat.
- A no-cost source with sufficient, explicit permissions for persistent local training and retaining the resulting research model; the currently identified candidates each have limitations.
- Written provider confirmation that a customer-facing fintech may retain weights and show derived direction probabilities.
- Whether ADRs are in scope; common stocks are the default and ETFs are excluded from the forecast universe.
- Historical spread, fee, and slippage inputs required for trading expectancy claims.
- Adequate point-in-time security identity and listing/delisted history for the chosen provider.

The user-authorized exploratory runs above do not resolve source permissions for persistent model weights or app-facing predictions. Do not retain or promote a Yahoo-trained model, fetch more Yahoo data for training, or show forecasts in the app until source rights and the validation gates are resolved. The current corpus does not support a forecast.

## Free sample recheck (2026-10-04)

The provider's [free daily guide](https://marketparquet.com/guides/free-historical-stock-data) now reports data current through 2026-10-02. It offers the newest seven daily files without an account and describes the free year as useful for pipeline/schema/calendar/corporate-action QA. Its [documentation](https://marketparquet.com/documentation) specifies daily columns `date, symbol, asset_type, open, high, low, close, volume`, split-adjusted prices with dividends excluded, and a schema transition on 2026-03-27 from legacy `timestamp` to `date`. The [intraday sample pack](https://marketparquet.com/guides/free-historical-stock-data) is a fixed one-week, 30-symbol sample specifically for session/schema QA; it is not training history.

This recheck does not change the data gate. The same guide says the free-tier license covers both tiers and derived products, but the [license page](https://marketparquet.com/license) says the per-account grant begins "on payment for an archive" and directs fintech products to ask the provider. Since Portfolio Pro forecasts are for other users, the free daily file is eligible only for a tightly limited schema/pipeline QA after any needed provider clarification; it is not approved for training, retained weights, or forecast display. No sample was downloaded during this recheck, and no provider was contacted.

No code or model artifact changed. The runtime currently exposes descriptive technical analysis, while the exploratory direction report still has `scoreSupported=false`, `appForecastReady=false`, and `modelWeightsRetained=false`. Keep direction probabilities absent from the web response until both source-use rights and per-horizon out-of-sample gates pass.
