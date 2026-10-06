# TA pattern intelligence implementation plan

## Scope and guardrails

Build an offline research catalog and deterministic daily-bar toolkit around the existing `services/ta` modules. Keep route, server, and dashboard files untouched. Do not fetch market data or use credentials. Treat the cached 2024–2026 period as exploratory and burned; do not call it an untouched holdout. No model artifact is eligible to ship without separate user approval. Every learned output is labeled `ยังไม่ผ่านการทดสอบล่วงหน้า` until the frozen forward evaluation has at least 60 trading days. Educational historical measurements carry `ผลย้อนหลัง ไม่รับประกันอนาคต`.

## Phases

1. **Inventory and schemas** — map the prompt's technique families to stable catalog IDs, data requirements, sources, causal/confirmation rules, and implementation status. Add deterministic catalog serialization to one JSON and one Thai Markdown file per technique. Record daily-only limitations and sources.
2. **Objective detectors** — implement and unit-test causal daily-bar geometry for pivot/swing structure, channels/lines, horizontal levels, Fibonacci and pivot families, chart/candlestick patterns, harmonic ratio candidates, and volatility/range tools. Reuse `patterns.js`, `structure.js`, and `indicators.js` where their contracts already fit. Document subjective or intraday-dependent tools without pretending they are measured.
3. **Synthetic benchmark** — generate seeded random-walk backgrounds and injected geometric fixtures, evaluate detector recall/precision/false positives per 1,000 bars, localization and prefix stability, and record the exact seed/config. Benchmark values must come from a reproducible run. Keep synthetic quality separate from market reliability. Mark weak detectors low-reliability/documented-only.
4. **Non-profit model audit** — predeclare line-respect and breakout-hold targets, existing baselines, horizons, features, and trial family. Reuse causal features and purged expanding folds. Produce fold, calibration, subgroup, multiplicity, bootstrap, ablation, and importance reports only where the existing cached data permits. Do not retrain or retune the burned 2024–2026 segment; no unsupported model gets an artifact.
5. **Forward freeze and scoring** — freeze code/config/data hashes and the fixed-universe protocol. Add an append-only prediction logger that refuses historical catch-up and only writes a newly available as-of session before its outcomes, plus a horizon-aware scorer. The initial start date remains pending until fresh daily bars arrive after the freeze; 60-session conclusions remain pending.
6. **Documentation and handoff** — write the Thai catalog, detector coverage/reliability report, limitations, top-down playbook, and `/api/technical` proposal without changing routes. Verify all touched scripts/tests and node syntax, refresh Graphify, then run collaboration check/release and send Claude the API/data contract and implemented coverage.

## Acceptance evidence

- Coverage registry enumerates every technique named by the prompt, with implementation status/reason, source IDs, and benchmark values or explicit `not measured` where a valid benchmark cannot be run.
- Tests cover hand-built detector geometries, confirmed-at/no-look-ahead timing, injected examples, and prefix stability.
- Reports separate synthetic detector quality from historical model evidence and clearly disclose missing point-in-time constituents, SET index, intraday bars, licensing uncertainty, and prior 2024–2026 looks.
- Learned results have trial counts and baselines; unsupported or uncalibrated candidates remain descriptive-only. No runtime integration or deployment.
- Forward logging starts only on a fresh session after the freeze; no invented start date or backfilled prediction rows.
