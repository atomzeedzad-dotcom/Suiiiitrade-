# Wyckoff phase checklist

**ชื่อภาษาไทย:** รายการตรวจ phase แบบ Wyckoff

**สถานะ:** Documented only

**นิยาม:** A named price/volume method with an explicit daily-data availability rule.

**คำอธิบาย:** แนวทางราคาหรือปริมาณที่ระบุข้อจำกัดของข้อมูลรายวันไว้ชัดเจน.

**วิธีวาด/คำนวณ:** รายงาน checklist ที่คำนวณได้ เช่น range, spread, close location และการทดสอบขอบช่วง.

**การอ่านเชิงวิชาชีพ:** ใช้เป็นรายการสังเกตการณ์แยกจากการระบุ phase ด้วยดุลยพินิจ.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"status":"not_standardized","reason":"No canonical parameter set is specified for this documented-only method."}`

**ความเป็นปรนัย:** semi; **ข้อมูล:** daily; **repaint:** Rule candidates are timestamped on the observed bar; phase labels remain non-machine conclusions.

**ข้อผิดพลาดที่พบบ่อย:** อย่ารวม checklist หลายข้อเป็นชื่อ phase ที่แน่นอนโดยไม่มีผู้ตรวจ.

**ข้อจำกัด:** บริบท Wyckoff และ VSA ใช้ดุลยพินิจ; daily bars ไม่มี intraday spread/tick sequence.

**เหตุผลที่ยังไม่ implement:** No causal detector is implemented because daily OHLCV does not establish a unique, reproducible definition.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Example status: not_applicable_documented_only.

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
