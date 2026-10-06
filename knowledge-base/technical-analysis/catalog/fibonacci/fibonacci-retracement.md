# Fibonacci retracement

**ชื่อภาษาไทย:** Fibonacci retracement

**สถานะ:** Implemented

**นิยาม:** A ratio-based price or time projection with an explicit confirmed swing-selection rule.

**คำอธิบาย:** การฉายระดับราคา/เวลาแบบอัตราส่วน โดยกำหนดกฎเลือกสวิงที่ยืนยันแล้ว.

**วิธีวาด/คำนวณ:** คำนวณระดับตามอัตราส่วนที่ประกาศจากสวิงที่ยืนยันแล้ว พร้อมแสดงจุดอ้างอิง.

**การอ่านเชิงวิชาชีพ:** ใช้แสดงการแบ่งสัดส่วนระยะทางระหว่างจุดสองจุด.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"function":"fibonacciFromConfirmedSwings","pivotWidth":3,"ratios":[0.236,0.382,0.5,0.618,0.786]}`

**ความเป็นปรนัย:** semi; **ข้อมูล:** daily; **repaint:** Confirmed swing anchors remain timestamped; most recent anchor may change when a later swing confirms.

**ข้อผิดพลาดที่พบบ่อย:** อย่าเลือกสวิงหลังเห็นผลราคา และอย่าอ้างว่าระดับเป็นแรงพยากรณ์.

**ข้อจำกัด:** การเลือก swing และชุด ratio เป็น convention; ผลไม่เป็นความน่าจะเป็นที่สอบเทียบแล้ว.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Local gallery: `data/ta/catalog-gallery.json` (5 seeded examples).

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
