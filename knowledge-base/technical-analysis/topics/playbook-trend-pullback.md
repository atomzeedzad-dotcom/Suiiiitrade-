# Setup playbook: trend pullback to EMA

**Thai name:** แผนเทรด: ย่อในแนวโน้มเข้าหา EMA

**Tier:** 4

## What it measures

Tests a confirmed uptrend pullback with a defined close-based trigger and structure/ATR stop.

**ภาษาไทย:** ทดสอบการย่อในแนวโน้มที่ยังยืนยันด้วยค่าเฉลี่ยและจุด invalidation

## Formula and defaults

`Trend: EMA20>EMA50>EMA100 and EMA50 slope20>0. Setup: prior low <= EMA20+0.5*ATR14 while close>=EMA50. Trigger: close crosses above EMA20. Stop=min(recent confirmed swing low, EMA50)-0.5*ATR14; target1=entry+1.5R; target2=entry+3R; minimum planned R:R=1.5. Invalidate on close below stop.`

`default_parameters`: `{"ema":[20,50],"atrPeriod":14,"minimumRewardRisk":1.5}`

## Inputs

- OHLCV
- EMA20/50/100
- ATR14
- confirmed swing low

## Testable interpretation

### Bullish

- trend and pullback predicates pass AND close crosses above EMA20

### Bearish

- close < stop

### Neutral

- no trigger or planned R:R < 1.5

## Thai explanations

- Bullish: แนวโน้มขึ้น ย่อลงใกล้ EMA20 และปิดกลับขึ้นเหนือ EMA20
- Bearish: ราคาปิดต่ำกว่าจุดตัดขาดทุนที่วางไว้
- Neutral: ยังไม่มี trigger หรือผลตอบแทนต่อความเสี่ยงต่ำกว่า 1.5

## Confirmations needed

- Do not enter before the close-confirmed trigger.

## Common failure modes

- EMA touch occurs after trend has already broken.
- ATR stop ignores gaps and liquidity.

## Market regimes and timeframes

- Best regimes: trend
- Daily bars; next-bar open is the conservative backtest fill.

## Parameters to test

- pullback tolerance: .25,.5,1 ATR
- minimum R:R: 1.5,2

## Source scope

อ้างอิงแหล่งข้อมูลตามหัวข้อ Sources; ค่าตัดสินเชิงตัวเลขที่ระบุเป็น convention ของระบบและยังเป็นสมมติฐานจนกว่าจะผ่านการทดสอบ walk-forward

## Sources

- [Average True Range (ATR)](https://www.fidelity.com/learning-center/trading-investing/technical-analysis/technical-indicator-guide/atr) — Fidelity Learning Center; accessed 2026-10-01.
- [Trading Basics](https://www.investor.gov/sites/default/files/trading101basics.pdf) — U.S. SEC Investor.gov; accessed 2026-10-01.
