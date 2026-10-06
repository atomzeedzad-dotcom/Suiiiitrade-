# Daily volume-weighted zones

**ชื่อภาษาไทย:** โซนถ่วงน้ำหนักปริมาณรายวัน

**สถานะ:** Implemented

**นิยาม:** Approximate daily volume zones formed by spreading each daily bar’s volume uniformly across equal-width price bins covering its low-to-high range.

**คำอธิบาย:** ประมาณโซนปริมาณรายวันโดยแบ่ง volume ของแต่ละแท่งเท่ากันตาม bins ราคาที่ครอบคลุมช่วง low ถึง high ของวันนั้น.

**วิธีวาด/คำนวณ:** จัดกลุ่ม high/low ที่ยืนยันแล้วตามระยะ ATR และรายงานจำนวนการแตะกับช่วงราคา.

**การอ่านเชิงวิชาชีพ:** ใช้เป็นโซนอ้างอิงจากการเกิดซ้ำในข้อมูลที่ผ่านมา.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"lookback":60,"binAtr":0.5,"maxZones":8,"distribution":"uniform over each bar low-high range"}`

**ความเป็นปรนัย:** objective; **ข้อมูล:** daily; **repaint:** Each historical zone uses only daily OHLCV through the as-of date; price allocation inside a daily bar is approximate.

**ข้อผิดพลาดที่พบบ่อย:** อย่าแสดงราคาเฉลี่ยเป็นเส้นแม่นยำเกินข้อมูล และระบุว่า touch มาจาก daily highs/lows.

**ข้อจำกัด:** The uniform low-to-high allocation does not recover intraday volume-at-price; do not interpret it as a market profile.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Local gallery: `data/ta/catalog-gallery.json` (5 seeded examples).

**Sources:** `edwards-magee-2012`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
