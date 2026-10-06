# Bollinger Bands

**Thai name:** Bollinger Bands

**Tier:** 1

## What it measures

Places standard-deviation bands around a moving average to describe relative dispersion.

**ภาษาไทย:** วัดตำแหน่งราคาและการหดขยายของส่วนเบี่ยงเบนมาตรฐานรอบค่าเฉลี่ย

## Formula and defaults

`middle=SMA20(close); sigma=population standard deviation of the same 20 closes; upper=middle+2*sigma; lower=middle-2*sigma; %B=(close-lower)/(upper-lower); BandWidth%=100*(upper-lower)/middle.`

`default_parameters`: `{"period":20,"deviations":2,"standardDeviation":"population"}`

## Inputs

- close[]

## Testable interpretation

### Bullish

- close crosses above upper band with structure confirmation

### Bearish

- close crosses below lower band with structure confirmation

### Neutral

- price inside bands; band touch alone is not a reversal

## Thai explanations

- Bullish: ราคาปิดทะลุแถบบนและมีโครงสร้างราคายืนยัน
- Bearish: ราคาปิดหลุดแถบล่างและมีโครงสร้างราคายืนยัน
- Neutral: ราคายังอยู่ในแถบหรือแตะแถบโดยไม่มีสัญญาณยืนยัน

## Confirmations needed

- Squeeze break needs independent direction confirmation because contraction is nondirectional.

## Common failure modes

- Band touches can persist during trends.
- Population versus sample standard deviation changes results.

## Market regimes and timeframes

- Best regimes: range, high-vol
- Default 20 bars and 2 standard deviations.

## Parameters to test

- period: 20, 30
- multiplier: 1.5, 2, 2.5

## Source scope

อ้างอิงแหล่งข้อมูลตามหัวข้อ Sources; ค่าตัดสินเชิงตัวเลขที่ระบุเป็น convention ของระบบและยังเป็นสมมติฐานจนกว่าจะผ่านการทดสอบ walk-forward

## Sources

- [Technical Indicators & Overlays](https://chartschool.stockcharts.com/table-of-contents/technical-indicators-and-overlays) — StockCharts ChartSchool; accessed 2026-10-01.
- [Bollinger Band Squeeze](https://chartschool.stockcharts.com/table-of-contents/trading-strategies-and-models/trading-strategies/bollinger-band-squeeze) — StockCharts ChartSchool; accessed 2026-10-01.
