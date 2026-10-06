# Morning Star

**ชื่อภาษาไทย:** ดาวรุ่ง

**สถานะ:** Implemented

**นิยาม:** Boolean daily candle-shape rule returned by detectCandles() under its fixed OHLC ratios; reversal context is explicitly limited to the prior three closes.

**คำอธิบาย:** ใช้กฎรูปร่างแท่งจาก detectCandles() ตามสัดส่วน OHLC ที่คงที่; บริบทก่อนหน้าใช้ราคาปิดย้อนหลังสามแท่งเท่านั้น.

**วิธีวาด/คำนวณ:** สามแท่ง: แท่งแรกลง, แท่งกลางมี body ≤35% ของช่วง, แท่งสุดท้ายขึ้นและปิดเหนือกึ่งกลาง body แรก.

**การอ่านเชิงวิชาชีพ:** แท่งกลางแสดงการชะลอและแท่งสุดท้ายปิดคืนเหนือกึ่งกลางของแท่งแรก.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"middleBodyMaxRange":0.35,"finalCloseAboveFirstBodyMidpoint":true}`

**ความเป็นปรนัย:** semi; **ข้อมูล:** daily_equity_gaps; **repaint:** Stable once the last required daily bar closes; trend context uses only prior closes.

**ข้อผิดพลาดที่พบบ่อย:** ตัวตรวจไม่บังคับ gap ระหว่างสามแท่ง; อย่าอ้าง gap เป็นเงื่อนไขเมื่อไม่มีในข้อมูล.

**ข้อจำกัด:** นิยามดิจิทัลเป็นเกณฑ์ของระบบ รูปแบบสั้นมีสัญญาณรบกวนสูง และ daily bar ไม่เปิดเผยลำดับราคาในวัน.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Local gallery: `data/ta/catalog-gallery.json` (5 seeded examples).

**Sources:** `nison-2001`, `stockcharts-candlestick-dictionary`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
