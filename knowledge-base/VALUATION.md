# Valuation

Last verified: 2026-09-27

## Objective

Produce a company-specific valuation range with traceable inputs, data quality, and confidence. A low-confidence result must be cautious or unavailable.

## Pipeline

1. services/valuationSnapshot.js gathers and validates server-side inputs.
2. services/valuationEngine.js selects models by company characteristics.
3. The response includes bear, base, and bull values, model results, source notes, issues, data quality, confidence, and decision support.
4. dashboard.html renders the returned result without inventing missing models.

## Snapshot rules

- TTM requires four consecutive quarters.
- Quarter gaps must be between 70 and 115 days.
- Free cash flow equals operating cash flow minus absolute capital expenditure.
- Never use an earnings or EBITDA proxy for missing free cash flow.
- FX must come from a real Yahoo currency pair.
- Compare reported shares with market-cap divided by price. A difference above 20 percent becomes an issue and may use the implied value.
- Select the nearest future annual analyst estimate from FMP.
- Do not fabricate estimate revisions.
- Valuation v2 is currently US-first. A non-USD quote, including THB, returns unavailable until a matching local discount-rate path exists.
- Unsupported currency or risk free rate paths return unavailable.

## Model selection

Possible models include:

- DCF
- PEG
- Historical P/E
- Peer P/E
- Peer EV/EBITDA
- Peer EV/Sales
- Peer price-to-book
- Free-cash-flow yield
- Residual income or price-to-book with ROE for financial companies
- Dividend discount
- REIT valuation
- Cyclical normalized earnings

Do not force every model onto every company. Use sector, profitability, cash generation, leverage, growth, and data availability.

## Decision rules

- Separate valuation from swing-trade signals.
- Missing model input means that model is unavailable.
- Weight only valid models.
- Penalize stale, inconsistent, or thin data.
- Low confidence cannot produce an aggressive accumulate signal.
- Show why a value is unavailable and which source or field is missing.
- Keep source timestamps visible enough to audit.

## Swing trade

services/swingTrade.js uses EMA 20, 50, and 100 plus RSI 14, ATR 14, MACD, and volume. It supports entry timing and risk framing. It does not replace fundamental value.

## Main endpoints

- /api/valuation/v2 is the current server-source valuation path.
- POST /api/valuation is legacy.
- /api/swing provides technical analysis.
