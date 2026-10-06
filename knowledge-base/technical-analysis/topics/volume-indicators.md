# OBV and Chaikin Money Flow

**Thai name:** OBV และ Chaikin Money Flow

**Tier:** 2

## What it measures

Accumulates signed volume (OBV) and weights volume by close location in the daily range (CMF).

**ภาษาไทย:** สะสมปริมาณตามทิศทางราคาปิดและวัดตำแหน่งปิดในช่วงราคาประจำวัน

## Formula and defaults

`OBV[0]=0; OBV[t]=OBV[t-1]+V[t] if C[t]>C[t-1], minus V[t] if lower, unchanged if equal. CMF20=sum(MFM*V)/sum(V), MFM=((C-L)-(H-C))/(H-L), and MFM=0 when H=L.`

`default_parameters`: `{"obvStart":0,"cmfPeriod":20,"missingOrZeroVolume":"direction unavailable"}`

## Inputs

- high[]
- low[]
- close[]
- volume[]

## Testable interpretation

### Bullish

- bullish_event = CMF[t-1] <= 0 AND CMF[t] > 0; independently report OBV20 slope > 0 as state

### Bearish

- bearish_event = CMF[t-1] >= 0 AND CMF[t] < 0; independently report OBV20 slope < 0 as state

### Neutral

- neither CMF crossing; or required volume is missing/zero

## Thai explanations

- Bullish: CMF ตัดขึ้นเหนือศูนย์; รายงานความชัน OBV เป็นสถานะแยก
- Bearish: CMF ตัดลงใต้ศูนย์; รายงานความชัน OBV เป็นสถานะแยก
- Neutral: ไม่มีเหตุการณ์ตัดศูนย์หรือข้อมูลปริมาณใช้ไม่ได้

## Confirmations needed

- Check price structure and use only real volume.

## Common failure modes

- Cumulative OBV level depends on initialization; compare slopes, not absolute levels.
- Daily OHLCV cannot reveal volume at price.

## Market regimes and timeframes

- Best regimes: trend, range
- CMF20 uses daily bars; intraday money flow is unavailable.

## Parameters to test

- CMF: 20, 21
- OBV slope lookback: 10, 20, 50

## Source scope

อ้างอิงแหล่งข้อมูลตามหัวข้อ Sources; ค่าตัดสินเชิงตัวเลขที่ระบุเป็น convention ของระบบและยังเป็นสมมติฐานจนกว่าจะผ่านการทดสอบ walk-forward

## Sources

- [Technical Indicators & Overlays](https://chartschool.stockcharts.com/table-of-contents/technical-indicators-and-overlays) — StockCharts ChartSchool; accessed 2026-10-01.
- [John Murphy's Charting Made Easy eBook](https://chartschool.stockcharts.com/table-of-contents/overview/john-murphys-charting-made-easy-ebook) — StockCharts ChartSchool; accessed 2026-10-01.
