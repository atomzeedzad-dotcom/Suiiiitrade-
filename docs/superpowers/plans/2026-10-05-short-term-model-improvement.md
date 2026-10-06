# Short-Term Model Improvement Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox tracking. This document is a task specification; coding patches must be prepared within the assigned claim. No training task is authorized to bypass its data/evaluation dependencies.

**Goal:** พัฒนาโมเดลหุ้นสหรัฐระยะสั้นให้ประเมินคุณภาพจังหวะเข้า–ออกตาม technical และผลหลังต้นทุน พร้อมหลักฐานที่ตรวจย้อนกลับได้ก่อนแสดงในเว็บ

**Architecture:** ใช้ข้อมูลจริงที่มีอยู่ สร้าง causal setup → trade plan → outcome dataset แล้วฝึกโมเดลแบบ chronological nested evaluation เก็บ OOS predictions และ calibration แยกจาก fitting โมเดลที่ผ่าน offline gates จึงถูก freeze เพื่อ shadow test และโหลดผ่าน server-owned artifact loader

**Tech Stack:** Node.js/CommonJS, local JSON/JSONL, existing TA feature helpers, logistic และ small GBM ที่มีในโปรเจกต์, Express, vanilla JS UI ใช้ CPU ในเครื่อง ไม่ต้องสมัครบริการหรือซื้อ GPU สำหรับ pilot

**Status:** STF01–STF09 ผ่านแล้ว รวม remediation T35/T36; STF10/T26 อยู่ระหว่าง full audit และ memory preflight โดยยังไม่มี candidate fit/OOS run; STF11–STF16 ยังไม่ผ่าน dependency gates และไม่มี model ที่เปิดใช้หรือ deploy

**Evidence:** [Review](../../reviews/2026-10-05-short-term-model-review.md), [Measured metrics](../../reviews/2026-10-05-short-term-model-metrics.json)

---

## เป้าหมาย ขอบเขต และทางเลือก

ขอบเขตที่ใช้จากคำขอที่ผ่านมา: หุ้นสหรัฐ, ใช้ดูจุดเข้า–ออกระยะสั้น, input แท่ง 5 นาที, เริ่มประเมินผล 15 และ 30 นาที ใช้ 15/60 นาทีที่ปิดแล้วเป็นบริบท มีสถานะขึ้น/ลง/งดสัญญาณ ส่วนภาพใหญ่และ TF อื่นยังใช้ technical เดิม ไม่มีการอ้างผลจากโมเดลนี้ข้าม timeframe

เป้าหมายหลักคือเพิ่ม OOS skill และ net expectancy โดยมีจำนวนสัญญาณพอใช้ เป้า 80–90% เป็นเป้าที่ต้องพิสูจน์ในกลุ่มสัญญาณที่ระบุ outcome ชัดเจน ไม่ใช่ค่าที่ตั้งใน UI หรือรับประกันว่าจะถึง

| แนวทาง | Trade-off | การตัดสินใจในแผน |
|---|---|---|
| ฝึก setup + net outcome พร้อม causal pattern features | ต้องทำ labels/evaluation ใหม่ แต่ตรงกับจุดเข้า–ออก | แนะนำและใช้เป็น pilot |
| เพิ่มรอบฝึกโมเดลทิศทางเดิม | ใช้โค้ดเดิมง่าย แต่ label ยังไม่รวมต้นทุน | ใช้เป็น baseline และ convergence audit |
| Deep learning/ภาพกราฟจำนวนมาก | เพิ่มทรัพยากรและตัวแปรทดลอง ขณะนี้ยังไม่แก้ execution/evaluation gaps | พิจารณาเมื่อ pilot มีหลักฐานและ benchmark รองรับ |

งานมี 4 ช่วง: A สร้างหลักฐานและข้อมูล, B สร้าง setup/features, C ฝึกและประเมิน, D shadow/เว็บ แต่ละช่วงให้ผลส่งมอบที่ตรวจได้โดยไม่ต้องรอครบทุกช่วง

## กติกาสำหรับผู้รับงานทุก TASK

- [ ] อ่าน `D:/portfolio-app/AGENTS.md`; รัน `node scripts/collab.js status` และ `node scripts/collab.js inbox codex` จาก root
- [ ] ตรวจ dependencies ใน `D:/portfolio-app/.collab/model-improvement-task-map.json`; take งานและ claim เฉพาะไฟล์ก่อนแก้
- [ ] ใช้ข้อมูล/สิทธิ์ที่ผู้ใช้ยืนยันแล้ว ไม่ร้องขอเอกสาร support ที่ผู้ใช้ห้ามส่ง ไม่พิมพ์ keys หรือ raw provider records ในรายงานสาธารณะ
- [ ] ส่งมอบไฟล์ผลลัพธ์พร้อม source/code/config hashes, actual counts, rejected counts และข้อจำกัด ไม่มีค่า performance จำลอง
- [ ] บันทึกคำสั่งที่รันจริงและผลจริง; ใช้ `node --check` กับ JS ที่แก้ และตรวจ output invariants ของ TASK ไม่เพิ่มหรือรัน test suite โดยไม่มีคำขอให้ตรวจ implementation
- [ ] รัน `node scripts/collab.js check codex`; release พร้อมหลักฐานและขั้นตอนตรวจ แล้ว mark done เมื่อ acceptance ครบจริง
- [ ] ไม่มี git history ใน workspace ขณะจัดแผน ห้าม commit ไฟล์อื่นที่ staged ไว้เพื่อสร้าง worktree โดยพลการ ใช้ claims และทำ edits ต่อเนื่อง; ถ้าต้อง parallel writes ให้จัด repository snapshot/worktrees แยกก่อน
- [ ] ผู้ review ต้องเป็นคนละผู้เขียนก่อน release/deploy; deploy เมื่อได้รับคำขอใน session ที่ทำ release

## Contracts ที่ต้อง freeze ใน STF01

ค่าด้านล่างเป็นค่าการทดลองที่เสนอ ไม่ใช่ผลการฝึกแล้ว ต้องบันทึก version ก่อนเริ่มวัด outer score

```json
{
  "protocolVersion": "us-setup-net-outcome-pilot-v1",
  "market": "US",
  "instrumentType": "COMMON_STOCK",
  "inputIntervalMinutes": 5,
  "horizonMinutes": [15, 30],
  "primaryTarget": "net_R_positive",
  "secondaryTarget": "target_before_stop",
  "setups": ["breakout_retest", "trend_pullback", "level_rejection"],
  "roundTripCostScenariosBps": [0, 5, 10],
  "primaryAssumedRoundTripCostBps": 5,
  "ambiguousBarPolicy": "stop_first",
  "entryPolicy": "next_bar_open_proxy",
  "positionPolicy": "one_open_position_per_symbol_per_horizon",
  "candidateLimit": 12,
  "outerWindows": 6,
  "seed": 20261005
}
```

Entry proxy จาก OHLC ไม่ใช่ fill จริง 5/10 bps เป็น cost scenarios จนมี execution evidence ครบ ต้องรายงานชื่อสมมติฐานทุกครั้ง Short-side เป็น hypothetical research จนมี borrow/fee/availability ที่ยืนยันได้ แยกผล long/short ไม่แสดง short ว่า executable โดยไม่มีข้อมูล

