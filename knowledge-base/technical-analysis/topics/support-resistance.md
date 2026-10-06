# Support and resistance zones

**Thai name:** แนวรับและแนวต้านแบบโซน

**Tier:** 1

## What it measures

Marks prior traded-price areas where a defined lookback found repeated extrema.

**ภาษาไทย:** ระบุโซนราคาจากจุดสูงต่ำในอดีตและตรวจการทะลุหรือสลับบทบาทด้วยราคาปิด

## Formula and defaults

`Candidate levels are confirmed swing highs/lows and prior 20/60-bar extrema. Zone around level L is [L - 0.5*ATR14, L + 0.5*ATR14]. A role reversal is recorded only after a close beyond the zone followed by a later retest close back on the breakout side.`

`default_parameters`: `{"lookbacks":[20,60],"atrPeriod":14,"zoneHalfWidthAtr":0.5}`

## Inputs

- high[]
- low[]
- close[]
- ATR14
- confirmed pivots

## Testable interpretation

### Bullish

- close > resistance_zone_high

### Bearish

- close < support_zone_low

### Neutral

- close inside either zone

## Thai explanations

- Bullish: ราคาปิดเหนือขอบบนของโซนแนวต้าน
- Bearish: ราคาปิดต่ำกว่าขอบล่างของโซนแนวรับ
- Neutral: ราคายังอยู่ในโซนหรือไม่ผ่านระดับสำคัญ

## Confirmations needed

- Use a later close or volume expansion to confirm a breakout; confirmation is not guaranteed.

## Common failure modes

- Selecting levels after viewing future price.
- Round-number levels vary by price scale and market convention.

## Market regimes and timeframes

- Best regimes: range, trend
- Prior highs/lows are computed using data available at that timestamp only.

## Parameters to test

- lookback: 20, 60, 120
- zone half-width: 0.25, 0.5, 1.0 ATR

## Source scope

อ้างอิงแหล่งข้อมูลตามหัวข้อ Sources; ค่าตัดสินเชิงตัวเลขที่ระบุเป็น convention ของระบบและยังเป็นสมมติฐานจนกว่าจะผ่านการทดสอบ walk-forward

## Sources

- [How to Read Stock Charts and Trading Patterns](https://www.schwab.com/learn/story/how-to-read-stock-charts-and-trading-patterns) — Charles Schwab; accessed 2026-10-01.
- [John Murphy's Charting Made Easy eBook](https://chartschool.stockcharts.com/table-of-contents/overview/john-murphys-charting-made-easy-ebook) — StockCharts ChartSchool; accessed 2026-10-01.
- [Average True Range (ATR)](https://www.fidelity.com/learning-center/trading-investing/technical-analysis/technical-indicator-guide/atr) — Fidelity Learning Center; accessed 2026-10-01.
