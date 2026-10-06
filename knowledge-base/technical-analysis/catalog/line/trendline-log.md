# Log-scale trendline

**ชื่อภาษาไทย:** เส้นแนวโน้มมาตราส่วนลอการิทึม

**สถานะ:** Implemented

**นิยาม:** A log-scale trendline defined by explicit anchors, scale and as-of date.

**คำอธิบาย:** นิยามเส้นแนวโน้มมาตราส่วนลอการิทึมโดยระบุจุดยึด มาตราส่วน และวันคำนวณให้ชัดเจน.

**วิธีวาด/คำนวณ:** คำนวณเส้นตรงบน log(price) ระหว่าง pivot ที่ยืนยันแล้ว และแปลงค่ากลับเป็นราคาเมื่อแสดง.

**การอ่านเชิงวิชาชีพ:** เหมาะกับกราฟที่การเปลี่ยนแปลงเป็นเปอร์เซ็นต์มีความหมายมากกว่าการเปลี่ยนแปลงจำนวนเงินคงที่.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"engine":"tradeLinesPrototype","pivotWidth":5,"lookback":180,"maxPivotCandidates":10,"minAnchorSpan":8,"touchAtr":0.5,"breakAtr":0.5,"maxSlopePerBar":0.0045,"scale":"log","anchorPrice":"confirmed daily high/low wick pivot"}`

**ความเป็นปรนัย:** semi; **ข้อมูล:** daily; **repaint:** Anchors are causal at each date but later confirmed pivots may change the latest displayed candidate.

**ข้อผิดพลาดที่พบบ่อย:** อย่าเทียบความชันบนแกน log กับแกน linear โดยตรง; การจัดแนวแกนทำให้ภาพเส้นต่างกัน.

**ข้อจำกัด:** เส้นขึ้นกับมาตราส่วนและกฎเลือกจุด; daily data ปิดบังลำดับการทดสอบในวัน.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Local gallery: `data/ta/catalog-gallery.json` (5 seeded examples).

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
