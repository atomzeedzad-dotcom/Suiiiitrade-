# Demark weekly pivots

**ชื่อภาษาไทย:** DeMark pivot รายสัปดาห์

**สถานะ:** Implemented

**นิยาม:** demark pivot levels from the preceding completed weekly OHLC. Formula convention: X=H+L+2C if C=O; X=2H+L+C if C>O; X=2L+H+C if C<O; P=X/4; R1=X/2-L; S1=X/2-H.

**คำอธิบาย:** ระดับ pivot demark จาก OHLC ของสัปดาห์ก่อนหน้าที่จบแล้ว โดยใช้สูตร: X=H+L+2C if C=O; X=2H+L+C if C>O; X=2L+H+C if C<O; P=X/4; R1=X/2-L; S1=X/2-H.

**วิธีวาด/คำนวณ:** ใช้ OHLC ของวันหรือช่วงที่จบแล้วคำนวณระดับตามสูตรที่ระบุ.

**การอ่านเชิงวิชาชีพ:** แสดงระดับคำนวณเพื่อเทียบกับราคาในช่วงถัดไป.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"period":"weekly","formula":"X=H+L+2C if C=O; X=2H+L+C if C>O; X=2L+H+C if C<O; P=X/4; R1=X/2-L; S1=X/2-H.","aggregation":"completed Monday–Friday calendar weeks","asOfRule":"strictly before the active target period"}`

**ความเป็นปรนัย:** objective; **ข้อมูล:** daily; **repaint:** Levels use only the previous completed period; Woodie additionally uses the target period open once observed.

**ข้อผิดพลาดที่พบบ่อย:** ตรวจว่าระดับใช้ข้อมูลช่วงก่อนหน้า ไม่ใช่แท่งปัจจุบัน.

**ข้อจำกัด:** สูตรเป็น convention และไม่ได้ยืนยันว่าระดับมีผลต่อราคา.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Local gallery: `data/ta/catalog-gallery.json` (5 seeded examples).

**Sources:** `tradingview-pivot-standard-2026`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
