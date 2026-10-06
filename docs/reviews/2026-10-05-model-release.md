# Short-Term Model Release Gate Review

**Review date:** 2026-10-05 (Asia/Bangkok)  
**Decision:** **NO-GO — keep the forecast disabled.**  
**Review state:** Preliminary T32 gate review. Reopen after T28, T30, and T31 have evidence.

## Scope and evidence

This review covers the private U.S. common-stock research pipeline using 5-minute bars, three technical setup families, and 15/30-minute outcomes. It does not approve a public forecast, a model release, or a deployment.

- The canonical feature sidecar reports 4,623,568 outcome rows, 2,311,784 setup signals, 176,316 event-feature shard pairs, an exact one-to-one event join, and sequence SHA-256 `50b078743144958924e960c2e55c7078aa810a4b93eff0e93ca5e195b7fe2c41`. Deterministic recomputation passed for three dated samples with zero maximum absolute difference across the checked technical and feature values. See `data/ta/model-improvement/features-v1/manifest.json`.
- Protocol v2 keeps training private and local, does not retain model weights, and does not approve app forecasts. The permission basis is the user's report of Alpaca Support's answer; no support correspondence was sent to or processed by AI.
- T26's full event/purge and memory preflight is still running in `--preflight-only` mode. No candidate has been fitted and there are no OOS prediction files or model metrics from this run. Do not treat the T25 benchmark on nine setup descriptors as forecast performance.
- After the final T26 artifact-schema and OOS-cost hardening, the focused relevant suite passed 85/85 across the training pilot, feature materialization/parity, learner contracts, and learner tests. These are implementation checks, not model-performance evidence.

## Blocking release gates

| Gate | Current state | Evidence needed to reopen |
|---|---|---|
| T26 training/OOS | Pending preflight; no fit started | Exact join and split audit plus all-candidate memory plan with the 2 GiB reserve; then complete immutable candidate/OOS artifacts |
| T27 calibration/policy | Harness implemented; synthetic contract tests 12/12 pass, including unsupported-group no-trade. No T26 outputs, so no real calibration or policy run | Hash-verified T26 role outputs; calibration fit only on calibration rows and trade selection only on policy rows |
| T28 robustness/promotion | Not run. Frozen protocol requires a paired rule-only portfolio comparator but does not specify its action/entry rule; this gate cannot be inferred after freeze | Paired OOS evaluation, regime/cost/stress results, uncertainty intervals, and signed independent review; first resolve comparator contract in a new version before outer results are used |
| T29 frozen artifact/runtime | Blocked | T28 offline pass, approved weight-retention/use rights, and parity-tested loader |
| T30 prospective shadow | Blocked | Frozen eligible artifact, source/feed parity, actual prospective decisions, and the predeclared minimum of 60 sessions and 500 selected closed trades |
| T31 web integration | Blocked | T29/T30 readiness and server/UI parity; unsupported or blocked states must return no prediction |
| T32 release | Blocked | T28, T30, and T31 evidence; rollback version and monitoring review |

The current rights flags (`modelWeightsRetained=false`, `appForecastApproved=false`) prevent a persisted server artifact and public forecast. No API/UI prediction or deployment should be enabled while those flags and upstream gates remain unchanged.

## Rollback and monitoring policy

There is no model version to roll back because no forecast artifact has been promoted. If a future release is approved, record the prior production version and a tested disable/rollback action in its release record before deployment. If runtime source, feature schema, or artifact hash differs from the frozen version, return a blocked/unavailable status and preserve the existing technical chart behavior.

After a user-authorized shadow run starts, evaluate weekly over a rolling 20-session window. Report signal coverage, missing-feature rate, calibration, net expectancy, cost sensitivity, and regime/setup/side support. Do not run a background collector without explicit execution authorization. Keep every decision and mature outcome append-only and label historical replay separately from prospective observations.

Do not retrain automatically after individual losses. Start a new versioned research run when feed/schema/feature changes invalidate the frozen inputs, or when a scheduled review shows the frozen calibration/coverage/net-EV gates no longer hold. A feed or feature mismatch blocks forecasts immediately. A replacement candidate must return through protocol freeze, chronological nested evaluation, offline promotion gates, and a new prospective shadow period; production outcomes cannot be reused as an unseen holdout.

The numeric promotion thresholds remain those frozen in protocol v2 and STF12: net-EV lower 95% confidence bounds above zero at both 5 and 10 bps, at least 500 selected closed executed trades over at least 60 sessions, positive point net-EV in at least four of six folds, positive paired portfolio-return lower confidence bound versus the rule-only baseline, and no sufficiently supported major regime with negative point net-EV. A failed or under-supported group remains no-trade; no new drift threshold is invented in this review.

## T32 disposition

The release decision and retraining policy are documented as **NO-GO**. T32 itself remains incomplete because its required T28/T30/T31 evidence does not exist yet. Re-review this document after those tasks; do not call this a release approval.
