# Descending triangle

**ชื่อภาษาไทย:** สามเหลี่ยมขาลง

**สถานะ:** Documented only (low_reliability)

**นิยาม:** At least two confirmed swing highs cluster within 0.5 ATR while at least two confirmed swing lows descend by at least 0.5 ATR across the same window; report a close below projected support as the breakdown.

**คำอธิบาย:** มี pivot high ที่ยืนยันแล้วอย่างน้อยสองจุดอยู่ในช่วง 0.5 ATR ขณะที่ pivot low อย่างน้อยสองจุดลดต่ำลงรวมอย่างน้อย 0.5 ATR ในหน้าต่างเดียวกัน; รายงานราคาปิดใต้แนวรับที่ฉายเป็นการ breakdown.

**วิธีวาด/คำนวณ:** ใช้ฐาน pivot ที่ใกล้ระดับรับคงที่ร่วมกับยอด pivot ที่ลดต่ำลง แล้วเทียบราคาปิดกับแนวรับที่ฉายจากข้อมูลก่อนหน้า.

**การอ่านเชิงวิชาชีพ:** ฐานคงที่กับยอดที่ต่ำลงเป็นลักษณะเรขาคณิต; ผลลัพธ์ยังไม่ระบุทิศทางจนกว่าจะมี close-break.

**กฎจุดยึด:** Use only strict confirmed pivots and retain their actual confirmation bars.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Confirm on the first later daily close through the fixed or interpolated neckline.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"lookback":100,"pivotWidth":2,"toleranceAtr":0.5,"minTouches":2,"atrPeriod":14}`

**ความเป็นปรนัย:** objective; **ข้อมูล:** daily; **repaint:** Candidate geometry is built from confirmed pivots and can change before breakout confirmation.

**ข้อผิดพลาดที่พบบ่อย:** อย่านับ wick หลุดเป็น breakdown และอย่าละเลยการเปลี่ยนระดับแนวรับตามเวลา.

**ข้อจำกัด:** เส้นแบ่งรูปแบบอาจไม่มีคำตอบเดียว; หลายชนิดต้องใช้ข้อมูล intraday หรือบริบทที่นิยามไม่ได้.

**เหตุผลที่ยังไม่ implement:** Synthetic ground-truth benchmark did not meet the predeclared recall threshold of 0.70; keep detector disabled pending a frozen improvement.

**ผล synthetic benchmark:** Recall 64.44%; precision 93.55%; false positives/1,000 bars 18.52%; prefix repaint rate 89.78%.

**ตัวอย่าง:** Local gallery: `data/ta/catalog-gallery.json` (5 seeded examples).

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
