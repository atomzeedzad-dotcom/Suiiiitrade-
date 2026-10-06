# Testing and Debugging

Last verified: 2026-09-27

There is no separate test runner configuration. Use Node's built-in test runner.

## Core commands

- Full tests: node --test tests/*.test.js
- Server syntax: node --check server.js
- Service syntax: node --check services/FILE.js
- Collaboration scope: node scripts/collab.js check AGENT

The package test script is a placeholder. Do not use it as proof.

## Focused test map

| Area | Tests |
|---|---|
| LINE | tests/line.test.js |
| Notification content | tests/morningBrief.test.js, tests/notificationContent.test.js, tests/collectionNews.test.js |
| Ticker commands | tests/tickerNewsCommand.test.js |
| Valuation | tests/valuationSnapshot.test.js, tests/valuationEngine.test.js, tests/valuationClasses.test.js, tests/valuationDashboard.test.js, tests/peerGroups.test.js |
| Swing trade | tests/swingTrade.test.js |
| Alerts and watchlist | tests/priceRuleTransition.test.js, tests/watchlistAccount.test.js |

## Debug sequence

1. Reproduce with one symbol, user, channel, or endpoint.
2. Bypass browser and CDN cache.
3. Identify the first bad boundary: request, auth, provider, normalization, calculation, persistence, or rendering.
4. Inspect a narrow source range and filtered logs.
5. Add or update a focused regression test.
6. Make the smallest fix.
7. Run focused tests and syntax checks.
8. Run the full suite before a risky release.

## HTML script parse check

Use a Node script that extracts inline script blocks from dashboard.html and constructs vm.Script for each block. Do not execute the browser code during this syntax check.

## Evidence

Report the exact command and pass, fail, or unavailable result. Do not claim a fix from code inspection alone.

