# Diamond pattern

**ชื่อภาษาไทย:** รูปแบบเพชร

**สถานะ:** Documented only

**นิยาม:** A broadening phase is followed by a contracting phase: confirmed pivot range expands at least 1 ATR, then each side slope converges for at least two pivots; confirm at a close beyond the final boundary.

**คำอธิบาย:** ช่วงแรก pivot high/low ขยายกรอบอย่างน้อย 1 ATR จากนั้นความชันสองด้านบรรจบและหดต่อเนื่องอย่างน้อยสอง pivot; ยืนยันเมื่อราคาปิดทะลุขอบสุดท้าย.

**วิธีวาด/คำนวณ:** ตรวจช่วงขยายก่อน แล้วตามด้วยยอดและฐานที่บรรจบ โดยใช้ pivot และหน้าต่างเดียวกันตลอดรูปทรง.

**การอ่านเชิงวิชาชีพ:** ไดมอนด์รวมช่วงผันผวนกว้างกับช่วงหดตัว; เส้นขอบที่ปิดทะลุจึงเป็นเหตุการณ์แยก.

**กฎจุดยึด:** Use only strict confirmed pivots and retain their actual confirmation bars.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Confirm on the first later daily close through the fixed or interpolated neckline.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"lookback":[40,160],"expansionAtr":1,"minPivotsPerPhase":2,"confirmation":"close beyond final boundary"}`

**ความเป็นปรนัย:** objective; **ข้อมูล:** daily; **repaint:** Candidate geometry is built from confirmed pivots and can change before breakout confirmation.

**ข้อผิดพลาดที่พบบ่อย:** รูปทรงผสมทำให้การเลือกจุดยึดมีอิสระสูง; เปิดเผยทุก pivot และกฎทั้งสองช่วง.

**ข้อจำกัด:** เส้นแบ่งรูปแบบอาจไม่มีคำตอบเดียว; หลายชนิดต้องใช้ข้อมูล intraday หรือบริบทที่นิยามไม่ได้.

**เหตุผลที่ยังไม่ implement:** The objective geometry and confirmation test are not implemented as a reproducible detector.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Example status: not_applicable_documented_only.

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
