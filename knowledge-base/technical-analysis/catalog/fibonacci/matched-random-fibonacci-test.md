# Matched-random Fibonacci reaction test

**ชื่อภาษาไทย:** ทดสอบปฏิกิริยา Fibonacci เทียบระดับสุ่ม

**สถานะ:** Implemented

**นิยาม:** A predeclared comparison of post-touch price reaction at 38.2%, 50% and 61.8% retracements against five nearby matched-random levels per confirmed swing.

**คำอธิบาย:** เปรียบเทียบการตอบสนองหลังแตะระดับ retracement 38.2%, 50% และ 61.8% กับระดับสุ่มที่จับคู่ใกล้เคียงห้าระดับต่อสวิง.

**วิธีวาด/คำนวณ:** คำนวณระดับตามอัตราส่วนที่ประกาศจากสวิงที่ยืนยันแล้ว พร้อมแสดงจุดอ้างอิง.

**การอ่านเชิงวิชาชีพ:** ใช้แสดงการแบ่งสัดส่วนระยะทางระหว่างจุดสองจุด.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"config":"scripts/ta-data/ml/fibonacci-predeclare.json","report":"data/ta/fibonacci-reaction-report.json"}`

**ความเป็นปรนัย:** semi; **ข้อมูล:** daily; **repaint:** Confirmed swing anchors remain timestamped; most recent anchor may change when a later swing confirms.

**ข้อผิดพลาดที่พบบ่อย:** อย่าเลือกสวิงหลังเห็นผลราคา และอย่าอ้างว่าระดับเป็นแรงพยากรณ์.

**ข้อจำกัด:** การเลือก swing และชุด ratio เป็น convention; ผลไม่เป็นความน่าจะเป็นที่สอบเทียบแล้ว.

**ผล synthetic benchmark:** Predeclared historical reaction audit through 2023-12-31; 97020 swing groups. The three ratios and q-values are in the report linked from the catalog index.

**ตัวอย่าง:** Example status: no_positive_real_examples_found.

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
