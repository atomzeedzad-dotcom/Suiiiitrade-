# Kernel-density level peaks

**ชื่อภาษาไทย:** จุดยอดระดับราคาจาก KDE

**สถานะ:** Implemented

**นิยาม:** Local maxima of a Gaussian kernel density estimate over confirmed daily pivot prices; bandwidth is a fixed multiple of causal ATR.

**คำอธิบาย:** หาจุดสูงสุดเฉพาะที่ของ kernel density แบบ Gaussian จากราคาของ pivot รายวันที่ยืนยันแล้ว โดยกำหนด bandwidth เป็นสัดส่วนของ ATR ที่คำนวณย้อนหลัง.

**วิธีวาด/คำนวณ:** จัดกลุ่ม high/low ที่ยืนยันแล้วตามระยะ ATR และรายงานจำนวนการแตะกับช่วงราคา.

**การอ่านเชิงวิชาชีพ:** ใช้เป็นโซนอ้างอิงจากการเกิดซ้ำในข้อมูลที่ผ่านมา.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"bandwidthAtr":0.5,"pivotWidth":3,"lookback":252,"minPivots":2}`

**ความเป็นปรนัย:** objective; **ข้อมูล:** daily; **repaint:** Clusters can change as the rolling lookback receives new confirmed pivots.

**ข้อผิดพลาดที่พบบ่อย:** อย่าแสดงราคาเฉลี่ยเป็นเส้นแม่นยำเกินข้อมูล และระบุว่า touch มาจาก daily highs/lows.

**ข้อจำกัด:** จำนวนแตะขึ้นกับ lookback และ tolerance; ไม่เท่ากับหลักฐานว่าราคาจะตอบสนอง.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Local gallery: `data/ta/catalog-gallery.json` (5 seeded examples).

**Sources:** `edwards-magee-2012`, `osler-2000-sr`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
