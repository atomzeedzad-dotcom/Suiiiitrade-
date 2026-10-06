# True range and Average True Range

**Thai name:** ช่วงราคาแท้จริงและ ATR

**Tier:** 1

## What it measures

Measures price range volatility including previous-close gaps, without indicating direction.

**ภาษาไทย:** วัดขนาดช่วงแกว่งที่รวม gap โดยไม่บอกทิศทางราคา

## Formula and defaults

`TR[t]=max(high-low, abs(high-prevClose), abs(low-prevClose)); ATR14 first seed = mean of 14 valid TR values after a prior close; Wilder update=(previousATR*13+TR[t])/14. ATR%=ATR/close*100.`

`default_parameters`: `{"period":14,"method":"Wilder smoothing"}`

## Inputs

- high[]
- low[]
- close[]

## Testable interpretation

### Bullish

- ATR% falls while close rises: lower realized range, not directional confirmation

### Bearish

- ATR% rises while close falls: higher realized range, not directional confirmation

### Neutral

- ATR alone has no directional sign

## Thai explanations

- Bullish: ATR ไม่ได้บอกทิศทาง; ใช้ประกอบความผันผวนเมื่อราคาขึ้น
- Bearish: ATR ไม่ได้บอกทิศทาง; ใช้ประกอบความผันผวนเมื่อราคาลง
- Neutral: อ่าน ATR เป็นความผันผวนเท่านั้น

## Confirmations needed

- Pair with a separate directional rule.

## Common failure modes

- Comparing raw ATR across stocks with very different price scales.
- Adjusted and raw close fields may disagree around distributions.

## Market regimes and timeframes

- Best regimes: trend, range, high-vol
- Default 14 bars.

## Parameters to test

- period: 7, 14, 21
- ATR% versus raw ATR

## Source scope

อ้างอิงแหล่งข้อมูลตามหัวข้อ Sources; ค่าตัดสินเชิงตัวเลขที่ระบุเป็น convention ของระบบและยังเป็นสมมติฐานจนกว่าจะผ่านการทดสอบ walk-forward

## Sources

- [Average True Range (ATR)](https://www.fidelity.com/learning-center/trading-investing/technical-analysis/technical-indicator-guide/atr) — Fidelity Learning Center; accessed 2026-10-01.
