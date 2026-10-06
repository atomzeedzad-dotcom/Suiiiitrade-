# Source-Backed Valuation API Implementation Plan

> **For agentic workers:** Execute the tasks in order and verify each data boundary before exposing a valuation result.

**Goal:** Add a symbol-only API that values a stock from server-fetched, traceable inputs and declines unsupported calculations.

**Architecture:** \`GET /api/valuation/v2?symbol=...\` loads Yahoo's quote and quarterly/annual statements through existing services, historical financials and peers through \`valuationData\`, and the current US Treasury yield through existing FRED code. FMP annual analyst estimates are optional; the API continues without them when the key, entitlement, or data is unavailable. A new \`valuationSnapshot\` module normalizes currency and TTM values, passes supported inputs to \`valuationEngine\`, and returns source dates, field provenance, and explicit data issues.

**Tech Stack:** Express 5, CommonJS, Yahoo Finance 2, existing KeyPool, FRED, FMP, Node test runner.

---

## Data contract

- Request: validated stock symbol only. The caller cannot supply price, growth, debt, or shares.
- Response: \`{ symbol, status, valuation, inputs, sources, issues, asOf }\`. The \`valuation\` object is the existing engine result.
- Inputs use quote currency. Monetary statement values are converted only when Yahoo provides a positive, finite FX quote. Otherwise currency-sensitive models receive \`null\` and \`issues\` names the missing FX rate.
- TTM requires four distinct, consecutive fiscal quarter ends and four finite values for each metric. Missing CapEx or operating cash flow gives \`fcfReliable: false\` and null FCF; there is no assumed CapEx percentage.
- Shares use the reported quoted-share count when it agrees with market cap / price within 20%; otherwise a real-data-derived implied share count is labeled as such. If both are unavailable, per-share financial inputs stay null.
- FMP estimates use the nearest future annual fiscal period, only if its date follows the latest annual statement period. A single snapshot cannot prove an analyst revision; \`earningsRevision\` remains null.
- The response preserves the distinction between unavailable data, zero, and a valid negative number. Each numeric input records its source.

## Tasks

### 1. Normalize statements and currency

**Files:** Create \`services/valuationSnapshot.js\`; create \`tests/valuationSnapshot.test.js\`.

- [ ] Extract keyed rows from the existing \`/api/statements\` shape.
- [ ] Require four consecutive quarter dates and complete values before summing a TTM field.
- [ ] Calculate FCF as operating cash flow less absolute CapEx. Keep FCF null if either value is missing.
- [ ] Validate FX, shares, market cap, and stale statement dates. Record reasons in \`issues\`.
- [ ] Test missing quarters, negative CapEx, ADR currency mismatch, and contradictory share counts.

### 2. Add optional analyst estimates

**Files:** Modify \`server.js\`; test \`tests/valuationSnapshot.test.js\`.

- [ ] Call FMP's \`stable/analyst-estimates\` with \`period=annual\` through the existing FMP KeyPool when configured.
- [ ] Select the nearest future estimate with finite \`revenueAvg\`, \`epsAvg\`, or \`ebitdaAvg\`; do not treat a missing field as zero.
- [ ] Keep the FMP result optional and cache successful estimates so repeated valuations do not spend another request.
- [ ] Test unsorted responses, expired estimates, entitlement failures, and missing key.

### 3. Expose a server-sourced valuation endpoint

**Files:** Modify \`server.js\`; test \`tests/valuationSnapshot.test.js\`.

- [ ] Add \`GET /api/valuation/v2\` with the existing symbol validator and rate limiter.
- [ ] Load quote, quarterly and annual statements, historical values, peers, US Treasury yields, and optional estimates.
- [ ] Feed the normalized result to \`evaluateValuation\`; return \`status: unavailable\` when the engine lacks enough supported models.
- [ ] Send \`Cache-Control: private, no-store\` and a structured 502 response for primary-source failures.

### 4. Review accuracy and operational behavior

**Files:** \`services/valuationSnapshot.js\`, \`server.js\`, \`tests/valuationSnapshot.test.js\`.

- [ ] Check syntax and focused tests, then compare a real US ticker and a Thai ticker when the sources respond.
- [ ] Inspect source dates, currency, TTM, shares, each eligible model, and null propagation.
- [ ] Run \`node scripts/collab.js check codex\` and release the claim after review.
- [ ] Do not deploy unless the user requests a production deployment.

## Follow-on scope

The main analysis page now calls `GET /api/valuation/v2` and shows a specific data issue when a source-backed value is unavailable. The hidden legacy analysis UI still calls `POST /api/valuation`; keep that route until all older callers have migrated. Add SEC companyfacts cross-checks and segment revenue only where source licensing and the actual company data support them.

## Verification record

- The new TTM, FX, share-count, estimate-selection, and unavailable-data cases pass focused unit tests.
- A local AAPL request returned a valuation with quarterly cash flow and fiscal dates; a local PTT.BK request returned `unavailable` because a THB risk-free yield is not yet integrated.
- The endpoint is implemented locally and is not deployed by this task. A production rollout also needs a confirmed Thai risk-free source and an explicit deploy request.
