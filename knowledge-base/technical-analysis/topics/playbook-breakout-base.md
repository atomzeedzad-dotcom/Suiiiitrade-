# Setup playbook: base breakout with volume

**Thai name:** แผนเทรด: เบรกเอาต์จากฐานพร้อมปริมาณ

**Tier:** 4

## What it measures

Tests close break from a prior range with a trailing-volume confirmation.

**ภาษาไทย:** ทดสอบการปิดทะลุฐานราคาด้วยปริมาณและเป้าหมายที่กำหนดล่วงหน้า

## Formula and defaults

`BaseHigh=max(high[t-20..t-1]); trigger if close[t]>BaseHigh AND volume[t]/SMA20(volume)[t]>=1.5. Entry=next open; stop=BaseHigh-ATR14; target=entry+2*(entry-stop); minimum planned R:R=1.5. Invalidate on close back below BaseHigh or stop, whichever comes first.`

`default_parameters`: `{"baseLookback":20,"volumeRatio":1.5,"atrPeriod":14,"minimumRewardRisk":1.5}`

## Inputs

- OHLCV
- ATR14
- SMA20(volume)

## Testable interpretation

### Bullish

- close > prior20High AND volume_ratio20 >= 1.5

### Bearish

- failed breakout closes below prior20High

### Neutral

- breakout lacks volume or no breakout

## Thai explanations

- Bullish: ปิดเหนือ High 20 วันก่อนหน้าและปริมาณอย่างน้อย 1.5 เท่า
- Bearish: เบรกเอาต์ล้มเหลวเมื่อปิดกลับต่ำกว่าขอบฐาน
- Neutral: ไม่มีการเบรกหรือปริมาณยืนยันไม่พอ

## Confirmations needed

- Use prior highs only; exclude current bar from base.

## Common failure modes

- Survivorship and volatility clustering.
- Volume ratio is not comparable across different trading venues.

## Market regimes and timeframes

- Best regimes: trend
- Entry at next bar open avoids same-close look-ahead.

## Parameters to test

- base length: 20,40,60
- volume ratio: 1.2,1.5,2

## Source scope

อ้างอิงแหล่งข้อมูลตามหัวข้อ Sources; ค่าตัดสินเชิงตัวเลขที่ระบุเป็น convention ของระบบและยังเป็นสมมติฐานจนกว่าจะผ่านการทดสอบ walk-forward

## Sources

- [John Murphy's Charting Made Easy eBook](https://chartschool.stockcharts.com/table-of-contents/overview/john-murphys-charting-made-easy-ebook) — StockCharts ChartSchool; accessed 2026-10-01.
- [Bollinger Band Squeeze](https://chartschool.stockcharts.com/table-of-contents/trading-strategies-and-models/trading-strategies/bollinger-band-squeeze) — StockCharts ChartSchool; accessed 2026-10-01.
