# Evening Doji Star

**ชื่อภาษาไทย:** ดาวโดจิค่ำ

**สถานะ:** Implemented

**นิยาม:** Boolean daily candle-shape rule returned by detectCandles() under its fixed OHLC ratios; reversal context is explicitly limited to the prior three closes.

**คำอธิบาย:** ใช้กฎรูปร่างแท่งจาก detectCandles() ตามสัดส่วน OHLC ที่คงที่; บริบทก่อนหน้าใช้ราคาปิดย้อนหลังสามแท่งเท่านั้น.

**วิธีวาด/คำนวณ:** ใช้โครงสร้าง evening star โดยเพิ่มเงื่อนไข body แท่งกลาง ≤10% ของช่วง.

**การอ่านเชิงวิชาชีพ:** แท่งกลาง body เล็กกว่า morning/evening star ทั่วไปตาม threshold ของระบบ.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"middleBodyMaxRange":0.1,"finalCloseBelowFirstBodyMidpoint":true}`

**ความเป็นปรนัย:** semi; **ข้อมูล:** daily_equity_gaps; **repaint:** Stable once the last required daily bar closes; trend context uses only prior closes.

**ข้อผิดพลาดที่พบบ่อย:** อย่าสรุปทิศทางจากแท่งกลางเพียงแท่งเดียว; ต้องครบสามแท่งตามนิยาม.

**ข้อจำกัด:** นิยามดิจิทัลเป็นเกณฑ์ของระบบ รูปแบบสั้นมีสัญญาณรบกวนสูง และ daily bar ไม่เปิดเผยลำดับราคาในวัน.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Local gallery: `data/ta/catalog-gallery.json` (5 seeded examples).

**Sources:** `nison-2001`, `stockcharts-candlestick-dictionary`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
