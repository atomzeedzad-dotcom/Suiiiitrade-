# Double top

**ชื่อภาษาไทย:** ยอดคู่

**สถานะ:** Implemented (low_reliability)

**นิยาม:** Daily-bar candidate defined by pivot geometry, a breakout boundary and a predeclared invalidation rule.

**คำอธิบาย:** รูปแบบเบื้องต้นจาก pivot รายวัน พร้อมขอบ breakout และกฎยกเลิกที่กำหนดล่วงหน้า.

**วิธีวาด/คำนวณ:** หา pivot high สองจุดใกล้กัน จากนั้นใช้จุดต่ำคั่นเป็น neckline; ยืนยันเมื่อราคาปิดภายหลังต่ำกว่า neckline.

**การอ่านเชิงวิชาชีพ:** ยอดคู่เป็น candidate ที่ครบเงื่อนไขเมื่อ neckline ถูกปิดทะลุ; ระยะยอดถึง neckline ใช้เป็นระยะวัดตาม convention.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"function":"detectDoubleTopsAndBottoms","pivotWidth":3,"minSeparation":5,"maxSeparation":60,"toleranceAtr":0.5,"atrPeriod":14}`

**ความเป็นปรนัย:** semi; **ข้อมูล:** daily; **repaint:** Candidate geometry is built from confirmed pivots and can change before breakout confirmation.

**ข้อผิดพลาดที่พบบ่อย:** อย่าเรียกยอดที่สองว่า pattern สมบูรณ์ก่อน neckline break และอย่าปัดความต่างของยอดโดยไม่ระบุ tolerance.

**ข้อจำกัด:** เส้นแบ่งรูปแบบอาจไม่มีคำตอบเดียว; หลายชนิดต้องใช้ข้อมูล intraday หรือบริบทที่นิยามไม่ได้.

**ผล synthetic benchmark:** Recall 100.00%; precision 33.96%; false positives/1,000 bars 777.78%; prefix repaint rate 0.00%.

**ตัวอย่าง:** Local gallery: `data/ta/catalog-gallery.json` (5 seeded examples).

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
