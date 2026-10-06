# Wick-anchored trendline

**ชื่อภาษาไทย:** เส้นแนวโน้มยึดไส้เทียน

**สถานะ:** Implemented

**นิยาม:** A wick-anchored trendline defined by explicit anchors, scale and as-of date.

**คำอธิบาย:** นิยามเส้นแนวโน้มยึดไส้เทียนโดยระบุจุดยึด มาตราส่วน และวันคำนวณให้ชัดเจน.

**วิธีวาด/คำนวณ:** เชื่อม pivot high หรือ low ที่ยืนยันแล้วโดยใช้ปลายไส้เทียน ระบุคู่จุดยึดและค่าความชัน ณ วันคำนวณ.

**การอ่านเชิงวิชาชีพ:** เส้นนี้สะท้อนขอบเขตราคาสูงสุดหรือต่ำสุดของแต่ละวัน เหมาะกับการดูพื้นที่ที่ราคาเคยปฏิเสธ.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"engine":"tradeLinesPrototype","pivotWidth":5,"lookback":180,"maxPivotCandidates":10,"minAnchorSpan":8,"touchAtr":0.5,"breakAtr":0.5,"maxSlopePerBar":0.0045,"anchorPrice":"confirmed daily high/low wick pivot"}`

**ความเป็นปรนัย:** semi; **ข้อมูล:** daily; **repaint:** Anchors are causal at each date but later confirmed pivots may change the latest displayed candidate.

**ข้อผิดพลาดที่พบบ่อย:** อย่าเปลี่ยนจากไส้เป็นราคาปิดระหว่างวิเคราะห์ และอย่าถือว่าการแตะไส้เทียนเท่ากับราคาปิดยืนเหนือเส้น.

**ข้อจำกัด:** เส้นขึ้นกับมาตราส่วนและกฎเลือกจุด; daily data ปิดบังลำดับการทดสอบในวัน.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Local gallery: `data/ta/catalog-gallery.json` (5 seeded examples).

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
