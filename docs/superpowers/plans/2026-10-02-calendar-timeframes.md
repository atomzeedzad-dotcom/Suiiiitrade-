# Calendar Timeframes Implementation Plan

**Goal:** User-approved day/week/month/year presets and custom units, followed by deployment.
**Architecture:** Describe intervals and aggregate real daily bars in timeframes.js; mirror metadata in existing UI; preserve real observation date and overlapping visible buckets in technical.js.
**Tech Stack:** CommonJS, Express, vanilla JS, Lightweight Charts.

## Approved design
Presets 1D/1W/1M/3M/6M/1Y. Custom day/week/month/year counts. Multi-day groups use real trading sessions anchored to fetched lifetime history (1970 onward); weekly buckets start Monday, months start calendar month, years January. Fetch daily source from fixed 1970 boundary for stable grouping; no missing-bar fabrication. First calendar bucket is omitted when its beginning predates first observed date. Current bucket may be unfinished. Daily data before 1970 is outside supported scope. Limits: 30 trading days, 52 weeks, 120 months, 10 years per candle. Label data limits and source; avoid implying exact TradingView equivalence. No new automated tests requested.

- [x] Backup, claim and coordinate.
- [x] Add calendar descriptor, aggregation, source metadata and limits.
- [x] Add custom units and presets; retain interval/history separation and zoom.
- [x] Preserve observation date, visible overlapping buckets and partial-period notices.
- [x] Verify syntax, real provider OHLCV and browser; independent review.
- [x] Refresh graph, version freeze, update docs and collab; deploy and verify production.


## Completion evidence
Node syntax passed and 22 inline scripts parsed. Actual Yahoo same-response OHLCV crosschecks matched AAPL 2d/2wk/3mo/6mo/1y/2y. Independent review signed off including expanded custom-form CSS; PTT.BK additionally reviewed. Browser selected custom 2y and annual max; mobile 390px had no horizontal overflow; custom form usable in expanded view. Preview screenshot design/calendar-timeframe-preview.jpg. Existing ResizeObserver warning on expansion remains documented. freeze-v8 verified, graph refreshed (SQL parser unavailable warning retained). No automated tests run.

Deployment dpl_fFKSoToMVQqeW8Lhrr3GNMLqxgow READY; alias https://portfolio-app-nine-pi.vercel.app. Production dashboard HTTP200 byte-equal to local, SHA256 34f7fd668cdfc70ad72d016a6ba74fae55311d415fca1ef8b12f124f83e7c906. Metadata calendar presets/limits correct. Actual production API HTTP200 available: AAPL1y/max46bars, PTT.BK3mo/5y21bars, AAPL2d/1y127bars, AAPL2y/5y4bars, AAPL7m/5d175bars (counts at verification time).