Event row ต้องมี `eventId`, `symbol`, `sessionDate`, `setupId`, `side`, `signalAt`, `featureCutoffAt`, `entryAt`, `plannedEntry`, `actualEntry`, `stop`, `target`, `initialRisk`, `horizonMinutes`, `featureVersion`, `features`, `exitAt`, `labelEndAt`, `outcomeReason`, `grossR`, `netRByCost`, `targetNetPositive`, `targetBeforeStop`, `sourceHash` โดย signal/features อยู่ก่อน outcome; label fields ไม่ส่งเข้าฟีเจอร์ `plannedEntry=signal close` และ `initialRisk=abs(plannedEntry-stop)` ต้องทราบ ณ signal ส่วน actualEntry จากแท่งถัดไปเป็น outcome/execution field ห้ามนำไปสร้าง features

Prediction row ต้องเพิ่ม `runId`, `candidateId`, `foldId`, `splitRole`, `modelVersion`, `rawProbability`, `calibratedProbability`, `action`, `policyVersion`, `decisionAt` คง eventId เดิมเพื่อจับคู่ candidate comparisons

---

## ช่วง A — หลักฐานและวิธีวัดผล

### STF01 / T17 — Freeze protocol และ trial ledger

**Owner:** Codex / data-evaluation; **Depends:** ไม่มี

**Paths:** สร้าง `D:/portfolio-app/scripts/ta-data/model-improvement/freeze-protocol.js`; ผลใน `D:/portfolio-app/data/ta/model-improvement/protocol-v1.json`, `source-snapshot.json`, `trial-ledger.jsonl`

- [x] รวบรวม hashes ของ base/expanded manifest, ข้อมูลทั้ง 70 หุ้น, SPY/GLD/SLV/USO, label/feature/trainer code และรายงานเดิม
- [x] บันทึกทุก candidate ที่เคยเห็นผล; ระบุ May 12–Oct 2 historical holdout ว่า evaluated_by_prior_baseline ไม่เขียนว่า untouched
- [x] ตรึง contracts ด้านบน ตาราง candidates ด้านล่าง และ metric/selection/promotion rules
- [x] บันทึก `requestedFrom` แยกจาก first/last actual bar; ไม่อ้างว่าข้อมูลย้อนหลังถึงปีที่ขอถ้า provider ไม่ส่งมา
- [x] ตรึงโฟลเดอร์ output ต่อ runId และห้าม overwrite snapshots/ผลเดิม

**Acceptance:** ทุก source file มี hash; protocol reproducible; trial ledger อธิบายสถานะ holdout ถูกต้อง; candidate count ≤12

**บันทึกการส่งมอบ:** Protocol v1 มี 12 candidates และ source snapshot 126 ไฟล์ (86 hashes ตรงกับ manifest); follow-up ledger audit พบรายงานทดลองเดิม 21 ไฟล์ เพิ่มรายการที่ขาด 16 รายการพร้อม SHA-256 และเพิ่ม integrity records ให้ 5 รายการเดิมโดยไม่แก้/ทับบรรทัดก่อนหน้า รายงาน daily legacy แยก scope จาก intraday และรายงาน historical holdout ถูกระบุว่าเคยถูกประเมินแล้ว Actual first/last timestamp แยกตาม symbol อยู่ใน `dataset-audit-v3.json` ส่วน `run-artifacts.js` ผูก run id กับ protocol hash และปฏิเสธการเขียนทับ; STF10 ต้องเรียกใช้ helper นี้จริง

### STF02 / T18 — QC ข้อมูลและ timestamp

**Owner:** Codex / dataset; **Depends:** STF01

**Paths:** สร้าง `D:/portfolio-app/scripts/ta-data/model-improvement/audit-dataset.js`; reuse `D:/portfolio-app/services/ta/timeframes.js`, `shortTermForecastDataset.js`; ผล `D:/portfolio-app/data/ta/model-improvement/dataset-audit.json`

- [x] ตรวจ OHLCV, duplicates, ordering, gaps, split adjustment metadata และ US regular sessions รวม DST/early close; QC ไม่พบแถว malformed/duplicate/order/session ผิด
- [x] ทำ coverage รายหุ้น/ปี/session/regime พร้อม missing/rejected reasons; ไม่ forward-fill ราคาที่หาย
- [x] เทียบ quote historical 200 แถวจาก 5 หุ้นกับแท่ง 5 นาทีช่วงเดียวกันได้ 200/200; 154 แถวอยู่ในสเกล ±2% และ 46 แถวต่างสเกลจาก split-adjusted bars จึงห้าม join โดยตรง
- [x] ตรวจ runtime พบ `/api/technical` ใช้ Yahoo chart แต่ research ใช้ Alpaca SIP; ทำเครื่องหมายว่า source mismatch และห้าม shadow จนมี feed/alignment ที่ยืนยันได้

**Acceptance:** ไม่มีแถวผิด QC เข้าฝึก; input ที่ขาดได้รับสถานะ missing; quote scale และ timestamp conventions ระบุใน audit

**บันทึกการส่งมอบ:** Audit รุ่นปัจจุบันคือ `data/ta/model-improvement/dataset-audit-v3.json`; ผ่าน 70 หุ้น/13,670,403 แท่งก่อน cutoff, 11 ปีปฏิทิน, สรุป sessions และ SPY trend regime จาก completed sessions ก่อนหน้าเท่านั้น สรุป gaps ไม่ตีความว่าเป็น provider error โดยไม่มีหลักฐาน การตรวจ quote เป็น descriptive scale check ไม่แปลงราคา และ runtime source mismatch ยังเป็น blocker สำหรับ shadow

### STF03 / T19 — Nested chronological splits

**Owner:** Codex / evaluation; **Depends:** STF01, STF02

**Paths:** สร้าง `D:/portfolio-app/scripts/ta-data/model-improvement/splits.js`; อ่าน `D:/portfolio-app/scripts/ta-data/train-short-term.js#buildWalkForwardFolds`; ผล `D:/portfolio-app/data/ta/model-improvement/folds-v1.json`

- [x] ใช้ outer boundaries 6 ช่วงตาม review เพื่อเปรียบเทียบอย่างตรวจย้อนกลับได้ ระบุว่าเป็น historical reused periods
- [x] ใน pre-outer dates แบ่ง chronological session counts เป็น fit 60%, tune 20%, calibration 10%, policy 10%; ทุกหุ้นใช้วันที่เดียวกัน ปัดจำนวน sessions ลงและให้ remainder ไป fit
- [x] Purge ที่ทุก boundary โดย `labelEndAt < nextSplitStart`; eligibility helper ปฏิเสธ feature หลัง signal, label ข้าม split/session และ event ที่ไม่มีหลักฐานว่าแท่งต่อเนื่อง
- [x] Tuning ใช้ tune เท่านั้น; หลังเลือก config refit fit+tune ได้ แต่ calibration/policy/outer ห้ามเข้าฟิต
- [x] Freeze future evaluation start เป็น policy ที่รอ candidate freeze และข้อมูล Alpaca SIP ที่ยังไม่เคยเห็น; historical data ไม่ถูกนับเป็น prospective

**Acceptance:** ทุก feature timestamp ≤signal; ไม่มี label overlap; ไม่มี outer score ใช้เลือก config; exports มีวันที่และจำนวนแถวจริงทุก split

