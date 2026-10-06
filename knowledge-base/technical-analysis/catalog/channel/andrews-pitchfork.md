# Andrews pitchfork

**ชื่อภาษาไทย:** ส้อม Andrews

**สถานะ:** Documented only

**นิยาม:** A parallel or regression-based channel family using a stated anchor and scale convention.

**คำอธิบาย:** ตระกูล channel แบบขนานหรือ regression ที่ระบุจุดยึดและมาตราส่วน.

**วิธีวาด/คำนวณ:** วางจุดเริ่มและ pivot สองจุดเพื่อสร้าง median line และเส้นขนานผ่านปลายอีกสองจุด โดยเก็บวันที่ยืนยัน.

**การอ่านเชิงวิชาชีพ:** เส้นกลางและขอบเป็นแนวอ้างอิงเรขาคณิตของ swing สามจุด.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"status":"not_standardized","reason":"Anchor variants require analyst choices not uniquely recoverable from daily bars."}`

**ความเป็นปรนัย:** semi; **ข้อมูล:** daily; **repaint:** Rolling-fit endpoints update as new daily bars arrive.

**ข้อผิดพลาดที่พบบ่อย:** การเลือกสาม pivot มีหลายแบบ; อย่าเลือกชุดที่ครอบราคาได้ดีที่สุดหลังเห็นผล.

**ข้อจำกัด:** ผลขึ้นกับ lookback, scale และวิธีวัดความกว้าง; เป็นคำอธิบายย้อนหลังของหน้าต่าง.

**เหตุผลที่ยังไม่ implement:** Anchor variants require analyst choices not uniquely recoverable from daily bars.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Example status: not_applicable_documented_only.

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
