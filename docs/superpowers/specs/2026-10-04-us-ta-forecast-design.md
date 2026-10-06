# U.S. Stock Technical Forecasting System — Design

**Date:** 2026-10-04
**Status:** Draft for user review
**Scope:** U.S. exchange-listed equities only

## 1. Goal

Build a data-gated technical-analysis forecast system for U.S. stocks with three distinct views: short-term entries/exits, primary trend and trend lines, and long-term market picture. The system must use only data that is actually obtainable for the project and whose source/use status is documented. Skip unavailable or blocked data instead of inventing values, filling missing history, or silently substituting a different source.

## 2. Findings that constrain the design

- The local repository has 204 U.S. equities in the exploratory cross-section, plus SPY as a separate benchmark. Its price observations are daily Yahoo-derived bars; symbol histories vary.
- Yahoo collection/training rights are unresolved for this project. Therefore the local Yahoo rows, SET rows, mixed-market model artifacts, and previously trained reports are not eligible inputs for the new model. They remain audit-only until rights are clarified.
- The current machine-readable manifests contain no frozen U.S. intraday training corpus. Intraday chart support is not evidence of historical training coverage.
- Existing Phase 2 direction results are marked unsupported/descriptive and used a mixed U.S./SET universe. They cannot be exposed as validated U.S.-only predictions.
- Public Cboe and NYSE product pages establish plausible data-product routes, not a paid entitlement or received dataset. No purchase, provider contact, or licensed data delivery has occurred.

## 3. Scope and data policy

### Included for the first version

- U.S. primary exchange-listed common equities with stable symbol/listing identity and OHLCV observations.
- Use security type, primary listing venue, effective listing dates, and source identifiers from a delivered provider catalog. Include ADRs only when the provider identifies them and they are explicitly included in the licensed universe.
- Use completed regular-session bars only for forecasts unless the licensed file explicitly supplies and the user later approves extended-hours data.
- Use a separate approved benchmark series only when its source and rights pass the same gate.

### Excluded unless separately approved and licensed

- SET/Thai securities, non-U.S. markets, OTC securities, ETFs/ETPs, preferred stock, warrants, options, crypto, and securities whose type or primary listing cannot be established.
- Cached Yahoo-derived data and any artifact trained from that cache while its project rights remain unresolved.
- Missing bars, delisted history, corporate-action adjustments, or benchmark values inferred by forward-filling or placeholders.

### Dataset acceptance gate

Each input dataset must have a manifest recording provider/product, delivery/version date, instrument and venue scope, interval/session, price-field definitions, adjustment basis, symbol/identifier mapping, per-security date bounds, missingness, and documented permission status for storage, training/backtesting, cloud processing, retained model artifacts, and app outputs. A missing rights field or unknown data provenance excludes the affected rows from training. A row with a rejected status is recorded and skipped with a reason.

## 4. Forecast views

Each view is a separate target/model artifact; do not combine differently timed labels into one probability.

1. **Short-term entries/exits:** use licensed 1-minute or finer regular-session OHLCV, aggregated causally to the requested chart interval. Candidate targets are 5, 15, and 30 completed bars ahead. If eligible intraday rows are absent or insufficient, return `data_unavailable` for this view.
2. **Primary trend and lines:** use completed daily bars for 5- and 20-session direction targets. Trendline/support/resistance features may describe only pivots confirmed as of prediction time; never backdate pivot confirmation or use later bars to position a line.
3. **Long-term picture:** use completed daily bars and derive weekly/monthly context by aggregation. Candidate targets are 20 and 60 sessions ahead. Keep derived calendar bars separate from the underlying daily observations and mark an incomplete current week/month as incomplete.

Candidate horizons above define the first research grid, not proven product defaults. A horizon is omitted if data coverage is inadequate.

## 5. Target and model behavior

- Report a three-state target (`up`, `sideways`, `down`) per view/horizon. Define `up`/`down` using forward returns after configured round-trip costs and a volatility-scaled neutral band; fit/select the neutral-band multiplier using training/validation windows only. Save the label definition and cost assumptions with each model artifact.
- Start with a transparent logistic baseline and the repository's existing small-GBM candidate. Compare each with class-prior and simple persistence baselines. Do not imply probability calibration unless the time-separated calibration fold passes reliability checks.
- Use chronological expanding/purged walk-forward splits. Purge overlapping labels, select features/thresholds on train/validation only, and reserve a single untouched final period for confirmation. Existing repeatedly inspected holdout reports cannot serve as this final period.
- Expose a forecast only when the source gate passes, minimum sample/coverage checks pass, the artifact matches current code/data hashes and target schema, and the predeclared out-of-sample criteria beat simple baselines. Otherwise return a structured non-forecast status with reasons; never substitute an indicator score for a probability.
- Keep descriptive indicators and forecast probabilities as separate payload sections and visually separate them in any later UI work.

