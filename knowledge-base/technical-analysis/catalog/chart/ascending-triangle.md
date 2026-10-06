# Ascending triangle

**ชื่อภาษาไทย:** สามเหลี่ยมขาขึ้น

**สถานะ:** Implemented (low_reliability)

**นิยาม:** Daily-bar candidate defined by pivot geometry, a breakout boundary and a predeclared invalidation rule.

**คำอธิบาย:** รูปแบบเบื้องต้นจาก pivot รายวัน พร้อมขอบ breakout และกฎยกเลิกที่กำหนดล่วงหน้า.

**วิธีวาด/คำนวณ:** ใช้ยอด pivot ที่ยืนยันแล้วซึ่งอยู่ใกล้ระดับต้านคงที่และฐาน pivot ที่ยกสูงขึ้น; ยืนยันเมื่อปิดทะลุแนวต้านตาม buffer ที่กำหนด.

**การอ่านเชิงวิชาชีพ:** รูปทรงบอกว่าฐานยกขึ้นขณะยอดชนบริเวณใกล้เคียงกัน; จะเรียก breakout เมื่อราคาปิดผ่านขอบตามกฎ.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"function":"detectTriangles","lookback":100,"pivotWidth":2,"toleranceAtr":0.5,"atrPeriod":14,"pivotsPerSide":4}`

**ความเป็นปรนัย:** semi; **ข้อมูล:** daily; **repaint:** Candidate geometry is built from confirmed pivots and can change before breakout confirmation.

**ข้อผิดพลาดที่พบบ่อย:** อย่าตีความการชนแนวต้านซ้ำเป็นหลักฐานว่าต้องทะลุ และอย่าใช้ข้อมูลหลังวันยืนยันสร้างรูปทรงย้อนหลัง.

**ข้อจำกัด:** เส้นแบ่งรูปแบบอาจไม่มีคำตอบเดียว; หลายชนิดต้องใช้ข้อมูล intraday หรือบริบทที่นิยามไม่ได้.

**ผล synthetic benchmark:** Recall 71.11%; precision 96.97%; false positives/1,000 bars 9.26%; prefix repaint rate 87.40%.

**ตัวอย่าง:** Local gallery: `data/ta/catalog-gallery.json` (5 seeded examples).

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
