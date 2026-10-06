# Chart Purpose Modes Implementation Plan

**Goal:** User requests three one-click dynamic chart configurations and production deployment.
**Architecture:** Existing Technical IIFE owns mode configuration, timeframe/provider limits and overlay state. Existing API supplies actual data; no new model or predictions.
**Tech Stack:** Vanilla HTML/CSS/JS, existing Lightweight Charts and Yahoo technical endpoint.

## Design within authorized scope
Trend/main lines:1d/1y, EMA+zones+primary lines+RSI. Short-term:15m/5d, EMA+zones+session Pivot+primary lines+RSI+MACD; existing intraday validation notice applies and mode copy describes conditional levels. Overview:1wk/5y, EMA+zones+primary lines, no indicator subpanes. Volume remains always shown. Secondary/history off by default. Restore mode across symbols/reload; manual timeframe/range/overlay changes mark Custom and persist validated settings. Re-select mode restores defaults and resets viewport, selected plans/anchors. Preserve zoom on individual overlay/theme changes. Provider metadata validates history and status shows actual bars, empty-primary and insufficient data. New users default Trend; stored legacy timeframe retained as Custom. User has directly requested plan, creation and deploy; proceed through implementation/review/verification.

- [x] Claim/back up/coordinate.
- [x] Add accessible responsive three-button mode chooser and live configuration status.
- [x] Add whitelisted preset state, manual override, persistence and safe reload behavior.
- [x] Verify actual data UI switches, manual overrides, restore, rapid switching, mobile, theme and expanded view.
- [x] Independent review and resolve findings; syntax, graph and collab checks.
- [x] Deploy and verify production artifact/API; collab task done and release.


## Verification evidence
22 inline scripts parse. Actual MSFT Yahoo preview confirmed 1d/1y Trend252bars, 15m/5d Short and 1wk/5y Overview262bars with the specified indicators. PTT.BK short mode retained selected mode and loaded106real bars at verification time. Legacy timeframe remains Custom; manual MACD toggle/restored reload preserves flags; named mode restores15m/5d and MACD after reload. Rapid short/overview/trend switches ended on trend with matching data. Manual history marks Custom. Bollinger toggle retained zoom within one logical bar (94.324 to94.148); expanded/dark/mobile390px verified with scrollWidth=clientWidth385. Loading clears prior chart/title/notice/source and readout returns to guidance. Independent review approved final fix. freeze-v8 still verifies unchanged. Graph AST refresh completed; SQL dependency warning remains. Screenshot design/chart-purpose-modes.jpg.


Production READY dpl_HGVRcpZ2fPSmjWeGBpA7EtVMT73N at https://portfolio-app-nine-pi.vercel.app. Dashboard HTTP200 byte-equal to local SHA25678d0597b3893872b0b7c16acfa363ba057f61af97ca6c08babcb9e82d9d8cdbc; three mode controls present. Production MSFT APIs HTTP200 available:1d/1y252bars,15m/5d112bars,1wk/5y262bars. Counts at verification time.
