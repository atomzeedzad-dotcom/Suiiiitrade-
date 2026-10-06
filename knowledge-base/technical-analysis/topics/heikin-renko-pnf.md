# Heikin-Ashi, Renko, and Point & Figure limitations

**Thai name:** Heikin-Ashi, Renko และข้อจำกัด Point & Figure

**Tier:** 3

## What it measures

Transforms standard bars to suppress some noise or encode price movement in fixed boxes.

**ภาษาไทย:** แปลงข้อมูล OHLC เป็นแท่งกรองสัญญาณหรือกราฟที่เน้นการเปลี่ยนราคา โดยไม่แทนราคาซื้อขายจริง

## Formula and defaults

`HA_close=(O+H+L+C)/4; HA_open=(priorHA_open+priorHA_close)/2 (seed=(O0+C0)/2); HA_high=max(H,HA_open,HA_close); HA_low=min(L,HA_open,HA_close). Renko/P&F box size must be explicit; daily OHLC cannot resolve the order of high/low crossings within a bar, so multiple valid brick paths may exist.`

`default_parameters`: `{"heikinAshi":true,"renkoAtrPeriod":14,"pnfReversalBoxes":3}`

## Inputs

- OHLC
- explicit box size for Renko/P&F

## Testable interpretation

### Bullish

- HA_close > HA_open for 3 consecutive bars

### Bearish

- HA_close < HA_open for 3 consecutive bars

### Neutral

- otherwise; Renko/P&F path is ambiguous when both thresholds occur in one bar

## Thai explanations

- Bullish: แท่ง Heikin-Ashi ปิดสูงกว่าเปิดติดต่อกันสามแท่ง
- Bearish: แท่ง Heikin-Ashi ปิดต่ำกว่าเปิดติดต่อกันสามแท่ง
- Neutral: ไม่เข้าเงื่อนไขหรือเส้นทาง Renko/P&F ภายในแท่งกำกวม

## Confirmations needed

- Trade fills and returns always use original OHLC, not synthetic transformed prices.

## Common failure modes

- Synthetic bars smooth away gaps and cannot be traded as observed prices.
- Renko/P&F intrabar ordering is unknowable from daily bars.

## Market regimes and timeframes

- Best regimes: trend
- Heikin-Ashi is derivable daily; Renko/P&F labels are approximate without intraday sequence.

## Parameters to test

- HA streak: 2,3,4 bars
- box size: 1,2 ATR

## Source scope

อ้างอิงแหล่งข้อมูลตามหัวข้อ Sources; ค่าตัดสินเชิงตัวเลขที่ระบุเป็น convention ของระบบและยังเป็นสมมติฐานจนกว่าจะผ่านการทดสอบ walk-forward

## Sources

- [Technical Overlays](https://chartschool.stockcharts.com/table-of-contents/technical-indicators-and-overlays/technical-overlays) — StockCharts ChartSchool; accessed 2026-10-01.
- [John Murphy's Charting Made Easy eBook](https://chartschool.stockcharts.com/table-of-contents/overview/john-murphys-charting-made-easy-ebook) — StockCharts ChartSchool; accessed 2026-10-01.
