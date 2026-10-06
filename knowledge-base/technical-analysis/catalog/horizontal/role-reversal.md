# Role-reversal levels

**ชื่อภาษาไทย:** ระดับสลับบทบาทรับต้าน

**สถานะ:** Implemented

**นิยาม:** A confirmed prior pivot level is crossed by a daily close at least 0.25 ATR beyond the level, then retested within 20 bars and held on the new side.

**คำอธิบาย:** ระดับ pivot เดิมที่ยืนยันแล้วถูกปิดทะลุอย่างน้อย 0.25 ATR จากนั้นราคากลับมาทดสอบภายใน 20 แท่งและปิดยืนฝั่งใหม่.

**วิธีวาด/คำนวณ:** จัดกลุ่ม high/low ที่ยืนยันแล้วตามระยะ ATR และรายงานจำนวนการแตะกับช่วงราคา.

**การอ่านเชิงวิชาชีพ:** ใช้เป็นโซนอ้างอิงจากการเกิดซ้ำในข้อมูลที่ผ่านมา.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"pivotWidth":3,"breakoutAtr":0.25,"touchAtr":0.5,"retestWindow":20}`

**ความเป็นปรนัย:** objective; **ข้อมูล:** daily; **repaint:** Clusters can change as the rolling lookback receives new confirmed pivots.

**ข้อผิดพลาดที่พบบ่อย:** อย่าแสดงราคาเฉลี่ยเป็นเส้นแม่นยำเกินข้อมูล และระบุว่า touch มาจาก daily highs/lows.

**ข้อจำกัด:** จำนวนแตะขึ้นกับ lookback และ tolerance; ไม่เท่ากับหลักฐานว่าราคาจะตอบสนอง.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Local gallery: `data/ta/catalog-gallery.json` (5 seeded examples).

**Sources:** `edwards-magee-2012`, `osler-2000-sr`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
