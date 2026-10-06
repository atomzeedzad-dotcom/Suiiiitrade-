# Detailed Stock Chart Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans to implement this plan task by task. Steps use checkbox syntax for tracking.

**Goal:** Add a sourced daily OHLC chart API and a detailed stock chart opened from the existing analysis chart card.

**Architecture:** A pure stockChart service normalizes Yahoo daily bars and computes EMA and 20-day levels. server.js exposes a validated route. dashboard.html opens a native dialog containing a TradingView Lightweight Charts view and an optional official Advanced Chart widget.

**Tech Stack:** Express 5, yahoo-finance2, vanilla JavaScript, TradingView Lightweight Charts standalone, TradingView Advanced Chart widget.

---

### Task 1: Chart calculations

**Files:** services/stockChart.js; tests/stockChart.test.js

- [x] Implement normalizeBars: sort ascending, deduplicate by date, reject invalid OHLC, retain missing volume as null.
- [x] Implement EMA 20/50/100 with SMA seed and current-bar recurrence.
- [x] Compute support/resistance from the previous 20 complete bars and expose the window.
- [x] Build all indicators on the full bar set, then slice 1mo/3mo/6mo/1y for display.
- [x] Return unavailable status for empty history and explicit issues for short history.
- [x] Verify with focused numeric examples and invalid-bar cases.

### Task 2: API route

**Files:** server.js

- [x] Add GET /api/chart/analysis using requireSymbol(), a range allowlist, createYahooClient(), toYahooSymbol(), and valuationData.loadDailyBars().
- [x] Return source Yahoo Finance, daily interval, currency, last bar timestamp, and normalized chart analysis.
- [x] Return 400 for unsupported range and 502 for an upstream failure; never return sample values.
- [x] Set deliberate caching and confirm route does not alter the existing quote or valuation endpoints.

### Task 3: Detailed chart UI

**Files:** dashboard.html#analysis; dashboard.html#css; dashboard.html#scripts

- [x] Back up dashboard.html in design/ before large edits.
- [x] Add a visible chart-open affordance and accessible dialog with range controls, indicators, levels, volume, status, and source metadata.
- [x] Load a pinned TradingView Lightweight Charts standalone script only when needed.
- [x] Render candle, volume, EMA lines, and support/resistance price lines from the same API response.
- [x] Add a TradingView Advanced Chart tab with an exchange-qualified symbol when known and keep its attribution.
- [x] Handle close/Escape, focus return, symbol changes, stale requests, network errors, and light/dark themes.

### Task 4: Verification and handoff

- [x] Run focused stockChart tests.
- [x] Check server.js and dashboard inline-script syntax.
- [x] Read actual API responses for two known US tickers and one unavailable case if upstream data is reachable.
- [x] Check file scope with node scripts/collab.js check codex.
- [x] Release the claim. No deployment without a new explicit request.
