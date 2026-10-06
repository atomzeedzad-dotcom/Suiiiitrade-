# DMI, ADX, and Parabolic SAR

**Thai name:** DMI, ADX และ Parabolic SAR

**Tier:** 2

## What it measures

Separates directional movement from trend strength and provides a volatility-sensitive trailing level.

**ภาษาไทย:** เปรียบเทียบแรงเคลื่อนไหวขึ้นลง วัดความแรงแนวโน้ม และคำนวณ trailing stop แบบ SAR

## Formula and defaults

`UpMove=H[t]-H[t-1]; DownMove=L[t-1]-L[t]; +DM=UpMove if UpMove>DownMove and >0 else 0; -DM analogous. Smooth TR/+DM/-DM with Wilder n=14; +DI=100*smoothed(+DM)/smoothed(TR), -DI analogous; DX=100*abs(+DI--DI)/(+DI+-DI); ADX=WilderMean14(DX). Parabolic SAR defaults step .02, max .20; update toward extreme point, clamp to previous two lows/highs, reverse when price crosses SAR.`

`default_parameters`: `{"dmiPeriod":14,"adxTrendThreshold":25,"sarStep":0.02,"sarMaxStep":0.2}`

## Inputs

- high[]
- low[]
- close[]

## Testable interpretation

### Bullish

- +DI crosses above -DI AND ADX >= 25

### Bearish

- -DI crosses above +DI AND ADX >= 25

### Neutral

- ADX < 20 or directional lines do not cross

## Thai explanations

- Bullish: +DI ตัดขึ้นเหนือ -DI และ ADX ตั้งแต่ 25
- Bearish: -DI ตัดขึ้นเหนือ +DI และ ADX ตั้งแต่ 25
- Neutral: ADX ต่ำกว่า 20 หรือเส้นทิศทางยังไม่ตัดกัน

## Confirmations needed

- ADX itself has no direction; pair with +DI/-DI or price trend.

## Common failure modes

- ADX thresholds are heuristics and smoothing requires long warm-up.
- PSAR whipsaws in sideways markets.

## Market regimes and timeframes

- Best regimes: trend
- Defaults use 14-bar Wilder smoothing; PSAR is daily unless otherwise labeled.

## Parameters to test

- ADX threshold: 20, 25, 30
- PSAR step: .01, .02, .03; max .1, .2, .3

## Source scope

อ้างอิงแหล่งข้อมูลตามหัวข้อ Sources; ค่าตัดสินเชิงตัวเลขที่ระบุเป็น convention ของระบบและยังเป็นสมมติฐานจนกว่าจะผ่านการทดสอบ walk-forward

## Sources

- [Directional Movement Index (DMI)](https://www.fidelity.com/learning-center/trading-investing/technical-analysis/technical-indicator-guide/DMI) — Fidelity Learning Center; accessed 2026-10-01.
- [Technical Indicators & Overlays](https://chartschool.stockcharts.com/table-of-contents/technical-indicators-and-overlays) — StockCharts ChartSchool; accessed 2026-10-01.
