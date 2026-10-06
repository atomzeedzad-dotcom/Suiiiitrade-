# Triple bottom

**ชื่อภาษาไทย:** ฐานสามชั้น

**สถานะ:** Implemented

**นิยาม:** Three confirmed swing lows within 0.5 ATR across the declared spacing range, with an upper intervening neckline; confirmed by the first later close above that neckline.

**คำอธิบาย:** ฐาน pivot ที่ยืนยันแล้วสามจุดอยู่ห่างกันไม่เกิน 0.5 ATR ภายในช่วงแท่งที่กำหนด ใช้จุดสูงคั่นเป็น neckline และยืนยันเมื่อราคาปิดภายหลังสูงกว่า neckline ครั้งแรก.

**วิธีวาด/คำนวณ:** หา pivot low สามจุดที่ยืนยันแล้วใกล้กัน ใช้ยอดระหว่างฐานเป็น neckline และยืนยันเมื่อปิดเหนือเส้น.

**การอ่านเชิงวิชาชีพ:** แยกการทดสอบฐานแต่ละครั้งจากเหตุการณ์ที่ราคาปิดผ่าน neckline.

**กฎจุดยึด:** Use only strict confirmed pivots and retain their actual confirmation bars.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Confirm on the first later daily close through the fixed or interpolated neckline.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"pivotWidth":3,"minSeparation":5,"maxSeparation":60,"toleranceAtr":0.5,"headHeightAtr":0.5,"atrPeriod":14}`

**ความเป็นปรนัย:** objective; **ข้อมูล:** daily; **repaint:** Candidate geometry is built from confirmed pivots and can change before breakout confirmation.

**ข้อผิดพลาดที่พบบ่อย:** อย่ากำหนด tolerance หลังเห็นการฟื้น และระวังชุด pivot ที่ซ้อนกัน.

**ข้อจำกัด:** เส้นแบ่งรูปแบบอาจไม่มีคำตอบเดียว; หลายชนิดต้องใช้ข้อมูล intraday หรือบริบทที่นิยามไม่ได้.

**ผล synthetic benchmark:** Recall 100.00%; precision 50.28%; false positives/1,000 bars 351.85%; prefix repaint rate 0.00%.

**ตัวอย่าง:** Local gallery: `data/ta/catalog-gallery.json` (5 seeded examples).

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
