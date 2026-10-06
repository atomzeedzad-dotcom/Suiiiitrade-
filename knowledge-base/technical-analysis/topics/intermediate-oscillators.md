# Stochastic, CCI, Williams %R, and MFI

**Thai name:** Stochastic, CCI, Williams %R และ MFI

**Tier:** 2

## What it measures

Compares close/typical-price position and volume-weighted money flow with trailing windows.

**ภาษาไทย:** วัดโมเมนตัมและตำแหน่งราคาปิดในกรอบสูงต่ำของช่วงย้อนหลัง

## Formula and defaults

`Stoch rawK=100*(C-LL14)/(HH14-LL14), slowK=SMA3(rawK), D=SMA3(K); CCI20=(TP-SMA20(TP))/(0.015*meanDeviation20), TP=(H+L+C)/3; set CCI=0 when meanDeviation=0. WilliamsR14=-100*(HH14-C)/(HH14-LL14). MFI14=100-100/(1+sumPositiveFlow14/sumNegativeFlow14), flow=TP*V classified by TP change. Warm-up=null; flat HH==LL makes Stoch/WilliamsR=null; MFI when both sums are zero=50, positive-only=100, negative-only=0; missing volume=null.`

`default_parameters`: `{"stochastic":[14,3,3],"cciPeriod":20,"williamsPeriod":14,"mfiPeriod":14}`

## Inputs

- high[]
- low[]
- close[]
- volume[]

## Testable interpretation

### Bullish

- Stoch crosses up below 20 OR CCI crosses above -100 OR WilliamsR crosses above -80 OR MFI crosses above 20

### Bearish

- Stoch crosses down above 80 OR CCI crosses below 100 OR WilliamsR crosses below -20 OR MFI crosses below 80

### Neutral

- no tested threshold/crossover

## Thai explanations

- Bullish: ออสซิลเลเตอร์ตัดกลับขึ้นจากเขตต่ำตามเงื่อนไขที่แยกไว้
- Bearish: ออสซิลเลเตอร์ตัดกลับลงจากเขตสูงตามเงื่อนไขที่แยกไว้
- Neutral: ยังไม่เข้าเงื่อนไขตัดผ่านระดับ

## Confirmations needed

- Keep each indicator as an independent rule; do not count correlated oscillators as separate evidence.

## Common failure modes

- Oscillators can remain extreme in persistent trends.
- MFI is unavailable or misleading when volume is absent/zero.

## Market regimes and timeframes

- Best regimes: range
- Defaults are Stoch(14,3,3), CCI20, Williams %R14, MFI14.

## Parameters to test

- lookbacks: 9, 14, 20
- thresholds: 20/80, 30/70; CCI ±100

## Source scope

อ้างอิงแหล่งข้อมูลตามหัวข้อ Sources; ค่าตัดสินเชิงตัวเลขที่ระบุเป็น convention ของระบบและยังเป็นสมมติฐานจนกว่าจะผ่านการทดสอบ walk-forward

## Sources

- [Technical Indicator Guide](https://www.fidelity.com/learning-center/trading-investing/technical-analysis) — Fidelity Learning Center; accessed 2026-10-01.
- [Technical Indicators & Overlays](https://chartschool.stockcharts.com/table-of-contents/technical-indicators-and-overlays) — StockCharts ChartSchool; accessed 2026-10-01.
- [Multicollinearity](https://chartschool.stockcharts.com/table-of-contents/overview/multicollinearity) — StockCharts ChartSchool; accessed 2026-10-01.
