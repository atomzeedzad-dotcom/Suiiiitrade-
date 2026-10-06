# Transparent confluence score

**Thai name:** คะแนน Confluence ที่ตรวจสอบได้

**Tier:** 4

## What it measures

Combines distinct evidence categories without double-counting correlated indicators.

**ภาษาไทย:** รวมหลักฐานจากกลุ่ม trend momentum volume structure และ regime ด้วยน้ำหนักที่ต้อง fit จากข้อมูล

## Formula and defaults

`Score[t]=sum_c(w_c*evidence_c[t]); evidence categories are trend, momentum, volume, structure, and regime, each normalized to {-1,0,1}. Weights w_c are unknown before a locked walk-forward study; estimate only on training/validation data using nested chronological selection, then freeze for the final 20% test. Never choose weights from final-test results.`

`default_parameters`: `{"weights":null,"thresholds":null,"fit":"train/validation only; currently unavailable"}`

## Inputs

- trend evidence
- momentum evidence
- volume evidence
- structure evidence
- regime evidence
- train/validation labels

## Testable interpretation

### Bullish

- score >= frozen upper threshold

### Bearish

- score <= frozen lower threshold

### Neutral

- otherwise or weights not yet fitted

## Thai explanations

- Bullish: คะแนนผ่านเกณฑ์บวกที่ตรึงไว้ก่อนเปิดชุดทดสอบ
- Bearish: คะแนนต่ำกว่าเกณฑ์ลบที่ตรึงไว้ก่อนเปิดชุดทดสอบ
- Neutral: คะแนนอยู่กลางหรือยังไม่ได้ fit น้ำหนัก

## Confirmations needed

- Publish fitted weights, training dates, validation method, and independent categories.

## Common failure modes

- RSI/Stochastic/CCI redundancy; data snooping; out-of-sample edge decay.

## Market regimes and timeframes

- Best regimes: trend, range
- No default numeric weights are asserted until measured.

## Parameters to test

- category weights and thresholds selected on train/validation only

## Source scope

อ้างอิงแหล่งข้อมูลตามหัวข้อ Sources; ค่าตัดสินเชิงตัวเลขที่ระบุเป็น convention ของระบบและยังเป็นสมมติฐานจนกว่าจะผ่านการทดสอบ walk-forward

## Sources

- [Multicollinearity](https://chartschool.stockcharts.com/table-of-contents/overview/multicollinearity) — StockCharts ChartSchool; accessed 2026-10-01.
- [Data-Snooping, Technical Trading Rule Performance, and the Bootstrap](https://doi.org/10.1111/0022-1082.00163) — The Journal of Finance; accessed 2026-10-01.
- [What Do We Know About the Profitability of Technical Analysis?](https://doi.org/10.1111/j.1467-6419.2007.00519.x) — Journal of Economic Surveys; accessed 2026-10-01.
