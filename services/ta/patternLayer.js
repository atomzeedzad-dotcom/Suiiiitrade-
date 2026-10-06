'use strict';
// Integration layer: turns the catalog detectors (services/ta/catalog) into the rows and chart geometry
// the technical tab draws, and attaches the catalog explanation and the detector's measured reliability.
// Descriptive only. Reliability numbers come from the synthetic injection benchmark, not from market profit.
const detectors = require('./catalog/detectors');
const catalog = require('./catalogLite.json');

const BY_ID = new Map(catalog.items.map((i) => [i.id, i]));
const LOOKBACK = 300;
const RECENT = 40;
const MAX_PATTERNS = 5;
// Detectors whose benchmark recall is near zero are not drawn (the catalog still lists them with their numbers).
const MIN_RECALL = 0.2;

const finite = (v) => v !== null && v !== undefined && Number.isFinite(Number(v));
const round = (v, d = 4) => (finite(v) ? Number(Number(v).toFixed(d)) : null);
const kebab = (id) => String(id).replace(/_/g, '-').replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();

const DIRECTION = {
    double_top: 'bearish', triple_top: 'bearish', head_and_shoulders: 'bearish', descending_triangle: 'bearish', rising_wedge: 'bearish',
    double_bottom: 'bullish', triple_bottom: 'bullish', inverse_head_and_shoulders: 'bullish', ascending_triangle: 'bullish', falling_wedge: 'bullish',
    symmetrical_triangle: 'neutral'
};

function reliability(entry) {
    const b = entry && entry.bench;
    if (!b) return { grade: 'unmeasured', recall: null, precision: null, repaint: null };
    const grade = b.recall >= 0.6 && (b.precision || 0) >= 0.8 ? 'ok' : 'low';
    return { grade, recall: b.recall, precision: b.precision, repaint: b.repaint, fpPer1k: b.fpPer1k };
}

function ref(id) {
    const e = BY_ID.get(kebab(id)) || BY_ID.get('candle-' + kebab(id)) || null;
    return e;
}

// Pick the patterns worth showing: recent or forming, one per id (latest), non-overlapping, capped.
function select(raw, lastIdx) {
    const recent = raw.filter((p) => p.status === 'forming' || p.confirmedAt >= lastIdx - RECENT);
    recent.sort((a, b) => b.confirmedAt - a.confirmedAt || b.endIndex - a.endIndex);
    const kept = [];
    for (const p of recent) {
        if (kept.some((k) => k.id === p.id)) continue;
        const entry = ref(p.id);
        // the catalog keeps a detector disabled (documented_only) when its benchmark failed; respect that
        if (entry && (entry.impl !== 'implemented' || (entry.bench && entry.bench.recall < MIN_RECALL))) continue;
        kept.push(p);
        if (kept.length >= MAX_PATTERNS) break;
    }
    return kept;
}

// Line through two index/price points, extended to the last bar and clipped to the visible window.
function lineGeometry(bars, startIdx, a, b, lastIdx) {
    if (!a || !b || a.index === b.index) return null;
    const slope = (b.price - a.price) / (b.index - a.index);
    const at = (i) => a.price + slope * (i - a.index);
    const from = Math.max(Math.min(a.index, b.index), startIdx);
    if (from >= lastIdx) return null;
    return [{ time: bars[from].time, price: round(at(from)) }, { time: bars[lastIdx].time, price: round(at(lastIdx)) }];
}

