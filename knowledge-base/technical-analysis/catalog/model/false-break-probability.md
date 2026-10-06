# False-break probability

**ชื่อภาษาไทย:** ความน่าจะเป็นของการทะลุหลอก

**สถานะ:** Documented only

**นิยาม:** Probability that a confirmed daily close beyond a line/zone returns inside the boundary within the declared window.

**คำอธิบาย:** วัด Probability that a confirmed daily close beyond a line/zone returns inside the boundary within the declared window. โดยแยกจากเป้าหมายผลตอบแทน

**วิธีวาด/คำนวณ:** กำหนด target, horizon, feature, baseline และ fold ไว้ก่อนคำนวณผล.

**การอ่านเชิงวิชาชีพ:** แสดงความน่าจะเป็นเชิงพรรณนาพร้อม calibration, sample size และสถานะทดสอบ.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"forwardStatus":"ยังไม่ผ่านการทดสอบล่วงหน้า"}`

**ความเป็นปรนัย:** objective; **ข้อมูล:** daily; **repaint:** Frozen model/config only; do not update thresholds during the forward test.

**ข้อผิดพลาดที่พบบ่อย:** อย่าแปลความน่าจะเป็นเป็นคำแนะนำหรือเปลี่ยน label หลังเห็นผล.

**ข้อจำกัด:** ผลย้อนหลังผ่านการดูหลายรอบและไม่แทน forward test; ยังไม่มีโมเดลที่อนุมัติให้ใช้.

**เหตุผลที่ยังไม่ implement:** Predictive display remains gated: no model has passed the required baseline, calibration, and forward-test requirements.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Example status: not_applicable_documented_only.

**Sources:** `park-irwin-2007`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