**บันทึกการส่งมอบ:** `folds-v1.json` ใช้ boundary จาก `researched-context-report.json` ที่ถูก hash ใน snapshot โดยอ่านเฉพาะวันที่และไม่อ่าน metric: `2020-12-04–2021-09-29`, `2021-09-29–2022-07-26`, `2022-07-26–2023-05-18`, `2023-05-18–2024-03-14`, `2024-03-14–2025-01-07`, `2025-01-07–2025-11-03` (ปลายช่วงไม่รวม) Inner fit/tune/calibration/policy มี session counts จริงทุก fold, ใช้ NY session opens ที่แปลง UTC พร้อม DST และ purge แบบ strict; event row counts จะสร้างและตรวจใน STF06/T22 จึงยังไม่รายงานจำนวน event เทียม ช่วง prospective ถูกตั้งเป็น pending จน candidate freeze และต้องผ่าน source-parity gate จาก STF02 ก่อน shadow

### STF04 / T20 — ต้นทุนและ execution constraints

**Owner:** Codex / execution; **Depends:** STF02

**Paths:** สร้าง `D:/portfolio-app/services/ta/setupExecutionCosts.js`; ผล `D:/portfolio-app/data/ta/model-improvement/execution-assumptions-v1.json`; อ่าน quote sample manifest จาก review

- [x] ทำต้นทุน round-trip 0/5/10 bps เป็น scenarios; หักครั้งเดียวจาก price return แล้วแปลงเป็น R ด้วย initialRisk
- [x] แยก spread/slippage/fees เป็น unknown ต่อ trade; quote spread เป็นสถิติตัวอย่างแยกจาก all-in cost เพื่อไม่ double-count bid–ask กับ fixed scenario
- [x] ระบุ 100 events/5 หุ้น (200 quote snapshots) เป็น descriptive sample ไม่ extrapolate ว่าเป็นค่า fill ทั้งตลาด
- [x] บันทึก coverage จริงตาม symbol/fold/regime/year/time-of-day จาก sample เดิม; ไม่ขยาย quote query เพิ่มเพราะไม่มีข้อมูล fills ที่ทำให้แปลงเป็น execution cost ได้
- [x] เพิ่ม planned `costRiskRatio` เพื่อให้ policy พิจารณา stop แคบ; cutoff ยังไม่เลือกและต้องมาจาก policy split เท่านั้น

**Acceptance:** ทุก trade มี cost provenance; ไม่อ้าง simulated costs เป็น observed fills; short execution constraints แสดงแยก

**บันทึกการส่งมอบ:** `execution-assumptions-v1.json` ใช้สูตร `netR = (directionAdjustedExitMinusEntry - entryPrice × roundTripBps/10000) / initialRisk` และหักต้นทุนครั้งเดียว; no-fill outcome = 0R แยกจาก win rate มีเฉพาะ 0/5/10 bps ที่ predeclare ไว้ ไม่มี fee/slippage component ที่แต่งขึ้น Quote sample มี 100 เหตุการณ์ 200 snapshots; spread median 1.691389, p90 4.118214, maximum 11.458875 bps ใน sample เท่านั้น ค่า 10 bps จึงไม่ใช่ risk ceiling ไม่มีการ join quote price levels กับ split-adjusted bars; short side ยังคง hypothetical และไม่ executable

---

## ช่วง B — Setup, labels และฟีเจอร์ technical

### STF05 / T21 — Technical setup contracts

**Owner:** Codex / technical logic; **Depends:** STF01, STF02

**Paths:** สร้าง `D:/portfolio-app/services/ta/shortTermSetups.js`; reuse `features.js`, `patterns.js`, `structure.js` ใน `D:/portfolio-app/services/ta/`; ผล `D:/portfolio-app/data/ta/model-improvement/setup-spec-v1.json`

**Reuse note:** ใช้ `swingTrade.ema/atr` (primitives เดียวกับ `features.js`) และ `patterns.findConfirmedPivots`; ตั้งใจไม่ใช้ `structure.js` เพราะ helpers ด้าน daily/weekly pivots และ Fibonacci จะเปลี่ยน semantics ของ setup ที่ freeze ไว้

- [x] Breakout/retest: level = previous 20 completed bars' high/low; breakout close พ้น level ≥0.1 ATR; รอ retest ภายใน 6 completed bars ระยะ ≤0.25 ATR แล้ว close กลับฝั่ง breakout; signal ที่ retest confirmation เท่านั้น
- [x] Pullback: EMA20>EMA50 และ EMA20 slope3>0 สำหรับ long (กลับเงื่อนไขสำหรับ short); ภายใน 3 แท่งก่อนหน้าแตะ EMA20 ±0.25 ATR; recovery bar close กลับฝั่ง trend และพ้น high/low แท่งก่อน
- [x] Rejection: confirmed pivot level ล่าสุดใน 50 แท่ง, pivot wing5; signal wick แตะ level ±0.25 ATR, close กลับฝั่งที่ reject และ wick ฝั่งนั้น ≥body เมื่อ body เป็นศูนย์ให้เทียบกับ tick-size ที่ยืนยันได้หรือ reject หากไม่ทราบ
- [x] Stop = extreme ของ setup window ±0.1 signal-time ATR; plannedEntry = signal close; initialRisk = abs(plannedEntry-stop); target = plannedEntry ±1.5 initialRisk; reject nonpositive risk.
- [x] T21 requires a top-level 5m interval declaration and reads only the caller-declared closed prefix; future bars cannot revise a signal. Calendar-valid, explicitly zoned and UTC-grid-aligned bar-start timestamps are preserved; nonzero sub-millisecond precision is rejected; confirmation reports start + 5 minutes and missing-bar gaps remain allowed.
- [x] ทุก setup มี causal anchors, confirmation time, invalidation และ rearm: ไม่ซ้ำ level+side จน level ถูก invalidate หรือมี anchor ชุดใหม่
- [ ] T22 handles next-bar gap/fill as no_fill/cancelled or adverse open pricing; it must not remove or rewrite a T21 signal based on future outcomes.

**T21 Evidence (2026-10-05):** Added `services/ta/shortTermSetups.js`, focused tests (24/24 pass), and frozen `data/ta/model-improvement/setup-spec-v1.json`. Tests cover long/short setup symmetry, same-anchor pullback suppression/rearm, pending breakout invalidation, distinct breakout keys after rolling-anchor change, valid calendar timestamps, closed-prefix causality, and bounded pivot/rearm work. Code and protocol SHA-256 values are sealed in the spec. A 600-bar structural regression confirms pivots are not filtered/sorted per bar and active rearm state is not scanned per bar. The spec is research-only, frozen before outcomes, and contains no outcome metrics. No training or deploy was performed. T22 owns next-bar outcome handling.

**Acceptance:** Setup spec มีสูตร/thresholdครบและ freezeก่อน outcome; directional logicสมมาตร; incomplete/ambiguous casesมีเหตุผลที่แน่นอน ค่าที่เสนอไม่ใช่หลักฐานว่า setup ทำกำไร

### STF06 / T22 — Trade outcomes และ event dataset

**Owner:** Codex / labels; **Depends:** STF03, STF04, STF05

**Paths:** สร้าง `D:/portfolio-app/services/ta/setupOutcomeLabels.js`, `D:/portfolio-app/scripts/ta-data/model-improvement/build-events.js`; ผล `D:/portfolio-app/data/ta/model-improvement/events-v1/`

