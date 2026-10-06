# Volume Profile, Value Area, POC, VWAP, and Market Profile

**Thai name:** Volume Profile, Value Area, POC, VWAP และ Market Profile

**Tier:** 3

## What it measures

Describes traded volume by price and price-weighted session averages; some calculations require intraday/tick data absent from this dataset.

**ภาษาไทย:** อธิบายการกระจายปริมาณตามราคาและ VWAP ซึ่งต้องใช้ข้อมูล intraday ที่ละเอียดกว่าแท่งวัน

## Formula and defaults

`Intraday VWAP=sum(price_i*volume_i)/sum(volume_i), reset each session. Anchored VWAP starts at explicit anchor bar and accumulates typicalPrice=(H+L+C)/3 times daily volume; this is a daily-bar proxy only. POC=price bin with greatest volume; Value Area=contiguous bins around POC containing target fraction (commonly 70%) of volume. Daily OHLCV cannot identify volume allocation among prices within each bar.`

`default_parameters`: `{"intradayRequired":true}`

## Inputs

- intraday trade/volume-at-price required for exact profile
- daily OHLCV only for proxy

## Testable interpretation

### Bullish

- close above anchored VWAP after defined anchor

### Bearish

- close below anchored VWAP after defined anchor

### Neutral

- POC/value area and intraday VWAP are unavailable from daily OHLCV

## Thai explanations

- Bullish: ราคาปิดเหนือ Anchored VWAP ที่มีวันเริ่มต้นระบุชัด
- Bearish: ราคาปิดต่ำกว่า Anchored VWAP ที่มีวันเริ่มต้นระบุชัด
- Neutral: POC, Value Area และ VWAP รายวันจริงยังคำนวณไม่ได้จากข้อมูล OHLCV รายวัน

## Confirmations needed

- Record exact anchor time and bin width.
- Mark daily proxies as approximations.

## Common failure modes

- Assigning all daily volume to a synthetic price.
- Using a daily proxy as intraday Market Profile.

## Market regimes and timeframes

- Best regimes: range, trend
- Session VWAP, Market Profile time brackets, and true Volume Profile require intraday data; unavailable here.

## Parameters to test

- anchor: confirmed swing or event date
- price bin width and value-area fraction

## Source scope

อ้างอิงแหล่งข้อมูลตามหัวข้อ Sources; ค่าตัดสินเชิงตัวเลขที่ระบุเป็น convention ของระบบและยังเป็นสมมติฐานจนกว่าจะผ่านการทดสอบ walk-forward

## Sources

- [Technical Indicators & Overlays](https://chartschool.stockcharts.com/table-of-contents/technical-indicators-and-overlays) — StockCharts ChartSchool; accessed 2026-10-01.
- [Technical Overlays](https://chartschool.stockcharts.com/table-of-contents/technical-indicators-and-overlays/technical-overlays) — StockCharts ChartSchool; accessed 2026-10-01.
