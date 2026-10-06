# Wyckoff phases and Volume Spread Analysis checklist

**Thai name:** Wyckoff และ VSA แบบ checklist

**Tier:** 3

## What it measures

Provides descriptive accumulation/distribution hypotheses from price spread, volume, and sequence context.

**ภาษาไทย:** จัด checklist การสะสม แจกจ่าย และความสัมพันธ์ราคา-ปริมาณที่ยังมีส่วนอาศัยดุลยพินิจ

## Formula and defaults

`Checklist fields: range duration; relative spread=(high-low)/ATR14; volume_ratio20; close_location=(2*close-high-low)/(high-low); spring candidate=low breaks prior range low then closes back above it; upthrust candidate=high breaks prior range high then closes below it. SOS/SOW labels require a user-defined breakout level and follow-through. Overall phase remains subjective.`

`default_parameters`: `{"status":"subjective-checklist-only"}`

## Inputs

- OHLCV
- predefined range bounds
- ATR14

## Testable interpretation

### Bullish

- spring_candidate AND later close above range midpoint

### Bearish

- upthrust_candidate AND later close below range midpoint

### Neutral

- checklist incomplete or price remains in range

## Thai explanations

- Bullish: เกิด Spring ตามเกณฑ์และราคาปิดภายหลังกลับเหนือกึ่งกลางกรอบ
- Bearish: เกิด Upthrust ตามเกณฑ์และราคาปิดภายหลังต่ำกว่ากึ่งกลางกรอบ
- Neutral: checklist ยังไม่ครบหรือราคายังอยู่ในกรอบ

## Confirmations needed

- Show raw checklist observations and separate them from analyst interpretation.

## Common failure modes

- Wyckoff phase labels require contextual judgement.
- Daily bars conceal intraday test/supply behavior.

## Market regimes and timeframes

- Best regimes: range, trend
- VSA concepts requiring intraday spread/tick sequencing are unavailable from daily OHLCV.

## Parameters to test

- range lookback: 20,40,60
- spring penetration: 0,0.25,0.5 ATR

## Source scope

อ้างอิงแหล่งข้อมูลตามหัวข้อ Sources; ค่าตัดสินเชิงตัวเลขที่ระบุเป็น convention ของระบบและยังเป็นสมมติฐานจนกว่าจะผ่านการทดสอบ walk-forward

## Sources

- [John Murphy's Charting Made Easy eBook](https://chartschool.stockcharts.com/table-of-contents/overview/john-murphys-charting-made-easy-ebook) — StockCharts ChartSchool; accessed 2026-10-01.
- [How to Read Stock Charts and Trading Patterns](https://www.schwab.com/learn/story/how-to-read-stock-charts-and-trading-patterns) — Charles Schwab; accessed 2026-10-01.
