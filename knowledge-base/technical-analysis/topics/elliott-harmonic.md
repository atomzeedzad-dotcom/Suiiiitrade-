# Elliott Wave and harmonic patterns

**Thai name:** Elliott Wave และ Harmonic Patterns

**Tier:** 3

## What it measures

Documents discretionary wave and ratio-pattern frameworks while preventing them from being treated as validated automatic signals.

**ภาษาไทย:** สรุปกรอบคลื่นและอัตราส่วน harmonic ซึ่งมีความกำกวมสูงและไม่เหมาะกับ auto-trade

## Formula and defaults

`No single objective label is imposed. Any experimental harmonic candidate must specify pivot width, ratio bands, pattern identity, invalidation, and confirmation time before testing. Elliott counts must record alternate counts and cannot be silently chosen by later price outcome.`

`default_parameters`: `{"autoTrade":false,"status":"low-objectivity"}`

## Inputs

- confirmed pivots
- predeclared ratio bands
- invalidation level

## Testable interpretation

### Bullish

- manual or research candidate only; no automatic bullish signal

### Bearish

- manual or research candidate only; no automatic bearish signal

### Neutral

- default state: low-objectivity / not auto-tradable

## Thai explanations

- Bullish: แสดงเป็นสมมติฐานเพื่อการเรียนรู้เท่านั้น ไม่สร้างสัญญาณซื้ออัตโนมัติ
- Bearish: แสดงเป็นสมมติฐานเพื่อการเรียนรู้เท่านั้น ไม่สร้างสัญญาณขายอัตโนมัติ
- Neutral: สถานะเริ่มต้นคือความเป็นปรนัยต่ำและห้ามใช้เทรดอัตโนมัติ

## Confirmations needed

- Independent analyst review and fully timestamped labels before any empirical study.

## Common failure modes

- Retrospective relabeling, alternate counts, and flexible ratios create high researcher degrees of freedom.

## Market regimes and timeframes

- Best regimes: trend, range
- Not automatically tested by this daily OHLCV engine.

## Parameters to test

- none until objective labels and a frozen rulebook exist

## Source scope

อ้างอิงแหล่งข้อมูลตามหัวข้อ Sources; ค่าตัดสินเชิงตัวเลขที่ระบุเป็น convention ของระบบและยังเป็นสมมติฐานจนกว่าจะผ่านการทดสอบ walk-forward

## Sources

- [What Do We Know About the Profitability of Technical Analysis?](https://doi.org/10.1111/j.1467-6419.2007.00519.x) — Journal of Economic Surveys; accessed 2026-10-01.
- [Foundations of Technical Analysis: Computational Algorithms, Statistical Inference, and Empirical Implementation](https://doi.org/10.1111/0022-1082.00265) — The Journal of Finance; accessed 2026-10-01.
