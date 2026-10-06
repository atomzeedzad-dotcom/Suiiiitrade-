# Trade-line research and training plan

## Objective

Produce a reproducible, descriptive-only trade-line research package using the existing local daily-bar corpus and deterministic detectors. Preserve honest limits around provider terms, survivorship, SET benchmarks, and the prototype's unmeasured plan statistics. Do not deploy, edit the dashboard, execute SQL, or introduce API keys.

## Reuse and scope

- Reuse `services/ta/patterns.js` confirmed pivots and double-top/bottom necklines, `services/ta/structure.js` swing/Fibonacci helpers, and Claude's `services/ta/tradeLinesPrototype.js` trendline behavior as a reference. Do not fork the API/UI prototype or claim its per-symbol descriptive counters are independently validated.
- Keep production API/UI unchanged; provide a proposed payload contract and handoff only.
- Keep provider raw data under ignored `data/ta/`; do not expand provider requests where licensing or entitlements are unclear.
- The saved Phase 2 report discloses repeated final-window peeks; this study must disclose any overlap and cannot re-label known dates as an untouched test.

## Steps

1. **Baseline and frozen scope**: inspect Phase 2 manifest, existing code, local data, collab claims, ignore rules, and browser-open primary literature/provider terms. Write this plan before implementation.
2. **Research inventory**: create a consolidated source log; write data-source decisions and blockers with accessed URLs; add one paired JSON/Markdown entry per objective or subjective trade-line topic.
3. **Causal detectors and tests**: implement independent pure functions under `services/ta/tradeLines/`, reusing confirmed pivot utilities. Add fixture, confirmation-lag, prefix stability, and future-label separation tests before implementation.
4. **Local data audit and generated artifacts**: quantify actual local universe/rows/ranges/quality; preserve and hash raw files; build feature/label datasets only from existing bars; keep generated/raw rows ignored; record exact schema, count, command, and code/input hashes.
5. **Predeclared evaluation**: freeze a bounded full parameter grid before fitting; use purged chronological folds, baselines, a deterministic bootstrap and BH adjustment. Inspect/report the final-period outcome once, while explicitly labeling any dates overlapped with prior Phase 1/2 inspections as exploratory.
6. **Contract and report**: write the Thai research report, verdict table, descriptive-only API proposal, clutter policy, and known non-objective items. No production route edits.
7. **Verification and handoff**: run requested test suite and syntax checks, graph update after code changes, `node scripts/collab.js check codex`, release, then send Claude exact artifact paths, verdicts, and payload shape.

## Acceptance evidence

- Source log entries link only to sources opened during research, identify publisher/access date/reliability and what they support.
- Data counts are generated from local records, not inferred from estimates.
- All labels read only future bars; all features read only bars through their evaluation timestamp; pivot timestamps use confirmation time.
- The report distinguishes descriptive statistics from out-of-sample evidence and identifies sample/market/provider limits.
- `node --test tests/*.test.js` and relevant `node --check` commands pass before completion.

## Progress

- [x] Baseline inspected; collab claims active; prototype and reuse candidates identified.
- [x] Source inventory and topic entries (31 opened source records; seven JSON/Markdown topic pairs).
- [x] Causal detector implementation and tests (prefix stability, future mutation, event labels, stop-first ties, CSV streaming, purge and horizon boundaries).
- [x] Local dataset audit, generated dataset, and one-shot walk-forward report (526,947 rows; 45 variants; six folds; freeze hash recorded; final period marked exploratory).
- [x] API proposal, verification, and handoff (payload/report complete; no production route change).
