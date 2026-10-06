# Completed weekly swings

**ชื่อภาษาไทย:** สวิงรายสัปดาห์ที่จบแล้ว

**สถานะ:** Implemented

**นิยาม:** Weekly pivots calculated only from fully completed calendar weeks aggregated from daily bars.

**คำอธิบาย:** คำนวณ pivot รายสัปดาห์จากแท่งรายวันที่รวมเป็นสัปดาห์ที่จบแล้วเท่านั้น.

**วิธีวาด/คำนวณ:** ระบุตำแหน่งสวิงด้วยกฎที่กำหนดและบันทึกวันที่ยืนยันแยกจากวันที่เกิดจุด.

**การอ่านเชิงวิชาชีพ:** ใช้จัดลำดับโครงสร้างราคาและระบุจุดที่ข้อมูลเพิ่งยืนยันแล้ว.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"aggregation":"aggregateCompletedWeeks","pivotWidth":2}`

**ความเป็นปรนัย:** objective; **ข้อมูล:** daily; **repaint:** Confirmed pivots are timestamped only after the configured right-side window or reversal threshold.

**ข้อผิดพลาดที่พบบ่อย:** ห้ามเลื่อนวันยืนยันกลับไปวันเกิด pivot และต้องระบุความกว้างหน้าต่าง.

**ข้อจำกัด:** เปลี่ยนพารามิเตอร์แล้วได้สวิงต่างกัน; ความถี่และความแรงยังไม่ใช่ความน่าเชื่อถือเชิงพยากรณ์.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Local gallery: `data/ta/catalog-gallery.json` (5 seeded examples).

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
