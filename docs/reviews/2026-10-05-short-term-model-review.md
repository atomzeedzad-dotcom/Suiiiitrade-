# Review โมเดลระยะสั้นและแผนฝึกต่อ

วันที่ตรวจ: 5 ตุลาคม 2026 — ตลาดหุ้นสหรัฐ, แท่ง 5 นาที, เป้าหมายเดิม 15 นาที

รายงานนี้ตรวจโค้ดและผลการฝึกที่มีอยู่ พร้อมค้นเอกสารวิจัย/เอกสารทางการ ไม่ได้ฝึกโมเดลใหม่ ไม่ได้แก้ runtime และไม่ได้ deploy ตัวเลขที่คำนวณจากรายงานเดิมและ SHA-256 ของไฟล์ที่ตรวจอยู่ใน [metrics JSON](2026-10-05-short-term-model-metrics.json)

## 1. ข้อสรุปจากหลักฐาน

โมเดลมีข้อมูลจำนวนมากและมีส่วนประเมินโครงสร้างราคาจริงแล้ว แต่ความสามารถแยกขึ้น/ลงยังต่ำ ข้อมูลเพิ่มล่าสุดช่วยคะแนนความน่าจะเป็นเพียงเล็กน้อย ยังไม่มีหลักฐานรองรับความแม่นยำ 80–90% หรือกำไรหลังต้นทุน การฝึกให้นานขึ้นอย่างเดียวจึงยังไม่มีเหตุผลพอว่าจะทำให้ถึงเป้าหมาย

แนวทางรอบต่อไปคือฝึกความน่าจะเป็นของผลลัพธ์จังหวะเทรดที่นิยามชัดเจน ใช้ฟีเจอร์ technical ที่ทราบได้ ณ เวลาสัญญาณ วัดผลหลังต้นทุน และอนุญาตให้ระบบงดส่งสัญญาณเมื่อคุณภาพไม่พอ เป้าหมายทิศทางเดิมยังใช้เป็น baseline สำหรับเปรียบเทียบได้

**ต้องแก้คำอธิบายเดิมเรื่อง holdout:** พบ `expanded-final-holdout-sip-2026-10-04T23-22-04-519Z.json` ซึ่งประเมิน baseline บนช่วง 12 พ.ค.–2 ต.ค. 2026 แล้ว โมเดล researched-context ล่าสุดตัดช่วงนี้ออกจากการฝึกจริง แต่ไม่ควรเรียกช่วงนี้ว่าไม่เคยถูกประเมินสำหรับการเลือกโมเดลครั้งต่อไป การพบรายงานเดิมไม่ได้พิสูจน์ว่ามีการใช้ label ของ holdout ฝึก candidate ล่าสุด

## 2. ระบบปัจจุบันฝึกอะไร

- Input: ข้อมูล Alpaca SIP แท่ง 5 นาที ปรับ split และใช้ช่วงตลาดปกติของสหรัฐ
- เป้าหมาย: down / sideways / up จากราคาปิดอีก 3 แท่งหลังเข้า ณ ราคาเปิดแท่งถัดไป รวม 15 นาที
- Neutral band: `0.5 × ATR14 / close × sqrt(3)` ตาม label builder ปัจจุบัน
- โมเดล: binary logistic สองขั้น ขั้นแรกแยกเคลื่อนไหวพ้น neutral band กับ sideways; ขั้นที่สองแยกขึ้นกับลงในตัวอย่างที่เคลื่อนไหวพ้น band
- ฟีเจอร์หลัก 40 ตัว รวม indicator 21 ตัว, context แท่ง 15 นาทีที่ปิดแล้ว 5 ตัว และโครงสร้างราคา 14 ตัว
- รอบ researched-context เพิ่ม 28 ตัว: SPY, ผลตอบแทนเทียบ SPY, breadth ของหุ้นที่เลือก และ ETF proxy GLD/SLV/USO พร้อม availability flags
- Cohort คงที่ 70 หุ้น มี observations ที่สร้างได้ 2,071,538 แถว; reference แยก development rows 1,974,926 แถว มี validation รวม 1,020,748 แถวใน 6 folds ตัวเลขแถว training ที่บวกข้าม folds มีการนับซ้ำจาก expanding window จึงไม่ใช่จำนวนตัวอย่างอิสระ
- Sampling สำหรับการทดลองนี้ทุก 30 นาที แม้ใช้ input 5 นาที จึงยังไม่พิสูจน์คุณภาพเมื่อส่งสัญญาณทุกแท่ง 5 นาที

