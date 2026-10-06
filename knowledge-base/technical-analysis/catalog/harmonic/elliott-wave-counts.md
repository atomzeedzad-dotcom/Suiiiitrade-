# Elliott Wave counts

**ชื่อภาษาไทย:** การนับคลื่น Elliott

**สถานะ:** Documented only

**นิยาม:** Manual wave counts with alternate counts and overlapping interpretations.

**คำอธิบาย:** การนับคลื่นโดยผู้วิเคราะห์ซึ่งมีสมมติฐานทางเลือกและการตีความซ้อนกัน.

**วิธีวาด/คำนวณ:** บันทึกชื่อ รูปทรง และช่วง ratio ที่แหล่งอ้างอิงแต่ละสำนักใช้ โดยไม่รวมเป็น detector เดียว.

**การอ่านเชิงวิชาชีพ:** แสดงข้อแตกต่างของ convention ก่อนพิจารณาตัวอย่าง.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"status":"not_standardized","reason":"Counts are subjective and can be retrospectively relabeled."}`

**ความเป็นปรนัย:** subjective; **ข้อมูล:** daily; **repaint:** Manual labeling can change as swing choices are revised.

**ข้อผิดพลาดที่พบบ่อย:** อย่าปะปนชื่อและสูตรคนละสำนัก หรือเลือกชุด ratio ที่ให้ผลย้อนหลังดีที่สุด.

**ข้อจำกัด:** ยังไม่มีนิยามหลักเดียวสำหรับชุดนี้ในเอกสารที่เปิดอ่าน.

**เหตุผลที่ยังไม่ implement:** Counts are subjective and can be retrospectively relabeled.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Example status: not_applicable_documented_only.

**Sources:** `carney-harmonic-origin`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
