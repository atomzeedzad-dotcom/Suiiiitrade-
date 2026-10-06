# Regular and hidden divergence

**Thai name:** Divergence ปกติและแฝง

**Tier:** 3

## What it measures

Compares price swing direction with RSI, MACD, or OBV values at matched confirmed swing points.

**ภาษาไทย:** ตรวจความไม่สอดคล้องระหว่างจุดสวิงของราคาและ indicator ที่จับคู่ด้วยกติกาเดียวกัน

## Formula and defaults

`Confirm price/indicator pivots using k=3; pair each price pivot with nearest same-side indicator pivot within ±3 bars; require two pairs separated by >=5 bars. Regular bullish: price LL and indicator HL; regular bearish: price HH and indicator LH. Hidden bullish: price HL and indicator LL; hidden bearish: price LH and indicator HH. Signal timestamp is the later confirmation bar, never the pivot center.`

`default_parameters`: `{"pivotWidth":3,"maxPairDistance":5,"oscillator":["RSI14","MACD histogram","OBV"],"confirmAt":"later pivot confirmation"}`

## Inputs

- price pivots
- RSI14/MACD histogram/OBV
- pivot width
- match tolerance

## Testable interpretation

### Bullish

- regular_bullish OR hidden_bullish

### Bearish

- regular_bearish OR hidden_bearish

### Neutral

- no matched confirmed pair

## Thai explanations

- Bullish: ราคาทำ Low ต่ำลงแต่อินดิเคเตอร์ทำ Low สูงขึ้น หรือเกิด Hidden Bullish ตามนิยาม
- Bearish: ราคาทำ High สูงขึ้นแต่อินดิเคเตอร์ทำ High ต่ำลง หรือเกิด Hidden Bearish ตามนิยาม
- Neutral: ไม่มีคู่จุดสวิงที่ยืนยันและจับคู่ได้

## Confirmations needed

- Require price trigger or level break after confirmation.
- Test each indicator separately.

## Common failure modes

- Matching pivots with future information.
- Many possible pairs create multiple-testing risk.
- Divergence can persist while trend continues.

## Market regimes and timeframes

- Best regimes: range, trend
- Confirmation delay is at least pivot width bars.

## Parameters to test

- pivot width: 2,3,5
- match tolerance: 1,3,5 bars

## Source scope

อ้างอิงแหล่งข้อมูลตามหัวข้อ Sources; ค่าตัดสินเชิงตัวเลขที่ระบุเป็น convention ของระบบและยังเป็นสมมติฐานจนกว่าจะผ่านการทดสอบ walk-forward

## Sources

- [Relative Strength Index (RSI)](https://www.fidelity.com/learning-center/trading-investing/technical-analysis/technical-indicator-guide/RSI) — Fidelity Learning Center; accessed 2026-10-01.
- [Foundations of Technical Analysis: Computational Algorithms, Statistical Inference, and Empirical Implementation](https://doi.org/10.1111/0022-1082.00265) — The Journal of Finance; accessed 2026-10-01.
- [What Do We Know About the Profitability of Technical Analysis?](https://doi.org/10.1111/j.1467-6419.2007.00519.x) — Journal of Economic Surveys; accessed 2026-10-01.
