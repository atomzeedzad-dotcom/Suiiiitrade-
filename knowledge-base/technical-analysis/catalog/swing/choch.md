# Change of Character candidate

**ชื่อภาษาไทย:** จุดเปลี่ยนลักษณะโครงสร้างเบื้องต้น

**สถานะ:** Implemented

**นิยาม:** A comparison of confirmed pivot levels and the close relative to the latest opposing confirmed pivot.

**คำอธิบาย:** เปรียบเทียบระดับ pivot ที่ยืนยันแล้วและราคาปิดกับ pivot ฝั่งตรงข้ามล่าสุด.

**วิธีวาด/คำนวณ:** ระบุตำแหน่งสวิงด้วยกฎที่กำหนดและบันทึกวันที่ยืนยันแยกจากวันที่เกิดจุด.

**การอ่านเชิงวิชาชีพ:** ใช้จัดลำดับโครงสร้างราคาและระบุจุดที่ข้อมูลเพิ่งยืนยันแล้ว.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"function":"detectStructure","pivotWidth":3,"confirmation":"daily close breaks latest confirmed opposing pivot against the trend from the last two highs and lows"}`

**ความเป็นปรนัย:** objective; **ข้อมูล:** daily; **repaint:** Confirmed pivots are timestamped only after the configured right-side window or reversal threshold.

**ข้อผิดพลาดที่พบบ่อย:** ห้ามเลื่อนวันยืนยันกลับไปวันเกิด pivot และต้องระบุความกว้างหน้าต่าง.

**ข้อจำกัด:** เปลี่ยนพารามิเตอร์แล้วได้สวิงต่างกัน; ความถี่และความแรงยังไม่ใช่ความน่าเชื่อถือเชิงพยากรณ์.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Local gallery: `data/ta/catalog-gallery.json` (5 seeded examples).

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
