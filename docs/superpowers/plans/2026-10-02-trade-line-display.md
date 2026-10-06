# Trade-line display implementation plan

**Goal:** Show one primary trade-line structure by default, make every trade line solid, and preserve historical breaches.

**Accepted design:** The user asked to implement the preceding review and explicitly requested solid trade lines. The chart offers an optional secondary/history overlay. A parallel boundary requires at least two confirmed opposite pivots within the existing 0.5 ATR touch tolerance. A historical break remains recorded after price returns inside; historical geometry ends at the first confirmed break. No primary is forced when all available candidates are broken. Selection ranks structural evidence and does not claim calibrated accuracy.

**Architecture:** Keep `detectSide` and the research engine unchanged. Add `services/ta/tradeLineDisplay.js` to assess candidates returned by the prototype using only the observed prefix. Integrate this presentation policy into `technical.js`. Edit only the technical-tab controls and inline renderer in `dashboard.html`, retaining its tokens and black/white trade-line color.

**Tech stack:** Plain Node/CommonJS, vanilla JS, existing Lightweight Charts.

- [x] Add hand-built regressions for remembered breaches in both directions, unconfirmed anchors, channel validation, primary selection, and removal of plans attached to broken lines.
- [x] Run the new regressions against the missing display layer, then implement and pass them.
- [x] Integrate metadata into the API payload and test that at most one unbroken primary is selected and every line drawing declares solid styling.
- [x] Make targeted dashboard edits: solid main/channel lines, optional secondary/history control, status/anchor descriptions, clear empty state, and line visibility tied to a selected conditional plan.
- [x] Run the relevant tests, parse inline scripts, inspect a local technical-tab preview using cached provider bars, and check mobile/dark-mode behavior.
- [x] Check the forward freeze. At investigation time v5 already failed codeHash and there were no prediction logs. Preserve prior records, create a fresh version after source edits, and document its hashes/date without backfilling predictions or changing models/thresholds.
- [x] Refresh graphify, run the collaboration claim check, mark T8 done, and release with actual verification evidence.

**Validation commands:** `node --test tests/tradeLineDisplay.test.js tests/technical.test.js tests/tradeLines.test.js tests/timeframes.test.js`; `node --test tests/*.test.js` once after all integration edits; `node --check services/ta/tradeLineDisplay.js`; `node --check services/ta/technical.js`; `graphify update .`; `node scripts/collab.js check codex`.

**Review risks:** The selection policy is descriptive and has no predictive benchmark. Confirmed pivots can change the selected candidate after new bars arrive. A zero-primary result is legitimate. Cached daily data cannot validate live intraday behavior; retain the existing timeframe notice. The fixed research candidates and model artifact remain unchanged.

## Verification evidence

- New regressions were first observed failing, then passed after implementation. Final focused suite: 24/24; full repository suite: 263/263, no skips.
- All 22 nonempty dashboard inline scripts parsed; technical/display/preview Node syntax checks passed.
- Cached provider-bar sweep: 270 verified symbols × daily/weekly = 540 windows, zero failures; 260 windows had a primary, 280 legitimately had none, 346 candidates were historical, 200 channels met the repeated-touch rule. These are implementation checks, not predictive benchmarks.
- Browser review used the exact production technical IIFE/markup and cached Yahoo bars: AAPL primary solid black/white, AMZN optional gray history, NVDA zero-primary state and solid historical channel, lines off/on, mobile 390px, desktop 1280px, dark mode and expanded chart. Observed series style was Solid (0); no horizontal overflow on mobile. One ResizeObserver notification appeared during the mobile expand transition; chart and controls remained operational, and the fresh final desktop run reported no page error.
- Proof image: design/trade-line-solid-preview.jpg (EMA/levels/markers temporarily hidden in the local preview to isolate the primary line). Local review: node design/trade-line-display-preview.js, http://127.0.0.1:3908. The preview supports only cached daily/weekly data; live intraday was not browser-verified.
- v5 was already mismatched before this task and had no prediction logs. v6 created at 2026-10-02T13:16:04.936Z and verifyFreeze returned ok, preserving config/data/model/universe hashes and all prior records. The display-only module is separate from the frozen research detector.
- Graphify AST refresh completed (SQL extraction warning: optional tree_sitter_sql is absent). No deployment performed.
