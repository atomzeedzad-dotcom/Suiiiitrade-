# API Map

Last verified: 2026-09-27

server.js is authoritative. This map is for navigation, not a full contract.

## Auth and account

- /api/auth/*
- /api/profile
- /api/portfolio and holding mutations

## Market data

- /api/quote/fast
- /api/search
- /api/yahoo
- /api/quote
- /api/fx
- /api/sec-filings
- /api/peers

## Financial and valuation

- /api/statements
- /api/valuation/v2
- POST /api/valuation, legacy
- /api/swing
- /api/fmp
- /api/financials, legacy and unsafe for new work

## News and AI

- /api/market-news
- /api/article
- /api/news
- /api/ai/generate

## Notifications

- /api/notify/settings
- /api/notify/watchlist
- /api/notify/rules
- /api/notify/history
- /api/notify/test
- /api/notify/run
- /api/notify/ops

## Channels

- /api/line/link
- /api/line/authorize
- /api/line/callback
- /api/line/webhook
- /api/line/test
- /api/messenger/link
- /api/messenger/link-code
- /api/messenger/webhook

## Operations

- /api/keys/status
- QR create and redeem routes

## API rules

- Express 5 req.query is a getter. Do not assign to it.
- Authenticate user-owned routes.
- Verify LINE and Messenger webhook signatures.
- Validate symbols and user input.
- Return explicit unavailable states for missing upstream data.
- Preserve source, issue, and timestamp metadata.
- Cache GET responses deliberately; bypass cache during validation.
- Do not expose provider errors that contain secrets.

