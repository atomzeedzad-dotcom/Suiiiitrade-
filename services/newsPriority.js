// Deterministic headline ranking for stock alerts. Yahoo's relatedTickers metadata
// establishes the ticker match; these rules only decide whether the event merits a push.
const MATERIAL_EVENTS = [
    { kind: 'distress', pattern: /\b(bankrupt(?:cy)?|insolven(?:t|cy)|defaults? on (?:its )?debt|going concern|delist(?:ed|ing)?)\b/i, score: 9 },
    { kind: 'deal', pattern: /\b(acquir(?:e|es|ed|ing)|merg(?:e|es|ed|ing|er)|buyout|takeover)\b/i, score: 8 },
    { kind: 'regulatory', pattern: /\b(?:FDA|regulator(?:y)?)\b.{0,45}\b(?:approv(?:es|ed|al)|reject(?:s|ed|ion)|clear(?:s|ance))\b|\b(?:approv(?:es|ed|al)|reject(?:s|ed|ion))\b.{0,45}\b(?:FDA|regulator(?:y)?)\b/i, score: 8 },
    { kind: 'guidance', pattern: /\b(?:rais(?:es|ed|ing)|lift(?:s|ed|ing)|hik(?:es|ed|ing)|cut(?:s|ting)?|lower(?:s|ed|ing)|slash(?:es|ed|ing)|trim(?:s|med|ming)|withdraw(?:s|n|ing))\b.{0,45}\b(?:guidance|outlook|forecast)\b|\b(?:guidance|outlook|forecast)\b.{0,45}\b(?:rais(?:es|ed)|lift(?:s|ed)|cut(?:s)?|lower(?:s|ed)|slash(?:es|ed)|withdrawn)\b/i, score: 8 },
    { kind: 'earnings', pattern: /\b(?:earnings|profit|revenue|sales|EPS|net income)\b.{0,45}\b(?:beat(?:s|en)?|miss(?:es|ed)?|surge(?:s|d)?|plung(?:es|ed)|jump(?:s|ed)?|drop(?:s|ped)?|fall(?:s|en)?|fell|declin(?:es|ed)|grow(?:s|n)?|rose|rise(?:s|n)?|slump(?:s|ed))\b|\b(?:beat(?:s|en)?|miss(?:es|ed)?)\b.{0,45}\b(?:estimates|expectations|earnings|revenue|sales)\b/i, score: 7 },
    { kind: 'legal', pattern: /\b(?:SEC|DOJ|antitrust|federal)\b.{0,45}\b(?:investigat(?:es|ed|ion)|probe|sue(?:s|d)?|lawsuit|charg(?:es|ed))\b|\b(?:investigat(?:es|ed|ion)|probe|lawsuit|sue(?:s|d)?|charg(?:es|ed))\b.{0,45}\b(?:SEC|DOJ|antitrust|federal|accounting|fraud)\b|\bclass.action lawsuit\b/i, score: 7 },
    { kind: 'operations', pattern: /\b(?:recall(?:s|ed)?|data breach|cyberattack|security breach|clinical trial (?:fails|failed|succeeds|results))\b/i, score: 7 },
    { kind: 'capital', pattern: /\b(?:wins?|secures?|loses?|signs?|lands?)\b.{0,50}\b(?:major contract|multiyear contract|government contract|billion.dollar contract|supply deal)\b|\b(?:share buyback|stock buyback|repurchase program|secondary offering|share offering|dividend cut|dividend increase)\b/i, score: 6 },
    { kind: 'analyst', pattern: /\b(?:upgrad(?:es|ed)|downgrad(?:es|ed))\b.{0,55}\b(?:stock|shares|rating|to buy|to sell|to hold)\b|\b(?:analyst|brokerage|bank)\b.{0,50}\b(?:upgrad(?:es|ed)|downgrad(?:es|ed))\b/i, score: 5 }
];
const OPERATIONAL_RESULT = { kind: 'operational_result', pattern: /\b(?:delivered|shipped|produced)\s+\d[\d,]*(?:\.\d+)?\s+(?:vehicles|units|cars|chips|barrels|tons)\b|\b(?:reports?|posted|announces?)\b.{0,45}\b\d[\d,]*(?:\.\d+)?\s+(?:deliveries|shipments|vehicles|units)\b|\b\d[\d,]*(?:\.\d+)?\s+(?:deliveries|shipments|vehicles|units)\b.{0,35}\b(?:beat(?:s)?|miss(?:es|ed)?|rose|fell|surge(?:s|d)?|drop(?:s|ped)?|reset(?:s)?|record|rebound(?:s|ed)?|jump(?:s|ed)?|declin(?:es|ed))\b/i, score: 6 };