function buildPatternLayer(bars, { startIdx = 0 } = {}) {
    const n = bars.length - 1;
    const out = { patterns: [], drawings: [], issues: [] };
    if (n < 60) return out;
    const L = Math.min(LOOKBACK, bars.length);
    const offset = bars.length - L;
    let raw;
    try { raw = detectors.detectChartPatterns(bars.slice(-L)); } catch (_) { out.issues.push('chart_patterns_unavailable'); return out; }
    const shift = (i) => i + offset;
    for (const p of select(raw, L - 1)) {
        try {
        const entry = ref(p.id), rel = reliability(entry);
        const dir = DIRECTION[p.id] || (p.direction === 1 || p.direction === 'up' ? 'bullish' : p.direction === -1 || p.direction === 'down' ? 'bearish' : 'neutral');
        const confirmedGlobal = Math.min(shift(p.confirmedAt), n);
        let breakout = null, geometry = [];
        if (finite(p.neckline)) {
            breakout = round(p.neckline);
            const from = Math.max(shift(p.startIndex), startIdx);
            if (from < n) geometry.push({ role: 'neckline', points: [{ time: bars[from].time, price: round(p.neckline) }, { time: bars[n].time, price: round(p.neckline) }] });
        } else if (p.neckline && p.neckline.points) {
            const [a, b] = p.neckline.points.map((q) => ({ index: shift(q.index), price: q.price }));
            const pts = lineGeometry(bars, startIdx, a, b, n);
            breakout = round(p.neckline.atBreak);
            if (pts) geometry.push({ role: 'neckline', points: pts });
        } else if (p.resistance && p.support) {
            for (const role of ['resistance', 'support']) {
                const v = p[role];
                if (v && v.start && v.end) {
                    const pts = lineGeometry(bars, startIdx, { index: shift(v.start.index), price: v.start.price }, { index: shift(v.end.index), price: v.end.price }, n);
                    if (pts) geometry.push({ role, points: pts });
                } else if (finite(v)) {
                    const from = Math.max(shift(p.startIndex), startIdx);
                    if (from < n) geometry.push({ role, points: [{ time: bars[from].time, price: round(v) }, { time: bars[n].time, price: round(v) }] });
                }
            }
            const r = p.resistance;
            breakout = r && r.end ? round(r.end.price) : finite(r) ? round(r) : null;
        }
        const status = p.status === 'forming' ? 'forming' : 'confirmed';
        const th = entry ? entry.th : p.id;
        out.patterns.push({
            id: p.id, th, date: bars[confirmedGlobal].time, direction: dir, role: /double|triple|head_and_shoulders/.test(p.id) ? 'reversal' : 'continuation', kind: 'chart', family: 'chart', status,
            note: status === 'forming' ? 'กำลังก่อตัว เส้นอาจเปลี่ยนก่อนราคาทะลุ' : 'ยืนยันตามกฎของแพตเทิร์นแล้ว ยังไม่ใช่การรับประกันทิศทางต่อ',
            breakoutLevel: breakout, invalidation: round(p.invalidation), target: finite(p.target) ? { type: 'measured_move', price: round(p.target) } : null,
            ref: entry ? entry.id : null, reliability: rel, quality: null
        });
        geometry.forEach((g, k) => out.drawings.push({
            id: 'pattern:' + p.id + ':' + k, type: 'pattern_' + p.id, family: 'chart', patternId: p.id, ref: entry ? entry.id : null, role: g.role, points: g.points,
            status, repaintRisk: status === 'forming' || (rel.repaint !== null && rel.repaint > 0.5) ? 'high' : p.repaintRisk ? 'medium' : 'low', th,
            howDrawn: entry ? entry.how : '',
            measured: { respectProbability: { value: null, calibrated: false }, sampleSize: null, ci95: null, modelVersion: null, verdict: 'descriptive_only', status_th: 'ยังไม่ผ่านการทดสอบล่วงหน้า' }
        }));
        } catch (_) { out.issues.push('pattern_skipped_' + p.id); }
    }
    return out;
}

function catalogRef(id) {
    const e = ref(id);
    if (!e) return null;
    return { id: e.id, th: e.th, how: e.how, read: e.read, mistakes: e.mistakes, fail: e.fail, subj: e.subj, impl: e.impl, reliability: reliability(e) };
}

module.exports = { buildPatternLayer, catalogRef, reliability, catalog };