- [x] สร้าง signals จากทุก closed 5m bar; แยก outcomes 3/6 future bars เป็น 15/30m; ไม่อ้างผล cadence 30m ว่าเป็นคุณภาพทุก 5m
- [x] เข้า next-bar open proxy โดยตรึง stop/target/initialRisk จาก signal; แยก stop/target/timeout; stop-first เมื่อ OHLC แตะสองฝั่งในแท่งเดียว; flatten ที่ session close ที่ตรวจยืนยัน; no_fill เป็น netR=0 และแยกจาก executed trades
- [x] เมื่อ data gap ทำให้ outcome ไม่ทราบให้ censored/unknown; บันทึก censoring rate และ setup exclusions แยกตามหุ้น
- [x] สร้าง potential events ก่อน policy scheduler; เก็บ overlapping labels ไว้ให้ evaluation ทำ purge/cluster ในขั้นต่อไป
- [x] Setup ชนกันใช้ priority ที่ freeze ไว้ breakout_retest → trend_pullback → level_rejection โดยไม่ใช้ outcome อนาคตกำหนดลำดับ
- [ ] ใช้กฎหนึ่ง position ต่อ symbol ต่อ horizon ใน scheduler ของแต่ละ policy และรายงาน position-suppressed counts แยกจาก no-fill/censoring — รอ T27 policy evaluation; ยังไม่ใช้ scheduler กับ event dataset
- [x] Export net-positive, target-before-stop, gross/netR, MAE/MFE และ cost scenarios 0/5/10 bps; ใช้ eligible event universe เดียวกันเป็นฐานเปรียบเทียบ
- [x] เขียน JSONL แยก shard ต่อ symbol/session; builder ประมวลผลทีละ symbol และไม่ได้เก็บทั้ง universe ไว้พร้อมกันใน RAM (ยังใช้ RAM สำหรับ bars/events ของ symbol ปัจจุบัน)

**Acceptance:** EventIds unique; counts/rejects/censoringตรวจย้อนกลับได้; labelsไม่เป็นfeatures; netRคำนวณจากราคาจริง/ต้นทุนที่ระบุ

**T22 Evidence (2026-10-05):** Event dataset generated from 13,670,403 source bars across the frozen 70-US-equity universe, then independently re-read with SHA-256 verification for all 176,316 JSONL shards (4,623,568 event rows; 7,463,253,481 shard bytes). The independent verifier confirmed unique event IDs per symbol, symbol/session path agreement, source hashes, signal-time feature cutoff, both horizons, status/reason/setup totals, and that outcome fields are absent from features. Totals: executed 4,531,946; no-fill 87,250; censored 4,372; 15m/30m each 2,311,784. T21 setup rejections: 819,594 (zero-body tick-size unavailable 44,972; retest timeout 259,618; invalidated breakout 515,003; invalid nonpositive target 1). Focused tests pass 44/44, including resume integrity, interrupted-manifest recovery, and direct/ancestor symlink-junction rejection before output creation; `node --check` passes. The final manifest and event shards remain local/private; no model was trained, weights retained, app forecast enabled, or deployment performed. Outcomes use OHLC touch proxies with stop-first ambiguity handling; costs are deterministic 0/5/10 bps sensitivities, not observed execution costs. Position-suppressed counts are pending T27 because the policy scheduler is intentionally not applied at label-build time.

### STF07 / T23 — Pattern lifecycle และ feature packs

**Owner:** Codex / technical features; **Depends:** STF05

**Paths:** สร้าง `D:/portfolio-app/services/ta/setupPatternFeatures.js`; reuse confirmed pivots/line candidates; ผล `D:/portfolio-app/data/ta/model-improvement/feature-schema-v1.json`

- [x] F0 = existing40technical features + known trade-plan side/riskATR/rewardRisk/time-of-day; missing fieldsใช้availability ไม่ปลอม pattern
- [x] F1 = F0 + setupId one-hot, confirmation age, distance to invalidation, breakout/retest strength, volume relative to prior sessions at same clock slot
- [x] F2 = F1 + confirmed doubletop/bottom, compression/triangle, flag/pullback, rectangle state; heightATR, slopes, touches, symmetry, anchor separation, pattern age และ failed/broken state; unsupported flag และ lifecycle fields remain null/unavailable (see T23 evidence)
- [x] F3 = F2 + existing28 market-context features; breadth ระบุ selected70sample; quote featuresไม่เข้ารอบpilotหาก coverageยังไม่พอ
- [x] เพิ่ม explicit interactions ที่ทราบก่อนsignal เช่น trend×setupStrength, costRisk×ATRregime ด้วยสูตรfreeze เพราะ smallGBMเดิมเป็นstumpsและไม่ได้เรียนรู้interactionแบบdeep trees
- [x] เปิดเผย forming/confirmed/broken/retest/invalidated timestamps; ห้ามย้อนสถานะconfirmedไปยังanchorที่ยังไม่รู้ตอนนั้น; unsupported lifecycle timestamps stay null with availability=false

**Acceptance:** Feature order/type/availability มี version; prefix replayไม่เปลี่ยนค่าอดีต; failed patterns remain in the feature output. Persisting/replaying these fields in the event shards is T24 parity work.

**T23 Evidence (2026-10-05):** Added the causal feature pack builder and versioned schema. Pack widths are F0=45, F1=53, F2=98, F3=128, including the existing 40 technical and 28 market-context names in their frozen order. Features missing at signal time remain null with per-feature availability metadata. Same-clock-slot volume uses the median of up to 20 earlier sessions and is available only with at least five observed prior sessions. Setup confirmation age is zero at its own signal by definition. Double-top/bottom lifecycle records pivot-availability, neckline-break, exact-neckline retest, and close-through-invalidation times; invalidated examples remain in the output. Triangle geometry remains a forming candidate with no fabricated confirmation/failure; rectangle lifecycle is emitted only at its current breakout bar; parallel-flag fields remain explicitly unavailable because no tested detector exists, and trend_pullback remains a separate setup. F3 documents selected-70 sample breadth and treats quote features as out of pilot. Tests verify source name order, definitions/masks, no future leakage on prefix replay, same-slot volume, failed double-top retention, and triangle candidate status. The schema and feature builder are local only. The T22 event JSONL has not been rewritten, weights were not trained or retained, and app forecast is not enabled.

### STF08 / T24 — Shared offline/runtime feature builder

**Owner:** Codex / parity; **Depends:** STF06, STF07

**Paths:** สร้าง `D:/portfolio-app/services/ta/shortTermSetupFeatures.js`, `D:/portfolio-app/scripts/ta-data/model-improvement/audit-parity.js`; ผล `D:/portfolio-app/data/ta/model-improvement/parity-report.json`

- [x] Shared pure feature builderใช้เฉพาะ closed bars/context/setup และไม่แก้ server/dashboard
- [x] Replay stored eventsจากprefix input และ runtime-shaped input; feature orderและvaluesตรงกันถึง numerical tolerance1e-9
- [x] เพิ่ม future barsแล้วผลfeatureของsignalเก่าต้องเหมือนเดิม; ตรวจDST/gaps/pivot confirmation/session end/extended-hours
- [x] Reject stale/mismatched feed/ไม่ครบlookback/ไม่ตรงsourceด้วย reasonCode และไม่ส่ง probability ที่ไม่ได้คำนวณ

**Acceptance:** Parity errors0สำหรับaudited eventsที่ตรวจจริงพร้อม hash; รายงานชัดว่าเป็น bounded sampleและไม่อ้างว่าไม่มี leakage ทั่วระบบ

