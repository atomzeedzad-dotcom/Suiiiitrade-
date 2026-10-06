# Detailed Timeframe Controls Implementation Plan

**Goal:** Make candle interval and history range clear, support fine custom intervals from real bars, and preserve chart zoom.

**Architecture:** Timeframe resolution/aggregation belongs to `services/ta/timeframes.js`; expose supported source metadata from `server.js`, pass provenance into `technical.js`, and use that contract in the existing technical-tab IIFE. Targeted HTML/CSS/JS edits only.

**Tech Stack:** CommonJS Node, Express, vanilla JS, Lightweight Charts 5.2.1.

- [x] Back up dashboard, server and timeframe services before large edits.
- [x] Add native 2m/90m/monthly and custom minute/hour resolution. Derive OHLCV per observed exchange session, omit first truncated session, retain missing volume, expose provenance and limits.
- [x] Add metadata route and technical response provenance; preserve existing intervals and validation.
- [x] Replace confusing rows with labelled interval/history controls, favourites/custom form and disabled unavailable ranges; stop silent interval changes.
- [x] Keep logical viewport through overlay/theme/dialog renders; add zoom/fit/latest controls and factual short-history notice.
- [x] Parse scripts, check Node syntax, compare derived OHLCV with actual source bars, inspect desktop/mobile/dark/browser interactions using actual provider data. No new automated tests requested.
- [x] Independent review, graph refresh, preserve/version forward freeze if relevant hashes changed, collab check and release. Deploy only on fresh authorization for this change.


Verification evidence: Node syntax and 22 dashboard inline scripts parsed; real Yahoo endpoint checks and same-response OHLCV crosschecks completed. Independent review resolved exchange-date/session and source-selection findings. Browser verified custom 7m, 4h/6mo, zoom retention (less than one bar variation), fit/latest, dark theme and mobile 390px without horizontal overflow. ResizeObserver warning during expansion recorded in ta-intelligence.md. freeze-v7 verifyFreeze ok=true. No automated tests run and no deployment performed.
