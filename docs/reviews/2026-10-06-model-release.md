# Short-Term Model Release Gate Review

**Review date:** 2026-10-06 (Asia/Bangkok)  
**Decision:** **NO-GO — keep the forecast disabled.**  
**Review state:** T32 release-gate review. Reopen after T28, T30, and T31 have evidence.

## Scope and evidence

This review covers the private U.S. common-stock research pipeline using 5-minute bars, three technical setup families, and 15/30-minute outcomes. It does not approve a public forecast, a model release, or a deployment.

- The canonical feature sidecar reports 4,623,568 outcome rows, 2,311,784 setup signals, 176,316 event-feature shard pairs, an exact one-to-one event join, and sequence SHA-256 `50b078743144958924e960c2e55c7078aa810a4b93eff0e93ca5e195b7fe2c41`. Deterministic recomputation passed for three dated samples with zero maximum absolute difference across the checked technical and feature values. See `data/ta/model-improvement/features-v1/manifest.json`.
- Protocol v2 keeps training private and local, does not retain model weights, and does not approve app forecasts. The permission basis is the user's report of Alpaca Support's answer; no support correspondence was sent to or processed by AI.
- T26 run `stf10-2026-10-05-r2` completed the full event and purge audit: 4,623,568 event rows, 2,311,784 signal groups, an exact 1:1 join, and sequence hashes matching `50b078743144958924e960c2e55c7078aa810a4b93eff0e93ca5e195b7fe2c41`. It then stopped before any candidate fit because the largest estimated peak plus reserve was 5,608,307,238 bytes against 5,317,857,280 bytes available. No model metrics or OOS predictions came from that run.
- The refit path now releases selection arrays, reloads hash-verified fit/tune shards into one transformed matrix, checks exact refit row/class counts, and rechecks memory before refit. Using the previous audit's heaviest C08 row counts, the revised estimate is a 3,024,309,798-byte peak plus the unchanged 2 GiB reserve (5,171,793,446 bytes total). Run `stf10-2026-10-06-r1` is currently repeating the full audit and gate; its result is pending, so this static estimate is not evidence that the current run passed or fitted a candidate.
- The refactor's focused learner/training suite passed 39/39, including a refit-source hash-tamper rejection and exact logistic/GBM single-matrix refit parity. The T27 suite passed 12/12 and T28 suite passed 21/21 in their implementation reviews. These are code-contract checks, not model-performance evidence.

## Blocking release gates

| Gate | Current state | Evidence needed to reopen |
|---|---|---|
| T26 training/OOS | `stf10-2026-10-06-r1` was stopped on the user's request during the full input join/split audit; no run artifacts or current-run fit result exist | Resume only after the user unpauses model work; then complete the exact join/split audit, memory plan with the 2 GiB reserve, and immutable candidate/OOS artifacts |
| T27 calibration/policy | Harness implemented; synthetic contract tests 12/12 pass, including unsupported-group no-trade. No T26 outputs, so no real calibration or policy run | Hash-verified T26 role outputs; calibration fit only on calibration rows and trade selection only on policy rows |
| T28 robustness/promotion | Synthetic contracts pass 21/21; an independent code review found no source-provenance gap; no real OOS run. Delayed replay follows T22 source selection for the frozen 70-equity cohort, matching T22's 70-row source roster to the source snapshot pinned by `data/ta/incoming/alpaca-sip-expanded/2026-10-04/manifest.json` (SHA-256 `1f1e5ab28be2dc6b2ebb0a8e0b1aac8ef20f3cea00424bfd280d9edceaac43d9`): `symbols-development` when T22 selected that partition, and expanded-manifest files for the other symbols. Twelve development-partition file hashes were freshly verified; the other 58 T22 paths/hashes agree with the expanded manifest and source snapshot. The 73-entry expanded `symbols` list also contains 15 noncohort ETFs/commodity proxies, but it does not define the cohort. The frozen protocol still requires a paired rule-only portfolio comparator without specifying its action/entry rule; that contract cannot be inferred after freeze. | Hash-verified T26/T27 outputs, full delayed replay, paired OOS evaluation, regime/cost/stress results, uncertainty intervals, and independent review; resolve the comparator contract in a new protocol version before using outer results |
| T29 frozen artifact/runtime | Blocked | T28 offline pass, approved weight-retention/use rights, and parity-tested loader |
| T30 prospective shadow | Blocked | Frozen eligible artifact, source/feed parity, actual prospective decisions, and the predeclared minimum of 60 sessions and 500 selected closed trades |
| T31 web integration | Blocked | T29/T30 readiness and server/UI parity; unsupported or blocked states must return no prediction |
| T32 release | **NO-GO; release blocked** | T28, T30, and T31 evidence; rollback version and monitoring review |

The current rights flags (`modelWeightsRetained=false`, `appForecastApproved=false`) prevent a persisted server artifact and public forecast. No API/UI prediction or deployment should be enabled while those flags and upstream gates remain unchanged. User-reported Alpaca Support permission covers local training only; it does not authorize retaining weights, sharing them, or serving a forecast.

## Rollback and monitoring policy

There is no model version to roll back because no forecast artifact has been promoted. If a future release is approved, record the prior production version and a tested disable/rollback action in its release record before deployment. If runtime source, feature schema, or artifact hash differs from the frozen version, return a blocked/unavailable status and preserve the existing technical chart behavior.

After a user-authorized shadow run starts, evaluate weekly over a rolling 20-session window. Report signal coverage, missing-feature rate, calibration, net expectancy, cost sensitivity, and regime/setup/side support. Do not run a background collector without explicit execution authorization. Keep every decision and mature outcome append-only and label historical replay separately from prospective observations.

Do not retrain automatically after individual losses. Start a new versioned research run when feed/schema/feature changes invalidate the frozen inputs, or when a scheduled review shows the frozen calibration/coverage/net-EV gates no longer hold. A feed or feature mismatch blocks forecasts immediately. A replacement candidate must return through protocol freeze, chronological nested evaluation, offline promotion gates, and a new prospective shadow period; production outcomes cannot be reused as an unseen holdout.

The numeric promotion thresholds remain those frozen in protocol v2 and STF12: net-EV lower 95% confidence bounds above zero at both 5 and 10 bps, at least 500 selected closed executed trades over at least 60 sessions, positive point net-EV in at least four of six folds, positive paired portfolio-return lower confidence bound versus the rule-only baseline, and no sufficiently supported major regime with negative point net-EV. A failed or under-supported group remains no-trade; no new drift threshold is invented in this review.

## T32 disposition

The release decision and retraining policy are documented as **NO-GO**. This review records the current evidence and the required next gates; it does not pass the plan's T32 release acceptance because its required T28/T30/T31 evidence does not exist yet. The user subsequently paused model work; the active T26 process was stopped, and the requested local data cleanup was blocked by automatic approval review before deleting any files. Re-review only after the user resumes the work; do not call this a release approval.
