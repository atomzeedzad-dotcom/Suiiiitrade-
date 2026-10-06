# Objective candlestick pattern definitions

**Thai name:** นิยามรูปแบบแท่งเทียนที่ทดสอบได้

**Tier:** 2

## What it measures

Encodes named candle shapes with fixed body/range ratios; labels do not imply guaranteed direction.

**ภาษาไทย:** จำแนกรูปร่างแท่งเทียนจากสัดส่วน body และไส้เทียนที่กำหนด

## Formula and defaults

`Let range=H-L, body=abs(C-O), upper=H-max(O,C), lower=min(O,C)-L. Doji: body/range<=0.1. Hammer: lower>=2*body AND upper<=body AND body/range<=0.35; shooting-star inverse. Bullish engulfing: previous down body, current up body, current open<=previous close AND current close>=previous open. Inside bar: H[t]<H[t-1] AND L[t]>L[t-1]; outside bar uses > and <. Morning/evening star: three bars, middle body/range<=0.35, third closes past midpoint of first body; gap requirement is disabled for markets where daily gaps are uncommon. Hanging man reuses hammer geometry after a prior uptrend.`

`default_parameters`: `{"dojiBodyRangeMax":0.1,"longShadowBodyMin":2,"flatRange":"unavailable","contextRequired":true}`

## Inputs

- open[]
- high[]
- low[]
- close[]
- prior trend

## Testable interpretation

### Bullish

- hammer OR bullish_engulfing OR morning_star

### Bearish

- shooting_star OR hanging_man OR bearish_engulfing OR evening_star

### Neutral

- doji OR inside/outside bar without confirmed directional break

## Thai explanations

- Bullish: รูปทรงแท่งเข้าเงื่อนไข Hammer, Bullish Engulfing หรือ Morning Star
- Bearish: รูปทรงแท่งเข้าเงื่อนไข Shooting Star, Hanging Man, Bearish Engulfing หรือ Evening Star
- Neutral: Doji หรือแท่งด้านใน/นอกที่ยังไม่มีการเบรกยืนยัน

## Confirmations needed

- Require location at a predefined level and a later close in the proposed direction.

## Common failure modes

- Pattern definitions vary; these ratios are this engine’s convention.
- Single candles are noisy and do not provide a target.

## Market regimes and timeframes

- Best regimes: range, trend
- Daily OHLC cannot verify intraday sequence or exact auction gaps.

## Parameters to test

- body/range limits: .05, .10, .20
- wick/body ratios: 1.5, 2, 3

## Source scope

อ้างอิงแหล่งข้อมูลตามหัวข้อ Sources; ค่าตัดสินเชิงตัวเลขที่ระบุเป็น convention ของระบบและยังเป็นสมมติฐานจนกว่าจะผ่านการทดสอบ walk-forward

## Sources

- [Candlesticks and Traditional Chart Analysis](https://chartschool.stockcharts.com/table-of-contents/chart-analysis/candlestick-charts/candlesticks-and-traditional-chart-analysis) — StockCharts ChartSchool; accessed 2026-10-01.
- [How to Read Stock Charts and Trading Patterns](https://www.schwab.com/learn/story/how-to-read-stock-charts-and-trading-patterns) — Charles Schwab; accessed 2026-10-01.
