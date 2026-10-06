# Pennants

**ชื่อภาษาไทย:** ธงสามเหลี่ยม

**สถานะ:** Documented only

**นิยาม:** A pole advances at least 2 ATR over 5–20 bars; the following 5–20 bars make descending highs and ascending lows with a shrinking range; confirm on a close through either boundary.

**คำอธิบาย:** เสาธงเคลื่อนที่อย่างน้อย 2 ATR ใน 5–20 แท่ง; ช่วง 5–20 แท่งถัดมามียอดต่ำลง ฐานสูงขึ้น และช่วงราคาหด; ยืนยันเมื่อราคาปิดทะลุขอบใดขอบหนึ่ง.

**วิธีวาด/คำนวณ:** วัดเสาธงก่อน แล้วตรวจยอดที่ลดลงและฐานที่สูงขึ้นในช่วงพักตัว พร้อมเกณฑ์การหดช่วงราคา.

**การอ่านเชิงวิชาชีพ:** เพนแนนต์เป็นช่วงบีบแคบหลังการเคลื่อนไหวแรง; การปิดทะลุเป็นเหตุการณ์แยกจากการเห็นรูปทรง.

**กฎจุดยึด:** Use only strict confirmed pivots and retain their actual confirmation bars.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Confirm on the first later daily close through the fixed or interpolated neckline.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"poleBars":[5,20],"poleMoveAtr":2,"consolidationBars":[5,20],"minContraction":0.25,"atrPeriod":14}`

**ความเป็นปรนัย:** objective; **ข้อมูล:** daily; **repaint:** Candidate geometry is built from confirmed pivots and can change before breakout confirmation.

**ข้อผิดพลาดที่พบบ่อย:** อย่ารวมเพนแนนต์กับธงขนานโดยไม่มีเกณฑ์ และอย่ากำหนดเสาจากการเคลื่อนไหวภายหลัง.

**ข้อจำกัด:** เส้นแบ่งรูปแบบอาจไม่มีคำตอบเดียว; หลายชนิดต้องใช้ข้อมูล intraday หรือบริบทที่นิยามไม่ได้.

**เหตุผลที่ยังไม่ implement:** Pole and converging-bound definitions are not implemented.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Example status: not_applicable_documented_only.

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
