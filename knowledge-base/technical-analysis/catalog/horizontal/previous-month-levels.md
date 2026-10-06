# Previous-month high/low

**ชื่อภาษาไทย:** จุดสูงต่ำเดือนก่อน

**สถานะ:** Implemented

**นิยาม:** High and low of the last completed calendar month, aggregated from daily OHLC bars before the as-of month.

**คำอธิบาย:** จุดสูงและต่ำของเดือนปฏิทินก่อนหน้าที่จบแล้ว รวมจาก OHLC รายวันก่อนเดือนอ้างอิง.

**วิธีวาด/คำนวณ:** จัดกลุ่ม high/low ที่ยืนยันแล้วตามระยะ ATR และรายงานจำนวนการแตะกับช่วงราคา.

**การอ่านเชิงวิชาชีพ:** ใช้เป็นโซนอ้างอิงจากการเกิดซ้ำในข้อมูลที่ผ่านมา.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"period":"monthly","aggregation":"calendar month","asOfRule":"strictly before current month"}`

**ความเป็นปรนัย:** objective; **ข้อมูล:** daily; **repaint:** Clusters can change as the rolling lookback receives new confirmed pivots.

**ข้อผิดพลาดที่พบบ่อย:** อย่าแสดงราคาเฉลี่ยเป็นเส้นแม่นยำเกินข้อมูล และระบุว่า touch มาจาก daily highs/lows.

**ข้อจำกัด:** จำนวนแตะขึ้นกับ lookback และ tolerance; ไม่เท่ากับหลักฐานว่าราคาจะตอบสนอง.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Local gallery: `data/ta/catalog-gallery.json` (5 seeded examples).

**Sources:** `tradingview-pivot-standard-2026`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
