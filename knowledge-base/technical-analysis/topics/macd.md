# MACD line, signal, and histogram

**Thai name:** เส้น MACD เส้นสัญญาณ และฮิสโตแกรม

**Tier:** 1

## What it measures

Shows the spread between fast and slow exponential averages and its smoothed change.

**ภาษาไทย:** วัดส่วนต่างของ EMA ระยะสั้นและยาว พร้อมเส้นสัญญาณและฮิสโตแกรม

## Formula and defaults

`MACD=EMA12(close)-EMA26(close); signal=EMA9(MACD); histogram=MACD-signal. Use the same EMA seed convention as services/swingTrade.js.`

`default_parameters`: `{"fast":12,"slow":26,"signal":9}`

## Inputs

- close[]

## Testable interpretation

### Bullish

- MACD crosses above signal OR MACD > 0 and histogram rises

### Bearish

- MACD crosses below signal OR MACD < 0 and histogram falls

### Neutral

- no crossing or lines overlap within numeric tolerance

## Thai explanations

- Bullish: เส้น MACD ตัดขึ้นเหนือเส้นสัญญาณ หรืออยู่เหนือศูนย์พร้อมฮิสโตแกรมเพิ่มขึ้น
- Bearish: เส้น MACD ตัดลงใต้เส้นสัญญาณ หรืออยู่ใต้ศูนย์พร้อมฮิสโตแกรมลดลง
- Neutral: ยังไม่มีจุดตัดหรือเส้นอยู่ใกล้กัน

## Confirmations needed

- Confirm with price structure; zero-line/crossover signals lag.

## Common failure modes

- Whipsaws in ranges.
- MACD values are price-scale dependent across securities.

## Market regimes and timeframes

- Best regimes: trend
- Default 12/26/9 bars.

## Parameters to test

- fast/slow/signal: 8/21/5, 12/26/9, 19/39/9

## Source scope

อ้างอิงแหล่งข้อมูลตามหัวข้อ Sources; ค่าตัดสินเชิงตัวเลขที่ระบุเป็น convention ของระบบและยังเป็นสมมติฐานจนกว่าจะผ่านการทดสอบ walk-forward

## Sources

- [MACD](https://www.fidelity.com/learning-center/trading-investing/technical-analysis/technical-indicator-guide/macd) — Fidelity Learning Center; accessed 2026-10-01.
