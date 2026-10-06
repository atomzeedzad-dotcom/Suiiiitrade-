# Triple top

**ชื่อภาษาไทย:** ยอดสามชั้น

**สถานะ:** Implemented (low_reliability)

**นิยาม:** Three confirmed swing highs within 0.5 ATR across the declared spacing range, with a lower intervening neckline; confirmed by the first later close below that neckline.

**คำอธิบาย:** ยอด pivot ที่ยืนยันแล้วสามจุดอยู่ห่างกันไม่เกิน 0.5 ATR ภายในช่วงแท่งที่กำหนด ใช้จุดต่ำคั่นเป็น neckline และยืนยันเมื่อราคาปิดภายหลังต่ำกว่า neckline ครั้งแรก.

**วิธีวาด/คำนวณ:** หา pivot high สามจุดที่ยืนยันแล้วภายใน tolerance เดียวกัน ใช้ฐานต่ำระหว่างยอดเป็น neckline และรอ close-break.

**การอ่านเชิงวิชาชีพ:** candidate จะยืนยันเมื่อราคาปิดต่ำกว่า neckline ที่กำหนดจากข้อมูลก่อนหน้า.

**กฎจุดยึด:** Use only strict confirmed pivots and retain their actual confirmation bars.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Confirm on the first later daily close through the fixed or interpolated neckline.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"pivotWidth":3,"minSeparation":5,"maxSeparation":60,"toleranceAtr":0.5,"headHeightAtr":0.5,"atrPeriod":14}`

**ความเป็นปรนัย:** objective; **ข้อมูล:** daily; **repaint:** Candidate geometry is built from confirmed pivots and can change before breakout confirmation.

**ข้อผิดพลาดที่พบบ่อย:** ยอดสามจุดอาจสร้างหลายชุดที่ทับซ้อน; นับทุกชุดตามกฎเดียวกันและอย่าเลือกเฉพาะชุดที่สำเร็จ.

**ข้อจำกัด:** เส้นแบ่งรูปแบบอาจไม่มีคำตอบเดียว; หลายชนิดต้องใช้ข้อมูล intraday หรือบริบทที่นิยามไม่ได้.

**ผล synthetic benchmark:** Recall 100.00%; precision 47.12%; false positives/1,000 bars 388.89%; prefix repaint rate 0.00%.

**ตัวอย่าง:** Local gallery: `data/ta/catalog-gallery.json` (5 seeded examples).

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
