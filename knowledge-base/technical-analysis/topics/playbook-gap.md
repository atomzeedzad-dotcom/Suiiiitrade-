# Setup playbook: gap fill and gap-and-go

**Thai name:** แผนเทรด: Gap Fill และ Gap-and-Go

**Tier:** 4

## What it measures

Separates overnight gaps that revert into prior range from gaps that continue in the gap direction.

**ภาษาไทย:** แยก gap continuation ออกจาก gap fill ด้วยราคาเปิด ปิด และปริมาณ

## Formula and defaults

`GapPct=(open[t]-close[t-1])/close[t-1]. Gap-fill candidate if abs(gapPct)>=1% and close returns through previous close; gap-and-go if abs(gapPct)>=1%, close remains beyond prior high/low, and volume_ratio20>=1.5. Stop=gap extreme ±0.5*ATR14; target=prior close for fill or entry+2R for go; minimum R:R=1.5.`

`default_parameters`: `{"minimumGapPercent":1,"volumeRatio":1.5,"atrPeriod":14,"minimumRewardRisk":1.5}`

## Inputs

- previous close
- current open/high/low/close
- volume
- ATR14

## Testable interpretation

### Bullish

- gap_up AND gap_and_go confirmation

### Bearish

- gap_down AND gap_and_go confirmation

### Neutral

- gap fill or gap magnitude below 1%

## Thai explanations

- Bullish: เปิดกระโดดขึ้นและปิดยืนเหนือกรอบก่อนหน้าพร้อมปริมาณยืนยัน
- Bearish: เปิดกระโดดลงและปิดยืนใต้กรอบก่อนหน้าพร้อมปริมาณยืนยัน
- Neutral: ราคาเติมช่องว่างหรือขนาดช่องว่างต่ำกว่าเกณฑ์

## Confirmations needed

- Use opening/close prices and distinguish overnight from intraday gaps.

## Common failure modes

- Corporate actions cause false gaps if unadjusted.
- Daily bars cannot show the exact intraday fill sequence.

## Market regimes and timeframes

- Best regimes: high-vol, trend
- Gaps require session-based traded OHLC; do not use adjusted close for fills.

## Parameters to test

- gap threshold: .5%,1%,2%
- volume: 1.2,1.5,2

## Source scope

อ้างอิงแหล่งข้อมูลตามหัวข้อ Sources; ค่าตัดสินเชิงตัวเลขที่ระบุเป็น convention ของระบบและยังเป็นสมมติฐานจนกว่าจะผ่านการทดสอบ walk-forward

## Sources

- [What is the adjusted close?](https://in.help.yahoo.com/kb/adjusted-close-sln28256.html) — Yahoo Help; accessed 2026-10-01.
- [John Murphy's Charting Made Easy eBook](https://chartschool.stockcharts.com/table-of-contents/overview/john-murphys-charting-made-easy-ebook) — StockCharts ChartSchool; accessed 2026-10-01.
