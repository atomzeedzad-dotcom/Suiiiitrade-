# Regression channel

**ชื่อภาษาไทย:** ช่องแนวโน้มถดถอย

**สถานะ:** Implemented

**นิยาม:** A parallel or regression-based channel family using a stated anchor and scale convention.

**คำอธิบาย:** ตระกูล channel แบบขนานหรือ regression ที่ระบุจุดยึดและมาตราส่วน.

**วิธีวาด/คำนวณ:** fit เส้นถดถอยจากราคาปิดย้อนหลังตาม lookback และสร้างขอบจาก residual ที่วัดในหน้าต่างเดียวกัน.

**การอ่านเชิงวิชาชีพ:** เส้นกลางแสดงแนวโน้มเฉลี่ยของหน้าต่าง ส่วนขอบแสดงการกระจายของ residual ในอดีต.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"function":"regressionChannel","period":60,"deviations":2,"scale":"linear"}`

**ความเป็นปรนัย:** semi; **ข้อมูล:** daily; **repaint:** Rolling-fit endpoints update as new daily bars arrive.

**ข้อผิดพลาดที่พบบ่อย:** ขอบไม่ใช่ช่วงความเชื่อมั่นของราคาอนาคต และค่าจะเปลี่ยนเมื่อหน้าต่างเลื่อนไป.

**ข้อจำกัด:** ผลขึ้นกับ lookback, scale และวิธีวัดความกว้าง; เป็นคำอธิบายย้อนหลังของหน้าต่าง.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Local gallery: `data/ta/catalog-gallery.json` (5 seeded examples).

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
