# Linear-scale trendline

**ชื่อภาษาไทย:** เส้นแนวโน้มมาตราส่วนเชิงเส้น

**สถานะ:** Documented only

**นิยาม:** A linear-scale trendline defined by explicit anchors, scale and as-of date.

**คำอธิบาย:** นิยามเส้นแนวโน้มมาตราส่วนเชิงเส้นโดยระบุจุดยึด มาตราส่วน และวันคำนวณให้ชัดเจน.

**วิธีวาด/คำนวณ:** คำนวณเส้นตรงบนราคาแบบจุดต่อจุดจาก pivot ที่ยืนยันแล้ว โดยเก็บวันและค่าราคาของทุก anchor.

**การอ่านเชิงวิชาชีพ:** แสดงการเปลี่ยนแปลงเป็นจำนวนหน่วยราคาต่อแท่งในหน้าต่างที่เลือก.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"status":"not_standardized","reason":"The causal line engine fits log(price); a separate linear-price trendline implementation is not present."}`

**ความเป็นปรนัย:** semi; **ข้อมูล:** daily; **repaint:** Anchors are causal at each date but later confirmed pivots may change the latest displayed candidate.

**ข้อผิดพลาดที่พบบ่อย:** สินทรัพย์ที่ราคาเปลี่ยนหลายเท่าอาจทำให้ความชันแบบ linear อ่านผิดสัดส่วนเมื่อดูระยะยาว.

**ข้อจำกัด:** เส้นขึ้นกับมาตราส่วนและกฎเลือกจุด; daily data ปิดบังลำดับการทดสอบในวัน.

**เหตุผลที่ยังไม่ implement:** The causal line engine fits log(price); a separate linear-price trendline implementation is not present.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Example status: not_applicable_documented_only.

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
