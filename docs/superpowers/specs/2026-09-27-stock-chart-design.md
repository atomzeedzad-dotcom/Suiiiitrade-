# Detailed Stock Chart Design

Approved direction: in-app chart using TradingView Lightweight Charts and a separate TradingView Advanced Chart view.
Date: 2026-09-27.

## Goal

Clicking the existing historical-price card on the stock analysis page opens a detailed, accessible chart for the current stock. It shows real sourced candles, EMA 20/50/100, support and resistance, volume, RSI 14, and MACD. A second view provides the TradingView Advanced Chart and drawing tools.

## Data and accuracy

TradingView widgets do not expose market data or indicator values through a public API. US stock data in an embedded widget may be delayed. Therefore the application's chart API obtains daily OHLCV bars from its existing Yahoo Finance client and returns source, currency, interval, last bar time, and derived indicators. The in-app chart uses only this response. The current quote continues to come from /api/quote/fast and is labeled separately with its own source and timestamp.

The API validates and orders bars, discards invalid OHLC, preserves missing volume as missing, and never substitutes sample prices. EMA 20/50/100 are calculated from the full available history before the visible range is selected. Support and resistance are the minimum low and maximum high of the previous 20 complete daily candles. RSI and MACD reuse the current swing-trade calculations when available. Missing history yields an explicit unavailable state.

## API

GET /api/chart/analysis?symbol=SYMBOL&range=1mo|3mo|6mo|1y

Response: status, symbol, currency, source, interval, asOf, bars with OHLCV and EMA values, levels with calculation window, indicators, and issues. The route validates the symbol with existing middleware, restricts ranges, uses the existing Yahoo client and daily-bar cache, and advertises a short cache duration. It never proxies TradingView data.

## Interaction

The price-history card remains a compact preview. It gains a visible “ดูกราฟละเอียด” affordance. Clicking the graph area or affordance opens a native dialog; range buttons still change the preview and do not open it. The dialog starts with a candle chart and offers 1M, 3M, 6M, 1Y, show/hide controls for EMA and price levels, the data source and bar time, plus a compact technical summary. The TradingView tab lazy-loads the official Advanced Chart widget for the same resolved exchange symbol. Keyboard Escape, close button, focus return, loading, unsupported-symbol, and network-error states are handled.

## Visual

Reuse the analysis page's existing --na-* color tokens, type scale, button style, and light/dark theme. Keep the chart large enough for candles on desktop and mobile. Show price and indicator values only when available. Keep TradingView attribution visible. No sample data.

## Verification

Focused pure-function checks cover EMA seeding, 20-bar levels, bad candles, chronology, range slicing, and missing data. Check server and inline-script syntax. Inspect the API with live symbols and unavailable symbols. Preview the open, close, range, theme, and TradingView views in the browser where available.

## Limits

The first in-app release uses daily Yahoo candles. TradingView Advanced Chart may display delayed exchange data and can differ from the application's quote. The two sources are labeled independently. TradingView controls its own embedded indicator settings.