const THAI_EVENTS = [
    { kind: 'distress', pattern: /ล้มละลาย|ผิดนัดชำระหนี้|เพิกถอนจากตลาด/, score: 9 },
    { kind: 'deal', pattern: /ควบรวมกิจการ|ซื้อกิจการ|ถูกซื้อกิจการ|เทกโอเวอร์/, score: 8 },
    { kind: 'guidance', pattern: /ปรับ(?:เพิ่ม|ลด)(?:คาดการณ์|ประมาณการ|เป้ารายได้|เป้ากำไร)|(?:เพิ่ม|ลด)(?:คาดการณ์|ประมาณการ)(?:รายได้|กำไร)/, score: 8 },
    { kind: 'earnings', pattern: /(?:กำไร|รายได้|ยอดขาย|ผลประกอบการ).{0,35}(?:สูงกว่าคาด|ต่ำกว่าคาด|เพิ่มขึ้น|ลดลง|พุ่ง|ร่วง|พลิกขาดทุน)|พลิกขาดทุน|ขาดทุนเพิ่ม/, score: 7 },
    { kind: 'legal', pattern: /อนุมัติยา|ไม่อนุมัติยา|ถูกสอบสวน|ถูกฟ้องร้อง|คดีทุจริต|เรียกคืนสินค้า|ข้อมูลรั่วไหล/, score: 7 },
    { kind: 'capital', pattern: /ชนะประมูล|ได้สัญญาใหญ่|ได้รับงานใหญ่|ซื้อหุ้นคืน|เพิ่มทุน|ลดปันผล|เพิ่มปันผล/, score: 6 },
    { kind: 'analyst', pattern: /ปรับเพิ่มคำแนะนำ|ปรับลดคำแนะนำ|อัปเกรดหุ้น|ดาวน์เกรดหุ้น/, score: 5 }
];

const EARNINGS_REPORT = /\b(?:reports?|posts?|announces?)\b.{0,35}\b(?:quarterly|annual|full.year|Q[1-4])?\s*(?:earnings|results)\b/i;
const THAI_EARNINGS_REPORT = /(?:รายงาน|ประกาศ)(?:ผลประกอบการ|งบการเงิน)/;
const OUTCOME = /\b(?:beat(?:s|en)?|miss(?:es|ed)?|rais(?:es|ed)|lift(?:s|ed)|cut(?:s)?|lower(?:s|ed)|surge(?:s|d)?|plung(?:es|ed)|jump(?:s|ed)?|drop(?:s|ped)?|fall(?:s|en)?|fell|declin(?:es|ed)|grow(?:s|n)?|rose|rise(?:s|n)?|profit warning)\b|สูงกว่าคาด|ต่ำกว่าคาด|เพิ่มขึ้น|ลดลง|พลิกขาดทุน/i;
const SPECULATIVE = /\?|\b(?:could|may|might|possible|possibly|potential(?:ly)?|rumou?rs?|reportedly)\b|\bin talks\b|\bconsidering\b|\bfuture\b.{0,30}\b(?:merger|acquisition)\b|อาจ|คาดว่า|มีข่าวลือ|ลือว่า|อยู่ระหว่างเจรจา/i;
const OPERATIONAL_SPECULATION = /\b(?:expect(?:s|ed)?|predict(?:s|ed)?|project(?:s|ed)?|forecast(?:s|ed)?|targets?|plans?|aims?|outlook)\b|\bto\s+(?:beat|miss|surpass)\b/i;
const POSITIVE = /\b(?:rais(?:es|ed)|lift(?:s|ed)|hik(?:es|ed))\b.{0,35}\b(?:guidance|outlook|forecast)\b|\bbeat(?:s|en)?\b.{0,35}\b(?:estimates|expectations|earnings|revenue)\b|\b(?:FDA approval|FDA approves|wins? approval|wins? .{0,40}contract|share buyback)\b|ปรับเพิ่มคาดการณ์|สูงกว่าคาด|ชนะประมูล|ซื้อหุ้นคืน/i;
const NEGATIVE = /\b(?:cut(?:s)?|lower(?:s|ed)|slash(?:es|ed)|withdraw(?:s|n))\b.{0,35}\b(?:guidance|outlook|forecast)\b|\bmiss(?:es|ed)?\b.{0,35}\b(?:estimates|expectations|earnings|revenue)\b|\b(?:bankrupt(?:cy)?|insolven(?:t|cy)|default|lawsuit|investigation|recall|FDA rejects)\b|ปรับลดคาดการณ์|ต่ำกว่าคาด|ล้มละลาย|ขาดทุน|ถูกสอบสวน|ถูกฟ้องร้อง/i;
const FINANCIAL_RESULT = [MATERIAL_EVENTS[3].pattern, MATERIAL_EVENTS[4].pattern, THAI_EVENTS[2].pattern, THAI_EVENTS[3].pattern];

