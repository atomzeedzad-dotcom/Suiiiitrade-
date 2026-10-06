# Spinning Top

**ชื่อภาษาไทย:** ยอดหมุน

**สถานะ:** Implemented

**นิยาม:** Boolean daily candle-shape rule returned by detectCandles() under its fixed OHLC ratios; reversal context is explicitly limited to the prior three closes.

**คำอธิบาย:** ใช้กฎรูปร่างแท่งจาก detectCandles() ตามสัดส่วน OHLC ที่คงที่; บริบทก่อนหน้าใช้ราคาปิดย้อนหลังสามแท่งเท่านั้น.

**วิธีวาด/คำนวณ:** กำหนด body ≤30% ของช่วง และ upper/lower shadow แต่ละด้าน ≥20%.

**การอ่านเชิงวิชาชีพ:** body เล็กกับไส้สองด้านสื่อว่าช่วงแกว่งกว้างเมื่อเทียบกับความต่างระหว่างเปิดและปิด.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"bodyMaxRange":0.3,"eachShadowMinRange":0.2}`

**ความเป็นปรนัย:** semi; **ข้อมูล:** daily; **repaint:** Stable once the last required daily bar closes; trend context uses only prior closes.

**ข้อผิดพลาดที่พบบ่อย:** อย่าเรียกความไม่แน่ใจจาก body เล็กโดยไม่เปรียบเทียบ volatility รอบข้าง.

**ข้อจำกัด:** นิยามดิจิทัลเป็นเกณฑ์ของระบบ รูปแบบสั้นมีสัญญาณรบกวนสูง และ daily bar ไม่เปิดเผยลำดับราคาในวัน.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Local gallery: `data/ta/catalog-gallery.json` (5 seeded examples).

**Sources:** `nison-2001`, `stockcharts-candlestick-dictionary`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
