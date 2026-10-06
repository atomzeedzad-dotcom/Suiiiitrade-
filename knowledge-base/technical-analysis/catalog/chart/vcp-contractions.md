# Volatility contraction pattern candidate

**ชื่อภาษาไทย:** รูปแบบหดตัวของความผันผวน

**สถานะ:** Documented only

**นิยาม:** Within 20–120 bars after a 20% prior advance, require three successive peak-to-trough contractions with each absolute depth at least 20% smaller than the previous one; report the pivot high as the breakout boundary.

**คำอธิบาย:** ภายใน 20–120 แท่งหลังราคาขึ้นก่อนหน้าอย่างน้อย 20% ต้องพบการหดตัวจากยอดสู่ฐานสามครั้ง โดยความลึกแต่ละครั้งลดลงอย่างน้อย 20% จากครั้งก่อน; ใช้ยอด pivot เป็นขอบ breakout.

**วิธีวาด/คำนวณ:** วัดความลึกยอดถึงฐานของการย่อต่อเนื่องสามช่วง และตรวจว่าแต่ละช่วงตื้นลงเมื่อเทียบครั้งก่อน.

**การอ่านเชิงวิชาชีพ:** รายงานลำดับการหดตัวและยอดที่ใช้เป็นขอบอ้างอิง; volume ไม่ได้เป็นส่วนของกฎนี้.

**กฎจุดยึด:** Use only strict confirmed pivots and retain their actual confirmation bars.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Confirm on the first later daily close through the fixed or interpolated neckline.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"priorAdvancePct":0.2,"lookback":[20,120],"contractions":3,"maxDepthRatio":0.8,"volumeUsed":false}`

**ความเป็นปรนัย:** objective; **ข้อมูล:** daily; **repaint:** Candidate geometry is built from confirmed pivots and can change before breakout confirmation.

**ข้อผิดพลาดที่พบบ่อย:** แนวคิด VCP มักพิจารณาปริมาณด้วย แต่กฎนี้ไม่ได้ใช้ volume; อย่าอนุมานเงื่อนไขที่ไม่มีในตัวตรวจ.

**ข้อจำกัด:** เส้นแบ่งรูปแบบอาจไม่มีคำตอบเดียว; หลายชนิดต้องใช้ข้อมูล intraday หรือบริบทที่นิยามไม่ได้.

**เหตุผลที่ยังไม่ implement:** The objective geometry and confirmation test are not implemented as a reproducible detector.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Example status: not_applicable_documented_only.

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
