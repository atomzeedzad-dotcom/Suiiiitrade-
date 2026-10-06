# Major and internal trendlines

**ชื่อภาษาไทย:** เส้นแนวโน้มหลักและย่อย

**สถานะ:** Documented only

**นิยาม:** A major and internal trendlines defined by explicit anchors, scale and as-of date.

**คำอธิบาย:** นิยามเส้นแนวโน้มหลักและย่อยโดยระบุจุดยึด มาตราส่วน และวันคำนวณให้ชัดเจน.

**วิธีวาด/คำนวณ:** แยกเส้นหลักกับเส้นย่อยด้วย lookback และความกว้าง pivot ที่ประกาศไว้ แล้วรายงานเส้นทั้งสองกลุ่มพร้อมช่วงข้อมูล.

**การอ่านเชิงวิชาชีพ:** ใช้เส้นหลักดูโครงสร้างกว้างและเส้นย่อยดูการแกว่งภายในโครงสร้างนั้น; ป้ายกำกับขึ้นกับกรอบเวลาที่ตั้ง.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"status":"not_standardized","reason":"No single causal rule distinguishes major from internal beyond a chosen lookback and pivot width."}`

**ความเป็นปรนัย:** semi; **ข้อมูล:** daily; **repaint:** Anchors are causal at each date but later confirmed pivots may change the latest displayed candidate.

**ข้อผิดพลาดที่พบบ่อย:** ไม่มีเส้นแบ่งสากลระหว่าง major กับ internal; อย่าเปลี่ยน lookback เพื่อให้เส้นเข้ากับผลที่เกิดแล้ว.

**ข้อจำกัด:** เส้นขึ้นกับมาตราส่วนและกฎเลือกจุด; daily data ปิดบังลำดับการทดสอบในวัน.

**เหตุผลที่ยังไม่ implement:** No single causal rule distinguishes major from internal beyond a chosen lookback and pivot width.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Example status: not_applicable_documented_only.

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