โมเดลนี้ทำนายชนิดของผลลัพธ์ปลายช่วง 15 นาที ยังไม่ได้ทำนายเส้นทางราคาทุกจุด หรือความสำเร็จของ stop/target ที่แสดงบนกราฟโดยตรง

## 3. ผลที่วัดได้จริง

### Development: วันที่และ label เดียวกัน

| Candidate | Balanced accuracy ของ action policy | Raw accuracy | Brier score ↓ |
|---|---:|---:|---:|
| Technical baseline | 35.872% | 48.326% | 0.17568610 |
| เพิ่ม SPY | 36.510% | 48.668% | 0.17532816 |
| เพิ่ม researched context ทั้งชุด | 36.492% | 48.666% | 0.17528570 |

Balanced accuracy คือค่าเฉลี่ย recall ของ 3 classes; baseline ที่ทาย sideways ทุกครั้งมีคะแนนนี้ 33.333% แต่ raw accuracy สูงถึง 63.618% ใน validation ชุดนี้เพราะ sideways มาก จึงห้ามใช้ raw accuracy ตัวเดียวเป็นหลักฐานความเก่ง

Candidate ล่าสุดต่ำกว่า SPY 0.0177 จุดเปอร์เซ็นต์ใน balanced accuracy และชนะ SPY เพียง 3/6 folds ด้าน Brier ลดลง 0.00004246 และต่ำกว่าทุก fold แต่รายงานไม่ได้เก็บผลรายแถวเพื่อคำนวณความไม่แน่นอนของผลต่างแบบจับคู่รายวัน จึงยังสรุปไม่ได้ว่า improvement นี้แข็งแรงพอสำหรับเลือกขึ้น production

