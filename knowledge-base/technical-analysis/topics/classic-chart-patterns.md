# Measurable classic chart patterns

**Thai name:** รูปแบบกราฟคลาสสิกแบบวัดเกณฑ์ได้

**Tier:** 2

## What it measures

Detects candidate bases and reversals from confirmed pivots using fixed tolerance and breakout definitions.

**ภาษาไทย:** ค้นหารูปแบบราคาโดยใช้จุดสวิง เกณฑ์ breakout เป้าหมาย และระดับยกเลิก

## Formula and defaults

`All patterns use confirmed pivots with k=3 and ATR14 tolerance. Double top/bottom: two same-side pivots separated by >=10 bars and <=0.5 ATR in price; neckline is intervening opposite pivot; breakout is close beyond neckline. Head-and-shoulders: three highs with middle >= both shoulders by >=0.5 ATR, shoulders within 0.5 ATR, neckline from intervening lows. Triangles: >=2 highs and >=2 lows; ascending top slope abs<=0.1 ATR/bar with rising lows, descending inverse, symmetric slopes converge. Rectangle: two highs and lows within 0.5 ATR. Flag/pennant/wedge/cup-handle are candidates only under fixed measured windows in services/ta/patterns.js; breakout close beyond boundary; target = boundary +/- pattern height; invalidation = opposite boundary.`

`default_parameters`: `{"pivotWidth":3,"doubleTopToleranceAtr":0.5,"confirmation":"close beyond neckline"}`

## Inputs

- confirmed pivots
- ATR14
- volume
- close[]

## Testable interpretation

### Bullish

- upside breakout close > pattern boundary AND volume_ratio20 >= 1.2

### Bearish

- downside breakout close < pattern boundary AND volume_ratio20 >= 1.2

### Neutral

- candidate pattern before a boundary close

## Thai explanations

- Bullish: ปิดเหนือขอบบนที่กำหนดและปริมาณอย่างน้อย 1.2 เท่าของค่าเฉลี่ย
- Bearish: ปิดต่ำกว่าขอบล่างที่กำหนดและปริมาณอย่างน้อย 1.2 เท่าของค่าเฉลี่ย
- Neutral: ยังเป็นเพียงรูปแบบที่กำลังก่อตัว

## Confirmations needed

- Report candidate start, confirmation date, boundary, target, and invalidation separately.
- Breakout volume is a confirmation filter, not a guarantee.

## Common failure modes

- Retrospective pattern drawing.
- Small changes in pivot width/tolerance change labels.
- Measured move is a geometric target, not a forecast.

## Market regimes and timeframes

- Best regimes: range, trend
- Only confirmed patterns are eligible as signals; daily bars cannot establish intraday breakout order.

## Parameters to test

- pivot width: 2,3,5
- tolerance: .25,.5,1.0 ATR
- minimum pattern length: 10,20,30 bars

## Source scope

อ้างอิงแหล่งข้อมูลตามหัวข้อ Sources; ค่าตัดสินเชิงตัวเลขที่ระบุเป็น convention ของระบบและยังเป็นสมมติฐานจนกว่าจะผ่านการทดสอบ walk-forward

## Sources

- [John Murphy's Charting Made Easy eBook](https://chartschool.stockcharts.com/table-of-contents/overview/john-murphys-charting-made-easy-ebook) — StockCharts ChartSchool; accessed 2026-10-01.
- [Foundations of Technical Analysis: Computational Algorithms, Statistical Inference, and Empirical Implementation](https://doi.org/10.1111/0022-1082.00265) — The Journal of Finance; accessed 2026-10-01.
- [What Do We Know About the Profitability of Technical Analysis?](https://doi.org/10.1111/j.1467-6419.2007.00519.x) — Journal of Economic Surveys; accessed 2026-10-01.
