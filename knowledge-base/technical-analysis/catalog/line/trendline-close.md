# Close-anchored trendline

**ชื่อภาษาไทย:** เส้นแนวโน้มยึดราคาปิด

**สถานะ:** Documented only

**นิยาม:** A close-anchored trendline defined by explicit anchors, scale and as-of date.

**คำอธิบาย:** นิยามเส้นแนวโน้มยึดราคาปิดโดยระบุจุดยึด มาตราส่วน และวันคำนวณให้ชัดเจน.

**วิธีวาด/คำนวณ:** ลากเส้นผ่านราคาปิดของ pivot ที่ยืนยันแล้วอย่างน้อยสองจุด แล้วฉายค่าตามเวลาโดยใช้ anchor เดิม.

**การอ่านเชิงวิชาชีพ:** ราคาปิดลดผลจากจุดสุดขั้วระหว่างวัน เหมาะกับการติดตามว่าตลาดยอมรับระดับราคาในช่วงปิดหรือไม่.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"status":"not_standardized","reason":"The causal line engine anchors confirmed high/low pivots; it does not fit a separate line through close-price pivots."}`

**ความเป็นปรนัย:** semi; **ข้อมูล:** daily; **repaint:** Anchors are causal at each date but later confirmed pivots may change the latest displayed candidate.

**ข้อผิดพลาดที่พบบ่อย:** อย่านำ pivot ที่ยังไม่ยืนยันมาลากย้อนหลัง และอย่าสลับเกณฑ์ราคาปิดกับ high/low.

**ข้อจำกัด:** เส้นขึ้นกับมาตราส่วนและกฎเลือกจุด; daily data ปิดบังลำดับการทดสอบในวัน.

**เหตุผลที่ยังไม่ implement:** The causal line engine anchors confirmed high/low pivots; it does not fit a separate line through close-price pivots.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Example status: not_applicable_documented_only.

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
