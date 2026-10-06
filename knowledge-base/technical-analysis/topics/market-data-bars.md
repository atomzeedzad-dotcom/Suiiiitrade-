# Candles, OHLC, gaps, timeframes, and adjusted prices

**Thai name:** แท่งราคา OHLC ช่องว่างเวลา กรอบเวลา และราคาปรับปรุง

**Tier:** 1

## What it measures

Defines the price observations consumed by every rule and the distinction between traded prices and dividend-adjusted return series.

**ภาษาไทย:** อธิบายข้อมูลแท่งราคา ช่วงเวลาที่ตลาดไม่มีการซื้อขาย และการแยกราคาซื้อขายจริงออกจากราคาปรับปรุงผลตอบแทน

## Formula and defaults

`body = close - open; upper_shadow = high - max(open, close); lower_shadow = min(open, close) - low; gap_up = current_low > previous_high; gap_down = current_high < previous_low. Validate low <= min(open,close) <= max(open,close) <= high. Time aggregation uses open=first, high=max, low=min, close=last, volume=sum. Adjusted close is provider-adjusted close; never substitute it for executable OHLC.`

`default_parameters`: `{"timeframe":"1d","gapDefinition":"low[t] > high[t-1] or high[t] < low[t-1]","executionPrice":"raw OHLC","returnPrice":"adjClose when valid"}`

## Inputs

- date
- open
- high
- low
- close
- adjClose
- volume
- corporate actions

## Testable interpretation

### Bullish

- gap_up == true

### Bearish

- gap_down == true

### Neutral

- no gap or invalid/missing OHLC

## Thai explanations

- Bullish: ราคาต่ำสุดวันนี้สูงกว่าราคาสูงสุดวันก่อน
- Bearish: ราคาสูงสุดวันนี้ต่ำกว่าราคาต่ำสุดวันก่อน
- Neutral: ไม่มีช่องว่างหรือแท่งข้อมูลไม่ผ่านการตรวจสอบ

## Confirmations needed

- Confirm split/dividend event before interpreting discontinuities.
- Use raw OHLC for trade fills and adjusted close only for return comparisons.

## Common failure modes

- Mixing adjusted close with unadjusted open/high/low.
- Treating daily bars as if they reveal intraday path or event ordering.
- Ignoring exchange holidays when counting gaps.

## Market regimes and timeframes

- Best regimes: trend, range, high-vol
- A daily candle loses within-day sequencing; weekly bars must be aggregated from daily rows.

## Parameters to test

- timeframe: 1d, 1w
- price field: close versus adjClose for return-only analysis

## Source scope

อ้างอิงแหล่งข้อมูลตามหัวข้อ Sources; ค่าตัดสินเชิงตัวเลขที่ระบุเป็น convention ของระบบและยังเป็นสมมติฐานจนกว่าจะผ่านการทดสอบ walk-forward

## Sources

- [What is the adjusted close?](https://in.help.yahoo.com/kb/adjusted-close-sln28256.html) — Yahoo Help; accessed 2026-10-01.
- [Yahoo Terms of Service](https://legal.yahoo.com/us/en/yahoo/terms/otos/index.html) — Yahoo; accessed 2026-10-01.