function assessStockNews({ title, summary = '' } = {}) {
    const headline = String(title || '');
    const detail = String(summary || '');
    if (SPECULATIVE.test(headline)) return { score: 0, important: false, candidate: false, direction: 'unknown', kind: null };
    let score = 0, kind = null;
    for (const event of [...MATERIAL_EVENTS, ...THAI_EVENTS]) {
        if (event.pattern.test(headline) && event.score > score) { score = event.score; kind = event.kind; }
    }
    const confirmedOperation = headline.split(/,\s+|;|\b(?:but|and)\b/i)
        .some((clause) => OPERATIONAL_RESULT.pattern.test(clause) && !OPERATIONAL_SPECULATION.test(clause));
    if (confirmedOperation && OPERATIONAL_RESULT.score > score) { score = OPERATIONAL_RESULT.score; kind = OPERATIONAL_RESULT.kind; }
    if (kind === 'earnings' && /\bto\s+(?:beat|miss|surpass)\b/i.test(headline) && !confirmedOperation) {
        return { score: 0, important: false, candidate: false, direction: 'unknown', kind: null };
    }
    const earningsReport = EARNINGS_REPORT.test(headline) || THAI_EARNINGS_REPORT.test(headline);
    if (score === 0 && earningsReport && FINANCIAL_RESULT.some((pattern) => pattern.test(detail))) {
        score = 6;
        kind = 'earnings';
    }
    if (score > 0 && OUTCOME.test(detail)) score += 1;
    const evidence = headline + ' ' + detail;
    const positive = POSITIVE.test(evidence), negative = NEGATIVE.test(evidence);
    const direction = positive && negative ? 'mixed' : positive ? 'positive' : negative ? 'negative' : 'unknown';
    return { score, important: score >= 6, candidate: score >= 6 || earningsReport, direction, kind };
}

function compareStockNews(a, b) {
    const difference = assessStockNews({ title: b.title, summary: b.body || b.summary }).score
        - assessStockNews({ title: a.title, summary: a.body || a.summary }).score;
    return difference || (Date.parse(b.event_at || b.time || b.created_at || 0) - Date.parse(a.event_at || a.time || a.created_at || 0));
}

function selectStoriesForDetail(stories, limit = 12) {
    const budget = Math.max(0, Math.floor(limit));
    const fairOrder = (items) => {
        const selected = [], deferred = [], covered = new Set();
        for (const story of [...items].sort(compareStockNews)) {
            if ((story.symbols || []).some((symbol) => !covered.has(symbol))) {
                selected.push(story);
                (story.symbols || []).forEach((symbol) => covered.add(symbol));
            } else deferred.push(story);
        }
        return [...selected, ...deferred];
    };
    const candidates = stories.filter((story) => assessStockNews(story).candidate);
    const needsDetail = fairOrder(candidates.filter((story) => !assessStockNews(story).important));
    const confirmed = fairOrder(candidates.filter((story) => assessStockNews(story).important));
    const reserved = Math.min(needsDetail.length, Math.max(0, budget - confirmed.length));
    const confirmedChosen = confirmed.slice(0, budget - reserved);
    const detailChosen = needsDetail.slice(0, reserved);
    const chosen = [];
    let confirmedIndex = 0, detailIndex = 0;
    while (confirmedIndex < confirmedChosen.length || detailIndex < detailChosen.length) {
        for (let i = 0; i < 2 && confirmedIndex < confirmedChosen.length; i++) chosen.push(confirmedChosen[confirmedIndex++]);
        if (detailIndex < detailChosen.length) chosen.push(detailChosen[detailIndex++]);
    }
    if (chosen.length < budget) chosen.push(...needsDetail.slice(reserved, reserved + budget - chosen.length));
    return chosen.slice(0, budget);
}

module.exports = { assessStockNews, compareStockNews, selectStoriesForDetail };