Brier ที่ต่ำกว่าไม่ได้พิสูจน์ calibration ที่ดีขึ้นเสมอไป เพราะคะแนนรวมทั้ง calibration และการแยกกลุ่ม ต้องดู reliability curve ด้วย ตาม [เอกสาร calibration ของ scikit-learn](https://scikit-learn.org/stable/modules/calibration.html)

| Fold | Validation start | End exclusive | Direction AUC ของ candidate | Action balanced accuracy |
|---|---|---|---:|---:|
| 1 | 2020-12-04 | 2021-09-29 | 0.4962 | 36.138% |
| 2 | 2021-09-29 | 2022-07-26 | 0.5245 | 36.727% |
| 3 | 2022-07-26 | 2023-05-18 | 0.5211 | 36.119% |
| 4 | 2023-05-18 | 2024-03-14 | 0.5045 | 36.590% |
| 5 | 2024-03-14 | 2025-01-07 | 0.5140 | 37.122% |
| 6 | 2025-01-07 | 2025-11-03 | 0.4913 | 36.204% |

Direction AUC นี้วัดเฉพาะตัวอย่างที่ outcome เคลื่อนพ้น band; 0.5 ใกล้การจัดอันดับแบบสุ่ม คอขวดจึงอยู่ที่ทิศทางและคุณภาพสัญญาณ ไม่ได้แก้ได้ด้วยการเปลี่ยนข้อความเปอร์เซ็นต์ confidence

Validation folds สิ้นสุดก่อน 3 พ.ย. 2025; ไม่ควรกล่าวว่า development aggregate ครอบคลุมทุกวันจนถึง พ.ค. 2026

### Historical holdout ที่ baseline เคยถูกประเมิน

- 84,000 validation rows, 100 session clusters, 70 หุ้น
- Event AUC 0.5500; conditional direction AUC 0.5034 และ conditional direction accuracy 50.614%
- Action policy balanced accuracy 36.135%; ไม่ใช่ win rate ของการซื้อขาย
- Probability argmax ทาย sideways 99.915% ของแถว: raw accuracy 66.338%, ขณะที่ทาย sideways ทุกครั้งได้ 66.375%
- Brier skill เทียบ class prior = 0.00078192; bootstrap ช่วง 95% [0.00059031, 0.00099889] เป็นหลักฐานของ probability skill ขนาดเล็กใน baseline เดิม ไม่ใช่หลักฐานกำไรหรือความแม่นยำ 80%

### Technical setup ที่ทดลองแล้ว

| Setup | Validation trades | Gross win rate | Gross expectancy | Expectancy เมื่อตั้งต้นทุนไปกลับ 5 bps |
|---|---:|---:|---:|---:|
| Confirmed breakout | 31,304 | 39.433% | +0.00636 R | −0.30855 R |
| Trend pullback | 124,013 | 44.459% | −0.00012 R | −0.20493 R |

R คือความเสี่ยงราคาตั้งต้นต่อเทรด ไม่ใช่ผลตอบแทนต่อเงินทุนพอร์ต; 5 bps = 0.05% ของมูลค่าราคาไปกลับ เป็นสมมติฐานต้นทุน ไม่ใช่ fill ที่วัดจริง Win rate รวม time exits ที่บวก จึงไม่เท่ากับ target-hit rate

Meta-model breakout ที่ threshold 0.55 เหลือเพียง 7 trades; pullback ที่ threshold 0.5 เหลือ 12 trades ทั้งสองชุดยังไม่สนับสนุนข้ออ้างการคัดสัญญาณแม่นสูง การลด coverage จนเหลือไม่กี่ครั้งไม่ได้แก้ข้อจำกัดของหลักฐาน

## 4. จุดที่ระบบทำถูกและควรรักษา

- ใช้ closed bars และบริบท 15 นาทีที่ปิดแล้ว; pivot มีเวลายืนยันและไม่ควรนำ anchor ที่ยังไม่ยืนยันมาใช้ย้อนหลัง
- แบ่ง validation ตามเวลาโดยทุกหุ้นใช้ boundary วันเดียวกัน และ purge ตาม label end
- scaler, class weights และ volatility threshold fit จาก training ของ fold
- SPY regime ใช้ daily sessions ที่เสร็จแล้ว; breadth/context เพิ่ม availability flags ไม่เติมราคาขึ้นเอง
- แยก ETF proxy ออกจากทอง/น้ำมัน/เงิน spot หรือ futures
- Corporate actions ที่ไม่มี timestamp การประกาศในอดีตถูกกันออกจาก predictive features เพื่อหลีกเลี่ยง lookahead

อย่างไรก็ตาม สิ่งเหล่านี้ยังควรมีการตรวจ causal prefix และ feature parity แบบอัตโนมัติในงาน implementation ถัดไป ไม่ควรถือว่าการอ่านโค้ดแทนการตรวจทุก boundary ได้

## 5. ข้อจำกัดและการแก้ไขที่ควรจัดลำดับ

| ความสำคัญ | พบอะไร | ผลกระทบ / งานที่ต้องทำ |
|---|---|---|
| สูง | Label ทิศทางฝึกด้วย `roundTripCost: 0` | ไม่ตอบคำถามว่าจังหวะเทรดคุ้มหลัง spread/slippage หรือไม่; เพิ่ม target ของ setup หลังต้นทุน |
| สูง | Holdout เดิมถูกประเมินแล้ว | บันทึกว่า seen; ใช้ nested chronological evaluation เพื่อประเมินขั้นตอนเลือกโมเดล และ prospective ชุดใหม่หลัง freeze |
| สูง | ไม่มี OOS prediction logs รายแถว | ยังวัด precision–coverage, reliability และ paired candidate uncertainty อย่างครบถ้วนไม่ได้ |
| สูง | Direction ranking ใกล้ 0.5 | เพิ่มฟีเจอร์บริบท setup และตรวจ label ก่อนเพิ่ม model complexity |
| สูง | Weights ไม่ถูกเก็บ และ runtime validation คืน false | รายงานการฝึกไม่ใช่โมเดลที่เว็บโหลดได้; ต้องมี artifact และ server-owned loader จริง |
| กลาง | Action threshold อิง posterior ที่ถ่วง class แต่ probability รายงานถูกแก้ weights | Policy ไม่เท่ากับ argmax ของ probability และยังไม่อิง net expected value; นิยาม policy และรายงานแยกให้ชัด |
| กลาง | การแก้ class weights ถูกเรียกว่า calibration | ยังไม่ใช่ empirical calibration proof; ต้องมี calibration ช่วงเวลาอิสระจาก fitting |
| กลาง | L2 update มีเทอม `l2*w/n` | effective penalty เปลี่ยนตาม n; ตรวจ objective ที่ต้องการ, convergence และ invariance ก่อนสรุปว่าเป็น bug |
| กลาง | 70 หุ้นคงที่ ไม่ครอบคลุมหุ้น delisted/PIT universe | เสี่ยง survivorship/selection bias; สรุปผลเฉพาะ cohort และเพิ่ม held-out symbols/sector diagnostics |
| กลาง | Quote sample 100 events / 200 snapshots / 5 หุ้น | ใช้อธิบาย spread ได้ แต่ยังไม่พอสำหรับต้นทุนทั่วตลาดหรือ fill simulator |
| กลาง | อ้างอิง hash ข้อมูลและ fold แต่ไม่มี code/feature/label/config hash เทียบครบ | เพิ่ม reproducibility manifest ของทั้ง 70 หุ้นและ preprocessing; เปรียบเทียบ baseline ที่สร้างใหม่จาก frozen code |
| กลาง | ยังไม่มี archive earnings/macro แบบ known-at | อย่าเติมเหตุการณ์ย้อนหลังจากวันที่รู้ผลแล้ว; หากหาไม่ได้ใช้เฉพาะข้อมูลที่ยืนยันได้ |
| กลาง | Memory เคย OOM และ scaler ทำ copies | ใช้ typed arrays/streaming batches ลด copies; เพิ่ม convergence diagnostics ก่อนเพิ่ม epochs |

Quote sample ที่มีจริง: mean spread 2.085 bps, median 1.691 bps, p95 5.783 bps, max quote age 3,651 ms และไม่มี missing snapshots ใน sample นี้ แต่ snapshot ก่อน event ไม่ใช่ราคาที่รับประกัน fill หลังตัดสินใจ

Bar ปรับ split แต่ quote เป็นราคาขณะนั้น ต้องตรวจ scale ก่อน join ราคาทั้งสองชนิด; percentage spread ของแต่ละ snapshot ไม่เปลี่ยนเมื่อคูณทั้ง bid/ask ด้วย factor เดียวกัน

Corporate-action audit มี 1,488 records ของ 63 symbols และ process-date range 2020-04-01–2026-10-02 จึงยังไม่ใช่ historical announcement archive ครบช่วง ไม่ควรใช้เป็น future-known event feature

## 6. จะฝึกตามหลัก technical ให้ดีขึ้นอย่างไร

### ขั้น A — Freeze การประเมินก่อนฝึกเพิ่ม

1. บันทึก trial ledger รวม candidate ทั้งหมดที่เคยลอง และ holdout เดิมที่เคยเห็นผล
2. ตรึง source files, code, feature order, label, setup, costs, sampling, boundaries, seed และ candidate budget ด้วย hashes
3. แยก train → inner validation/tuning → calibration → outer evaluation ตามเวลา ทุกหุ้นใช้วันที่ร่วมกัน
4. Purge training/calibration ที่ outcome overlap กับช่วงถัดไปตาม horizon สูงสุดจริง; หากใช้ 60 นาทีต้องไม่คง purge 15 นาที
5. เก็บ OOS prediction ต่อจังหวะพร้อม model version, timestamps, class probabilities, setup, planned entry/stop/target, actual outcome และ costs
6. Outer historical estimates ยังได้รับผลจากการออกแบบที่เห็นอดีตแล้ว จึงต้องรายงานข้อจำกัดนี้; หลัง freeze ให้ล็อก prospective period ใหม่เพื่อวัดโดยไม่ปรับตามผลระหว่างทาง

ข้อมูลอนุกรมเวลาไม่ควรถูกสุ่มแบ่งเหมือนแถวอิสระ ตาม [เอกสาร cross-validation ของ scikit-learn](https://scikit-learn.org/stable/modules/cross_validation.html) และต้องควบคุมจำนวนการลองเพื่อจำกัดการเลือกผล backtest ที่ดูดีที่สุดโดยบังเอิญ ตาม [Bailey et al., Probability of Backtest Overfitting](https://www.davidhbailey.com/dhbpapers/backtest-prob.pdf)

### ขั้น B — นิยามจังหวะเทรดและผลลัพธ์ให้ตรงเว็บ

เริ่มจากสาม setup families: breakout + retest, trend pullback, support/resistance rejection ใช้สูตรที่ตรึงไว้และเก็บทั้งสำเร็จ/ล้มเหลว/ไม่เกิด setup

- เลือก side และระดับราคาได้จากข้อมูลก่อนเข้าเท่านั้น; เข้าแท่งถัดไปหลังสัญญาณยืนยัน
- ตรึง initial risk, stop, target และ timeout ก่อน outcome; หาก OHLC แตะ stop/target ในแท่งเดียวให้ใช้กรณีเสียเปรียบหรือระบุ ambiguous
- แยก target `net R > 0` กับ `target before stop` และผลตอบแทน/MAE/MFE; อย่าสับสนการทายขึ้นกับกำไรจากแผนเข้าออก
- เริ่ม horizon 15 และ 30 นาทีในการทดลองที่จำกัด; เพิ่ม 60 นาทีหลังมีหลักฐานว่าจะมีประโยชน์
- ใช้ต้นทุนจำลองหลายระดับ รวม spread, slippage, fees และ short constraints ตามข้อมูลที่มี; quote หลังเวลาส่งคำสั่งใช้วัด outcome/fill เท่านั้น ไม่ใช้เป็น signal feature
- คุมหนึ่ง position ต่อหุ้น, signals ซ้ำของ setup เดียวกัน, เงินทุนรวม และความสัมพันธ์ระหว่างหุ้น
- เก็บการเปรียบเทียบ rule-only setup และ base rate ในแต่ละ fold เสมอ

### ขั้น C — เพิ่ม pattern แบบตัวเลขที่ตรวจได้

ระบบมี swing/support/resistance/line break 14 features อยู่แล้ว แต่ยังไม่มีชุด pattern state ที่ยืนยันครบสำหรับ double bottom/top, compression/triangle, flag/pullback และ rectangle breakout/retest

เพิ่มทีละ family: ระยะห่าง pivot, ความสมมาตร, ความสูงหาร ATR, slope, touches, อายุเส้น, compression, volume relative to time of day, breakout strength, retest quality และระยะถึง invalidation

เก็บ lifecycle forming → confirmed → broken → retest → invalidated พร้อมเวลาที่รู้สถานะนั้นจริง Pivot ที่ต้องรอยืนยัน 5 แท่งมี lag ประมาณ 25 นาทีบนกรอบ 5 นาที ต้องทดสอบ trade-off ของ lag กับ false pivots โดยใช้ training เท่านั้น

ตรวจว่าการเพิ่มแท่งอนาคตไม่เปลี่ยนฟีเจอร์ที่เคยออก ณ อดีต; ภาพตัวอย่าง pattern ใช้อธิบายและทำ fixtures ได้ แต่ข้อมูลฝึกต้องมาจากราคา/volume จริง พร้อมตัวอย่าง pattern ที่ล้มเหลวด้วย

งาน [Lo, Mamaysky and Wang](https://www.nber.org/papers/w7613.pdf) สนับสนุนการนิยามและประเมิน pattern อย่างเป็นระบบ แต่หลักฐานของงานนั้นเป็น daily US stocks ในอดีต จึงไม่รับประกันผล 5 นาทีหรือความแม่นยำ 80–90% ของระบบเรา

### ขั้น D — เปรียบเทียบโมเดลและฟีเจอร์อย่างจำกัด

- เก็บ regularized logistic เป็น baseline; ตรวจ loss/gradient/convergence และนิยาม penalty ให้ชัด
- เปรียบเทียบกับ shallow gradient boosting ที่เรียนรู้ interactions ได้ โดยจำกัด depth/leaves และใช้ chronological inner validation สำหรับ early stopping; [HistGradientBoostingClassifier](https://scikit-learn.org/stable/modules/generated/sklearn.ensemble.HistGradientBoostingClassifier.html) เป็น candidate ให้ประเมิน ไม่ใช่หลักฐานว่าต้องดีกว่า
- แบ่ง ablation: technical baseline → setup context → pattern geometry → market/execution context เพื่อรู้ว่าฟีเจอร์ใดเพิ่ม skill
- เทียบ rolling 2 ปี/5 ปีกับ expanding history เป็นการทดลองที่ประกาศไว้ล่วงหน้า ไม่ปรับหลายร้อยแบบตาม outer score
- ใช้ candidate budget รอบ pilot ไม่เกิน 12 configurations ทั้งรอบ รวม setup/horizon/model choices ต้องทำตารางก่อนรัน ไม่ใช่ 12 ต่อทุก combination
- เช็กผลราย regime, เวลาในวัน, หุ้น/sector, ATR/spread buckets และ unseen symbols; อย่าตัดหุ้นที่ผลไม่ดีหลังเห็น outer evaluation

ไม่ควรนำผล daily Yahoo experiments เก่ามารวมคะแนนกับโจทย์ intraday นี้ หรืออ้างจากคนละ target ว่าเพิ่ม iterations แล้วไม่เคยช่วย

### ขั้น E — Calibration และเลือกส่งสัญญาณ

ใช้ calibration data ที่อิสระจาก fit ตรวจ reliability bins และ precision–coverage curve Threshold เลือกด้วย inner data เท่านั้น การแสดง probability 0.8 ต้องมีความถี่ผลสำเร็จจริงใกล้ 80% ในกลุ่มนั้น ไม่ใช่ตั้ง threshold แล้วเรียก accuracy 80%

เลือกส่งสัญญาณจาก net expected value โดยรวม distribution ของ wins/losses/timeouts และต้นทุน; งดสัญญาณเมื่อ probability ไม่ชัด, spread สูง, data เก่า หรือฟีเจอร์สำคัญขาด Calibration ช่วยความหมายของ probability แต่ไม่ได้สร้าง directional ranking ที่ไม่มีในข้อมูล

## 7. เกณฑ์ผ่านที่เสนอสำหรับรอบถัดไป

เป็น engineering/research gates ที่ต้อง freeze ก่อนรัน ไม่ใช่เกณฑ์สากลที่รับประกันกำไร

1. OOS net expectancy มี lower bound ของ 95% session-cluster/block-bootstrap CI มากกว่า 0 หลังต้นทุนที่สมเหตุผล และยังผ่าน stress costs
2. ชนะ simple setup/prior baseline ตาม metric ที่ประกาศไว้ อย่างน้อย 4/6 outer windows และไม่มี regime ที่เสียหายหนักโดยไม่อธิบาย
3. รายงาน sample size, จำนวน sessions, coverage, frequency, precision, calibration, net expectancy และ drawdown ภายใต้ capital model จริงร่วมกัน
4. ใช้ขั้นต่ำเบื้องต้น 500 closed OOS trades ในอย่างน้อย 60 sessions สำหรับพิจารณาความเพียงพอของหลักฐาน; ตัวเลขนี้ไม่ลบ correlation และไม่ได้รับประกันนัยสำคัญ ต้องใช้ uncertainty ที่คำนึงถึงวัน/หุ้นร่วมด้วย
5. ถ้าจะกล่าวว่าถึง 80–90% ต้องระบุว่าทาย outcome อะไร, ครอบคลุมกี่โอกาส, ใช้ต้นทุนใด และมี CI อะไร ห้ามเพิ่ม win rate โดยเปลี่ยน stop/target จน expected value ติดลบ
6. ต้องผ่าน prospective shadow evaluation หลัง freeze โดย timestamp บันทึก decision ก่อน outcome และไม่ปรับรุ่นตามผลช่วงที่ล็อก

เป้า 80–90% อาจไปไม่ถึงในจังหวะที่มี coverage และ expected value ที่ใช้จริงได้ ต้องยอมรับผลที่ไม่ผ่านเกณฑ์; ตอนนี้ยังไม่มีข้อมูลยืนยันว่าจะถึงเป้าดังกล่าว

## 8. งานเชื่อมเว็บหลังได้ candidate ที่ผ่าน

- Export artifact จริง: weights, scaler, feature order, target, horizons, calibration, policy, metrics และ hashes ภายใต้ขอบเขตการใช้งานที่ยืนยันไว้
- สร้าง server-owned artifact loader ที่ตรวจ provenance และ gates; ห้ามเพียงเปลี่ยน `artifactIsValidated()` ให้ return true
- ตรวจ parity offline/runtime, feed, closed-bar convention, availability flags และเวลาข้อมูลเก่า
- แสดงเส้นเป็นระดับ setup/เงื่อนไขกับ uncertainty ที่โมเดลรองรับ; terminal classifier ไม่รองรับการอ้างว่าเส้นทางราคาแต่ละจุดจะเกิดแน่นอน
- เก็บ shadow decisions ก่อน outcome และประเมินหลัง horizon สิ้นสุด ระบบยังต้องแสดงสถานะทดลองจนมีหลักฐานผ่าน

## 9. แหล่งหลักฐานในโปรเจกต์

| ไฟล์ | สิ่งที่ตรวจ |
|---|---|
| `scripts/ta-data/train-short-term.js:28,191,325` | Features, chronological folds, causal row builder |
| `services/ta/shortTermForecastLabels.js` | Entry/exit, neutral band, target และ costs |
| `data/ta/us-model-exploratory/train-expanded-experiment.js:152,203,247` | Zero-cost labels, scaler copies, prior SPY regimes |
| `data/ta/us-model-exploratory/train-expanded-two-stage.js:50,78,217,254` | Logistic fit, L2 update, two-stage probability/action policy |
| `scripts/ta-data/train-researched-context.js:200,332` | Reference checks, context features, report provenance |
| `services/ta/shortTermForecast.js:46` | Artifact validation ปัจจุบัน return false |
| `data/ta/us-model-exploratory/researched-context-report.json` | Candidate development comparison |
| `data/ta/us-model-exploratory/expanded-final-holdout-sip-2026-10-04T23-22-04-519Z.json` | Historical baseline holdout ที่เคยประเมินแล้ว |
| `data/ta/us-model-exploratory/expert-breakout-report.json` | Breakout/setup meta results |
| `data/ta/us-model-exploratory/expert-pullback-report-one-position-v1.json` | Pullback/setup meta results |
| `data/ta/incoming/alpaca-sip-quotes/2026-10-05T03-21-32-396Z/manifest.json` | Quote coverage/protocol |
| `data/ta/incoming/alpaca-corporate-actions/2026-10-05/manifest-v2.json` | Corporate-action coverage audit |

สิ่งที่ควรเริ่มก่อนคือ evaluation ledger + OOS logs + cost-aware setup labels แล้วจึงเพิ่ม pattern features และเปรียบเทียบโมเดล การดาวน์โหลดหุ้นเพิ่มหรือฝึกนานขึ้นยังไม่แก้คอขวดเหล่านี้ด้วยตัวเอง
