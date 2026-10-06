# Rising wedge

**ชื่อภาษาไทย:** ลิ่มขาขึ้น

**สถานะ:** Documented only

**นิยาม:** Confirmed highs and lows both rise, but the support slope exceeds the resistance slope so the vertical range narrows; require two touches per boundary and a close below support for breakdown.

**คำอธิบาย:** pivot high และ low ที่ยืนยันแล้วสูงขึ้นทั้งคู่ แต่ความชันแนวรับมากกว่าแนวต้านจนช่วงราคาหด; ต้องมีจุดแตะอย่างน้อยสองจุดต่อขอบและปิดต่ำกว่าแนวรับจึงยืนยัน breakdown.

**วิธีวาด/คำนวณ:** ลากขอบผ่านยอดและฐานที่สูงขึ้นทั้งคู่ โดยขอบล่างชันกว่าจนช่องแคบลง; กำหนดการปิดต่ำกว่าขอบเป็น breakdown.

**การอ่านเชิงวิชาชีพ:** รูปทรงแสดงการบีบตัวขณะราคาไต่ขึ้น; detector นี้ยังถูกพักเพราะไม่ผ่าน recall benchmark ที่ประกาศ.

**กฎจุดยึด:** Use only strict confirmed pivots and retain their actual confirmation bars.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Confirm on the first later daily close through the fixed or interpolated neckline.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"lookback":100,"pivotWidth":2,"minTouches":2,"toleranceAtr":0.5,"minContraction":0.25,"atrPeriod":14}`

**ความเป็นปรนัย:** objective; **ข้อมูล:** daily; **repaint:** Candidate geometry is built from confirmed pivots and can change before breakout confirmation.

**ข้อผิดพลาดที่พบบ่อย:** อย่าเปิดใช้ candidate นี้เป็นผลจาก detector และอย่าแปลรูปทรงเป็นสัญญาณกลับตัว.

**ข้อจำกัด:** เส้นแบ่งรูปแบบอาจไม่มีคำตอบเดียว; หลายชนิดต้องใช้ข้อมูล intraday หรือบริบทที่นิยามไม่ได้.

**เหตุผลที่ยังไม่ implement:** The current detector did not identify the injected rising-wedge geometry in the seeded benchmark.

**ผล synthetic benchmark:** Recall 1.11%; precision 14.29%; false positives/1,000 bars 27.78%; prefix repaint rate 98.17%.

**ตัวอย่าง:** Local gallery: `data/ta/catalog-gallery.json` (5 seeded examples).

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