**T24 Evidence (2026-10-05):** Shared runtime gate locks this private model to Alpaca SIP, split-adjusted 5-minute bars and `us-short-term-technical-features-v2`; it requires the signal close, complete same-session 200-bar lookback, per-date exchange-calendar bounds, one symbol throughout the lookback, fresh technical/context provenance, and the exact frozen 70-symbol breadth roster plus its source/universe hashes. Trade plans are checked against the signal close, setup-specific causal stop window, 0.1 ATR14 buffer, risk distance and fixed 1.5R target. Context availability flags must be binary; zero-filled unavailable research values become null with a false mask. The audit regenerates each selected setup with the causal T21 builder and verifies anchor/invalidation levels plus frozen source manifest, source snapshot, protocol, calendar, setup code/protocol, event-shard and bar-source hashes before comparison; shard symlink escapes are rejected. Bounded audit passed for 3 symbols / 3 stored events / 384 feature values: offline/runtime mismatches 0 at tolerance 1e-9; 8 legacy stored setup fields per event mismatched 0. Hashes and event IDs are in `data/ta/model-improvement/parity-report.json`. This is not a full-dataset or probability audit: T22 shards remain unchanged, T22 lacks the F3 market context, no probabilities or model weights were computed or retained, and the application forecast remains disabled. Focused test suite: 33/33 pass; changed JavaScript files pass syntax checks.

---

## ช่วง C — ฝึก เลือก และประเมินโมเดล

### STF09 / T25 — Learner convergence และทรัพยากร

**Owner:** Codex / model training; **Depends:** STF03, STF06

**Paths:** สร้าง `D:/portfolio-app/scripts/ta-data/model-improvement/learners.js`, `D:/portfolio-app/scripts/ta-data/model-improvement/benchmark-learners.js`, `D:/portfolio-app/tests/taLearners.test.js`; ผล `D:/portfolio-app/data/ta/model-improvement/learner-benchmark.json`; อ่าน `D:/portfolio-app/scripts/ta-data/ml/core.js`, `data/ta/us-model-exploratory/train-expanded-two-stage.js`

- [x] ระบุ objective logistic เป็น mean log-loss + `0.5*lambda*sum(w²)`; audit existing `lambda*w/n` เทียบobjective อย่าแก้globalhelperที่โมเดลอื่นใช้โดยไม่มีclaim
- [x] Pilot logisticใช้lambda0.01,learningRate0.05,max500iterations; stopเมื่อrelativefitlosschange<1e-6ต่อเนื่อง10iterations; บันทึกloss/gradient/nonconvergence
- [x] Pilot smallGBMใช้learningRate0.08,max64rounds,maxThresholds12,minLeaf=max(30,ceil(0.005*nFit)); early stoppingจากtune logloss patience8; existingNodeGBMเป็นstumps baseline
- [x] ไม่ถ่วงclassโดยอัตโนมัติสำหรับnet-positive probability; ถ้าเพิ่มweightภายหลังถือเป็นcandidateใหม่ที่ต้องpredeclare
- [x] ใช้typedarrays/บันทึกfeaturematrixครั้งเดียว; fit/calibrateทีละfold/candidate หลีกเลี่ยงหลายfullcopies; ห้ามแก้ out-of-memoryด้วยการเพิ่มheapจนOSswapอย่างเดียว
- [x] Benchmarkจริงบนchronological fit subset200keventsสูงสุด; บันทึกpeakRSS/time/throughputเพื่อประมาณfullrun และไม่รายงานsubsetscoreเป็นfullscore

**Acceptance:** Lossfinite, convergenceรู้สถานะ, reproduciblepredict, resourceestimateมาจากbenchmarkจริง; nonconvergenceต้องรายงานไม่ซ่อน

**T25 Evidence (2026-10-05):** Added typed-array mean-log-loss logistic with unregularized intercept and exact `0.5*lambda*sum(w²)` penalty, fit-only in-place standardization, and residual-stump GBM with tune-log-loss patience; no class weights are applied. The existing logistic updates in `core.js` and `train-expanded-two-stage.js` use `lambda*w/n`, implying objective penalty coefficient `lambda/(2n)`: at the pilot `lambda=0.01,n=200,000`, this is `2.5e-8` versus the specified `0.005` (200,000x weaker), so shared helpers were left unchanged and T25 uses a local implementation. A deterministic SHA-verified chronological benchmark read 200,000 fit rows (2016-01-04 to 2017-01-03) and 20,000 later tune rows (2018-12-17 to 2019-01-22), from 16,698 and 1,584 verified shards respectively. On the nine stored T22 setup-descriptor features, logistic converged in 177/500 iterations (fit log-loss 0.648768, objective 0.648798, gradient L2 0.005890) in 4,047 ms at 78.7M row-feature-updates/s. GBM fitted 11/64 rounds, selected 3 by tune patience 8 (tune log-loss 0.686252), in 194 ms at 101.9M row-feature-rounds/s; minimum leaf was 1,000. Peak process RSS was 333,672,448 bytes; fit/tune matrices occupied 7,400,000 / 740,000 bytes. The configured-work linear operation-count projection to all 4,623,568 event rows at 128 F3 columns is about 3,758,673 ms logistic and 371,684 ms GBM; one Float32 matrix is 2,367,266,816 bytes plus 4,623,568 target bytes. These are estimates, not observed full-run times. Input and learner/runner source SHA-256 values are recorded in `learner-benchmark.json`. Focused tests pass 17/17, including finite-difference gradient checks, explicit non-convergence reporting, parity with the existing core stump on identical one-round data, chronological order, shard hash verification, invalid calendar dates, and symlink containment; JS syntax checks pass. No coefficients or trees were retained; this is not OOS evaluation. **T26 is gated:** the actual event rows contain only nine `setup-context-v1` descriptors; the frozen T23 packs have widths F0/F1/F2/F3=45/53/98/128 and are not present in T22 shards. Join/rebuild and audit causal pack vectors before any T26 candidate comparison.

### STF08-R1 / T35 — Materialize causal F0–F3 sidecar and full event join audit

**Owner:** Codex / feature data; **Depends:** STF08, STF09

**Paths:** `scripts/ta-data/model-improvement/materialize-features.js`; immutable output `data/ta/model-improvement/features-v1/`; focused tests in `tests/modelImprovementFeatureMaterialization.test.js`

- [x] Keep `events-v1` immutable; persist one F3 vector per unique setup signal in a separately versioned, private sidecar, with the actual member `eventIds` (15m/30m; derive incomplete groups from data rather than assuming every signal has both horizons). F0/F1/F2 are ordered prefixes of the frozen F3 schema; encode the availability mask separately and freeze the cost interaction at the predeclared 5 bps scenario.
- [x] Verify the event manifest/shards, source manifest and snapshot, protocol, exchange calendar, T21 setup contract, feature schema, code hashes, and the source SHA-256 for each of the 70 equities plus SPY/GLD/SLV/USO before materialization.
- [x] Reuse the frozen 70-equity roster for selected-sample breadth. Use exact signal-bar close timestamps; compute intraday context only from completed bars at or before that close, and SPY daily context only from completed sessions strictly before the signal session. Missing/stale context remains unavailable with a false mask.
- [x] Prepare technical arrays once per contiguous intraday segment and reuse the prepared T23 feature builder (ATR and prior-slot volume cached by symbol; pattern snapshot bounded to the signal-time lookback). Prove parity to the existing per-event builder and T24 runtime sample before starting the full build.
- [x] Write compressed JSONL shards under a guarded `.building` directory, refuse overwrite, support verified resume, and atomically publish only after a full streaming join audit proves every T22 `eventId` appears exactly once with matching symbol/session/setup/horizon and each F3 vector/mask has width 128. Verify F0/F1/F2 prefix widths 45/53/98.
- [x] Store aggregate counts and hashes only in the manifest; do not copy raw bars/outcomes into the sidecar or retain model weights.

