# Personal chart-pattern prototype

Approved scope: user asked to build the prototype and deploy. US daily bars only; user-supplied CSV, no provider collection, training or model probabilities.

1. Strict single-symbol OHLCV import, bounded request and row count. Reject invalid, repeated, out-of-order, incomplete/current dates. User confirms source rights and consistent adjustment basis.
2. Analyze only bars through selected replay date with existing descriptive detectors. Show patterns and solid log-scale lines; no future projection presented as a prediction.
3. Save explicit user observations locally: immutable anchor, horizon in observed bars, neutral band, direction, timestamp. Evaluate only after enough later bars; flag revised anchor. Historical replay observations are not forward shadow evidence.
4. Export local observations. No server persistence; browser storage is shared by people using that browser profile and can be cleared by browser settings.
5. Validate import, causal cutoff, endpoint and page. Independent review before production deploy. Report limits and production URL.

Daily MVP deliberately excludes intraday/timeframe aggregation, calibrated probabilities, automatic training and trade execution. Missing sessions cannot be verified from CSV; evaluation counts imported bars, not exchange-calendar sessions. User-supplied USD designation and ticker are not independently verified.
