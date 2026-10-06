# Channel breakout

**ชื่อภาษาไทย:** การทะลุ channel

**สถานะ:** Implemented

**นิยาม:** Fit a linear regression channel with two residual standard deviations on the prior 60 daily closes; confirm when the current close is at least 0.1 ATR outside the prior upper or lower channel.

**คำอธิบาย:** คำนวณ linear regression channel ±2 standard deviations จากราคาปิด 60 วันก่อนหน้า; ยืนยันเมื่อราคาปิดวันนี้อยู่นอกขอบ channel เดิมอย่างน้อย 0.1 ATR.

**วิธีวาด/คำนวณ:** fit channel จากราคาปิดย้อนหลังตาม lookback แล้วเทียบ close ปัจจุบันกับขอบเดิมที่คำนวณก่อนแท่งปัจจุบัน.

**การอ่านเชิงวิชาชีพ:** แยกตำแหน่งปิดนอก channel ออกจากการสร้าง channel และคำนวณทั้งสองอย่างด้วยข้อมูลที่ทราบ ณ วันนั้น.

**กฎจุดยึด:** Use only strict confirmed pivots and retain their actual confirmation bars.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Current close is at least 0.1 ATR outside the channel fit on prior bars.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"lookback":60,"scale":"linear","deviations":2,"breakoutAtr":0.1,"atrPeriod":14}`

**ความเป็นปรนัย:** objective; **ข้อมูล:** daily; **repaint:** Candidate geometry is built from confirmed pivots and can change before breakout confirmation.

**ข้อผิดพลาดที่พบบ่อย:** อย่า fit channel รวมแท่ง breakout เอง และระบุสเกลกับตัวคูณ residual ทุกครั้ง.

**ข้อจำกัด:** เส้นแบ่งรูปแบบอาจไม่มีคำตอบเดียว; หลายชนิดต้องใช้ข้อมูล intraday หรือบริบทที่นิยามไม่ได้.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Local gallery: `data/ta/catalog-gallery.json` (5 seeded examples).

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
