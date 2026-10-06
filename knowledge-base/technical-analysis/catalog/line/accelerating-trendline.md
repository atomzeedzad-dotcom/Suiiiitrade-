# Accelerating trendline

**ชื่อภาษาไทย:** เส้นแนวโน้มเร่งตัว

**สถานะ:** Documented only

**นิยาม:** A accelerating trendline defined by explicit anchors, scale and as-of date.

**คำอธิบาย:** นิยามเส้นแนวโน้มเร่งตัวโดยระบุจุดยึด มาตราส่วน และวันคำนวณให้ชัดเจน.

**วิธีวาด/คำนวณ:** ประมาณแนวโน้มที่ความชันเปลี่ยนตามเวลาในหน้าต่างย้อนหลัง และแสดงจุดยึดกับเกณฑ์เร่งความชันที่ใช้.

**การอ่านเชิงวิชาชีพ:** ช่วยอธิบายเส้นทางราคาที่ชันขึ้นหรือแบนลงต่อเนื่อง แต่ไม่บอกว่าความเร่งจะดำเนินต่อ.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"status":"not_standardized","reason":"Parabolic fit and acceleration threshold have no unique daily-bar standard."}`

**ความเป็นปรนัย:** semi; **ข้อมูล:** daily; **repaint:** Anchors are causal at each date but later confirmed pivots may change the latest displayed candidate.

**ข้อผิดพลาดที่พบบ่อย:** เส้นโค้งไวต่อหน้าต่างและ outlier; การ fit ย้อนหลังไม่ใช่ระดับราคาที่ตลาดต้องรักษา.

**ข้อจำกัด:** เส้นขึ้นกับมาตราส่วนและกฎเลือกจุด; daily data ปิดบังลำดับการทดสอบในวัน.

**เหตุผลที่ยังไม่ implement:** Parabolic fit and acceleration threshold have no unique daily-bar standard.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Example status: not_applicable_documented_only.

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
