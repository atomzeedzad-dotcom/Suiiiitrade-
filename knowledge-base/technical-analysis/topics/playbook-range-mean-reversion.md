# Setup playbook: range mean reversion

**Thai name:** แผนเทรด: กลับเข้าสู่ค่าเฉลี่ยในกรอบ

**Tier:** 4

## What it measures

Tests long and short re-entry from an outer volatility band in a low-trend-strength regime.

**ภาษาไทย:** ทดสอบการกลับเข้าจากขอบ Bollinger ในช่วง ADX ต่ำ

## Formula and defaults

`Regime ADX14<20. Long: prior close<prior lowerBB(20,2) AND close crosses above lower band; entry=next open, stop=signal low-1*ATR14, target=BB middle. Short: prior close>prior upper band AND close crosses below upper band; entry=next open, stop=signal high+1*ATR14, target=BB middle. Reject if target is not in profitable direction or reward/risk<1.5. Invalidate at stop. If daily bar hits stop and target together, assume stop first.`

`default_parameters`: `{"bollinger":[20,2],"adxMaximum":20,"atrPeriod":14,"minimumRewardRisk":1.5,"entry":"next bar open"}`

## Inputs

- OHLCV
- BB20,2
- ADX14
- ATR14

## Testable interpretation

### Bullish

- ADX14 < 20 AND prior close < prior lowerBB AND current close >= current lowerBB

### Bearish

- ADX14 < 20 AND prior close > prior upperBB AND current close <= current upperBB

### Neutral

- ADX14 >= 20 OR no complete re-entry OR missing band data

## Thai explanations

- Bullish: ADX ต่ำกว่า 20 และราคาปิดกลับขึ้นเหนือแถบล่าง
- Bearish: ADX ต่ำกว่า 20 และราคาปิดกลับลงใต้แถบบน
- Neutral: ตลาดมีแนวโน้มแรงหรือยังไม่กลับเข้าแถบ

## Confirmations needed

- Cost is the user-prompt study assumption of 0.25% per SET side, not an official SET fee schedule.
- Reject any entry whose planned reward/risk after costs is below 1.5.

## Common failure modes

- Band walks during a strong trend.
- The ADX regime threshold is heuristic.

## Market regimes and timeframes

- Best regimes: range
- Daily close; next-bar open for backtest entry.

## Parameters to test

- ADX cutoff: 15,20,25
- band width: 1.5,2,2.5

## Source scope

อ้างอิงแหล่งข้อมูลตามหัวข้อ Sources; ค่าตัดสินเชิงตัวเลขที่ระบุเป็น convention ของระบบและยังเป็นสมมติฐานจนกว่าจะผ่านการทดสอบ walk-forward

## Sources

- [Bollinger Band Squeeze](https://chartschool.stockcharts.com/table-of-contents/trading-strategies-and-models/trading-strategies/bollinger-band-squeeze) — StockCharts ChartSchool; accessed 2026-10-01.
- [Directional Movement Index (DMI)](https://www.fidelity.com/learning-center/trading-investing/technical-analysis/technical-indicator-guide/DMI) — Fidelity Learning Center; accessed 2026-10-01.
