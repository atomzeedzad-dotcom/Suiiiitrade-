# Speed resistance lines

**ชื่อภาษาไทย:** เส้นความเร็วและแนวต้าน

**สถานะ:** Documented only

**นิยาม:** A speed resistance lines defined by explicit anchors, scale and as-of date.

**คำอธิบาย:** นิยามเส้นความเร็วและแนวต้านโดยระบุจุดยึด มาตราส่วน และวันคำนวณให้ชัดเจน.

**วิธีวาด/คำนวณ:** จากจุดสูงสุดหรือต่ำสุดที่กำหนด คำนวณรังสีตามสัดส่วนการแบ่งช่วงราคาและช่วงเวลา แล้วบันทึก scale convention.

**การอ่านเชิงวิชาชีพ:** ใช้เปรียบเทียบการย่อตัวหรือการฟื้นตัวกับส่วนแบ่งของการเคลื่อนไหวก่อนหน้า.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"status":"not_standardized","reason":"Angle divisions depend on discretionary anchors and chart scaling."}`

**ความเป็นปรนัย:** semi; **ข้อมูล:** daily; **repaint:** Anchors are causal at each date but later confirmed pivots may change the latest displayed candidate.

**ข้อผิดพลาดที่พบบ่อย:** ถ้าไม่ล็อก anchor และสเกล อัตราส่วนเส้นเปลี่ยนตามผู้วิเคราะห์และการย่อขยายกราฟ.

**ข้อจำกัด:** เส้นขึ้นกับมาตราส่วนและกฎเลือกจุด; daily data ปิดบังลำดับการทดสอบในวัน.

**เหตุผลที่ยังไม่ implement:** Angle divisions depend on discretionary anchors and chart scaling.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Example status: not_applicable_documented_only.

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