**Acceptance:** Full row-count and eventId join audit passes with no orphan/duplicate rows; source/context provenance is hash-pinned; prefix-pack, availability, causal-cutoff and deterministic sample recomputation checks pass. Any mismatch blocks T26.

**บันทึกการส่งมอบ:** `features-v1` มี 4,623,568 event rows จาก 2,311,784 setup signals, 176,316 feature shards จับคู่ source shards ครบ 1:1, ไม่พบ orphan/duplicate eventId และลำดับ join hash คือ `50b078743144958924e960c2e55c7078aa810a4b93eff0e93ca5e195b7fe2c41` จากต้นทาง 13,670,403 bars/70 หุ้น parity recomputation 3 จุด (2016/2021/2026), 40 technical +128 feature comparisons ต่อจุด ผ่านโดย max absolute error 0; output เก็บเฉพาะ features/availability/event IDs และ aggregate hashes ภายใต้ private-local rights ไม่มี raw bars/outcomes หรือ weights

### STF08-R2 / T36 — Freeze learner preprocessing and refit contracts

**Owner:** Codex / learner protocol; **Depends:** STF09, T35

**Paths:** `data/ta/model-improvement/protocol-v2.json`; `scripts/ta-data/model-improvement/learners.js`; contract tests `tests/modelImprovementLearnerContracts.test.js` และ `tests/taLearners.test.js`

- [x] Freeze nullable-value imputation, availability-mask interleaving, and standardization from fit rows only; preserve typed-array width for refit memory accounting.
- [x] Freeze fold-local rolling-history anchors, 15m tune-Brier pack selection and deterministic epsilon tie rules, logistic selected-step replay/refit, and small-GBM selected-round replay/refit.
- [x] Pin label/target consistency and the rights limits: local exploratory training only, no retained weights, no app forecast approval.
- [x] Verify learner contract and existing learner suites; no market dataset fitting or weight persistence is implied by these contract tests.

**Acceptance:** Protocol-v2 overlay matches v1 lineage/scope; transformations learn only from fit rows; replay/refit and tie rules are deterministic; learner contract suites pass.

**บันทึกการส่งมอบ:** `protocol-v2.json` เป็น frozen overlay ที่มี lineage ไป v1 และกำหนด learner knobs, nullable preprocessing, pack/step/round selection, refit และ rolling-history coverage ชัดเจน; contract tests 12/12 และ learner tests 17/17 ผ่าน การทดสอบเหล่านี้ใช้ contracts/synthetic fixtures ไม่ใช่หลักฐาน OOS และไม่ได้ฝึกโมเดลจริงหรือเก็บ weights

### STF10 / T26 — Controlled training 12 configurations

**Owner:** Codex / experiment orchestration; **Depends:** STF08, STF09, T35, T36

**Paths:** สร้าง `D:/portfolio-app/scripts/ta-data/model-improvement/train-pilot.js`; ผล `D:/portfolio-app/data/ta/model-improvement/runs/<runId>/`

ฝึกpooledmodelของ3setups โดยreportแต่ละsetup/sideแยก ไม่มีการสร้าง12candidatesต่อsetup

| ID | Model | Features | Horizon | History |
|---|---|---|---:|---|
| C01–C04 | Logistic | F0/F1/F2/F3ตามลำดับ |15m| Expanding |
| C05–C08 | Small GBM | F0/F1/F2/F3ตามลำดับ |15m| Expanding |
| C09 | Logistic | Feature packที่ชนะinner15mของLogistic |30m| Expanding |
| C10 | Small GBM | Feature packที่ชนะinner15mของGBM |30m| Expanding |
| C11 | Logistic | F3 |15m| Rolling2y |
| C12 | Small GBM | F3 |15m| Rolling5y |

- [ ] สร้าง baseline constantตามtrain base-rate และ rule-onlysetup; แยกdirectionbaselineเดิมออกจากnet-outcome metrics ไม่เอาคนละlabelมารวมaccuracy
- [ ] Fitting/tuning/scaling/availability transformationsทำในfoldเท่านั้น; samehorizonใช้eventsชุดเดียวกัน เปรียบเทียบhorizonต่างกันบนcommoneligibleeventsพร้อมreportexclusions
- [ ] C09/C10เลือกpackในinnerแต่ละfold ด้วยtuneBrierต่ำสุด tiesใช้packที่เล็กกว่า ห้ามเลือกด้วยouteraggregate
- [ ] Gate ก่อนเริ่ม candidate fit: `features-v1` manifest ต้องผ่าน full causal feature-vector audit และ exact eventId join; หากยังมีเพียง T22 setup descriptors ให้ rebuild/join และ audit ก่อน ห้ามใช้เก้า descriptorแทน technical packs
- [ ] ใช้train/tune lossเลือกiteration/rounds แล้วrefitด้วยfit+tuneโดยตรึงจำนวนstepsที่เลือก; calibration/policyคงอิสระ
- [ ] เก็บrawOOSpredictionsทุกevent, timings, hashes และ diagnostics เป็น private research artifacts; ตามสิทธิ์ปัจจุบัน fit model ในหน่วยความจำและทิ้ง coefficients/trees หลังสร้าง OOS predictions ห้าม persist weights หรือ raw bars/outcomes ใน dashboard
- [ ] Checkpointหลังfoldเสร็จและresumeได้ถ้าทุกhashตรง ห้ามoverwriteบางfoldจากconfigใหม่
- [ ] Candidate winnerในouterแต่ละfoldเลือกจากinner evidenceตามSTF11; outerใช้วัดขั้นตอนเลือกโมเดล ห้ามเลือกwinnerใหม่จาก12outer scoresแล้วเรียกผลนั้นunseen

**Acceptance:** Candidateledgerครบ≤12; OOS logsครบ; fit/tune/cal/policy/outerroleติดทุกrow; ไม่สรุปความเก่งจากtrainloss

### STF11 / T27 — Calibration และ net-EV policy

**Owner:** Codex / calibration; **Depends:** STF10

**Paths:** สร้าง `D:/portfolio-app/scripts/ta-data/model-improvement/calibrate-policy.js`, `D:/portfolio-app/services/ta/setupDecisionPolicy.js`; ผลcalibrator/policyในrun directory

- [ ] Pilotใช้sigmoidcalibrationบนcalibration splitเท่านั้น; ถ้าไม่มีทั้งclassesหรือfitไม่convergeใช้rawprobabilityและสถานะuncalibrated ไม่ติดbadgecalibrated
- [ ] Policy splitกำหนดthresholdจากgrid0.50,0.55,0.60,0.65,0.70,0.75,0.80,0.85,0.90; ถ้าทุกthresholdขาดsupportหรือEVไม่ผ่านreturnno-trade
- [ ] คำนวณEVจากnetRdistributionในpolicyรวม no-fill=0 แยกside/setupเมื่อมี≥100eventsและ≥20sessionsต่อbucket; หากไม่พอใช้pooledestimateพร้อมflag ไม่สร้างstatที่ไม่มีsample; trade win rateรายงานเฉพาะexecuted tradesพร้อม no-fill rate
- [ ] เลือกpolicyที่มี≥100selectedtrades/≥20sessionsในpolicyและlower95%blockCIของnetEV>0; tiesใช้lowerturnoverและlowerthreshold หากไม่มีcandidateผ่านให้reportnone
- [ ] ประเมินreliabilitybins10bins, Brier/logloss, precision/coverage/trades-per-session และsame-eventcomparison พร้อมจำนวนeventsต่อbin
- [ ] รายงานthreshold80%ว่าคือpredictedprobability ไม่ใช่observed80%winrate; calibrationไม่แก้AUCที่ใกล้0.5ด้วยตัวเอง

