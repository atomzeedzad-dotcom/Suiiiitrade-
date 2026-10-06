# Trend, swing points, trendlines, and channels

**Thai name:** แนวโน้ม จุดสวิง เส้นแนวโน้ม และกรอบราคา

**Tier:** 1

## What it measures

Describes directional structure using confirmed local extrema and fitted price boundaries.

**ภาษาไทย:** จำแนกโครงสร้างแนวโน้มจากจุดสูงและจุดต่ำที่ยืนยันแล้ว โดยไม่นับจุดสวิงก่อนมีแท่งยืนยัน

## Formula and defaults

`With pivot width k=3, pivot_high[i] iff high[i] is the unique maximum in [i-k,i+k]; pivot_low is analogously the unique minimum. A pivot is usable only at i+k (confirmation time). Uptrend = last two confirmed highs strictly rise AND last two confirmed lows strictly rise; downtrend = both strictly fall. Trendline is a line through two confirmed pivots; channel uses parallel line through opposite-side pivot.`

`default_parameters`: `{"pivotWidth":3,"uniqueness":true,"useAt":"pivot index + 3 bars"}`

## Inputs

- high[]
- low[]
- close[]
- pivot width k

## Testable interpretation

### Bullish

- HH2 > HH1 AND HL2 > HL1

### Bearish

- LH2 < LH1 AND LL2 < LL1

### Neutral

- mixed highs/lows or fewer than two confirmed pivots of each side

## Thai explanations

- Bullish: จุดสูงและจุดต่ำที่ยืนยันแล้วสองชุดล่าสุดสูงขึ้นทั้งคู่
- Bearish: จุดสูงและจุดต่ำที่ยืนยันแล้วสองชุดล่าสุดต่ำลงทั้งคู่
- Neutral: จุดสูงกับจุดต่ำให้ทิศไม่ตรงกันหรือมีข้อมูลไม่พอ

## Confirmations needed

- Wait k bars to confirm each pivot; do not backdate a signal to the pivot bar.

## Common failure modes

- Centered pivots leak future bars if timestamped at the center.
- Trendlines depend on pivot and tolerance choices.

## Market regimes and timeframes

- Best regimes: trend
- The k=3 default is bar-based; weekly and daily swings are distinct.

## Parameters to test

- pivot width: 2, 3, 5
- minimum pivot separation in ATR units

## Source scope

อ้างอิงแหล่งข้อมูลตามหัวข้อ Sources; ค่าตัดสินเชิงตัวเลขที่ระบุเป็น convention ของระบบและยังเป็นสมมติฐานจนกว่าจะผ่านการทดสอบ walk-forward

## Sources

- [How to Read Stock Charts and Trading Patterns](https://www.schwab.com/learn/story/how-to-read-stock-charts-and-trading-patterns) — Charles Schwab; accessed 2026-10-01.
- [Foundations of Technical Analysis: Computational Algorithms, Statistical Inference, and Empirical Implementation](https://doi.org/10.1111/0022-1082.00265) — The Journal of Finance; accessed 2026-10-01.
