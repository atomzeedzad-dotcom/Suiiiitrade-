# Island reversal

**ชื่อภาษาไทย:** เกาะกลับตัว

**สถานะ:** Implemented

**นิยาม:** Two opposing daily gaps within ten bars isolate the intervening OHLC bars: after an upward gap, the later bar high must sit below the island low; the inverse rule defines an island bottom.

**คำอธิบาย:** เกิด gap สองครั้งในทิศตรงข้ามภายในสิบแท่งและแท่งคั่นกลางแยกจากช่วงก่อน/หลัง; หลัง gap ขึ้น high ของแท่ง gap ลงต้องต่ำกว่า low ของเกาะ ส่วนเกาะฐานใช้กฎกลับด้าน.

**วิธีวาด/คำนวณ:** หาช่องว่างสองครั้งที่สวนทางกัน โดยช่วงแท่งคั่นกลางไม่ซ้อนกับช่วงก่อนและหลังตามกฎ gap.

**การอ่านเชิงวิชาชีพ:** การเกิด gap ครั้งที่สองทำให้เห็นขอบเขต island ครบ; วันที่ยืนยันจึงเป็นวันที่ gap หลังเกิด.

**กฎจุดยึด:** Use only strict confirmed pivots and retain their actual confirmation bars.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Confirm on the second opposing gap bar.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"maxGapSeparation":10,"confirmation":"second opposing gap close"}`

**ความเป็นปรนัย:** objective; **ข้อมูล:** daily; **repaint:** Candidate geometry is built from confirmed pivots and can change before breakout confirmation.

**ข้อผิดพลาดที่พบบ่อย:** หุ้นบางตลาดไม่มี gap ระหว่างวันในทุกช่วง; อย่าแทน gap ด้วยการเคลื่อนที่ intraday ที่ไม่มีข้อมูล.

**ข้อจำกัด:** เส้นแบ่งรูปแบบอาจไม่มีคำตอบเดียว; หลายชนิดต้องใช้ข้อมูล intraday หรือบริบทที่นิยามไม่ได้.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Local gallery: `data/ta/catalog-gallery.json` (5 seeded examples).

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
