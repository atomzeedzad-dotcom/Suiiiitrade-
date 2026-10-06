# Fibonacci arcs

**ชื่อภาษาไทย:** ส่วนโค้ง Fibonacci

**สถานะ:** Documented only

**นิยาม:** Draw ratio-based curves or rays from two confirmed pivots using an explicit price-to-screen-coordinate scale; displayed geometry changes with chart scaling.

**คำอธิบาย:** วาดเส้นโค้งหรือรังสีตามอัตราส่วนจาก pivot สองจุดที่ยืนยันแล้ว โดยรูปร่างบนจอขึ้นกับมาตราส่วนราคาและเวลา.

**วิธีวาด/คำนวณ:** คำนวณระดับตามอัตราส่วนที่ประกาศจากสวิงที่ยืนยันแล้ว พร้อมแสดงจุดอ้างอิง.

**การอ่านเชิงวิชาชีพ:** ใช้แสดงการแบ่งสัดส่วนระยะทางระหว่างจุดสองจุด.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"anchorRule":"last two alternating confirmed pivots","scale":"chart-coordinate dependent"}`

**ความเป็นปรนัย:** semi; **ข้อมูล:** daily; **repaint:** Confirmed swing anchors remain timestamped; most recent anchor may change when a later swing confirms.

**ข้อผิดพลาดที่พบบ่อย:** อย่าเลือกสวิงหลังเห็นผลราคา และอย่าอ้างว่าระดับเป็นแรงพยากรณ์.

**ข้อจำกัด:** การเลือก swing และชุด ratio เป็น convention; ผลไม่เป็นความน่าจะเป็นที่สอบเทียบแล้ว.

**เหตุผลที่ยังไม่ implement:** Arc/fan curvature depends on chart aspect ratio and the chosen price/time coordinate scale; no unique price-level geometry exists on daily bars.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Example status: not_applicable_documented_only.

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
