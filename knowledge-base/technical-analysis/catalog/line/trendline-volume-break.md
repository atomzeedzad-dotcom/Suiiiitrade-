# Trendline break with volume

**ชื่อภาษาไทย:** การทะลุเส้นพร้อมปริมาณ

**สถานะ:** Documented only

**นิยาม:** A trendline break with volume defined by explicit anchors, scale and as-of date.

**คำอธิบาย:** นิยามการทะลุเส้นพร้อมปริมาณโดยระบุจุดยึด มาตราส่วน และวันคำนวณให้ชัดเจน.

**วิธีวาด/คำนวณ:** เปรียบเทียบราคาปิดที่ข้ามเส้นกับ volume ของวันนั้นเทียบค่าเฉลี่ยย้อนหลังที่ประกาศไว้.

**การอ่านเชิงวิชาชีพ:** ปริมาณใช้เป็นบริบทของการทะลุ ส่วนเส้นและวันยืนยันยังต้องมาจากกฎจุดยึดเดียวกัน.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"status":"not_standardized","reason":"Volume multiple and break geometry are not yet a frozen event definition."}`

**ความเป็นปรนัย:** semi; **ข้อมูล:** daily; **repaint:** Anchors are causal at each date but later confirmed pivots may change the latest displayed candidate.

**ข้อผิดพลาดที่พบบ่อย:** daily volume สูงไม่พิสูจน์แรงซื้อสุทธิ; ต้องระบุ lookback, ตัวคูณ และวิธีจัดการ volume ที่ขาด.

**ข้อจำกัด:** เส้นขึ้นกับมาตราส่วนและกฎเลือกจุด; daily data ปิดบังลำดับการทดสอบในวัน.

**เหตุผลที่ยังไม่ implement:** Volume multiple and break geometry are not yet a frozen event definition.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Example status: not_applicable_documented_only.

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
