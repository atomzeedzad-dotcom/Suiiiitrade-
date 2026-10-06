# Highest-touch pivot-cluster line

**ชื่อภาษาไทย:** เส้นกลุ่ม pivot ที่แตะมากที่สุด

**สถานะ:** Documented only

**นิยาม:** A highest-touch pivot-cluster line defined by explicit anchors, scale and as-of date.

**คำอธิบาย:** นิยามเส้นกลุ่ม pivot ที่แตะมากที่สุดโดยระบุจุดยึด มาตราส่วน และวันคำนวณให้ชัดเจน.

**วิธีวาด/คำนวณ:** รวม pivot ที่ยืนยันแล้วซึ่งอยู่ใกล้กันตาม tolerance ที่กำหนด แล้วเลือกกลุ่มที่มี anchor มากที่สุด.

**การอ่านเชิงวิชาชีพ:** แสดงบริเวณราคาที่มีจุดสวิงซ้ำในข้อมูลย้อนหลัง โดยนับ high และ low ตามกฎเดียวกัน.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"status":"not_standardized","reason":"The engine emits two-pivot trendlines and horizontal zones; it does not select and fit a trendline from the densest pivot cluster."}`

**ความเป็นปรนัย:** semi; **ข้อมูล:** daily; **repaint:** Anchors are causal at each date but later confirmed pivots may change the latest displayed candidate.

**ข้อผิดพลาดที่พบบ่อย:** จำนวนแตะขึ้นกับ tolerance/lookback และไม่ได้ชั่งน้ำหนักปริมาณซื้อขายหรือคุณภาพการตอบสนอง.

**ข้อจำกัด:** เส้นขึ้นกับมาตราส่วนและกฎเลือกจุด; daily data ปิดบังลำดับการทดสอบในวัน.

**เหตุผลที่ยังไม่ implement:** The engine emits two-pivot trendlines and horizontal zones; it does not select and fit a trendline from the densest pivot cluster.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Example status: not_applicable_documented_only.

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
