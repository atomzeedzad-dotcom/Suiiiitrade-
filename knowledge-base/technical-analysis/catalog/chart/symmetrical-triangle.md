# Symmetrical triangle

**ชื่อภาษาไทย:** สามเหลี่ยมสมมาตร

**สถานะ:** Documented only (low_reliability)

**นิยาม:** At least two confirmed highs descend and two confirmed lows ascend; fit one line per side, require the vertical range to contract by at least 25%, and confirm only at a close outside either boundary.

**คำอธิบาย:** มี pivot high ที่ยืนยันแล้วอย่างน้อยสองจุดลดลงและ pivot low อย่างน้อยสองจุดสูงขึ้น; ลากเส้นทั้งสองด้าน กำหนดให้ช่วงราคาหดอย่างน้อย 25% และยืนยันเมื่อราคาปิดทะลุด้านใดด้านหนึ่ง.

**วิธีวาด/คำนวณ:** ลากขอบบนผ่านยอดที่ลดลงและขอบล่างผ่านฐานที่สูงขึ้น พร้อมตรวจว่าช่วงระหว่างขอบหดตาม threshold.

**การอ่านเชิงวิชาชีพ:** รูปทรงแสดงการบีบแคบของช่วงแกว่ง; รอ close นอกขอบเพื่อบันทึกการยืนยัน.

**กฎจุดยึด:** Use only strict confirmed pivots and retain their actual confirmation bars.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Confirm on the first later daily close through the fixed or interpolated neckline.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"lookback":100,"pivotWidth":2,"toleranceAtr":0.5,"minTouches":2,"minContraction":0.25,"atrPeriod":14}`

**ความเป็นปรนัย:** objective; **ข้อมูล:** daily; **repaint:** Candidate geometry is built from confirmed pivots and can change before breakout confirmation.

**ข้อผิดพลาดที่พบบ่อย:** อย่าคาดเดาทิศทางจากรูปสามเหลี่ยมเพียงอย่างเดียว และระบุว่าขอบคำนวณจาก pivot หรือ wick.

**ข้อจำกัด:** เส้นแบ่งรูปแบบอาจไม่มีคำตอบเดียว; หลายชนิดต้องใช้ข้อมูล intraday หรือบริบทที่นิยามไม่ได้.

**เหตุผลที่ยังไม่ implement:** Synthetic ground-truth benchmark did not meet the predeclared recall threshold of 0.70; keep detector disabled pending a frozen improvement.

**ผล synthetic benchmark:** Recall 66.67%; precision 85.71%; false positives/1,000 bars 46.30%; prefix repaint rate 83.42%.

**ตัวอย่าง:** Local gallery: `data/ta/catalog-gallery.json` (5 seeded examples).

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
