# Rectangle

**ชื่อภาษาไทย:** กรอบสี่เหลี่ยม

**สถานะ:** Implemented

**นิยาม:** At least two confirmed pivot highs cluster within 0.5 ATR of the top and two confirmed pivot lows cluster within 0.5 ATR of the bottom; a close 0.1 ATR beyond the prior range confirms a breakout.

**คำอธิบาย:** มี pivot high ที่ยืนยันแล้วอย่างน้อยสองจุดใกล้ขอบบนภายใน 0.5 ATR และ pivot low อย่างน้อยสองจุดใกล้ขอบล่าง; ราคาปิดทะลุกรอบเดิม 0.1 ATR จึงยืนยัน.

**วิธีวาด/คำนวณ:** รวมยอดและฐาน pivot ที่ยืนยันแล้วเป็นขอบบน/ล่าง; ตรวจ breakout ด้วยราคาปิดเทียบกรอบเดิมและ buffer ATR.

**การอ่านเชิงวิชาชีพ:** กรอบสี่เหลี่ยมสรุประดับที่ราคากลับเข้าออกหลายครั้ง; การปิดนอกกรอบคือเงื่อนไขยืนยันที่แยกกัน.

**กฎจุดยึด:** Use only strict confirmed pivots and retain their actual confirmation bars.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** First close at least 0.1 ATR beyond the prior range.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"lookback":60,"pivotWidth":2,"toleranceAtr":0.5,"breakoutAtr":0.1,"minTouches":2,"atrPeriod":14}`

**ความเป็นปรนัย:** objective; **ข้อมูล:** daily; **repaint:** Candidate geometry is built from confirmed pivots and can change before breakout confirmation.

**ข้อผิดพลาดที่พบบ่อย:** อย่านับการแตะระดับเป็นจำนวนอิสระเมื่อหลาย pivot อยู่ติดกัน และอย่าเลื่อนกรอบหลัง breakout.

**ข้อจำกัด:** เส้นแบ่งรูปแบบอาจไม่มีคำตอบเดียว; หลายชนิดต้องใช้ข้อมูล intraday หรือบริบทที่นิยามไม่ได้.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Local gallery: `data/ta/catalog-gallery.json` (5 seeded examples).

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
