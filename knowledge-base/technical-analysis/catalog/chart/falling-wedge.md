# Falling wedge

**ชื่อภาษาไทย:** ลิ่มขาลง

**สถานะ:** Documented only

**นิยาม:** Confirmed highs and lows both fall, but the resistance slope exceeds the support slope in magnitude so the vertical range narrows; require two touches per boundary and a close above resistance for breakout.

**คำอธิบาย:** pivot high และ low ที่ยืนยันแล้วต่ำลงทั้งคู่ แต่ความชันแนวต้านมีขนาดมากกว่าแนวรับจนช่วงราคาหด; ต้องมีจุดแตะอย่างน้อยสองจุดต่อขอบและปิดเหนือแนวต้านจึงยืนยัน breakout.

**วิธีวาด/คำนวณ:** ลากขอบผ่านยอดและฐานที่ลดลงทั้งคู่ โดยขอบบนลาดลงชันกว่าและช่วงแคบลง; กำหนดการปิดเหนือขอบเป็น breakout.

**การอ่านเชิงวิชาชีพ:** รูปทรงแสดงการหดตัวขณะราคาลดลง; detector นี้ยังถูกพักเพราะไม่ผ่าน recall benchmark ที่ประกาศ.

**กฎจุดยึด:** Use only strict confirmed pivots and retain their actual confirmation bars.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Confirm on the first later daily close through the fixed or interpolated neckline.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"lookback":100,"pivotWidth":2,"minTouches":2,"toleranceAtr":0.5,"minContraction":0.25,"atrPeriod":14}`

**ความเป็นปรนัย:** objective; **ข้อมูล:** daily; **repaint:** Candidate geometry is built from confirmed pivots and can change before breakout confirmation.

**ข้อผิดพลาดที่พบบ่อย:** อย่าเปิดใช้ candidate นี้เป็นผลจาก detector และอย่าสับสนเส้นที่บรรจบกับการยืนยันราคา.

**ข้อจำกัด:** เส้นแบ่งรูปแบบอาจไม่มีคำตอบเดียว; หลายชนิดต้องใช้ข้อมูล intraday หรือบริบทที่นิยามไม่ได้.

**เหตุผลที่ยังไม่ implement:** The current detector did not identify the injected falling-wedge geometry in the seeded benchmark.

**ผล synthetic benchmark:** Recall 0.00%; precision 0.00%; false positives/1,000 bars 55.56%; prefix repaint rate 98.58%.

**ตัวอย่าง:** Local gallery: `data/ta/catalog-gallery.json` (5 seeded examples).

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
