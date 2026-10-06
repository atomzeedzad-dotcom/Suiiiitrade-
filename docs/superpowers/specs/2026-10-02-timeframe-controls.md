# Detailed timeframe controls

User approved the detailed option: 2m/3m/10m/45m/2h/4h and custom intervals assembled from actual provider bars. Preserve zoom when toggling indicators. UI remains Thai.

## Design

- One clearly labelled candle interval selector at the top, common favourites and a custom minutes/hours input. History range has its own labelled selector; changing history must never silently switch interval. Disable unavailable history choices and explain provider limits.
- Source interval selection prefers deepest history, then the largest supported divisor within that history limit. A 3h interval therefore uses 1h (730-day limit), while 270m uses 90m (60-day limit). Native intervals remain provider native. Derived intraday bars use actual first open, max high, min low, last close and summed observed volume; missing volume stays null. Group per local exchange date, anchored to observed regular-session start. Never synthesize missing candles, fill closures or aggregate across trading dates. Mark source interval and derivation in API/UI. Custom 1–1440 minutes; hour input maps to minutes. Seconds/ticks are unavailable with this source.
- A partial first fetched session can have a truncated anchor; omit that first session for derived intraday aggregation to avoid pretending its first observed minute is the exchange open. Latest session can be developing; label the last bucket accordingly. Native provider bars retain source timestamps.
- Zoom +/−, fit loaded history and latest-bar controls. Keep viewport when overlays/theme/dialog changes recreate the chart. Initial view uses readable candle spacing rather than fitting six candles across the full width. An empty or short current session gets a factual notice.
- Available history depends on the base source: 1m-derived up to 7 days, 2m/5m/15m/30m/90m up to 60, 60m up to 730. Provider limitations are exposed, no promise of TradingView data coverage.

## Scope and review

Targeted dashboard edits, `timeframes.js`, technical payload and timeframe metadata route. No models, accuracy claims, keys, deployment or shared package/config changes. Verify source OHLCV derivation and browser interactions using actual fetched bars. Preserve existing daily/weekly responses and prior solid-line display.
