# Portfolio and stock-analysis improvements

## Goal

Make the home and portfolio views easier to scan, make missing stock data fail clearly, and resolve the reported NVIDIA valuation and Chrome password prompt without weakening data quality or changing unrelated app behavior.

## Scope and implementation boundary

The deployed app serves the root `dashboard.html` and Express API. The React components under `frontend/` are not the deployed UI, so this work will target `dashboard.html` and the relevant API/service files only. Keep the Thai user interface and the existing portfolio calculations, transaction actions, and valuation rules unless investigation shows a defect.

## Proposed behavior

### Home holdings

- Reduce the footprint of the held-stock cards and use a more rounded/oval card treatment, with a circular company logo.
- Trace the existing logo source and fallback before changing it. Use a secondary existing source only if one is already supported and provides real logos. If no real logo is available, show a deliberate ticker/initial fallback without a broken-image icon.
- Keep the displayed quote, change, quantity, and market value intact.

### Analysis and ticker search

- Trace the active ticker search path and both valuation API paths for NVDA. Reproduce the failure, identify which required input or calculation fails, and fix that cause. Do not force a valuation when source inputs are missing or invalid; explain unavailable inputs in the UI.
- Reproduce Chrome's “Save password” prompt and inspect the search form and nearby password fields. Change only the markup/behavior responsible for the prompt. Do not disable Chrome's password manager or change API-key entry fields without evidence.

### Portfolio allocation and holdings

- Present holdings as a compact table on wider screens, following the supplied reference: ticker, allocation, latest price, average cost, daily gain percent, unrealized gain percent, daily gain, unrealized gain, market value, and shares, where those values are present in the current calculated rows.
- On narrow screens, keep the same information readable with a responsive row/card layout rather than forcing a horizontally clipped table.
- Preserve existing sorting, search/filtering, transaction expansion, and per-holding actions. Keep the existing Thai labels and calculations; add concise Thai labels only for newly exposed values.
- In the holding ticker cell, hide a failed or missing logo and leave the ticker readable. Do not leave broken-image icons or initials that compete with the ticker.
- In company allocation mode, give each holding a stable distinct color. Keep sector mode grouped by sector. Hover/focus a segment to show the holding or sector, market value, and allocation percentage. Make the value discoverable without a mouse as well, using focus and a touch-friendly detail path.

### Financial statements and VOO

- Treat VOO as an ETF, not a company with standard company statements. Under the current assumed scope, return a structured unsupported-instrument result and show a clear Thai explanation instead of the generic “not found” message. Do not add a new ETF data provider or imply that VOO has company statements.
- Keep the normal statement behavior unchanged for supported companies. If the user later requests ETF NAV, holdings, or returns, handle that as a separate data-source feature.

## Design alternatives considered

1. **Recommended: targeted responsive redesign.** Update the live root dashboard, preserve existing calculations/actions, improve home holdings and use a responsive portfolio table. This follows the supplied screenshots while limiting regression risk.
2. **Keep the current portfolio cards.** This is a smaller visual change but does not match the table reference or let users compare many holdings at a glance.
3. **Replace the portfolio module and calculations wholesale.** This is broader than requested and risks changing trusted calculations and transaction flows.

## Data and failure handling

- All values continue to use real source data or existing derived values. No placeholder prices, guessed statements, or synthetic valuation inputs.
- Missing logo assets fall back to text; they do not block a row.
- Missing valuation inputs produce an explicit unavailable state rather than an invented fair value.
- Unsupported ETF statements are distinct from a failed lookup for a supported company.

## Acceptance criteria

1. Home held-stock cards are visibly smaller and more rounded; logos are circular and failed image loads never show a broken-image icon.
2. NVDA can be valued when valid required inputs are returned; invalid/missing source inputs produce a specific understandable state and do not produce a fabricated value.
3. Ticker search no longer triggers the observed Chrome save-password prompt in the reproduced workflow, without changing browser-wide password settings or API-key handling.
4. Portfolio holdings match the reference hierarchy on desktop and remain readable on mobile; existing calculations and actions still work.
5. Allocation segments use distinct stable colors per holding in company mode and expose value/percentage on pointer hover and keyboard/touch interaction.
6. A missing portfolio logo leaves a clean ticker-only identity.
7. VOO shows a specific Thai ETF/statement explanation; supported companies still load statements normally.

## Assumptions to confirm during implementation

- VOO uses a clear ETF explanation with no new ETF metrics or provider; the user can request ETF NAV/holdings as a separate feature.
- The supplied reference image guides a responsive desktop table and compact mobile layout.
- The password prompt still needs reproduction in the user's Chrome state because the connected in-app browser has no Chrome password manager.
