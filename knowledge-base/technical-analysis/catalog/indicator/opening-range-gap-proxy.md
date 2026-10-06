# Daily opening-gap proxy

**ชื่อภาษาไทย:** ตัวแทน opening range จาก gap รายวัน

**สถานะ:** Documented only

**นิยาม:** Causal daily-bar volatility/range transform with predeclared windows.

**คำอธิบาย:** ตัวแปลงความผันผวนหรือช่วงราคาแบบรายวันที่ใช้หน้าต่างกำหนดไว้.

**วิธีวาด/คำนวณ:** ระบุข้อมูลที่ต้องใช้และเหตุผลที่ข้อมูลปัจจุบันสร้างผลลัพธ์ที่ซื่อสัตย์ไม่ได้.

**การอ่านเชิงวิชาชีพ:** เป็นบันทึกขอบเขตข้อมูลสำหรับผู้ใช้.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"status":"not_standardized","reason":"A daily candle has no intraday opening range; only the overnight gap is observable."}`

**ความเป็นปรนัย:** subjective; **ข้อมูล:** intraday; **repaint:** Unavailable or manual; no machine output is emitted from daily OHLCV.

**ข้อผิดพลาดที่พบบ่อย:** อย่าประมาณข้อมูล intraday หรือ order flow จาก OHLCV รายวัน.

**ข้อจำกัด:** ไม่มีข้อมูลความละเอียดที่จำเป็นใน corpus ปัจจุบัน.

**เหตุผลที่ยังไม่ implement:** A daily candle has no intraday opening range; only the overnight gap is observable.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Example status: not_applicable_documented_only.

**Sources:** `edwards-magee-2012`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
