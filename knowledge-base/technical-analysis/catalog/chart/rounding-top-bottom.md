# Rounding top/bottom

**ชื่อภาษาไทย:** ยอด/ฐานโค้งมน

**สถานะ:** Documented only

**นิยาม:** Across 40–120 bars, fit a quadratic curve to closes and require a single extremum within the middle third plus monotonic first differences on either side within a 0.5 ATR tolerance; confirm at the later range boundary break.

**คำอธิบาย:** ใช้ราคาปิด 40–120 แท่ง fit เส้นโค้งกำลังสอง ต้องมีจุดสุดขั้วเดียวในช่วงหนึ่งในสามกลางและการเปลี่ยนแปลงก่อน/หลังส่วนใหญ่เป็นทิศเดียวภายใน tolerance 0.5 ATR; ยืนยันเมื่อราคาทะลุกรอบภายหลัง.

**วิธีวาด/คำนวณ:** fit รูปโค้งบนราคาปิดในหน้าต่างคงที่ ตรวจตำแหน่งจุดสุดขั้วและการเปลี่ยนแปลงก่อน/หลังตาม tolerance.

**การอ่านเชิงวิชาชีพ:** ใช้สรุปการเปลี่ยนผ่านที่ค่อยเป็นค่อยไป; การทะลุกรอบภายหลังแยกจากการ fit รูปร่าง.

**กฎจุดยึด:** Use only strict confirmed pivots and retain their actual confirmation bars.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Confirm on the first later daily close through the fixed or interpolated neckline.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"lookback":[40,120],"middleThirdExtremum":true,"toleranceAtr":0.5,"confirmation":"range boundary close"}`

**ความเป็นปรนัย:** objective; **ข้อมูล:** daily; **repaint:** Candidate geometry is built from confirmed pivots and can change before breakout confirmation.

**ข้อผิดพลาดที่พบบ่อย:** เส้นโค้งไวต่อ lookback และ outlier; ค่า fit สูงไม่ได้แปลว่ารูปแบบทำนายได้.

**ข้อจำกัด:** เส้นแบ่งรูปแบบอาจไม่มีคำตอบเดียว; หลายชนิดต้องใช้ข้อมูล intraday หรือบริบทที่นิยามไม่ได้.

**เหตุผลที่ยังไม่ implement:** The objective geometry and confirmation test are not implemented as a reproducible detector.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Example status: not_applicable_documented_only.

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
