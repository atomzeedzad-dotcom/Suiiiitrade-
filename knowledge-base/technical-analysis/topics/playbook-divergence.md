# Setup playbook: divergence reversal

**Thai name:** แผนเทรด: กลับตัวจาก Divergence

**Tier:** 4

## What it measures

Combines confirmed regular divergence with a separate price trigger, bounded stop, and measured target.

**ภาษาไทย:** ทดสอบการกลับทิศเมื่อจุดสวิงราคาและโมเมนตัมเคลื่อนไหวสวนกัน

## Formula and defaults

`Use regular bullish/bearish divergence matching algorithm from Tier 3; trigger only on close through the intervening swing level. Stop beyond latest price pivot by 0.5*ATR14; target=next predefined support/resistance or 2R; minimum planned R:R=1.5. Invalidate at stop or if trigger is not reached within 10 bars.`

`default_parameters`: `{"pivotWidth":3,"atrStop":1.5,"targetR":2}`

## Inputs

- confirmed price/indicator pivots
- intervening swing level
- ATR14
- predefined levels

## Testable interpretation

### Bullish

- regular_bullish_divergence AND close > intervening swing high

### Bearish

- regular_bearish_divergence AND close < intervening swing low

### Neutral

- divergence without price trigger

## Thai explanations

- Bullish: เกิด Regular Bullish Divergence และราคาปิดทะลุ swing high ระหว่างกลาง
- Bearish: เกิด Regular Bearish Divergence และราคาปิดหลุด swing low ระหว่างกลาง
- Neutral: มี divergence แต่ราคายังไม่ผ่าน trigger

## Confirmations needed

- Signal timestamp equals the later pivot/trigger confirmation, never the earlier pivot.

## Common failure modes

- Divergence is common in continuing trends.
- Pivot matching may create duplicate candidates.

## Market regimes and timeframes

- Best regimes: range
- Daily data only; wait for confirmed pivots and later close.

## Parameters to test

- pivot width: 2,3,5
- trigger expiry: 5,10,15 bars

## Source scope

อ้างอิงแหล่งข้อมูลตามหัวข้อ Sources; ค่าตัดสินเชิงตัวเลขที่ระบุเป็น convention ของระบบและยังเป็นสมมติฐานจนกว่าจะผ่านการทดสอบ walk-forward

## Sources

- [Relative Strength Index (RSI)](https://www.fidelity.com/learning-center/trading-investing/technical-analysis/technical-indicator-guide/RSI) — Fidelity Learning Center; accessed 2026-10-01.
- [Foundations of Technical Analysis: Computational Algorithms, Statistical Inference, and Empirical Implementation](https://doi.org/10.1111/0022-1082.00265) — The Journal of Finance; accessed 2026-10-01.
- [What Do We Know About the Profitability of Technical Analysis?](https://doi.org/10.1111/j.1467-6419.2007.00519.x) — Journal of Economic Surveys; accessed 2026-10-01.
