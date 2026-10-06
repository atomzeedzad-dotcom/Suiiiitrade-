# Data Sources

Last verified: 2026-09-27

## Approved source order

| Data | Primary | Fallback or check | Main code |
|---|---|---|---|
| Fast quotes | CNBC and Yahoo | Finnhub for US only, last resort | /api/quote/fast |
| Financial statements | Yahoo fundamentals time series | Cross-check StockAnalysis | services/statements.js |
| Company history and bars | Yahoo Finance | None fabricated | services/valuationData.js |
| Analyst estimates | FMP | Missing when unavailable | services/valuationSnapshot.js |
| News | CNBC and Yahoo Finance | No Google News | services/marketNews.js |
| FX for valuation | Real Yahoo FX pair | Valuation unavailable if missing | valuation snapshot |
| Risk free rate | FRED DGS10 | Yahoo Finance ^TNX | valuation v2 route and snapshot |
| Real bond yield | FRED DFII10 | Missing when unavailable | valuation v2 route and engine |

## Normalization rules

- Every number must have a real source or a clear derivation.
- Missing is null or unavailable, never zero.
- Never fill a missing quarter, estimate, FX rate, or peer metric.
- Valuation v2 currently requires a USD quote currency because its discount-rate path is US-specific.
- Record sources, issues, input status, and freshness where the response supports them.
- Use provider timestamps and bypass browser or CDN cache when validating a change.

## Financial statements

services/statements.js normalizes Yahoo annual and quarterly income, balance sheet, and cash flow data.

- Cache lifetime: 6 hours.
- Use /api/statements.
- The old /api/financials scraper has a column-shift defect and is legacy.
- The old rule that financials must never use Yahoo is obsolete.

## Market and valuation data

services/valuationData.js supplies price history, daily bars, peer candidates, and Yahoo recommendation context.

- Peer and history cache: 12 hours.
- Daily bars cache: 10 minutes.
- Peer selection begins with curated groups, then validates compatible sector data.

## News

services/marketNews.js supplies feeds, ticker news, morning brief content, and article detail.

- Feed cache: 10 minutes.
- Article cache: 6 hours.
- Image cache: 12 hours.
- Sources: CNBC and Yahoo Finance only.
- Never restore Google News.

## Provider keys

- Keys exist only in environment variables named with the plural *_API_KEYS convention where supported.
- services/keyPool.js rotates keys and temporarily benches failed keys.
- Never expose key values in code, logs, documents, UI, or chat.
