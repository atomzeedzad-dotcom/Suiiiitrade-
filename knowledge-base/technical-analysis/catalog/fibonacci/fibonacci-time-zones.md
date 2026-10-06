# Fibonacci time zones

**ชื่อภาษาไทย:** เขตเวลา Fibonacci

**สถานะ:** Implemented

**นิยาม:** Use the interval between the last two alternating confirmed pivots; project future vertical indices from the second pivot by Fibonacci integer multiples of that interval.

**คำอธิบาย:** ใช้ช่วงแท่งระหว่าง pivot ที่ยืนยันแล้วสองจุดล่าสุด แล้วฉายแนวตั้งไปข้างหน้าจาก pivot ที่สองด้วยจำนวนเท่าของช่วงตามลำดับ Fibonacci.

**วิธีวาด/คำนวณ:** คำนวณระดับตามอัตราส่วนที่ประกาศจากสวิงที่ยืนยันแล้ว พร้อมแสดงจุดอ้างอิง.

**การอ่านเชิงวิชาชีพ:** ใช้แสดงการแบ่งสัดส่วนระยะทางระหว่างจุดสองจุด.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"pivotWidth":3,"intervalRatios":[1,2,3,5,8,13,21,34,55],"futureOnly":true}`

**ความเป็นปรนัย:** objective; **ข้อมูล:** daily; **repaint:** Past prefix outputs do not change; selected latest pivots and projected levels update when later pivots confirm.

**ข้อผิดพลาดที่พบบ่อย:** อย่าเลือกสวิงหลังเห็นผลราคา และอย่าอ้างว่าระดับเป็นแรงพยากรณ์.

**ข้อจำกัด:** การเลือก swing และชุด ratio เป็น convention; ผลไม่เป็นความน่าจะเป็นที่สอบเทียบแล้ว.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Local gallery: `data/ta/catalog-gallery.json` (5 seeded examples).

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
