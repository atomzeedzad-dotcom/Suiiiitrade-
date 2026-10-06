# Historical chart analogs

**ชื่อภาษาไทย:** กราฟย้อนหลังที่คล้ายกัน

**สถานะ:** Implemented

**นิยาม:** Nearest normalized historical windows with next-period distributions and overlap/symbol exclusions.

**คำอธิบาย:** วัด Nearest normalized historical windows with next-period distributions and overlap/symbol exclusions. โดยแยกจากเป้าหมายผลตอบแทน

**วิธีวาด/คำนวณ:** กำหนด target, horizon, feature, baseline และ fold ไว้ก่อนคำนวณผล.

**การอ่านเชิงวิชาชีพ:** แสดงความน่าจะเป็นเชิงพรรณนาพร้อม calibration, sample size และสถานะทดสอบ.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"implementation":"scripts/ta-data/ml/analogs.js","matching":"multiscale normalized return shape plus ATR-scaled distance","exclusions":"same-symbol future, overlapping outcome window, purge gap","output":"descriptive return/MFE/MAE distributions"}`

**ความเป็นปรนัย:** objective; **ข้อมูล:** daily; **repaint:** Frozen model/config only; do not update thresholds during the forward test.

**ข้อผิดพลาดที่พบบ่อย:** อย่าแปลความน่าจะเป็นเป็นคำแนะนำหรือเปลี่ยน label หลังเห็นผล.

**ข้อจำกัด:** ผลย้อนหลังผ่านการดูหลายรอบและไม่แทน forward test; ยังไม่มีโมเดลที่อนุมัติให้ใช้.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Example status: no_positive_real_examples_found.

**Sources:** `lo-mamaysky-wang-2000`, `park-irwin-2007`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
