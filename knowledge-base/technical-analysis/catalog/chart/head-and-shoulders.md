# Head and shoulders

**ชื่อภาษาไทย:** ศีรษะและไหล่

**สถานะ:** Implemented (low_reliability)

**นิยาม:** Three confirmed swing highs: the middle head exceeds both shoulders by at least 0.5 ATR, shoulders differ by at most 0.5 ATR, and the neckline joins the two intervening troughs; confirmation is the first later close below its projected value.

**คำอธิบาย:** ยอด pivot ที่ยืนยันแล้วสามจุด โดยศีรษะสูงกว่าไหล่ทั้งสองอย่างน้อย 0.5 ATR และไหล่ต่างกันไม่เกิน 0.5 ATR; ลาก neckline เชื่อมฐานคั่นกลางและยืนยันเมื่อราคาปิดภายหลังต่ำกว่าเส้นที่ฉายไว้.

**วิธีวาด/คำนวณ:** ใช้ยอด pivot สามจุดที่ยืนยันแล้ว โดยยอดกลางสูงกว่าไหล่ตาม ATR และเชื่อมฐานคั่นกลางเป็น neckline.

**การอ่านเชิงวิชาชีพ:** วัดความสมมาตรของไหล่และความชัน neckline จากจุดที่ระบุ; candidate สมบูรณ์เมื่อปิดต่ำกว่าเส้นฉาย.

**กฎจุดยึด:** Use only strict confirmed pivots and retain their actual confirmation bars.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Confirm on the first later daily close through the fixed or interpolated neckline.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"pivotWidth":3,"minSeparation":5,"maxSeparation":60,"toleranceAtr":0.5,"headHeightAtr":0.5,"atrPeriod":14}`

**ความเป็นปรนัย:** objective; **ข้อมูล:** daily; **repaint:** Candidate geometry is built from confirmed pivots and can change before breakout confirmation.

**ข้อผิดพลาดที่พบบ่อย:** อย่าติดป้ายจากรูปร่างโดยไม่รอ neckline break และอย่าปรับไหล่หรือเส้นให้เข้ากับผลย้อนหลัง.

**ข้อจำกัด:** เส้นแบ่งรูปแบบอาจไม่มีคำตอบเดียว; หลายชนิดต้องใช้ข้อมูล intraday หรือบริบทที่นิยามไม่ได้.

**ผล synthetic benchmark:** Recall 100.00%; precision 37.50%; false positives/1,000 bars 657.41%; prefix repaint rate 0.00%.

**ตัวอย่าง:** Local gallery: `data/ta/catalog-gallery.json` (5 seeded examples).

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
