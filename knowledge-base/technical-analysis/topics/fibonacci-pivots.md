# Fibonacci retracement/extension and pivot points

**Thai name:** Fibonacci Retracement/Extension และ Pivot Points

**Tier:** 2

## What it measures

Maps arithmetic ratios onto objectively confirmed swing ranges and prior-session prices.

**ภาษาไทย:** สร้างระดับอ้างอิงจากสวิงที่กำหนดและข้อมูลแท่งก่อนหน้า

## Formula and defaults

`For confirmed low L then high H, retracement levels for an up-leg are H-r*(H-L), r in {0.236,0.382,0.5,0.618,0.786}; extension above H is H+e*(H-L), e in {0.618,1,1.618}. Classic pivot P=(Hprev+Lprev+Cprev)/3; R1=2P-Lprev; S1=2P-Hprev. Woodie P=(Hprev+Lprev+2*Cprev)/4. Camarilla levels use prior range*1.1 divided by {2,4,6,12} around close.`

`default_parameters`: `{"pivotWidth":3,"retracements":[0.382,0.5,0.618],"classicPivotSource":"prior completed bar"}`

## Inputs

- confirmed swing highs/lows
- prior-session high/low/close

## Testable interpretation

### Bullish

- close holds above a selected retracement zone after confirmed up-leg

### Bearish

- close rejects below selected retracement zone or breaks the prior swing low

### Neutral

- swing anchors are not confirmed or price remains inside zone

## Thai explanations

- Bullish: ราคายืนเหนือโซนย่อของรอบขาขึ้นที่ยืนยันแล้ว
- Bearish: ราคาไม่ผ่านโซนหรือหลุดจุดต่ำของรอบ
- Neutral: จุดสวิงยังไม่ยืนยันหรือราคาแกว่งในโซน

## Confirmations needed

- Swing anchors must be known at signal time; pivots use only the prior completed session.

## Common failure modes

- Choosing anchors after the move.
- Ratio levels are reference grids, not causal support.

## Market regimes and timeframes

- Best regimes: trend, range
- Classic/Camarilla/Woodie daily pivots require the previous completed daily bar.

## Parameters to test

- swing confirmation width: 2, 3, 5
- ratio subsets: .382/.618 versus all listed

## Source scope

อ้างอิงแหล่งข้อมูลตามหัวข้อ Sources; ค่าตัดสินเชิงตัวเลขที่ระบุเป็น convention ของระบบและยังเป็นสมมติฐานจนกว่าจะผ่านการทดสอบ walk-forward

## Sources

- [How to Read Stock Charts and Trading Patterns](https://www.schwab.com/learn/story/how-to-read-stock-charts-and-trading-patterns) — Charles Schwab; accessed 2026-10-01.
- [John Murphy's Charting Made Easy eBook](https://chartschool.stockcharts.com/table-of-contents/overview/john-murphys-charting-made-easy-ebook) — StockCharts ChartSchool; accessed 2026-10-01.
