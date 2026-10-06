# Raff regression channel

**ชื่อภาษาไทย:** ช่อง Raff regression

**สถานะ:** Documented only

**นิยาม:** A parallel or regression-based channel family using a stated anchor and scale convention.

**คำอธิบาย:** ตระกูล channel แบบขนานหรือ regression ที่ระบุจุดยึดและมาตราส่วน.

**วิธีวาด/คำนวณ:** fit เส้นถดถอยบนช่วงที่เลือก แล้วเลื่อนขอบคู่ขนานให้ครอบคลุมระยะเบี่ยงเบนสูงสุดที่กำหนด.

**การอ่านเชิงวิชาชีพ:** ขอบช่องสรุประยะเบี่ยงจากเส้นกลางในช่วงย้อนหลังที่ระบุ.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"status":"not_standardized","reason":"The implemented channels use parallel pivot offsets or regression residual sigma; no maximum-deviation Raff channel detector is present."}`

**ความเป็นปรนัย:** semi; **ข้อมูล:** daily; **repaint:** Rolling-fit endpoints update as new daily bars arrive.

**ข้อผิดพลาดที่พบบ่อย:** จุด outlier เพียงจุดเดียวอาจขยายขอบ; ต้องล็อกหน้าต่างและกฎวัดระยะก่อนเปรียบเทียบ.

**ข้อจำกัด:** ผลขึ้นกับ lookback, scale และวิธีวัดความกว้าง; เป็นคำอธิบายย้อนหลังของหน้าต่าง.

**เหตุผลที่ยังไม่ implement:** The implemented channels use parallel pivot offsets or regression residual sigma; no maximum-deviation Raff channel detector is present.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Example status: not_applicable_documented_only.

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
