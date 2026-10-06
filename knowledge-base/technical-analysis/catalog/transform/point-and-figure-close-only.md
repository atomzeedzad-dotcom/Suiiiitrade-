# Close-only Point & Figure

**ชื่อภาษาไทย:** Point & Figure จากราคาปิดเท่านั้น

**สถานะ:** Implemented

**นิยาม:** A named price/volume method with an explicit daily-data availability rule.

**คำอธิบาย:** แนวทางราคาหรือปริมาณที่ระบุข้อจำกัดของข้อมูลรายวันไว้ชัดเจน.

**วิธีวาด/คำนวณ:** แปลงข้อมูลแท่งด้วยกฎและ box size ที่ระบุ แยกผลแปลงออกจาก OHLC จริง.

**การอ่านเชิงวิชาชีพ:** ใช้ดูรูปแบบการเคลื่อนที่ที่ผ่านการกรอง แต่คงราคาตลาดเดิมไว้สำหรับการวัด.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"function":"closeOnlyPointFigure","boxSize":"required input; gallery uses causal ATR(14)","reversalBoxes":3,"maxMaterializedBoxes":100000,"source":"daily close"}`

**ความเป็นปรนัย:** semi; **ข้อมูล:** daily; **repaint:** Depends on the transformation and its explicit box size; daily intrabar ambiguity is flagged.

**ข้อผิดพลาดที่พบบ่อย:** อย่าใช้แท่งสังเคราะห์เป็นราคา fill หรืออ้างว่าทราบลำดับ high/low ภายในวัน.

**ข้อจำกัด:** ข้อมูลรายวันไม่พอระบุเส้นทางในแท่งเมื่อชนหลาย box.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Local gallery: `data/ta/catalog-gallery.json` (5 seeded examples).

**Sources:** `edwards-magee-2012`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
