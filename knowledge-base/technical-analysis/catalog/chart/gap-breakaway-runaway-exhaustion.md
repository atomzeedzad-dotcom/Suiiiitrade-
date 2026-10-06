# Gap type candidates

**ชื่อภาษาไทย:** ประเภท gap: breakaway/runaway/exhaustion

**สถานะ:** Implemented

**นิยาม:** A daily gap is a breakaway candidate when its far edge exceeds the prior 20-bar range, a runaway candidate when it follows the same-direction 20-bar close trend, and exhaustion candidate when that trend gap is filled within five bars.

**คำอธิบาย:** จัด gap รายวันเป็น breakaway เมื่อขอบไกลพ้นกรอบ 20 แท่งก่อนหน้า เป็น runaway เมื่อทิศ gap ตรงกับแนวโน้มราคาปิด 20 แท่ง และเป็น exhaustion candidate เมื่อ gap ตามแนวโน้มถูกเติมภายในห้าแท่ง.

**วิธีวาด/คำนวณ:** แยก gap ที่หลุดกรอบเดิมออกจาก gap ตามแนวโน้ม และตรวจการเติม gap ภายในหน้าต่างที่กำหนด.

**การอ่านเชิงวิชาชีพ:** ป้ายชนิดเป็นคำอธิบายตามตำแหน่งเทียบกับกรอบ/แนวโน้ม ไม่ใช่การประเมินความน่าจะเป็น.

**กฎจุดยึด:** Use only strict confirmed pivots and retain their actual confirmation bars.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Breakaway/runaway confirm on the gap bar; exhaustion confirms only on the filling close.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"atrPeriod":14,"minGapAtr":0.5,"trendBars":20,"rangeLookback":20,"exhaustionFillBars":5}`

**ความเป็นปรนัย:** objective; **ข้อมูล:** daily; **repaint:** Candidate geometry is built from confirmed pivots and can change before breakout confirmation.

**ข้อผิดพลาดที่พบบ่อย:** exhaustion ใช้ข้อมูลหลัง gap เพื่อยืนยันการเติม จึงห้ามลงวันที่สัญญาณย้อนกลับไปวัน gap.

**ข้อจำกัด:** เส้นแบ่งรูปแบบอาจไม่มีคำตอบเดียว; หลายชนิดต้องใช้ข้อมูล intraday หรือบริบทที่นิยามไม่ได้.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Local gallery: `data/ta/catalog-gallery.json` (5 seeded examples).

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
