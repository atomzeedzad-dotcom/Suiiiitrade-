# Supply and demand zones

**ชื่อภาษาไทย:** โซนอุปสงค์และอุปทาน

**สถานะ:** Implemented

**นิยาม:** The last opposite-color base candle before a later close moves beyond its high/low by at least 1 ATR; its wick-to-open range is retained as a candidate zone.

**คำอธิบาย:** แท่งฐานสีตรงข้ามล่าสุดก่อนราคาปิดเคลื่อนผ่าน high/low ของแท่งนั้นอย่างน้อย 1 ATR โดยเก็บช่วงไส้ถึงราคาเปิดเป็นโซนเบื้องต้น.

**วิธีวาด/คำนวณ:** จัดกลุ่ม high/low ที่ยืนยันแล้วตามระยะ ATR และรายงานจำนวนการแตะกับช่วงราคา.

**การอ่านเชิงวิชาชีพ:** ใช้เป็นโซนอ้างอิงจากการเกิดซ้ำในข้อมูลที่ผ่านมา.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"baseBars":3,"atrPeriod":14,"displacementAtr":1,"zone":"demand=[low,open], supply=[open,high]"}`

**ความเป็นปรนัย:** objective; **ข้อมูล:** daily; **repaint:** Clusters can change as the rolling lookback receives new confirmed pivots.

**ข้อผิดพลาดที่พบบ่อย:** อย่าแสดงราคาเฉลี่ยเป็นเส้นแม่นยำเกินข้อมูล และระบุว่า touch มาจาก daily highs/lows.

**ข้อจำกัด:** Daily OHLCV cannot reveal actual unfilled orders or participant intent; these are geometric candidate zones only.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Local gallery: `data/ta/catalog-gallery.json` (5 seeded examples).

**Sources:** `edwards-magee-2012`, `osler-2000-sr`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
