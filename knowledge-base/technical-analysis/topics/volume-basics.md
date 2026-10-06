# Volume, relative volume, climax, and dry-up

**Thai name:** ปริมาณซื้อขาย ปริมาณเทียบค่าเฉลี่ย และภาวะเร่ง/แห้ง

**Tier:** 1

## What it measures

Compares traded volume with its trailing baseline and price direction.

**ภาษาไทย:** เปรียบเทียบปริมาณซื้อขายปัจจุบันกับค่าเฉลี่ยย้อนหลังและการเปลี่ยนแปลงราคา

## Formula and defaults

`volume_ratio20 = volume[t] / SMA(volume,20)[t]; climax_candidate = ratio >= 2.0; dry_up_candidate = ratio <= 0.5. These thresholds are research parameters, not universal definitions.`

`default_parameters`: `{"averagePeriod":20,"highVolumeRatio":1.5,"climaxRatio":2,"dryUpRatio":0.5}`

## Inputs

- volume[]
- close[]

## Testable interpretation

### Bullish

- close[t] > close[t-1] AND volume_ratio20 >= 1.5

### Bearish

- close[t] < close[t-1] AND volume_ratio20 >= 1.5

### Neutral

- volume missing or ratio in [0.5,1.5)

## Thai explanations

- Bullish: ราคาขึ้นพร้อมปริมาณอย่างน้อย 1.5 เท่าของค่าเฉลี่ย 20 วัน
- Bearish: ราคาลงพร้อมปริมาณอย่างน้อย 1.5 เท่าของค่าเฉลี่ย 20 วัน
- Neutral: ปริมาณขาดหายหรืออยู่ในช่วงปกติ

## Confirmations needed

- Compare volume with the same security and calendar frequency.

## Common failure modes

- ETF units, corporate actions, and market holidays can alter volume comparability.
- High volume alone has no direction.

## Market regimes and timeframes

- Best regimes: trend, range
- Daily volume cannot provide intraday volume profile.

## Parameters to test

- average period: 20, 50
- climax: 1.5x, 2x, 3x
- dry-up: 0.25x, 0.5x

## Source scope

อ้างอิงแหล่งข้อมูลตามหัวข้อ Sources; ค่าตัดสินเชิงตัวเลขที่ระบุเป็น convention ของระบบและยังเป็นสมมติฐานจนกว่าจะผ่านการทดสอบ walk-forward

## Sources

- [John Murphy's Charting Made Easy eBook](https://chartschool.stockcharts.com/table-of-contents/overview/john-murphys-charting-made-easy-ebook) — StockCharts ChartSchool; accessed 2026-10-01.
- [Technical Indicators & Overlays](https://chartschool.stockcharts.com/table-of-contents/technical-indicators-and-overlays) — StockCharts ChartSchool; accessed 2026-10-01.
