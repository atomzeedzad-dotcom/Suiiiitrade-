# Top-down professional chart-reading workflow

**Thai name:** ลำดับวิเคราะห์กราฟจากภาพใหญ่สู่จุดเข้า

**Tier:** 4

## What it measures

Orders analysis from market context to instrument-specific trigger and bounded risk.

**ภาษาไทย:** จัดลำดับการตรวจตลาด กลุ่มอุตสาหกรรม หุ้น setup trigger stop เป้าหมาย และขนาดสถานะ

## Formula and defaults

`Sequence: market regime -> sector/benchmark relative strength -> stock trend/structure -> setup -> close-confirmed trigger -> stop -> target(s) -> quantity=floor(riskBudget/(entry-stop)). Every stage must include timestamp, input source, and pass/fail/unknown status.`

`default_parameters`: `{"sequence":["market","sector","stock","setup","trigger","stop","targets","size"]}`

## Inputs

- benchmark bars
- sector mapping
- stock OHLCV
- setup rules
- portfolio risk budget

## Testable interpretation

### Bullish

- all mandatory upstream gates pass and trigger is confirmed

### Bearish

- invalidation breached or market gate fails

### Neutral

- any required field is unknown

## Thai explanations

- Bullish: ผ่านทุกด่านที่กำหนดและมีราคาปิดยืนยัน trigger
- Bearish: ผิดเงื่อนไข invalidation หรือด่านตลาดไม่ผ่าน
- Neutral: มีข้อมูลสำคัญช่องใดไม่ทราบ

## Confirmations needed

- Show source/as-of for every gate.

## Common failure modes

- Top-down filters can overfit if thresholds are tuned on the test period.
- Benchmark mapping can change through time.

## Market regimes and timeframes

- Best regimes: trend, range
- Weekly context must use completed weeks; daily trigger uses completed daily bars.

## Parameters to test

- market gates and sector lookbacks selected on train/validation only

## Source scope

อ้างอิงแหล่งข้อมูลตามหัวข้อ Sources; ค่าตัดสินเชิงตัวเลขที่ระบุเป็น convention ของระบบและยังเป็นสมมติฐานจนกว่าจะผ่านการทดสอบ walk-forward

## Sources

- [What Do We Know About the Profitability of Technical Analysis?](https://doi.org/10.1111/j.1467-6419.2007.00519.x) — Journal of Economic Surveys; accessed 2026-10-01.
- [SET Index Ground Rules](https://media.set.or.th/set/Documents/2025/Feb/Index_Ground_Rule_EN.pdf) — The Stock Exchange of Thailand; accessed 2026-10-01.
