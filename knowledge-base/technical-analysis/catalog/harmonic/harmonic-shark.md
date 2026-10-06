# Shark harmonic candidate

**ชื่อภาษาไทย:** ชาร์ก harmonic candidate

**สถานะ:** Documented only

**นิยาม:** Shark candidate applies the explicit ratio convention: Candidate convention: completion at 0.886 retracement or 1.13 extension and impulse extension at least 1.618; OXABC structure required.

**คำอธิบาย:** ชาร์ก ใช้อัตราส่วน convention ที่ระบุชัด: Candidate convention: completion at 0.886 retracement or 1.13 extension and impulse extension at least 1.618; OXABC structure required.

**วิธีวาด/คำนวณ:** เรียง pivot ที่ยืนยันแล้วและคำนวณอัตราส่วนของแต่ละขาเทียบกับขอบเขตที่ระบุ.

**การอ่านเชิงวิชาชีพ:** แสดง candidate และตัวเลข ratio เพื่อการศึกษา โดยแยกจากการยืนยันราคา.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"ratioConvention":"Candidate convention: completion at 0.886 retracement or 1.13 extension and impulse extension at least 1.618; OXABC structure required.","ratioTolerance":0.03,"pivotWidth":3}`

**ความเป็นปรนัย:** semi; **ข้อมูล:** daily; **repaint:** Pivot sequence is provisional until the final leg is confirmed; candidate can disappear as pivots update.

**ข้อผิดพลาดที่พบบ่อย:** อย่าขยับ pivot/tolerance หลังเห็นผล และอย่ารวม ratio variants โดยไม่นับจำนวนการลอง.

**ข้อจำกัด:** ชื่อลายมีหลายสำนักและช่วงตัวเลขต่างกัน; candidate ratio ไม่ได้พิสูจน์การกลับตัว.

**เหตุผลที่ยังไม่ implement:** The identified ratios are recorded as a candidate convention, but no independent primary source opened here supports this exact variant, so it remains documented-only.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Example status: not_applicable_documented_only.

**Sources:** `carney-shark`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