## 6. Architecture and data flow

1. **Source manifest + loader:** read explicit approved data files and never trigger a provider fetch as a side effect of training.
2. **Validation/normalization:** validate positive, internally consistent OHLC, volume, sorted timestamps, duplicates, session/timezone, adjustment/corporate-action policy and stable security identity; retain rejection counts/reasons.
3. **Feature/label builders:** reuse causal indicator/label helpers where their documented semantics fit; add interval-aware labels without looking past the prediction time.
4. **Trainer/evaluator:** fit per-view/per-horizon baselines with chronological splits and write reproducible artifacts containing code hash, source/data hash, feature/label schema, training window, validation metrics, coverage and support status.
5. **Runtime prediction service:** load only a supported current artifact, generate features from accepted bars, and return a forecast or explicit reason code such as `license_not_approved`, `data_unavailable`, `insufficient_history`, `stale_input`, `artifact_unsupported`, or `validation_not_supported`.
6. **API/UI integration:** first expose the forecast service in a status-safe manner. Do not display buy/sell instructions. Display direction/probability only after that view/horizon is supported; otherwise show its reason in Thai.

## 7. Candidate data routes found so far

- Cboe DataShop's Equity & ETF Quotes page advertises U.S. exchange-primary-listed equity/ETF OHLCV/VWAP/bid/ask at 1-minute through EOD intervals, regular hours, excluding OTC, with product history advertised from 2010. It is a candidate only; exact per-security/delisted coverage and rights still need confirmation.
- Cboe Equity EOD Summary is another daily-bar candidate, but does not by itself solve delisted history or app/model licensing.
- NYSE Daily TAQ advertises consolidated U.S. equity trades/quotes and security master files from 1993-present. It can support custom bar reconstruction but is a larger licensed-data route.
- No provider has been contacted, no subscription has been activated, and no data has been downloaded for this design.

## 8. Error and no-data behavior

- Unsupported/missing interval or schema: reject the dataset or request with a stable code; do not infer field meanings.
- Bar with invalid OHLC or identity/venue ambiguity: exclude that row/security and report counts.
- Missing/no-trade periods: preserve as missing; do not create fake volume or repeat a stale close as a trade.
- Insufficient or stale input: return no forecast plus reason and as-of timestamp.
- Missing or unsupported model: return no forecast. Do not silently fall back to old mixed-market model files or hand-tuned direction thresholds.

## 9. Acceptance criteria

- Training reads only sources with a complete approved manifest; rejected source rows never reach feature/label generation.
- U.S.-only inclusion is auditable by security ID, primary listing venue and instrument type; non-U.S. and excluded instruments are counted with explicit reasons.
- Every forecast identifies view, horizon, interval, as-of time, data/model version and support status.
- Each unsupported view/horizon returns no numeric probability and a Thai reason.
- Final metrics are per target and per period, compared with naive baselines, and reproduce from frozen input/code hashes.
- No forecast is called accurate or profitable unless independent out-of-sample evidence supports that specific target and universe.

## 10. Non-goals for this phase

- Acquiring paid data, contacting vendors, accepting a data contract, or asserting legal interpretations.
- Adding Thai/international markets or OTC coverage.
- Generating order execution, position sizing, guaranteed direction, or personal buy/sell recommendations.
- Exposing the old mixed-market/rights-unresolved trained artifacts as live predictions.

## Self-review

- **Placeholders:** none. Source coverage and rights are explicitly unresolved where they are not established.
- **Consistency:** the source gate, acceptance criteria and no-data behavior all prevent unlicensed/unsupported forecasts from being presented as model predictions.
- **Scope:** this is one U.S.-only forecasting subsystem spanning dataset handling, training/evaluation and a status-safe runtime; intraday remains unavailable until eligible bars are supplied.
- **Ambiguity:** the initial equity universe is U.S. primary-listed common equities; ADR inclusion is conditional on a provider-defined type and licensed catalog; OTC/funds/preferred/warrants are excluded from v1.
