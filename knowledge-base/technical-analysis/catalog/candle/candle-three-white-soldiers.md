# Three White Soldiers

**ชื่อภาษาไทย:** ทหารขาวสามนาย

**สถานะ:** Implemented

**นิยาม:** Boolean daily candle-shape rule returned by detectCandles() under its fixed OHLC ratios; reversal context is explicitly limited to the prior three closes.

**คำอธิบาย:** ใช้กฎรูปร่างแท่งจาก detectCandles() ตามสัดส่วน OHLC ที่คงที่; บริบทก่อนหน้าใช้ราคาปิดย้อนหลังสามแท่งเท่านั้น.

**วิธีวาด/คำนวณ:** ตรวจสามแท่งขาขึ้นติดกันที่ close สูงขึ้นและ body แต่ละแท่ง ≥45% ของช่วง โดยแท่งที่สอง/สามเปิดใน body ของแท่งก่อน.

**การอ่านเชิงวิชาชีพ:** เป็น candidate ตาม geometry สามแท่ง; ตัวตรวจยืนยันเมื่อแท่งที่สามปิดและไม่รอแท่งที่สี่.

**กฎจุดยึด:** Use only the named observations available at the as-of daily bar; store date/index for every anchor.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Record the first daily bar on which every required input is observable; do not backdate confirmation.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"bodyMinRange":0.45,"totalBars":3,"opensWithinPriorBody":true}`

**ความเป็นปรนัย:** semi; **ข้อมูล:** daily; **repaint:** Stable once the last required daily bar closes; trend context uses only prior closes.

**ข้อผิดพลาดที่พบบ่อย:** ชุดนี้เป็น convention เชิงตัวเลขของระบบ; ตรวจแนวโน้มและระยะจากแนวต้านแยกต่างหาก.

**ข้อจำกัด:** นิยามดิจิทัลเป็นเกณฑ์ของระบบ รูปแบบสั้นมีสัญญาณรบกวนสูง และ daily bar ไม่เปิดเผยลำดับราคาในวัน.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Local gallery: `data/ta/catalog-gallery.json` (5 seeded examples).

**Sources:** `nison-2001`, `stockcharts-candlestick-dictionary`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
