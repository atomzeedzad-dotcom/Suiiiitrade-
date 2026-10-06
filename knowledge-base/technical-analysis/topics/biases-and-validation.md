# Backtest errors, biases, and rule redundancy

**Thai name:** อคติและข้อผิดพลาดในการทดสอบย้อนหลัง

**Tier:** 4

## What it measures

Defines controls for look-ahead, overfitting, survivorship, transaction costs, and correlated features.

**ภาษาไทย:** กำหนดวิธีควบคุม look-ahead, overfit, survivorship และการเลือกผลย้อนหลัง

## Formula and defaults

`Chronological split: first 60% train, next 20% validation, final 20% test exactly once. Signal at t may use inputs <=t; entry at t+1 open. Include both-side costs and no overlap. Label a rule edge-disappeared when validation/train expectancy >0 and final-test expectancy <=0 (report magnitudes, no binary claim beyond this definition).`

`default_parameters`: `{"chronologicalSplit":[0.6,0.2,0.2],"entry":"next bar open","overlapPerSymbol":false}`

## Inputs

- timestamped bars
- frozen rules
- cost model
- membership history if available

## Testable interpretation

### Bullish

- not applicable; this item is a research control

### Bearish

- any rule uses future data or parameters fitted on final test

### Neutral

- membership/coverage limitations are disclosed

## Thai explanations

- Bullish: ไม่มีสัญญาณซื้อขายจากหัวข้อนี้
- Bearish: ถือว่าผลใช้ไม่ได้เมื่อกฎเห็นข้อมูลอนาคตหรือปรับด้วยชุดทดสอบ
- Neutral: ระบุข้อจำกัดด้านสมาชิกดัชนีและช่วงข้อมูลให้ชัด

## Confirmations needed

- Run a no-look-ahead test and compare with buy-and-hold and seeded random entries.

## Common failure modes

- Survivorship bias from current constituents.
- Data snooping across many thresholds.
- Indicator multicollinearity.

## Market regimes and timeframes

- Best regimes: trend, range, high-vol
- All splits are ordered by date and stored before parameter tuning.

## Parameters to test

- fixed 60/20/20 split; alternate periods are sensitivity checks, never replacements after seeing test

## Source scope

อ้างอิงแหล่งข้อมูลตามหัวข้อ Sources; ค่าตัดสินเชิงตัวเลขที่ระบุเป็น convention ของระบบและยังเป็นสมมติฐานจนกว่าจะผ่านการทดสอบ walk-forward

## Sources

- [What Do We Know About the Profitability of Technical Analysis?](https://doi.org/10.1111/j.1467-6419.2007.00519.x) — Journal of Economic Surveys; accessed 2026-10-01.
- [Data-Snooping, Technical Trading Rule Performance, and the Bootstrap](https://doi.org/10.1111/0022-1082.00163) — The Journal of Finance; accessed 2026-10-01.
- [Simple Technical Trading Rules and the Stochastic Properties of Stock Returns](https://onlinelibrary.wiley.com/doi/10.1111/j.1540-6261.1992.tb04681.x) — The Journal of Finance; accessed 2026-10-01.
- [Foundations of Technical Analysis: Computational Algorithms, Statistical Inference, and Empirical Implementation](https://doi.org/10.1111/0022-1082.00265) — The Journal of Finance; accessed 2026-10-01.
