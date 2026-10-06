# R-multiples, risk budget, ATR sizing, correlation, and concentration

**Thai name:** R-multiple การกำหนดขนาดสถานะ สหสัมพันธ์ และความกระจุกตัว

**Tier:** 4

## What it measures

Converts a predeclared stop distance and capital risk budget to a maximum position size.

**ภาษาไทย:** คำนวณจำนวนหุ้นจากเงินทุนที่ยอมเสี่ยง ระยะ stop และข้อจำกัดการกระจุกตัว

## Formula and defaults

`R per share=entry-stop for long. Quantity=floor(account_equity*risk_fraction/(entry-stop)); risk_fraction values 0.5%-2% are sensitivity scenarios, not a guarantee or universal prescription. Net R=net PnL/initial per-share risk. Portfolio correlation is Pearson correlation of aligned daily returns over 60 bars; aggregate sector/country/currency exposure separately.`

`default_parameters`: `{"riskFractionScenarios":[0.005,0.01,0.02],"defaultRiskFraction":null}`

## Inputs

- account_equity
- entry
- stop
- risk_fraction
- returns matrix
- position exposures

## Testable interpretation

### Bullish

- not a direction signal; position is allowed only when stop < entry and quantity > 0

### Bearish

- risk invalid when stop >= entry or portfolio constraints breach

### Neutral

- required capital/exposure inputs unavailable

## Thai explanations

- Bullish: เป็นการคำนวณขนาดสถานะ ไม่ใช่สัญญาณซื้อ; ต้องมี Stop ต่ำกว่า Entry
- Bearish: หยุดคำนวณเมื่อ Stop ไม่ต่ำกว่า Entry หรือชนข้อจำกัดพอร์ต
- Neutral: ข้อมูลทุนหรือความเสี่ยงในพอร์ตยังไม่ครบ

## Confirmations needed

- Include fees, slippage, gap risk, lot size, and currency conversion where applicable.

## Common failure modes

- Stops can fill worse than the stop price or fail to execute.
- Correlation changes over time.
- Risk fractions are scenarios, not advice.

## Market regimes and timeframes

- Best regimes: trend, range, high-vol
- Position sizing uses executable raw prices; adjusted close is for return calculation only.

## Parameters to test

- risk_fraction: .5%,1%,2%
- stop: 1,1.5,2 ATR
- correlation lookback: 60,120 bars

## Source scope

อ้างอิงแหล่งข้อมูลตามหัวข้อ Sources; ค่าตัดสินเชิงตัวเลขที่ระบุเป็น convention ของระบบและยังเป็นสมมติฐานจนกว่าจะผ่านการทดสอบ walk-forward

## Sources

- [Trading Basics](https://www.investor.gov/sites/default/files/trading101basics.pdf) — U.S. SEC Investor.gov; accessed 2026-10-01.
- [What Do We Know About the Profitability of Technical Analysis?](https://doi.org/10.1111/j.1467-6419.2007.00519.x) — Journal of Economic Surveys; accessed 2026-10-01.
