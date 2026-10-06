// Builds services/ta/catalogLite.json, the compact catalog the app can ship (knowledge-base/ is not deployed).
// Usage: node scripts/build-catalog-lite.js
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', 'knowledge-base', 'technical-analysis', 'catalog');
// Thai renderings of the catalog's documented-only reasons (unknown reasons fall back to the English text).
const REASON_TH = {
    'Anchor variants require analyst choices not uniquely recoverable from daily bars.': 'ต้องให้ผู้วิเคราะห์เลือกจุดยึดเอง ซึ่งกำหนดให้ได้คำตอบเดียวจากแท่งรายวันไม่ได้',
    'The implemented channels use parallel pivot offsets or regression residual sigma; no maximum-deviation Raff channel detector is present.': 'ระบบมีช่องราคาแบบขนานและแบบ regression แล้ว แต่ยังไม่มีตัวตรวจ Raff channel แบบใช้ระยะเบี่ยงเบนสูงสุด',
    'The objective geometry and confirmation test are not implemented as a reproducible detector.': 'ยังไม่ได้เขียนกฎเรขาคณิตและการยืนยันให้ตรวจซ้ำได้ผลเหมือนเดิม',
    'Synthetic ground-truth benchmark did not meet the predeclared recall threshold of 0.70; keep detector disabled pending a frozen improvement.': 'ตัวตรวจจับจับรูปที่ฝังไว้ในข้อมูลทดสอบได้ไม่ถึงเกณฑ์ 70% จึงปิดไว้จนกว่าจะปรับปรุง',
    'The current detector did not identify the injected falling-wedge geometry in the seeded benchmark.': 'ตัวตรวจจับปัจจุบันจับลิ่มขาลงที่ฝังไว้ในข้อมูลทดสอบไม่ได้',
    'Pole, consolidation bounds and duration need a frozen detector.': 'ยังไม่มีกฎตายตัวสำหรับเสาธง กรอบพักตัว และระยะเวลา',
    'Pole and converging-bound definitions are not implemented.': 'ยังไม่ได้เขียนนิยามเสาธงและขอบที่บีบเข้าหากัน',
    'The current detector did not identify the injected rising-wedge geometry in the seeded benchmark.': 'ตัวตรวจจับปัจจุบันจับลิ่มขาขึ้นที่ฝังไว้ในข้อมูลทดสอบไม่ได้',
    'Daily OHLCV has no intraday volume-at-price observations.': 'ข้อมูลรายวันไม่มีปริมาณซื้อขายแยกตามระดับราคาระหว่างวัน',
    'Intrabar high/low ordering can yield multiple valid brick sequences.': 'ไม่รู้ว่าในวันนั้นราคาขึ้นไปจุดสูงหรือลงจุดต่ำก่อน จึงสร้างอิฐ Renko ได้หลายแบบ',
    'No causal detector is implemented because daily OHLCV does not establish a unique, reproducible definition.': 'ข้อมูลรายวันไม่พอให้นิยามแบบเดียวที่ตรวจซ้ำได้ จึงยังไม่ตรวจอัตโนมัติ',
    'Arc/fan curvature depends on chart aspect ratio and the chosen price/time coordinate scale; no unique price-level geometry exists on daily bars.': 'ความโค้งของ arc/fan ขึ้นกับสัดส่วนกราฟและสเกลที่เลือก จึงไม่มีระดับราคาที่ตายตัว',
    'Counts are subjective and can be retrospectively relabeled.': 'การนับคลื่นเป็นอัตวิสัยและนับใหม่ย้อนหลังได้เสมอ',
    'The identified ratios are recorded as a candidate convention, but no independent primary source opened here supports this exact variant, so it remains documented-only.': 'บันทึกอัตราส่วนไว้เป็นแนวปฏิบัติ แต่ยังไม่พบแหล่งต้นทางอิสระยืนยันสัดส่วนชุดนี้',
    'The indicator library computes Bollinger bands but has no reproducible persistence rule that defines a band walk.': 'คำนวณ Bollinger Bands ได้ แต่ยังไม่มีกฎตายตัวว่าราคา "เดินเกาะแถบ" นานแค่ไหน',
    'A daily candle has no intraday opening range; only the overnight gap is observable.': 'แท่งรายวันไม่มีช่วงราคาเปิดระหว่างวัน เห็นได้แค่ช่องว่างราคาข้ามคืน',
    'Parabolic fit and acceleration threshold have no unique daily-bar standard.': 'ยังไม่มีมาตรฐานเดียวสำหรับการฟิตเส้นโค้งและเกณฑ์การเร่งตัว',
    'Fan lines require discretionary anchor selection and angle convention.': 'ต้องเลือกจุดยึดและมุมเองตามดุลยพินิจ',
    'The engine emits two-pivot trendlines and horizontal zones; it does not select and fit a trendline from the densest pivot cluster.': 'ระบบลากเส้นจากสองจุดสวิงและโซนแนวนอน ยังไม่ได้ฟิตเส้นจากกลุ่มจุดสวิงที่หนาแน่นที่สุด',
    'No single causal rule distinguishes major from internal beyond a chosen lookback and pivot width.': 'การแยกเส้นหลักกับเส้นย่อยขึ้นกับช่วงย้อนหลังและขนาดสวิงที่เลือก ไม่มีกฎเดียว',
    'Angle divisions depend on discretionary anchors and chart scaling.': 'การแบ่งมุมขึ้นกับจุดยึดและสเกลกราฟที่เลือก',
    'A consistent event window and line-selection rule is not yet implemented.': 'ยังไม่ได้กำหนดช่วงเวลาและกฎเลือกเส้นสำหรับการทะลุแล้วกลับมาทดสอบ',
    'The causal line engine anchors confirmed high/low pivots; it does not fit a separate line through close-price pivots.': 'ระบบยึดเส้นที่จุดสูง/ต่ำของไส้เทียน ยังไม่ได้ลากเส้นแยกจากราคาปิด',
    'The causal line engine fits log(price); a separate linear-price trendline implementation is not present.': 'ระบบลากเส้นในสเกลลอการิทึม ยังไม่มีเส้นแบบสเกลเส้นตรงแยกต่างหาก',
    'Volume multiple and break geometry are not yet a frozen event definition.': 'ยังไม่ได้กำหนดเกณฑ์วอลุ่มและรูปแบบการทะลุเป็นกฎตายตัว',
    'Predictive display remains gated: no model has passed the required baseline, calibration, and forward-test requirements.': 'ยังไม่แสดงค่าทำนาย เพราะยังไม่มีโมเดลใดผ่านการเทียบ baseline การปรับเทียบ และการทดสอบล่วงหน้า'
};
const items = [];
for (const dir of fs.readdirSync(root)) {
    const p = path.join(root, dir);
    if (!fs.statSync(p).isDirectory()) continue;
    for (const f of fs.readdirSync(p).sort()) {
        if (!f.endsWith('.json')) continue;
        const j = JSON.parse(fs.readFileSync(path.join(p, f), 'utf8'));
        const b = j.benchmark;
        items.push({
            id: j.id, en: j.name_en, th: j.name_th, cat: dir, fam: j.family, subj: j.subjectivity, data: j.data_needed, impl: j.implementation_status,
            def: j.definition_th || '', how: j.how_drawn_th || '', read: j.professional_reading_th || '', mistakes: j.common_mistakes_th || '', fail: j.failure_modes_th || '',
            reason: j.implementation_status === 'documented_only' ? (j.implementation_reason_th || REASON_TH[j.implementation_reason] || j.implementation_reason || '') : '',
            src: j.sources || [],
            bench: b && Number.isFinite(b.recall) ? {
                recall: +b.recall.toFixed(3), precision: Number.isFinite(b.precision) ? +b.precision.toFixed(3) : null,
                fpPer1k: Number.isFinite(b.falsePositivesPer1000Bars) ? +b.falsePositivesPer1000Bars.toFixed(2) : null,
                repaint: Number.isFinite(b.prefixRepaintRate) ? +b.prefixRepaintRate.toFixed(3) : null, injected: b.injected
            } : null
        });
    }
}
const out = { generatedFrom: 'knowledge-base/technical-analysis/catalog', note: 'recall/precision measured on synthetic injected patterns, not on live profitability', count: items.length, items };
fs.writeFileSync(path.join(__dirname, '..', 'services', 'ta', 'catalogLite.json'), JSON.stringify(out));
console.log('catalogLite items', items.length, 'bytes', fs.statSync(path.join(__dirname, '..', 'services', 'ta', 'catalogLite.json')).size);
