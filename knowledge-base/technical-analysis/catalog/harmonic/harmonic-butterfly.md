# Butterfly harmonic candidate

**ชื่อภาษาไทย:** บัตเตอร์ฟลาย harmonic candidate

**สถานะ:** Implemented (random_walk_false_positive_only)

**นิยาม:** Butterfly candidate applies the explicit ratio convention: B/XA=0.786±0.03; D/XA extension=1.27±0.03; BC projection candidate 2.0–2.618.

**คำอธิบาย:** บัตเตอร์ฟลาย ใช้อัตราส่วน convention ที่ระบุชัด: B/XA=0.786±0.03; D/XA extension=1.27±0.03; BC projection candidate 2.0–2.618.

**วิธีวาด/คำนวณ:** เรียง pivot ที่ยืนยันแล้วและคำนวณอัตราส่วนของแต่ละขาเทียบกับขอบเขตที่ระบุ.

**การอ่านเชิงวิชาชีพ:** แสดง candidate และตัวเลข ratio เพื่อการศึกษา โดยแยกจากการยืนยันราคา.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"ratioConvention":"B/XA=0.786±0.03; D/XA extension=1.27±0.03; BC projection candidate 2.0–2.618.","ratioTolerance":0.03,"pivotWidth":3}`

**ความเป็นปรนัย:** semi; **ข้อมูล:** daily; **repaint:** Pivot sequence is provisional until the final leg is confirmed; candidate can disappear as pivots update.

**ข้อผิดพลาดที่พบบ่อย:** อย่าขยับ pivot/tolerance หลังเห็นผล และอย่ารวม ratio variants โดยไม่นับจำนวนการลอง.

**ข้อจำกัด:** ชื่อลายมีหลายสำนักและช่วงตัวเลขต่างกัน; candidate ratio ไม่ได้พิสูจน์การกลับตัว.

**ผล synthetic benchmark:** Seeded random-walk audit only: 0 candidate false positives in 90 windows; false-positive candidates per 1,000 bars 0.00%; recall/precision were not measured.

**ตัวอย่าง:** Local gallery: `data/ta/catalog-gallery.json` (1 seeded examples).

**Sources:** `carney-butterfly`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
