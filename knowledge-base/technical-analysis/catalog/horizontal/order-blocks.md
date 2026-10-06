# Order blocks

**ชื่อภาษาไทย:** บล็อกคำสั่งซื้อขาย

**สถานะ:** Implemented

**นิยาม:** The last opposite-color candle within three bars before a daily close breaks the prior 20-bar extreme with a body at least 1 ATR; wick-to-open is the candidate order-block zone.

**คำอธิบาย:** แท่งสีตรงข้ามล่าสุดภายในสามแท่งก่อนราคาปิดทะลุ high/low ย้อนหลัง 20 แท่งด้วย body อย่างน้อย 1 ATR; ช่วงไส้ถึงราคาเปิดเป็นโซน order block เบื้องต้น.

**วิธีวาด/คำนวณ:** จัดกลุ่ม high/low ที่ยืนยันแล้วตามระยะ ATR และรายงานจำนวนการแตะกับช่วงราคา.

**การอ่านเชิงวิชาชีพ:** ใช้เป็นโซนอ้างอิงจากการเกิดซ้ำในข้อมูลที่ผ่านมา.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"baseBars":3,"breakoutLookback":20,"atrPeriod":14,"displacementAtr":1,"zone":"demand=[low,open], supply=[open,high]"}`

**ความเป็นปรนัย:** objective; **ข้อมูล:** daily; **repaint:** Clusters can change as the rolling lookback receives new confirmed pivots.

**ข้อผิดพลาดที่พบบ่อย:** อย่าแสดงราคาเฉลี่ยเป็นเส้นแม่นยำเกินข้อมูล และระบุว่า touch มาจาก daily highs/lows.

**ข้อจำกัด:** Daily OHLCV cannot reveal actual unfilled orders or participant intent; these are geometric candidate zones only.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Local gallery: `data/ta/catalog-gallery.json` (5 seeded examples).

**Sources:** `edwards-magee-2012`, `osler-2000-sr`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
