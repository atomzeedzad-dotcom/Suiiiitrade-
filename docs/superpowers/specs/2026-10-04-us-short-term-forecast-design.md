# U.S. Short-Term Technical Forecast — Design

**Date:** 2026-10-04  
**Status:** Approved to implement by the user's request to start the work.  
**Scope:** U.S. listed common stocks; short-term forecast only.

## Goal

Build an auditable pipeline and web response for a short-term technical forecast. A forecast may be shown only when a rights-cleared intraday dataset and a model that passes the declared out-of-sample gate are available. Until then, the chart must show a Thai readiness reason and no direction probability.

## First research target

- Source bars: completed 5-minute regular-session OHLCV timestamped by bar start; split-adjusted OHLCV from a provider whose license covers local retention, model training, retained model artifacts, and derived forecasts shown in Portfolio Pro. Each row carries a stable instrument ID; the versioned universe includes point-in-time membership and delisted stocks.
- Signal interval: completed 5-minute bars. Derive completed 15-minute context bars causally from the same 5-minute source, anchored to each regular-session open; never use an incomplete context bar.
- Primary outcome: up / sideways / down over the next 15 minutes. Signal is computed after the 5-minute close; simulated entry is the next executable 5-minute open; outcome ends at the close after three complete 5-minute bars.
- Direction labels use a neutral band based on past volatility and a documented, reviewed round-trip cost. Missing cost evidence blocks training; it never becomes a zero-cost assumption. Any selectable multiplier/threshold is selected inside training folds only. Do not call a direction classification probability a chance of profit.
- This interval/horizon is a first, predeclared experiment, not a claim that it is optimal. Other targets require separate artifacts and correction for multiple comparisons.

## Technical-analysis evidence

Use only values knowable at signal time: completed 5-minute trend, swing structure, confirmed support/resistance and three-touch trendline features, momentum, volatility, relative volume, and the last fully completed session-anchored 15-minute context bar. A swing pivot or line anchor is usable only after its confirmation bar. A candlestick shape is not a reversal signal without prior trend and location context; an intrabar touch is not a confirmed close-break. Conflict between context and trigger maps to sideways/no-entry. Show the context, trigger, invalidation level and next relevant level separately from model probability. Do not produce a buy/sell instruction.

## Training and evidence gates

1. Read local files only. Training never fetches from a provider.
2. Reject a source unless a manifest records source/product/version, bar-start timestamp convention, schema, interval/session/timezone, stable instrument IDs, point-in-time universe, coverage, raw hash, split-adjustment policy, reviewed cost evidence, and explicit permission for storage, training, retained model, and app-facing derived signals.
3. Validate OHLCV, unique ordered timestamps, session boundaries, missing/partial bars, instrument scope and adjustment policy before building features/labels. Record rejected rows and reasons. Never synthesize bars.
4. Build causal features only. Group splits by date across symbols, split chronologically, and purge every training label whose outcome reaches the validation boundary; embargo at least the full 15-minute outcome.
5. Compare a smoothed class-prior baseline, a three-bar momentum/persistence rule, and a fixed confirmed trend/structure rule against logistic regression. Fit transforms and rule-conditioned probabilities within each training fold. Keep the newest 20% historical sessions sealed from fold evaluation and require a new prospective shadow period before release.
6. Apply predeclared minimum research-sample guards before metrics: 450 observed exchange sessions, six purged expanding folds, at least 1,000 training labels and 10 instruments in each fold, and at least 300 validation labels across 30 sessions and 10 instruments in each fold. These are operational floors, not accuracy claims.
7. The current trainer is diagnostic only: write a report without weights. A later artifact path requires development criteria, probability calibration, sealed-history review, and prospective shadow gates before producing weights. Reports contain data hash, feature/label versions, split boundaries, costs, sample counts and per-fold metrics. Cost-evidence snapshots are hash-checked, but their terms and assumptions still require human review; the script does not interpret them.

## Runtime behavior

Expose forecast readiness in the existing technical endpoint. Until a server-owned artifact loader verifies the artifact files, current rights, hashes, target, symbol scope, calibration and prospective shadow evidence, every model result remains unsupported with a stable reason and null probabilities. Declarative status booleans or well-formed hashes alone cannot enable output. Never substitute the existing daily model, Yahoo daily bars, an indicator score or an uncalibrated rule score.

## Subagent roles

- Data agent: implement and test the manifest and bar-quality gate using synthetic fixtures only.
- Label agent: implement and test the causal 5-minute/15-minute target and label-end timestamps using synthetic fixtures only.
- Primary agent: own the frozen specification, walk-forward trainer, endpoint/UI integration, and final review. Agents do not run competing model searches or inspect a sealed final period.

## Current evidence and limit

The local exploratory direction runs used Yahoo-derived daily bars and failed to beat simple baselines consistently; they are not intraday training evidence. Yahoo collection/training/retained-weight/app-output rights remain unresolved. There is no eligible frozen intraday corpus. Therefore this implementation prepares the data-quality and research-report path and honestly reports unavailable status, but it cannot claim a trained forecast until an eligible dataset is supplied, passes the gates, and a server-owned artifact loader is implemented and verified.

