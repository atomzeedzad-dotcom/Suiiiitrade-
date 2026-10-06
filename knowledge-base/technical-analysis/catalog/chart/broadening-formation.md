# Broadening formation

**ชื่อภาษาไทย:** รูปแบบขยายกว้าง

**สถานะ:** Documented only

**นิยาม:** At least three confirmed highs rise successively and three confirmed lows fall successively over 20–120 bars; the outer range must expand by at least 1 ATR; confirm only after a close outside the latest boundary.

**คำอธิบาย:** pivot high ที่ยืนยันแล้วอย่างน้อยสามจุดสูงขึ้นต่อเนื่องและ pivot low สามจุดต่ำลงต่อเนื่องใน 20–120 แท่ง; ช่วงระหว่างขอบต้องขยายอย่างน้อย 1 ATR; ยืนยันเมื่อราคาปิดทะลุขอบล่าสุด.

**วิธีวาด/คำนวณ:** ตรวจยอดสูงขึ้นและฐานต่ำลงจาก pivot หลายจุด พร้อมวัดการขยายของช่วงราคาในหน้าต่างที่กำหนด.

**การอ่านเชิงวิชาชีพ:** กรอบที่กว้างขึ้นบ่งชี้ช่วงแกว่งที่เพิ่ม; บันทึก close นอกขอบล่าสุดเป็นเหตุการณ์ยืนยัน.

**กฎจุดยึด:** Use only strict confirmed pivots and retain their actual confirmation bars.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Confirm on the first later daily close through the fixed or interpolated neckline.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"lookback":[20,120],"minPivotsPerSide":3,"minRangeExpansionAtr":1,"atrPeriod":14}`

**ความเป็นปรนัย:** objective; **ข้อมูล:** daily; **repaint:** Candidate geometry is built from confirmed pivots and can change before breakout confirmation.

**ข้อผิดพลาดที่พบบ่อย:** อย่าใช้ pivot ที่ยังไม่ยืนยัน และอย่ามองการแกว่งกว้างเป็นหลักฐานของทิศทาง.

**ข้อจำกัด:** เส้นแบ่งรูปแบบอาจไม่มีคำตอบเดียว; หลายชนิดต้องใช้ข้อมูล intraday หรือบริบทที่นิยามไม่ได้.

**เหตุผลที่ยังไม่ implement:** The objective geometry and confirmation test are not implemented as a reproducible detector.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Example status: not_applicable_documented_only.

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
