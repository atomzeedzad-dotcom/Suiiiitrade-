# Parallel channel

**ชื่อภาษาไทย:** ช่องแนวโน้มเส้นขนาน

**สถานะ:** Implemented

**นิยาม:** A parallel or regression-based channel family using a stated anchor and scale convention.

**คำอธิบาย:** ตระกูล channel แบบขนานหรือ regression ที่ระบุจุดยึดและมาตราส่วน.

**วิธีวาด/คำนวณ:** เลือกเส้นฐานจาก anchor ที่ระบุ แล้วเลื่อนเส้นขนานด้วยระยะที่กำหนดจากขอบอีกด้านหรือ ATR.

**การอ่านเชิงวิชาชีพ:** กรอบคู่ขนานช่วยสรุปแนวแกว่งและตำแหน่งราคาภายในช่วงที่สังเกต.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"engine":"tradeLinesPrototype","pivotWidth":5,"lookback":180,"maxPivotCandidates":10,"minAnchorSpan":8,"touchAtr":0.5,"breakAtr":0.5,"maxSlopePerBar":0.0045,"scale":"log","offset":"most extreme opposite confirmed pivot since first anchor"}`

**ความเป็นปรนัย:** semi; **ข้อมูล:** daily; **repaint:** Rolling-fit endpoints update as new daily bars arrive.

**ข้อผิดพลาดที่พบบ่อย:** อย่าขยับเส้นขนานหลังเห็นจุดกลับตัว และระบุว่าใช้ wick หรือ close กำหนดขอบ.

**ข้อจำกัด:** ผลขึ้นกับ lookback, scale และวิธีวัดความกว้าง; เป็นคำอธิบายย้อนหลังของหน้าต่าง.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Local gallery: `data/ta/catalog-gallery.json` (5 seeded examples).

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
