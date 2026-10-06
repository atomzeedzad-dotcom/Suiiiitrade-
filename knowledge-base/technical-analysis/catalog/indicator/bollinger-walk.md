# Bollinger band walk

**ชื่อภาษาไทย:** การเดินตาม Bollinger band

**สถานะ:** Documented only

**นิยาม:** A persistent sequence of closes along an outer Bollinger band, with the persistence rule declared before detection.

**คำอธิบาย:** ลำดับราคาปิดที่เกาะแนว Bollinger band ด้านนอก โดยต้องกำหนดกฎความต่อเนื่องก่อนตรวจ.

**วิธีวาด/คำนวณ:** คำนวณสูตรจากแท่งที่มีถึงวันนั้น โดยบันทึกช่วง lookback และการเลื่อนแสดงผล.

**การอ่านเชิงวิชาชีพ:** สรุปแนวโน้ม ช่วงแกว่ง หรือ volatility ตามนิยามของตัวชี้วัด.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"status":"not_standardized","reason":"The indicator library computes Bollinger bands but has no reproducible persistence rule that defines a band walk."}`

**ความเป็นปรนัย:** objective; **ข้อมูล:** daily; **repaint:** Causal transform from current and prior daily bars; cloud display offsets are visual conventions.

**ข้อผิดพลาดที่พบบ่อย:** อย่าใช้ราคาสังเคราะห์แทน OHLC สำหรับการคำนวณผล และระวังเส้นที่ถูกเลื่อนตำแหน่ง.

**ข้อจำกัด:** ตัวชี้วัดเปลี่ยนตามพารามิเตอร์และ lag; คำอธิบายไม่ใช่การคาดการณ์.

**เหตุผลที่ยังไม่ implement:** The indicator library computes Bollinger bands but has no reproducible persistence rule that defines a band walk.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Example status: not_applicable_documented_only.

**Sources:** `wilder-1978`, `edwards-magee-2012`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