**Acceptance:** Threshold/calibratorไม่ใช้outeroutcomes; unsupportedgroupsreturnno-trade; EVและcoverageตรวจย้อนกลับได้

### STF12 / T28 — Robustness และ promotion review

**Owner:** Codex / evaluation; reviewโดยผู้ไม่ได้เขียนtrainer; **Depends:** STF11

**Paths:** สร้าง `D:/portfolio-app/scripts/ta-data/model-improvement/evaluate-pilot.js`; ผล `evaluation.json`, `promotion-decision.json`, `report.md` ในrun directory

- [ ] Pair probabilities ด้วย potential eventIds และ pair strategy netR ด้วย session totals/ทุนเดียวกันหลัง execution scheduler ของแต่ละ policy; ห้ามจับคู่เฉพาะ trades ที่ชนะหรือเฉพาะ events ที่ทั้งสองเลือก; bootstrapวันร่วมทุกหุ้นเป็นblocks20sessions,2000resamples,seedfreeze; รายงานpairedCI ของBrierและผล strategy ไม่ถือtradesทั้งหมดเป็นอิสระ
- [ ] แยกbull/bear/range/highvol,setup,side,symbol,เวลาในวัน,ATR/costRiskbuckets ทั้งsupportและfailure; SPY thresholdsfitจากtrainเท่านั้น
- [ ] Held-out-symboldiagnostic: หุ้นที่เรียงsymbolทุกลำดับที่7เป็นexcludednamegroupในdiagnostic refit,รวมชื่อfreezeตั้งแต่STF01; ผลนี้เป็นdiagnostic ไม่ใช่เพิ่มcandidateคัดwinner
- [ ] Stressด้วย10bps, entrydelay1bar, stop-firstambiguous และmissingquotes; แผนที่horizonสั้นต้องไม่อ้างdurationเดิมถ้าdelayเปลี่ยนentry/timeout
- [ ] Simulateportfolioแยกจากclassification: เงินทุนสมมติnormalized1.0, risk0.1%equity/position, max5positions, grossnotional≤1.0x; tiesเรียงsignalAt,symbol; ใช้ต้นทุนเดียวกับlabelและไม่doublecount
- [ ] Gate: aggregatedOOSnetEVlower95%CI>0ที่5bpsและ10bps,≥500selectedclosedexecutedtrades/≥60sessions,≥4/6foldsมีpositivepointnetEV, paired session portfolio-return improvement lowerCI>0เทียบrule-onlyบนทุนเดียวกัน,nomajorregimepointnetEV<0เมื่อgroupมี≥100trades/≥20sessions
- [ ] ถ้าgateไม่ผ่านให้writefailพร้อมerrorattribution; รอบใหม่ต้องversionprotocolและcandidatebudgetก่อนรัน ไม่ปรับจนouterผ่านแล้วอ้างunseen

**Acceptance:** Reviewerอ่านcode/manifest/OOSevidenceและลงdecisionพร้อมเหตุผล ทั้งpass/failเป็นผลส่งมอบ งานสำเร็จไม่แปลว่าต้องมีmodelผ่าน

---

## ช่วง D — Frozen artifact, shadow และเว็บ

### STF13 / T29 — Freeze research artifact และ server loader

**Owner:** Codex / runtime; **Depends:** STF12

**Paths:** สร้าง `D:/portfolio-app/services/ta/shortTermArtifactLoader.js`; ปรับ `D:/portfolio-app/services/ta/shortTermForecast.js` ภายในclaim; artifactprivateใน `D:/portfolio-app/data/ta/model-improvement/artifacts/<modelVersion>/`

- [ ] Offlinefail: exportdiagnosticartifactที่ถูกblock ไม่promoteหรือเปิดprobabilityในpublicUI
- [ ] Offlinepass: finalfitใช้innerselectionที่freezeแล้วบนhistoricaldataที่อนุญาต; กันcalibration/policyช่วงท้ายจากfit และบันทึกmodelversionจริง
- [ ] Artifactมีweights/scaler/features/setup/target/cost/calibration/policy/source/codehash/evaluation/allowedScope; loaderตรวจhash/schema/version/scopeก่อนpredict
- [ ] เปลี่ยนhardcodedfalseเฉพาะเมื่อมีserver-ownedloaderตรวจหลักฐานได้ ห้ามเชื่อvalidatedflagจากclient
- [ ] Staleguardแยกmarketopen/closed; ระหว่างตลาดเปิดbarcloseล่าสุดเกิน2intervalsให้unavailable; marketclosedแสดงasOfและไม่สร้างforecastใหม่
- [ ] Modesแยกblocked,shadow_only,experimental,approved; offlinepassยังไม่เท่ากับprospectivepass

**Acceptance:** Artefacttamper/missingversion/featuremismatchถูกblock; runtimepredictionตรงoffline; ไม่มีrawdata/keysในAPI

### STF14 / T30 — Prospective shadow test

**Owner:** Codex / shadow; **Depends:** STF13ผ่านofflinegate

**Paths:** สร้าง `D:/portfolio-app/scripts/ta-data/model-improvement/shadow-collector.js`, `shadow-score.js`; logsprivateใน `D:/portfolio-app/data/ta/model-improvement/shadow/<modelVersion>/`

- [ ] เริ่มหลังfreezetimestampจริง; appenddecisionก่อนoutcomeพร้อมmodelversion,featurehash,entry/stop/target/probability/action/decidedAt
- [ ] EnforceuniqueeventIds,closedbarsและmodelversion; reloadไม่สร้างdecisionซ้ำ; no-tradeeventsต้องเก็บด้วยเพื่อวัดcoverage
- [ ] Maturelabelsหลังexit/horizon; correctionใช้appendrevisionพร้อมreason ห้ามแก้predictionย้อนหลัง
- [ ] Historicalreplayใช้ตรวจระบบได้ทันทีแต่labelว่าreplay; prospectiveต้องรอตลาดเปิดและเวลาผ่านจริง
- [ ] เป้าสังเกต≥60sessionsและ≥500selectedclosedtrades; หากไม่ถึงsampletargetต้องรอเพิ่ม ไม่มีการรับประกันระยะเวลาcalendar
- [ ] ประเมินgateเดียวกับofflineบนfrozenversion; ถ้ามีการเปลี่ยนweights/features/thresholdเริ่มshadowversionใหม่

**Acceptance:** ไม่มีbackdateddecisions; outcomeไม่เป็นinput; shadowreportแยกreplay/prospectiveชัดเจน; ไม่มีsilentbackgroundcollectorนอกช่วงรันที่ผู้ใช้อนุญาต

### STF15 / T31 — API และ UI ระยะสั้น

**Owner:** Claude/frontendตามroles; CodexรับผิดชอบAPI; **Depends:** STF13, STF14มีreadinessจริง

**Paths:** Codexclaimroute/controllerที่ยืนยันจากendpointtraceก่อนแก้; Claudeclaim `D:/portfolio-app/dashboard.html#analysis` / `#scripts` ที่ใช้forecast ต้องbackupก่อนlargeedit

