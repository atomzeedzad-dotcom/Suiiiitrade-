# Frontend

Last verified: 2026-09-27

## Pages

- index.html: login and registration.
- dashboard.html: the full application UI.
- valuation-dashboard.html may be routed by /valuation.

The frontend uses vanilla JavaScript and Tailwind CDN. There is no build step.

## dashboard.html sections

| Claim name | Location |
|---|---|
| home | #tab-home |
| analysis | #tab-dashboard |
| portfolio | #tab-portfolio |
| financials | #tab-financials |
| css | style element with id redesign-2026 |
| scripts | inline script blocks |

Legacy content remains in hidden na-legacy, pf-legacy, and fn-legacy wrappers.

## Design rules

- User-facing text stays Thai.
- Code and comments stay English.
- Reuse existing design variables: --nh-*, --na-*, --pf-*, and --fn-*.
- Keep hierarchy, spacing, focus, loading, empty, and error states consistent.
- Do not display a numeric placeholder when API data is unavailable.
- Explain unavailable valuation inputs in concise Thai.

## Safe edit workflow

1. Claim one named section.
2. Find an exact anchor with rg.
3. Copy dashboard.html to design/ before a large edit.
4. Apply an exact targeted replacement.
5. Parse every inline script.
6. Preview through the app or authenticated proxy.

Never rewrite the entire dashboard.html file.

