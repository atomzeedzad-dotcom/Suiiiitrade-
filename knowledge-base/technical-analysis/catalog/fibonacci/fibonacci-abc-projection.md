# ABC projection

**ชื่อภาษาไทย:** การฉายระดับจาก ABC

**สถานะ:** Implemented

**นิยาม:** Use the last three alternating confirmed pivots A-B-C; require the BC retracement to be 0.382–0.886 of AB, then project C + sign(B−A)×|AB|×{0.618,1.0,1.272,1.618}.

**คำอธิบาย:** เลือก pivot ที่ยืนยันแล้วสามจุด A-B-C; กำหนดช่วง BC ย้อนกลับ 0.382–0.886 ของ AB แล้วฉายจาก C ตามทิศ AB ด้วยอัตราส่วน {0.618,1.0,1.272,1.618}.

**วิธีวาด/คำนวณ:** คำนวณระดับตามอัตราส่วนที่ประกาศจากสวิงที่ยืนยันแล้ว พร้อมแสดงจุดอ้างอิง.

**การอ่านเชิงวิชาชีพ:** ใช้แสดงการแบ่งสัดส่วนระยะทางระหว่างจุดสองจุด.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"pivotWidth":3,"minRetracement":0.382,"maxRetracement":0.886,"projectionRatios":[0.618,1,1.272,1.618]}`

**ความเป็นปรนัย:** objective; **ข้อมูล:** daily; **repaint:** Past prefix outputs do not change; selected latest pivots and projected levels update when later pivots confirm.

**ข้อผิดพลาดที่พบบ่อย:** อย่าเลือกสวิงหลังเห็นผลราคา และอย่าอ้างว่าระดับเป็นแรงพยากรณ์.

**ข้อจำกัด:** การเลือก swing และชุด ratio เป็น convention; ผลไม่เป็นความน่าจะเป็นที่สอบเทียบแล้ว.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Local gallery: `data/ta/catalog-gallery.json` (5 seeded examples).

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