- [ ] APIเพิ่มsetupforecastแยกจากlegacydown/sideways/up; schemaประกอบstatus,asOf,modelVersion,setup,side,horizon,probabilityNetPositive,entry/stop/target,reasonCodes
- [ ] Statusshadow_onlyอาจแสดงความพร้อม/จำนวนผลที่matureแล้ว แต่ไม่แสดงว่าเป็นโมเดลapproved
- [ ] โหมดจุดเข้า–ออกระยะสั้นเลือก5m และระบุhorizon15/30mที่artifactรองรับ; TFอื่นบอกunsupportedไม่แปลงprobabilityข้ามTF
- [ ] วาดระดับentry/stop/targetและinvalidationจากsetupจริงพร้อมเหตุผล; ไม่มีการสร้างpricepathจากterminalclassifier
- [ ] UIมีงดสัญญาณ/ข้อมูลเก่า/ไม่มีsetup/โมเดลยังไม่ผ่าน/ผลไม่ครบ เป็นภาษาไทย และไม่ทำให้trendlinesเดิมหาย
- [ ] ตรวจAPI/pageจริงหลังbypasscacheและตรวจlocalpreview; failureคืนสถานะไม่คำนวณpercentปลอม

**Acceptance:** Userเห็นที่มา/เวลาข้อมูล/สิ่งที่ทาย/เงื่อนไขยกเลิก; probabilitiesตรงartifact; unsupported/stale/blockedไม่แสดงprediction

### STF16 / T32 — Release และ retraining policy

**Owner:** Codex; reviewคนละผู้เขียน; **Depends:** STF12, STF14, STF15

**Paths:** สร้าง `D:/portfolio-app/docs/reviews/<release-date>-model-release.md`; releaseconfigภายในartifact; docsmonitoringในrun directory

- [ ] ตรวจoffline/prospectivegates,artifacthash,API/UIparity,scope/usageที่ยืนยันแล้ว และrollbackversionก่อนrelease
- [ ] Deployเฉพาะเมื่อผู้ใช้ร้องขอ; ไม่แก้package/vercel/envsharedfilesโดยไม่มีการประสานตามAGENTS
- [ ] Weeklyevaluationเป็นjobที่รันเมื่อมีexecutionauthorization; rolling20sessionsรายงานdriftของcoverage/missingfeatures/calibration/netEV ไม่retrainอัตโนมัติจากทุกloss
- [ ] หากfeed/feature/schemaเปลี่ยนblockprediction; ถ้ารอบใหม่performanceด้อยลงให้คงversionเดิมที่ยังผ่านหรือblockหากไม่มีversionที่เหมาะ
- [ ] Candidateใหม่ต้องกลับSTF01/03/10/12และshadowใหม่; เก็บprediction/outcomeจริงสำหรับdatasetiterationไม่จำภาพกราฟจากคำบรรยายAI

**Acceptance:** Releaseพร้อมrollbackและreviewevidence; monitoring/retrainingไม่ใช้productionoutcomesเป็นunseenholdoutซ้ำ

---

## Dependencies และการแบ่งงาน

```mermaid
flowchart TD
 A[STF01 Freeze] --> B[STF02 QC]
 B --> C[STF03 Splits]
 B --> D[STF04 Costs]
 B --> E[STF05 Setups]
 C --> F[STF06 Labels]
 D --> F
 E --> F
 E --> G[STF07 Patterns]
 F --> H[STF08 Parity]
 G --> H
 H --> H2[STF08-R1 F0-F3 sidecar + full join audit]
 F --> I[STF09 Learners]
 H2 --> I2[STF08-R2 learner contract]
 I --> I2
 I2 --> J[STF10 Training]
 J --> K[STF11 Calibration/policy]
 K --> L[STF12 Evaluation]
 L --> M[STF13 Artifact]
 M --> N[STF14 Shadow]
 N --> O[STF15 Web]
 O --> P[STF16 Release]
```

ทีมexecutionที่เสนอ: ผู้รับผิดชอบdataset/evaluation ทำSTF01–04; ผู้รับผิดชอบtechnicallogicทำSTF05/07; ผู้รับผิดชอบlabels/featuresทำSTF06/08; ผู้รับผิดชอบmodelทำSTF09–11; ผู้reviewอิสระทำSTF12; rootประสานintegrationและgatesSTF13–16 ในmachineเดียวใช้claimsและหลีกเลี่ยงparallelwritesจนมีworktrees งานread-onlyreviewสามารถทำแยกได้

คำสั่งงานสำหรับส่งให้agent: “ทำ STFxx ตามไฟล์แผนนี้ ตรวจ dependencies ก่อน take/claim ส่งมอบ paths และ acceptance ของ TASK นั้น พร้อม source hashes/คำสั่ง/ผลจริง ห้ามแก้ไฟล์นอกclaim ห้ามปรับthresholdด้วยouteroutcomes ห้ามpromoteเมื่อgatefail และรายงานblockerพร้อมงานที่ยังทำต่อได้”

## ลำดับเริ่มจริงและการรายงานความคืบหน้า

1. เริ่มT17–T19เพื่อfreeze/QC/splits ตามด้วยT20–T25เพื่อlabels/features/learner readiness
2. เมื่อdataset+parityผ่านจึงเริ่มT26 ไม่ข้ามไปtrainlongrunก่อนทราบresourcebenchmark
3. รายงานผลT27–T28เป็น candidatecomparison + coverage + netEV + CI + failureattribution
4. เมื่อofflinegateผ่านจึงfreeze/shadowและเชื่อมเว็บ ถ้าไม่ผ่านยังส่งมอบresearchreportครบได้ แต่ไม่เปิดว่าapproved

แยกความคืบหน้า5ค่า: originalTasksDone/16, remediationTasksDone/1 (T35), foldsCompleted/6ของrun, candidateConfigsCompleted/12 และprospectiveClosedTrades/sessions ความคืบหน้าการทำงานไม่ใช่เปอร์เซ็นต์ความแม่นยำ ระยะเวลาฝึกประมาณจากbenchmarkจริง ส่วนshadowขึ้นกับตลาดเปิดและจำนวนสัญญาณ ห้ามประมาณด้วยการเดา

## หลักฐานวิธีประเมิน

- [Nested vs non-nested CV](https://scikit-learn.org/stable/auto_examples/model_selection/plot_nested_cross_validation_iris.html): แยกขั้นตอนเลือกhyperparametersออกจากการวัดgeneralization; ตัวอย่างเอกสารไม่ใช่timeseriesจึงต้องใช้chronologicalsplitsตามแผนนี้
- [Probability calibration](https://scikit-learn.org/stable/modules/calibration.html): calibratorใช้dataที่อิสระจากfit และตรวจความถี่ผลสำเร็จเทียบprobabilityจริง
- งานวิจัยและผลจริงเพิ่มเติมอยู่ในreviewที่อ้างต้นเอกสาร ไม่มีแหล่งใดรับรองว่าโมเดลนี้จะถึง80–90%

แผนนี้พร้อมใช้มอบหมายTASKและตรวจผลส่งมอบ ทุกค่าthreshold/สัดส่วน/gateเป็นข้อเสนอที่ต้องfreezeก่อนexecution หากมีการปรับก่อนรันให้versionprotocol; หลังเห็นouterผลแล้วการปรับถือเป็นresearchรอบใหม่
