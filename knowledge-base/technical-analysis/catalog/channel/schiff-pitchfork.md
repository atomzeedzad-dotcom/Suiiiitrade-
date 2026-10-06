# Schiff pitchfork

**ชื่อภาษาไทย:** ส้อม Schiff

**สถานะ:** Documented only

**นิยาม:** A parallel or regression-based channel family using a stated anchor and scale convention.

**คำอธิบาย:** ตระกูล channel แบบขนานหรือ regression ที่ระบุจุดยึดและมาตราส่วน.

**วิธีวาด/คำนวณ:** ใช้สาม pivot ตามกฎ pitchfork แล้วเลื่อนจุดต้นทางกึ่งกลางระยะราคา/เวลาไปยัง anchor ที่นิยามไว้.

**การอ่านเชิงวิชาชีพ:** การเลื่อนจุดกำเนิดเปลี่ยนตำแหน่ง median line เพื่อแสดงช่องอีก convention หนึ่ง.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"status":"not_standardized","reason":"Anchor variants require analyst choices not uniquely recoverable from daily bars."}`

**ความเป็นปรนัย:** semi; **ข้อมูล:** daily; **repaint:** Rolling-fit endpoints update as new daily bars arrive.

**ข้อผิดพลาดที่พบบ่อย:** ต้องระบุสูตรเลื่อน anchor ให้ตรงกัน เพราะคำว่า Schiff มีการใช้งานหลายรูปแบบ.

**ข้อจำกัด:** ผลขึ้นกับ lookback, scale และวิธีวัดความกว้าง; เป็นคำอธิบายย้อนหลังของหน้าต่าง.

**เหตุผลที่ยังไม่ implement:** Anchor variants require analyst choices not uniquely recoverable from daily bars.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Example status: not_applicable_documented_only.

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
