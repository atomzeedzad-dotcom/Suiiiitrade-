# Cup and handle

**ชื่อภาษาไทย:** ถ้วยและหูถ้วย

**สถานะ:** Documented only

**นิยาม:** The two rims occur 30–120 bars apart and differ by at most 5%; the cup depth is 10–35% of rim price with its low in the middle third, followed by a 3–20 bar handle retracing no more than half the cup depth; confirm above the rim.

**คำอธิบาย:** ขอบถ้วยสองด้านห่างกัน 30–120 แท่งและต่างกันไม่เกิน 5%; ความลึกถ้วย 10–35% ของราคาขอบและจุดต่ำอยู่ช่วงหนึ่งในสามกลาง ตามด้วยด้าม 3–20 แท่งที่ย่อนไม่เกินครึ่งความลึก; ยืนยันเหนือขอบถ้วย.

**วิธีวาด/คำนวณ:** วัดขอบถ้วยสองด้าน ความลึกและตำแหน่งก้นถ้วย จากนั้นตรวจด้ามที่ย่อตื้นกว่าความลึกถ้วย.

**การอ่านเชิงวิชาชีพ:** คำอธิบายประกอบด้วยช่วงถ้วยและด้าม; การปิดเหนือขอบถ้วยเป็นเงื่อนไขยืนยันตาม convention.

**กฎจุดยึด:** Use only strict confirmed pivots and retain their actual confirmation bars.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Confirm on the first later daily close through the fixed or interpolated neckline.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"cupBars":[30,120],"rimTolerancePct":0.05,"depthPct":[0.1,0.35],"handleBars":[3,20],"maxHandleRetracement":0.5}`

**ความเป็นปรนัย:** objective; **ข้อมูล:** daily; **repaint:** Candidate geometry is built from confirmed pivots and can change before breakout confirmation.

**ข้อผิดพลาดที่พบบ่อย:** ความโค้งของถ้วยไม่มีนิยามเดียว; อย่าฟิตเส้นหลังเห็นการทะลุหรือมองข้ามความยาวฐาน.

**ข้อจำกัด:** เส้นแบ่งรูปแบบอาจไม่มีคำตอบเดียว; หลายชนิดต้องใช้ข้อมูล intraday หรือบริบทที่นิยามไม่ได้.

**เหตุผลที่ยังไม่ implement:** The objective geometry and confirmation test are not implemented as a reproducible detector.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Example status: not_applicable_documented_only.

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
