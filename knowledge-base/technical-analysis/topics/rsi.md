# Wilder RSI

**Thai name:** ดัชนี RSI แบบ Wilder

**Tier:** 1

## What it measures

Measures smoothed upward change relative to smoothed downward change.

**ภาษาไทย:** วัดแรงเปลี่ยนแปลงขึ้นเทียบกับแรงเปลี่ยนแปลงลงด้วยค่าเฉลี่ยแบบ Wilder

## Formula and defaults

`delta=close[t]-close[t-1]; gain=max(delta,0); loss=max(-delta,0). Seed average gains/losses over 14 deltas; thereafter Wilder average=(previous*13+current)/14. Check avgGain==0 AND avgLoss==0 first => RSI=50; else avgLoss==0 => 100; else avgGain==0 => 0; otherwise RSI=100-100/(1+avgGain/avgLoss). Warm-up returns null.`

`default_parameters`: `{"period":14,"oversold":30,"overbought":70,"flatAverageConvention":50}`

## Inputs

- close[]

## Testable interpretation

### Bullish

- RSI crosses upward through 30 OR RSI > 50 and rising

### Bearish

- RSI crosses downward through 70 OR RSI < 50 and falling

### Neutral

- otherwise

## Thai explanations

- Bullish: RSI ตัดขึ้นเหนือ 30 หรืออยู่เหนือ 50 และกำลังเพิ่มขึ้น
- Bearish: RSI ตัดลงต่ำกว่า 70 หรืออยู่ต่ำกว่า 50 และกำลังลดลง
- Neutral: ไม่เข้าเงื่อนไขฝั่งบวกหรือลบ

## Confirmations needed

- Use trend context; RSI can remain overbought/oversold in a strong trend.

## Common failure modes

- Treating 70/30 as automatic reversal points.
- Warm-up and flat-series conventions differ.

## Market regimes and timeframes

- Best regimes: range, trend
- Default period 14 bars.

## Parameters to test

- period: 7, 14, 21
- threshold pairs: 20/80, 30/70, 40/60

## Source scope

อ้างอิงแหล่งข้อมูลตามหัวข้อ Sources; ค่าตัดสินเชิงตัวเลขที่ระบุเป็น convention ของระบบและยังเป็นสมมติฐานจนกว่าจะผ่านการทดสอบ walk-forward

## Sources

- [Relative Strength Index (RSI)](https://www.fidelity.com/learning-center/trading-investing/technical-analysis/technical-indicator-guide/RSI) — Fidelity Learning Center; accessed 2026-10-01.
