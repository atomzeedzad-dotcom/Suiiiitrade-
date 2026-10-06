# Thai market mechanics and data caveats

**Thai name:** ข้อควรรู้เรื่องกลไกตลาดไทยและข้อมูล

**Tier:** 4

## What it measures

Records SET session timing, price bands, tick sizes, index membership rules, foreign investor statistics, and .BK symbol conventions.

**ภาษาไทย:** บันทึกข้อกำหนดตลาดไทยเรื่องรอบซื้อขาย กรอบราคา tick สมาชิกดัชนี และสถิติ flow

## Formula and defaults

`SET common-stock static ceiling/floor is generally up to ±30% of prior close, with exceptions; dynamic price band for covered securities >=THB1 is 10% of reference price intraday. Tick size by price (THB): <2:.01; 2–<5:.02; 5–<10:.05; 10–<25:.10; 25–<100:.25; 100–<200:.50; 200–<400:1; >=400:2. ETFs generally use .01 tick. SET50 eligibility and weights follow current index ground rules; foreign investor net trading-value is classified flow, not beneficial ownership or causality.`

`default_parameters`: `{"setTransactionCostPerSideStudyAssumption":0.0025,"indexMemberAsOf":"H1 2026 official PDF"}`

## Inputs

- SET symbol ending .BK on Yahoo
- exchange session calendar
- daily OHLCV
- SET index factsheets

## Testable interpretation

### Bullish

- not a direction signal; verify market-specific limit/tick/session before interpreting gaps

### Bearish

- not a direction signal; flag prices possibly constrained by daily bands

### Neutral

- foreign flow is contextual only; no automatic direction claim

## Thai explanations

- Bullish: ไม่ใช่สัญญาณทิศทาง ต้องตรวจ tick, session และ ceiling/floor ก่อนอ่าน Gap
- Bearish: ไม่ใช่สัญญาณทิศทาง ต้องระบุเมื่อราคาอาจชนกรอบรายวัน
- Neutral: ข้อมูล foreign net trading value ใช้เป็นบริบท ไม่ใช่หลักฐานเจตนาหรือทิศทางราคา

## Confirmations needed

- Use official SET schedule and price-band pages; record index constituent period.
- Label foreign values as exchange-classified trading statistics.

## Common failure modes

- Calling the dynamic band the daily ceiling/floor.
- Using H1 2026 constituents as current H2 list.
- Treating foreign net flow as ultimate beneficial ownership.

## Market regimes and timeframes

- Best regimes: trend, range, high-vol
- SET sessions include morning and afternoon sessions with auctions; daily Yahoo bars hide lunch/inter-session detail.

## Parameters to test

- Prompt-specified study assumption: 0.25% per side; not an official SET fee quote
- tick rounding and daily limit-aware fills

## Source scope

อ้างอิงแหล่งข้อมูลตามหัวข้อ Sources; ค่าตัดสินเชิงตัวเลขที่ระบุเป็น convention ของระบบและยังเป็นสมมติฐานจนกว่าจะผ่านการทดสอบ walk-forward

## Sources

- [Price Bands & Tick sizes](https://www.set.or.th/en/market/information/trading-procedure/price-bands-and-tick-sizes) — The Stock Exchange of Thailand; accessed 2026-10-01.
- [Trading Hours](https://www.set.or.th/en/market/information/trading-procedure/trading-hours) — The Stock Exchange of Thailand; accessed 2026-10-01.
- [SET Index Ground Rules](https://media.set.or.th/set/Documents/2025/Feb/Index_Ground_Rule_EN.pdf) — The Stock Exchange of Thailand; accessed 2026-10-01.
- [SET50 / SET50FF Index Constituents, H1 2026](https://media.set.or.th/set/Documents/2025/Dec/SET50_100_H1_2026.pdf) — The Stock Exchange of Thailand; accessed 2026-10-01.
- [Investor Type Statistics](https://www.set.or.th/en/market/statistics/investor-type) — The Stock Exchange of Thailand; accessed 2026-10-01.
