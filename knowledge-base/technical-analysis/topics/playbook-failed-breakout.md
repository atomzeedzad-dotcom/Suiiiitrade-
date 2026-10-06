# Setup playbook: failed breakout reversal

**Thai name:** แผนเทรด: เบรกเอาต์ล้มเหลวและกลับทิศ

**Tier:** 4

## What it measures

Identifies a boundary break that quickly closes back into its predeclared range.

**ภาษาไทย:** ทดสอบ breakout ที่กลับเข้ากรอบและปิดผ่านระดับ failure

## Formula and defaults

`Upside failure: prior close<=R, current high>R, current close<R; downside failure is inverse. Entry next open after reversal candle. Stop beyond failure extreme by 0.5*ATR14; target=range midpoint then opposite boundary; minimum R:R=1.5. Invalidate if close retakes breakout extreme.`

`default_parameters`: `{"breakoutLookback":20,"returnInsideBars":3,"atrPeriod":14}`

## Inputs

- OHLCV
- predeclared range R/S
- ATR14

## Testable interpretation

### Bullish

- downside_failure == true

### Bearish

- upside_failure == true

### Neutral

- no failed boundary break

## Thai explanations

- Bullish: ราคาหลุดแนวรับระหว่างวันแต่ปิดกลับเหนือแนวรับ
- Bearish: ราคาทะลุแนวต้านระหว่างวันแต่ปิดกลับใต้แนวต้าน
- Neutral: ไม่เกิดการเบรกที่ปิดกลับเข้ากรอบ

## Confirmations needed

- Range boundary must exist before the failure candle.

## Common failure modes

- Daily OHLC cannot order the intraday high/low path.
- A close back in range may precede another breakout.

## Market regimes and timeframes

- Best regimes: range
- Daily OHLC permits candidate marking but not exact intraday sequence.

## Parameters to test

- range lookback: 20,40
- stop buffer: .25,.5,1 ATR

## Source scope

อ้างอิงแหล่งข้อมูลตามหัวข้อ Sources; ค่าตัดสินเชิงตัวเลขที่ระบุเป็น convention ของระบบและยังเป็นสมมติฐานจนกว่าจะผ่านการทดสอบ walk-forward

## Sources

- [How to Read Stock Charts and Trading Patterns](https://www.schwab.com/learn/story/how-to-read-stock-charts-and-trading-patterns) — Charles Schwab; accessed 2026-10-01.
- [Trading Basics](https://www.investor.gov/sites/default/files/trading101basics.pdf) — U.S. SEC Investor.gov; accessed 2026-10-01.
