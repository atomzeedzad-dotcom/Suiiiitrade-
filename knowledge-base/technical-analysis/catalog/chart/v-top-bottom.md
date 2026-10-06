# V-top/bottom

**ชื่อภาษาไทย:** ยอด/ฐานรูปตัว V

**สถานะ:** Documented only

**นิยาม:** A confirmed pivot reverses by at least 3 ATR within 10 bars, then price retraces at least 50% of that move within the next 10 bars; report the pivot break as confirmation.

**คำอธิบาย:** pivot ที่ยืนยันแล้วกลับตัวอย่างน้อย 3 ATR ภายใน 10 แท่ง จากนั้นราคาย้อนอย่างน้อย 50% ของระยะดังกล่าวภายใน 10 แท่งถัดไป; ยืนยันเมื่อราคาทะลุระดับ pivot.

**วิธีวาด/คำนวณ:** ระบุ pivot ที่กลับตัวรวดเร็วตามเกณฑ์ ATR แล้ววัดการย้อนคืนภายในจำนวนแท่งที่ประกาศ.

**การอ่านเชิงวิชาชีพ:** รูปตัว V สรุปความเร็วของการกลับทิศและการฟื้น/ย่อตามหลัง ไม่ได้ยืนยันสาเหตุของการเคลื่อนไหว.

**กฎจุดยึด:** Use only strict confirmed pivots and retain their actual confirmation bars.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Confirm on the first later daily close through the fixed or interpolated neckline.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"reversalAtr":3,"reversalBars":10,"recoveryRatio":0.5,"recoveryBars":10,"atrPeriod":14}`

**ความเป็นปรนัย:** objective; **ข้อมูล:** daily; **repaint:** Candidate geometry is built from confirmed pivots and can change before breakout confirmation.

**ข้อผิดพลาดที่พบบ่อย:** daily OHLC ไม่บอกลำดับราคาในแท่ง; อย่าเรียกจุดกลับตัวก่อน pivot ยืนยัน.

**ข้อจำกัด:** เส้นแบ่งรูปแบบอาจไม่มีคำตอบเดียว; หลายชนิดต้องใช้ข้อมูล intraday หรือบริบทที่นิยามไม่ได้.

**เหตุผลที่ยังไม่ implement:** The objective geometry and confirmation test are not implemented as a reproducible detector.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Example status: not_applicable_documented_only.

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
