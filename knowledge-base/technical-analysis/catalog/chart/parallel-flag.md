# Flags

**ชื่อภาษาไทย:** ธงราคา

**สถานะ:** Documented only

**นิยาม:** A flagpole advances at least 2 ATR over 5–20 bars; the next 5–20 bars form a parallel countertrend channel whose range is at most half the pole; confirmation is a close through the channel in pole direction.

**คำอธิบาย:** เสาธงเคลื่อนที่อย่างน้อย 2 ATR ใน 5–20 แท่ง; ช่วง 5–20 แท่งถัดมาเป็น channel สวนทางแบบขนานและมีช่วงไม่เกินครึ่งเสา; ยืนยันเมื่อราคาปิดทะลุ channel ไปทิศเดียวกับเสา.

**วิธีวาด/คำนวณ:** ระบุช่วงเสาธงก่อน จากนั้นตรวจกรอบพักตัวสวนทางที่มีขอบเกือบขนานและจำกัดสัดส่วนกรอบเทียบเสา.

**การอ่านเชิงวิชาชีพ:** ธงแยกการเร่งของราคาออกจากการพักตัวชั่วคราว; ต้องรอ close ผ่านขอบตามทิศของเสา.

**กฎจุดยึด:** Use only strict confirmed pivots and retain their actual confirmation bars.

**เกณฑ์ใช้ได้:** Apply the declared parameter values without hindsight changes.

**การยืนยัน:** Confirm on the first later daily close through the fixed or interpolated neckline.

**การยกเลิก:** The candidate expires when its explicit geometric boundary is crossed or its rolling window ends.

**พารามิเตอร์:** `{"poleBars":[5,20],"poleMoveAtr":2,"flagBars":[5,20],"maxFlagToPoleRange":0.5,"atrPeriod":14}`

**ความเป็นปรนัย:** objective; **ข้อมูล:** daily; **repaint:** Candidate geometry is built from confirmed pivots and can change before breakout confirmation.

**ข้อผิดพลาดที่พบบ่อย:** คำว่า flagpole และกรอบพักตัวมีเกณฑ์หลายแบบ; อย่าเลือกช่วงเสาหลังรู้จุดทะลุ.

**ข้อจำกัด:** เส้นแบ่งรูปแบบอาจไม่มีคำตอบเดียว; หลายชนิดต้องใช้ข้อมูล intraday หรือบริบทที่นิยามไม่ได้.

**เหตุผลที่ยังไม่ implement:** Pole, consolidation bounds and duration need a frozen detector.

**ผล synthetic benchmark:** Not measured for this individual item.

**ตัวอย่าง:** Example status: not_applicable_documented_only.

**Sources:** `edwards-magee-2012`, `lo-mamaysky-wang-2000`

ตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.
