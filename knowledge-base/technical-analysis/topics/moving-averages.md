# SMA, EMA, and moving-average crossovers

**Thai name:** ค่าเฉลี่ย SMA, EMA และจุดตัดค่าเฉลี่ย

**Tier:** 1

## What it measures

Smooths price over fixed windows; crossovers describe lagging trend changes.

**ภาษาไทย:** ทำให้ราคาเรียบตามช่วงเวลาเพื่ออ่านแนวโน้มและวัดสัญญาณตัดกันที่มีความล่าช้า

## Formula and defaults

`SMA_n[t] = sum(x[t-n+1..t])/n. EMA seed = SMA_n at t=n-1; alpha=2/(n+1); EMA[t]=alpha*x[t]+(1-alpha)*EMA[t-1]. Defaults: 20/50/100/200. Golden cross = SMA50 crosses above SMA200; death cross is inverse.`

`default_parameters`: `{"smaPeriods":[20,50,100,200],"emaPeriods":[20,50,100,200]}`

## Inputs

- close[]

## Testable interpretation

### Bullish

- close > EMA20 > EMA50 > EMA100 > EMA200

### Bearish

- close < EMA20 < EMA50 < EMA100 < EMA200

### Neutral

- averages are mixed or not initialized

## Thai explanations

- Bullish: ราคาปิดและเส้นเฉลี่ยเรียงจากสั้นไปยาวในทิศขึ้น
- Bearish: ราคาปิดและเส้นเฉลี่ยเรียงจากสั้นไปยาวในทิศลง
- Neutral: เส้นเฉลี่ยเรียงตัวสลับหรือข้อมูลยังไม่ครบ

## Confirmations needed

- Check slope and market regime; crossover is delayed by construction.

## Common failure modes

- Whipsaws in range markets.
- EMA seeds differ across packages if initialization conventions differ.

## Market regimes and timeframes

- Best regimes: trend
- 20/50/100/200 denote bars, so weekly versions are not daily equivalents.

## Parameters to test

- fast/slow pairs: 20/50, 50/200
- SMA versus EMA

## Source scope

อ้างอิงแหล่งข้อมูลตามหัวข้อ Sources; ค่าตัดสินเชิงตัวเลขที่ระบุเป็น convention ของระบบและยังเป็นสมมติฐานจนกว่าจะผ่านการทดสอบ walk-forward

## Sources

- [Technical Indicators & Overlays](https://chartschool.stockcharts.com/table-of-contents/technical-indicators-and-overlays) — StockCharts ChartSchool; accessed 2026-10-01.
- [John Murphy's Charting Made Easy eBook](https://chartschool.stockcharts.com/table-of-contents/overview/john-murphys-charting-made-easy-ebook) — StockCharts ChartSchool; accessed 2026-10-01.
