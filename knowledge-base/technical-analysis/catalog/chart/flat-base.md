# Flat base

**ชื่อภาษาไทย:** ฐานแบน

**สถานะ:** Documented only

**นิยาม:** A prior 40-bar close rises at least 20%; the next 20–40 bars stay in a high-low range no wider than 15% of its midpoint; confirm at a close 0.1 ATR above the base high.

**คำอธิบาย:** ราคาปิด 40 แท่งก่อนหน้าปรับขึ้นอย่างน้อย 20%; ช่วง 20–40 แท่งถัดมาแกว่งในกรอบ high-low ไม่เกิน 15% ของค่ากลาง; ยืนยันเมื่อปิดเหนือยอดฐาน 0.1 ATR.

**วิธีวาด/คำนวณ:** ตรวจการปรับขึ้นก่อนหน้าและช่วง high-low ที่แคบตามเกณฑ์ระยะเวลา ก่อนรอ close เหนือฐานพร้อม buffer.

**การอ่านเชิงวิชาชีพ:** ฐานแบนสรุปช่วงพักตัวหลังการขึ้นตามนิยามที่ตั้งไว้.

**กฎจุดยึด:** Use only strict confirmed pivots and retain their actual confirmation bars.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Confirm on the first later daily close through the fixed or interpolated neckline.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"priorAdvanceBars":40,"priorAdvancePct":0.2,"baseBars":[20,40],"maxRangePct":0.15,"breakoutAtr":0.1}`

**ความเป็นปรนัย:** objective; **ข้อมูล:** daily; **repaint:** Candidate geometry is built from confirmed pivots and can change before breakout confirmation.

**ข้อผิดพลาดที่พบบ่อย:** อย่าเลือกช่วงก่อนหน้าเพื่อให้ได้เปอร์เซ็นต์ขึ้นครบ และอย่าตีความ breakout ที่ยังไม่เกิด.

**ข้อจำกัด:** เส้นแบ่งรูปแบบอาจไม่มีคำตอบเดียว; หลายชนิดต้องใช้ข้อมูล intraday หรือบริบทที่นิยามไม่ได้.

**เหตุผลที่ยังไม่ implement:** The objective geometry and confirmation test are not implemented as a reproducible detector.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Local gallery: `data/ta/catalog-gallery.json` (5 seeded examples).

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
