# Setup playbook: squeeze breakout

**Thai name:** แผนเทรด: เบรกเอาต์หลัง Squeeze

**Tier:** 4

## What it measures

Tests directional price breakout after volatility contraction without assuming squeeze predicts direction.

**ภาษาไทย:** ทดสอบการ breakout หลัง BandWidth อยู่ใน quantile ต่ำ

## Formula and defaults

`Squeeze=BandWidth20,2 at/below its trailing 20th percentile over 120 bars; trigger=close above prior20High or below prior20Low; entry next open; stop opposite channel boundary ±0.5*ATR14; target=2R; minimum R:R=1.5.`

`default_parameters`: `{"squeezeLookback":120,"squeezeQuantile":0.2,"volumeRatio":1.5}`

## Inputs

- OHLCV
- Bollinger BandWidth
- Donchian20
- ATR14

## Testable interpretation

### Bullish

- squeeze was on at t-1 AND close > prior20High

### Bearish

- squeeze was on at t-1 AND close < prior20Low

### Neutral

- squeeze without boundary break

## Thai explanations

- Bullish: เกิด Squeeze ก่อนหน้าและราคาปิดทะลุกรอบบนก่อนหน้า
- Bearish: เกิด Squeeze ก่อนหน้าและราคาปิดหลุดกรอบล่างก่อนหน้า
- Neutral: เกิด Squeeze แต่ยังไม่มีทิศทางเบรก

## Confirmations needed

- Breakout direction comes from price, not the squeeze condition.

## Common failure modes

- Lookback percentile changes with sample length.
- False breakouts and transaction costs.

## Market regimes and timeframes

- Best regimes: trend, high-vol
- Daily, fully completed bars only.

## Parameters to test

- squeeze percentile: 10%,20%,30%
- channel: 20,40 bars

## Source scope

อ้างอิงแหล่งข้อมูลตามหัวข้อ Sources; ค่าตัดสินเชิงตัวเลขที่ระบุเป็น convention ของระบบและยังเป็นสมมติฐานจนกว่าจะผ่านการทดสอบ walk-forward

## Sources

- [Bollinger Band Squeeze](https://chartschool.stockcharts.com/table-of-contents/trading-strategies-and-models/trading-strategies/bollinger-band-squeeze) — StockCharts ChartSchool; accessed 2026-10-01.
- [What Do We Know About the Profitability of Technical Analysis?](https://doi.org/10.1111/j.1467-6419.2007.00519.x) — Journal of Economic Surveys; accessed 2026-10-01.
