# U.S. Short-Term Technical Forecast — Implementation Plan

> **For agentic workers:** Follow this plan task by task. Use test-driven development. Subagents must claim only their assigned files and use synthetic fixtures; no provider fetch or model training is authorized without an eligible data manifest.

**Goal:** Add a reproducible, data-rights-gated short-term U.S. equity forecast pipeline and a status-safe display in the technical chart.

**Architecture:** New focused TA services validate approved intraday datasets and construct causal short-term labels. An offline trainer evaluates fixed baselines and a transparent three-state model using purged chronological folds. The technical API/UI reports readiness. Because there is no eligible dataset or server-owned artifact loader, it always suppresses forecast probabilities until those gates exist.

**Tech Stack:** Node.js CommonJS, existing TA service helpers, node:test, Express route in server.js, vanilla JavaScript in dashboard.html.

---

### Task 1: Data manifest and intraday bar gate

**Files:**
- Create: services/ta/shortTermForecastDataset.js
- Test: tests/shortTermForecastDataset.test.js

- [x] Write failing node:test cases for required permissions, missing rights evidence, US common-stock scope, duplicate/out-of-order timestamps, invalid OHLCV, incomplete bars, wrong interval and valid accepted sample.
- [x] Run `node --test tests/shortTermForecastDataset.test.js`; confirm tests fail because the service is absent.
- [x] Implement pure validation functions. They accept manifest and rows as arguments, read no files, print no credentials, fetch no provider data, and return accepted/rejected counts plus reason codes.
- [x] Run `node --test tests/shortTermForecastDataset.test.js`; expected: all gate cases pass.

### Task 2: Fixed short-term labels

**Files:**
- Create: services/ta/shortTermForecastLabels.js
- Test: tests/shortTermForecastLabels.test.js

- [x] Write failing tests for 5-minute signal bars, next-bar-open entry, three completed bars to 15-minute outcome, up/sideways/down boundaries, insufficient future bars, missing bars and label-end timestamps.
- [x] Run `node --test tests/shortTermForecastLabels.test.js`; confirm expected missing-module failure.
- [x] Implement label construction with the frozen target from the design. Require costs and neutral-band multiplier as explicit inputs; do not estimate either using validation/test outcomes.
- [x] Run `node --test tests/shortTermForecastLabels.test.js`; expected: all cases pass and no incomplete labels are emitted.

### Task 3: Offline walk-forward trainer and report

**Files:**
- Create: scripts/ta-data/train-short-term.js
- Create: tests/shortTermForecastTraining.test.js
- Reuse: scripts/ta-data/three-state-model.js and services/ta/training.js only where their semantics match.

- [x] Write tests for manifest/data rejection, label-overlap purging, completed 15-minute context, causal structure features, gaps, no-manifest behavior, and development gates.
- [x] Run `node --test tests/shortTermForecastTraining.test.js`; confirm it fails before the trainer/context implementation.
- [x] Implement a local-file-only runner requiring `--manifest`. No implicit fetch, no writes into existing freeze/results, and no training weights under any current path.
- [x] Use common chronological date/session boundaries across symbols, exact label-end purging and one predeclared 15-minute target. Fit transformations inside training folds.
- [x] Write a development-only report under data/ta/us-intraday/ when a fully eligible dataset is supplied. The current absent corpus returns `data_unavailable` without fabricated metrics.
- [x] Add fixed sample guards before reporting fold metrics: 450 sessions, 1,000 train rows/10 instruments per fold, 300 validation rows/30 sessions/10 instruments per fold.
- [x] Run `node --test tests/shortTermForecastTraining.test.js`; expected: gate, purge and baseline tests pass.

### Task 4: Runtime support gate and API payload

**Files:**
- Create: services/ta/shortTermForecast.js
- Modify: server.js route `/api/technical`
- Test: tests/shortTermForecast.test.js and tests/technical.test.js

- [x] Write failing tests for source status, unsupported market/interval, missing artifact, stale/incomplete input and probability shape.
- [x] Implement stable reason codes with null probabilities on every unsupported path. The current build has no server-owned artifact loader, so all asserted model flags remain rejected.
- [x] Attach short-term readiness status to the existing technical payload; do not alter existing descriptive TA calculations.
- [x] Run focused node tests and `node --check server.js`.

### Task 5: Thai forecast status in the technical chart

**Files:**
- Modify: dashboard.html#analysis

- [x] Add a compact Thai card for direction probabilities only when a trusted result is supplied and a specific Thai unavailable reason otherwise. Label the 15-minute horizon and 5-minute signal interval.
- [x] Never infer or display probabilities from existing indicator scores. Hide entry/target instructions when forecast is unsupported.
- [x] Verify all 22 inline scripts parse. A local `/api/technical` smoke request returned HTTP 200 with `training_data_unavailable` and null probabilities; rendered browser layout remains unverified.

### Task 6: Final verification and handoff

**Files:** all claimed implementation files.

- [x] Run the full `tests/*.test.js` suite (307 passing), then `node --check` on all modified JavaScript services and the trainer.
- [x] Confirm the trainer's no-manifest invocation returns `data_unavailable` with `modelWeightsWritten: false`; no eligible data directory exists, so no training report or weights were created.
- [x] Review the forecast implementation and scan its trainer/data gate for provider/SET training shortcuts; the independent review confirmed sparse-sample and asserted-artifact bypasses are closed. Existing freeze/report artifacts were not edited.
- [x] Run `graphify update .` and `node scripts/collab.js check codex` (`CHECK ok`). Keep T16 open because the approved intraday dataset, model training and server-owned artifact loader are still outstanding; release claims with this blocker recorded.
- [ ] Do not deploy until the user asks for deployment in this session. Report that no forecast model is trained or supported while eligible intraday data is absent.
