# Dragonfly Doji

**ชื่อภาษาไทย:** โดจิแมลงปอ

**สถานะ:** Implemented

**นิยาม:** Boolean daily candle-shape rule returned by detectCandles() under its fixed OHLC ratios; reversal context is explicitly limited to the prior three closes.

**คำอธิบาย:** ใช้กฎรูปร่างแท่งจาก detectCandles() ตามสัดส่วน OHLC ที่คงที่; บริบทก่อนหน้าใช้ราคาปิดย้อนหลังสามแท่งเท่านั้น.

**วิธีวาด/คำนวณ:** ใช้เกณฑ์ doji พร้อม lower shadow ≥60% ของช่วง และ upper shadow ≤10%.

**การอ่านเชิงวิชาชีพ:** ราคาปิดกลับมาใกล้จุดเปิดหลังมีช่วงต่ำลงระหว่างวัน.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"dojiBodyMax":0.1,"lowerShadowMinRange":0.6,"upperShadowMaxRange":0.1}`

**ความเป็นปรนัย:** semi; **ข้อมูล:** daily; **repaint:** Stable once the last required daily bar closes; trend context uses only prior closes.

**ข้อผิดพลาดที่พบบ่อย:** ชื่อรูปแบบไม่บอกแรงซื้อที่แท้จริง; ต้องดูตำแหน่งในแนวโน้มและระดับเดิม.

**ข้อจำกัด:** นิยามดิจิทัลเป็นเกณฑ์ของระบบ รูปแบบสั้นมีสัญญาณรบกวนสูง และ daily bar ไม่เปิดเผยลำดับราคาในวัน.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Local gallery: `data/ta/catalog-gallery.json` (5 seeded examples).

**Sources:** `nison-2001`, `stockcharts-candlestick-dictionary`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
