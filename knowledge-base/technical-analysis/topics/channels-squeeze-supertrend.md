# Keltner, Donchian, squeeze, and Supertrend

**Thai name:** Keltner, Donchian, Squeeze และ Supertrend

**Tier:** 2

## What it measures

Describes range boundaries, ATR envelopes, volatility contraction/expansion, and a trailing trend state.

**ภาษาไทย:** คำนวณกรอบราคา ช่อง ATR การหดตัวของ BandWidth และทิศ Supertrend

## Formula and defaults

`Keltner default: EMA20(close) ± 2*ATR10. Donchian20: rolling highest high and lowest low over 20 bars. BandWidth%=100*(BBupper-BBlower)/BBmiddle; squeeze if BandWidth is at/below its trailing 20th percentile over 120 prior values; %B=(C-BBlower)/(BBupper-BBlower). Supertrend default ATR10*3 around (H+L)/2 with prior final-band carry and close-based direction flips.`

`default_parameters`: `{"keltner":[20,10,2],"donchianPeriod":20,"squeezeLookback":120,"squeezeQuantile":0.2,"percentileMethod":"nearest-rank ceil(q*n)","supertrend":[10,3]}`

## Inputs

- high[]
- low[]
- close[]
- volume[]

## Testable interpretation

### Bullish

- close > prior Donchian upper OR close crosses above Supertrend line after squeeze

### Bearish

- close < prior Donchian lower OR close crosses below Supertrend line after squeeze

### Neutral

- squeeze is on without breakout direction

## Thai explanations

- Bullish: ราคาปิดทะลุกรอบก่อนหน้าหรือกลับขึ้นเหนือเส้น Supertrend
- Bearish: ราคาปิดหลุดกรอบก่อนหน้าหรือกลับลงใต้เส้น Supertrend
- Neutral: ความผันผวนหดตัวแต่ยังไม่มีทิศเบรกเอาต์

## Confirmations needed

- Require a close beyond the prior channel boundary; volume is optional secondary evidence.

## Common failure modes

- Current-bar channel includes the breakout high and leaks it; use prior channel for signals.
- Squeeze does not predict direction.

## Market regimes and timeframes

- Best regimes: trend, high-vol
- Use completed bars only; intraday Supertrend parameters are separate.

## Parameters to test

- Keltner: EMA20/ATR10/2, EMA20/ATR20/1.5
- Donchian: 20, 55
- squeeze percentile: 10%, 20%, 30%

## Source scope

อ้างอิงแหล่งข้อมูลตามหัวข้อ Sources; ค่าตัดสินเชิงตัวเลขที่ระบุเป็น convention ของระบบและยังเป็นสมมติฐานจนกว่าจะผ่านการทดสอบ walk-forward

## Sources

- [Technical Overlays](https://chartschool.stockcharts.com/table-of-contents/technical-indicators-and-overlays/technical-overlays) — StockCharts ChartSchool; accessed 2026-10-01.
- [Bollinger Band Squeeze](https://chartschool.stockcharts.com/table-of-contents/trading-strategies-and-models/trading-strategies/bollinger-band-squeeze) — StockCharts ChartSchool; accessed 2026-10-01.
- [Technical Indicators & Overlays](https://chartschool.stockcharts.com/table-of-contents/technical-indicators-and-overlays) — StockCharts ChartSchool; accessed 2026-10-01.
