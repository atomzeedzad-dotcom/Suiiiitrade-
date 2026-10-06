# Multi-timeframe trend, relative strength, and rotation

**Thai name:** วิเคราะห์หลายกรอบเวลา Relative Strength และ Sector Rotation

**Tier:** 3

## What it measures

Compares weekly context, daily triggers, and total-return-like relative price ratios against explicit benchmarks.

**ภาษาไทย:** เปรียบเทียบแนวโน้มสัปดาห์ สัญญาณวัน และผลตอบแทนเทียบ benchmark ที่ระบุ

## Formula and defaults

`Weekly trend is calculated only from completed weekly aggregates. RelativeStrength[t]=asset_adjClose[t]/benchmark_adjClose[t], aligned on date; normalize first common valid value to 100. Sector rotation rank = trailing 63-bar relative-strength return minus its cross-sectional median, with universe membership timestamp recorded.`

`default_parameters`: `{"weeklyEma":20,"rsLookback":63,"triggerMissing":"neutral"}`

## Inputs

- daily OHLCV/adjClose
- SPY/QQQ or ^SET/^SET50 bars
- sector symbol mapping

## Testable interpretation

### Bullish

- weekly_close > weekly_EMA20 AND daily trigger==true AND RS63>0

### Bearish

- weekly_close < weekly_EMA20 AND daily trigger==true AND RS63<0

### Neutral

- daily trigger missing/false OR weekly context and daily trigger disagree OR benchmark missing

## Thai explanations

- Bullish: แนวโน้มรายสัปดาห์ขึ้น มี trigger รายวัน และผลตอบแทนเทียบ benchmark เป็นบวก
- Bearish: แนวโน้มรายสัปดาห์ลง มี trigger รายวัน และผลตอบแทนเทียบ benchmark เป็นลบ
- Neutral: ไม่มี trigger รายวัน กรอบเวลาขัดแย้ง หรือ benchmark ขาดข้อมูล

## Confirmations needed

- Use only completed weekly bars.
- Map each symbol to an explicit benchmark/sector before ranking.

## Common failure modes

- Survivorship and index-membership changes.
- Adjusted-close vendor changes alter ratios.
- Sector rotations overlap with broad-market beta.

## Market regimes and timeframes

- Best regimes: trend
- Weekly state is carried forward only after week close.

## Parameters to test

- RS lookback: 21,63,126 bars
- weekly average: 10,20,40

## Source scope

อ้างอิงแหล่งข้อมูลตามหัวข้อ Sources; ค่าตัดสินเชิงตัวเลขที่ระบุเป็น convention ของระบบและยังเป็นสมมติฐานจนกว่าจะผ่านการทดสอบ walk-forward

## Sources

- [SET50 Index Profile](https://www.set.or.th/en/market/index/set50/profile) — The Stock Exchange of Thailand; accessed 2026-10-01.
- [SET Index Ground Rules](https://media.set.or.th/set/Documents/2025/Feb/Index_Ground_Rule_EN.pdf) — The Stock Exchange of Thailand; accessed 2026-10-01.
- [Technical Indicators & Overlays](https://chartschool.stockcharts.com/table-of-contents/technical-indicators-and-overlays) — StockCharts ChartSchool; accessed 2026-10-01.
