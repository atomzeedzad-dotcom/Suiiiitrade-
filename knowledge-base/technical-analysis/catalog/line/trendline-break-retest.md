# Break, retest and throwback

**ชื่อภาษาไทย:** การทะลุเส้นและทดสอบซ้ำ

**สถานะ:** Documented only

**นิยาม:** A break, retest and throwback defined by explicit anchors, scale and as-of date.

**คำอธิบาย:** นิยามการทะลุเส้นและทดสอบซ้ำโดยระบุจุดยึด มาตราส่วน และวันคำนวณให้ชัดเจน.

**วิธีวาด/คำนวณ:** ตรึงเส้นจาก pivot ก่อนเหตุการณ์ รอราคาปิดข้ามเส้น แล้วตรวจการกลับมาแตะและปิดยืนอีกด้านภายในหน้าต่างที่กำหนด.

**การอ่านเชิงวิชาชีพ:** แยกวันทะลุออกจากวันทดสอบซ้ำเพื่อดูว่าเหตุการณ์ครบตามนิยามหรือยัง.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"status":"not_standardized","reason":"A consistent event window and line-selection rule is not yet implemented."}`

**ความเป็นปรนัย:** semi; **ข้อมูล:** daily; **repaint:** Anchors are causal at each date but later confirmed pivots may change the latest displayed candidate.

**ข้อผิดพลาดที่พบบ่อย:** อย่าเรียก wick ทะลุว่า close-break และอย่าบันทึกวันยืนยันก่อนวัน retest จริง.

**ข้อจำกัด:** เส้นขึ้นกับมาตราส่วนและกฎเลือกจุด; daily data ปิดบังลำดับการทดสอบในวัน.

**เหตุผลที่ยังไม่ implement:** A consistent event window and line-selection rule is not yet implemented.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Example status: not_applicable_documented_only.

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
