# Volatility and market regime filters

**Thai name:** ตัวกรองความผันผวนและภาวะตลาด

**Tier:** 3

## What it measures

Classifies volatility and trend context from trailing ATR, realized returns, ADX, 200-day slope, and constituent breadth.

**ภาษาไทย:** จัดกลุ่มช่วงตลาดจาก ADX ความผันผวนย้อนหลัง และความชันค่าเฉลี่ยระยะยาว

## Formula and defaults

`ATR percentile[t]=rank(ATR14[t] within trailing 252 valid ATR values)/count. Realized volatility20=sqrt(252)*populationStdDev(log returns over 20 bars). Trend regime: ADX14>=25; range: ADX14<20; middle band unknown. Bull/bear: SMA200 slope over 20 bars positive/negative. Breadth=advancing eligible symbols / symbols with valid bars on date.`

`default_parameters`: `{"atrPercentileLookback":120,"realizedVolPeriod":20,"trendAdx":25,"trendSma":200}`

## Inputs

- OHLCV
- universe membership by date
- ADX14
- SMA200

## Testable interpretation

### Bullish

- ADX>=25 AND SMA200 slope20>0 AND breadth>0.5

### Bearish

- ADX>=25 AND SMA200 slope20<0 AND breadth<0.5

### Neutral

- otherwise or insufficient breadth coverage

## Thai explanations

- Bullish: ตลาดมีแนวโน้ม ADX สูง เส้น SMA200 ชันขึ้น และหุ้นที่มีข้อมูลส่วนใหญ่ขึ้น
- Bearish: ตลาดมีแนวโน้ม ADX สูง เส้น SMA200 ชันลง และหุ้นที่มีข้อมูลส่วนใหญ่ลง
- Neutral: สัญญาณไม่ครบหรือค่าตลาดอยู่ช่วงก้ำกึ่ง

## Confirmations needed

- Declare threshold and membership date; unknown regime is not forced into a class.

## Common failure modes

- Current constituent universe creates survivorship bias.
- Implied volatility is unavailable from this daily OHLCV dataset.
- ADX levels are heuristics.

## Market regimes and timeframes

- Best regimes: trend, range, high-vol
- Daily only; implied volatility is marked unavailable unless licensed options data is supplied.

## Parameters to test

- ADX: 20,25,30
- ATR percentile cut: 50%,75%,90%
- SMA slope span: 20,40

## Source scope

อ้างอิงแหล่งข้อมูลตามหัวข้อ Sources; ค่าตัดสินเชิงตัวเลขที่ระบุเป็น convention ของระบบและยังเป็นสมมติฐานจนกว่าจะผ่านการทดสอบ walk-forward

## Sources

- [Directional Movement Index (DMI)](https://www.fidelity.com/learning-center/trading-investing/technical-analysis/technical-indicator-guide/DMI) — Fidelity Learning Center; accessed 2026-10-01.
- [What Do We Know About the Profitability of Technical Analysis?](https://doi.org/10.1111/j.1467-6419.2007.00519.x) — Journal of Economic Surveys; accessed 2026-10-01.
