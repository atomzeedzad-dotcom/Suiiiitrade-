# Inverse head and shoulders

**ชื่อภาษาไทย:** ศีรษะและไหล่กลับหัว

**สถานะ:** Implemented (low_reliability)

**นิยาม:** Three confirmed swing lows: the middle head is below both shoulders by at least 0.5 ATR, shoulders differ by at most 0.5 ATR, and the neckline joins the two intervening peaks; confirmation is the first later close above its projected value.

**คำอธิบาย:** ฐาน pivot ที่ยืนยันแล้วสามจุด โดยศีรษะต่ำกว่าไหล่ทั้งสองอย่างน้อย 0.5 ATR และไหล่ต่างกันไม่เกิน 0.5 ATR; ลาก neckline เชื่อมยอดคั่นกลางและยืนยันเมื่อราคาปิดภายหลังสูงกว่าเส้นที่ฉายไว้.

**วิธีวาด/คำนวณ:** ใช้ฐาน pivot สามจุด โดยฐานกลางต่ำกว่าไหล่ตาม ATR และเชื่อมยอดคั่นกลางเป็น neckline.

**การอ่านเชิงวิชาชีพ:** เป็นเรขาคณิตกลับด้านของ H&S; วันที่ปิดเหนือ neckline ใช้ยืนยันภายหลัง.

**กฎจุดยึด:** Use only strict confirmed pivots and retain their actual confirmation bars.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Confirm on the first later daily close through the fixed or interpolated neckline.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"pivotWidth":3,"minSeparation":5,"maxSeparation":60,"toleranceAtr":0.5,"headHeightAtr":0.5,"atrPeriod":14}`

**ความเป็นปรนัย:** objective; **ข้อมูล:** daily; **repaint:** Candidate geometry is built from confirmed pivots and can change before breakout confirmation.

**ข้อผิดพลาดที่พบบ่อย:** อย่าสับสนระหว่างฐานสามจุดกับการยืนยัน breakout และบันทึกวันยืนยันจริง.

**ข้อจำกัด:** เส้นแบ่งรูปแบบอาจไม่มีคำตอบเดียว; หลายชนิดต้องใช้ข้อมูล intraday หรือบริบทที่นิยามไม่ได้.

**ผล synthetic benchmark:** Recall 100.00%; precision 43.90%; false positives/1,000 bars 513.89%; prefix repaint rate 0.00%.

**ตัวอย่าง:** Local gallery: `data/ta/catalog-gallery.json` (5 seeded examples).

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
