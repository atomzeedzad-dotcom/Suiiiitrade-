# Woodie weekly pivots

**ชื่อภาษาไทย:** Woodie pivot รายสัปดาห์

**สถานะ:** Implemented

**นิยาม:** woodie pivot levels from the preceding completed weekly OHLC. Formula convention: P=(H+L+2×current-period-open)/4; R1=2P-L; S1=2P-H; R2/S2=P±(H-L); R3=H+2(P-L); S3=L-2(H-P); R4/S4=R3/S3±(H-L).

**คำอธิบาย:** ระดับ pivot woodie จาก OHLC ของสัปดาห์ก่อนหน้าที่จบแล้ว โดยใช้สูตร: P=(H+L+2×current-period-open)/4; R1=2P-L; S1=2P-H; R2/S2=P±(H-L); R3=H+2(P-L); S3=L-2(H-P); R4/S4=R3/S3±(H-L).

**วิธีวาด/คำนวณ:** ใช้ OHLC ของวันหรือช่วงที่จบแล้วคำนวณระดับตามสูตรที่ระบุ.

**การอ่านเชิงวิชาชีพ:** แสดงระดับคำนวณเพื่อเทียบกับราคาในช่วงถัดไป.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"period":"weekly","formula":"P=(H+L+2×current-period-open)/4; R1=2P-L; S1=2P-H; R2/S2=P±(H-L); R3=H+2(P-L); S3=L-2(H-P); R4/S4=R3/S3±(H-L).","aggregation":"completed Monday–Friday calendar weeks","asOfRule":"strictly before the active target period","currentPeriodOpen":"first observed daily open in the target period"}`

**ความเป็นปรนัย:** objective; **ข้อมูล:** daily; **repaint:** Levels use only the previous completed period; Woodie additionally uses the target period open once observed.

**ข้อผิดพลาดที่พบบ่อย:** ตรวจว่าระดับใช้ข้อมูลช่วงก่อนหน้า ไม่ใช่แท่งปัจจุบัน.

**ข้อจำกัด:** สูตรเป็น convention และไม่ได้ยืนยันว่าระดับมีผลต่อราคา.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Local gallery: `data/ta/catalog-gallery.json` (5 seeded examples).

**Sources:** `tradingview-pivot-standard-2026`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
