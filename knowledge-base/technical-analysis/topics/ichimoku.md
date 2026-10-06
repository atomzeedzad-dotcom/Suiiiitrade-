# Ichimoku five lines and cloud

**Thai name:** Ichimoku ห้าเส้นและเมฆ

**Tier:** 3

## What it measures

Combines range midpoints over different windows, displaced spans, and lagging close.

**ภาษาไทย:** เปรียบเทียบเส้นสมดุลหลายช่วงและตำแหน่งราคาต่อเมฆที่เลื่อนเวลา

## Formula and defaults

`Tenkan=(HH9+LL9)/2; Kijun=(HH26+LL26)/2; SenkouA=(Tenkan+Kijun)/2 displaced +26 bars; SenkouB=(HH52+LL52)/2 displaced +26 bars; Chikou=close displaced -26 bars. Raw calculations are aligned at calculation index; chart displacement must not leak forward values into signal time.`

`default_parameters`: `{"conversion":9,"base":26,"spanB":52,"displacement":26}`

## Inputs

- high[]
- low[]
- close[]

## Testable interpretation

### Bullish

- close > current cloud top AND Tenkan > Kijun

### Bearish

- close < current cloud bottom AND Tenkan < Kijun

### Neutral

- close inside cloud or lines mixed

## Thai explanations

- Bullish: ราคาปิดเหนือเมฆและ Tenkan อยู่เหนือ Kijun
- Bearish: ราคาปิดใต้เมฆและ Tenkan อยู่ใต้ Kijun
- Neutral: ราคาอยู่ในเมฆหรือเส้นให้ทิศไม่ตรงกัน

## Confirmations needed

- Account for 26-bar forward plotting when aligning chart visuals and signal dates.

## Common failure modes

- Cloud displacement can cause look-ahead if indexes are shifted incorrectly.
- Short histories leave span B unavailable.

## Market regimes and timeframes

- Best regimes: trend
- Defaults 9/26/52; daily bars only.

## Parameters to test

- 9/26/52 versus 7/22/44

## Source scope

อ้างอิงแหล่งข้อมูลตามหัวข้อ Sources; ค่าตัดสินเชิงตัวเลขที่ระบุเป็น convention ของระบบและยังเป็นสมมติฐานจนกว่าจะผ่านการทดสอบ walk-forward

## Sources

- [Technical Overlays](https://chartschool.stockcharts.com/table-of-contents/technical-indicators-and-overlays/technical-overlays) — StockCharts ChartSchool; accessed 2026-10-01.
