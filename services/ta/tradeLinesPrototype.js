'use strict';
// PROTOTYPE: objective trendline detection + conditional "trade plan" levels.
// Descriptive/educational only. Lines are fitted in log-price space through two confirmed swing pivots,
// scored by extra touches, and judged on bars up to `end` only (no look-ahead). Plans are conditional
// scenarios with an invalidation level; their own statistics have NOT been measured yet.
const { findConfirmedPivots } = require('./patterns');

const PIVOT_WIDTH = 5;
const LOOKBACK = 180;
const MIN_SPAN = 8;
const TOUCH_ATR = 0.5;
const BREAK_ATR = 0.5;
const MEASURE_HORIZON = 10;
const MEASURE_STEP = 5;
const MIN_HISTORY = 220;
const MAX_SLOPE = 0.0045; // |per-bar change| above 0.45% is too steep to be a usable trendline
const SHOW_BROKEN_WITHIN = 0.08; // a broken line is only worth drawing while it is still near price

const finite = (v) => v !== null && v !== undefined && Number.isFinite(Number(v));
const round = (v, d = 4) => (finite(v) ? Number(Number(v).toFixed(d)) : null);

function atrSeries(bars, period = 14) {
    const out = new Array(bars.length).fill(null);
    if (bars.length <= period) return out;
    const tr = bars.map((b, i) => (i === 0 ? b.high - b.low : Math.max(b.high - b.low, Math.abs(b.high - bars[i - 1].close), Math.abs(b.low - bars[i - 1].close))));
    let prev = tr.slice(1, period + 1).reduce((a, b) => a + b, 0) / period;
    out[period] = prev;
    for (let i = period + 1; i < bars.length; i++) { prev = (prev * (period - 1) + tr[i]) / period; out[i] = prev; }
    return out;
}

// side 'support': rising line under lows (pivot lows). side 'resistance': falling line over highs (pivot highs).
function detectSide(bars, atr, end, side) {
    const prefix = bars.slice(0, end + 1);
    const piv = findConfirmedPivots(prefix, PIVOT_WIDTH)[side === 'support' ? 'low' : 'high'].filter(Boolean);
    const pts = piv.filter((p) => p.index >= end - LOOKBACK && finite(atr[p.index])).slice(-10);
    const sign = side === 'support' ? 1 : -1;
    let best = null;
    for (let a = 0; a < pts.length; a++) {
        for (let b = a + 1; b < pts.length; b++) {
            const p1 = pts[a], p2 = pts[b];
            if (p2.index - p1.index < MIN_SPAN) continue;
            const slope = (Math.log(p2.price) - Math.log(p1.price)) / (p2.index - p1.index);
            if (slope * sign <= 0 || Math.abs(Math.exp(slope) - 1) > MAX_SLOPE) continue;
            const at = (i) => Math.exp(Math.log(p1.price) + slope * (i - p1.index));
            // anchors must be valid: no close beyond the line and no deep wick through it between them
            let ok = true;
            for (let k = p1.index; k <= p2.index && ok; k++) {
                const bar = prefix[k], a14 = atr[k] ?? atr[p2.index];
                const beyond = side === 'support' ? at(k) - bar.close : bar.close - at(k);
                const wick = side === 'support' ? at(k) - bar.low : bar.high - at(k);
                if (beyond > 0.3 * a14 || wick > TOUCH_ATR * a14 * 1.5) ok = false;
            }
            if (!ok) continue;
            let touches = 2;
            for (const q of pts) {
                if (q.index <= p2.index || q.index === p1.index) continue;
                if (Math.abs(q.price - at(q.index)) <= TOUCH_ATR * atr[q.index]) touches++;
            }
            const span = end - p1.index;
            const score = touches * 3 + Math.min(span, 100) / 20 + (p2.index / (end + 1));
            if (!best || score > best.score) best = { side, i1: p1.index, i2: p2.index, p1: p1.price, slope, touches, score, at };
        }
    }
    if (!best) return null;
    const last = prefix[end], a = atr[end];
    const lineNow = best.at(end);
    const broken = side === 'support' ? last.close < lineNow - BREAK_ATR * a : last.close > lineNow + BREAK_ATR * a;
    return { ...best, lineNow, status: broken ? 'broken' : best.touches >= 3 ? 'active' : 'forming', atrNow: a };
}

function channelOffset(bars, line, end) {
    // parallel line through the most extreme opposite swing between the first anchor and now
    const opposite = findConfirmedPivots(bars.slice(0, end + 1), PIVOT_WIDTH)[line.side === 'support' ? 'high' : 'low'].filter((p) => p && p.index >= line.i1);
    if (!opposite.length) return null;
    const dev = opposite.map((p) => Math.log(p.price) - (Math.log(line.p1) + line.slope * (p.index - line.i1)));
    return line.side === 'support' ? Math.max(...dev) : Math.min(...dev);
}

function geometry(bars, line, end, startIndex) {
    const from = Math.max(line.i1, startIndex);
    const pt = (i, off = 0) => ({ time: bars[i].time, price: round(Math.exp(Math.log(line.p1) + line.slope * (i - line.i1) + off), 4) });
    const off = channelOffset(bars, line, end);
    return { main: [pt(from), pt(end)], channel: off !== null && Math.abs(off) > 0 ? [pt(from, off), pt(end, off)] : null };
}

// How did lines of this kind behave on this symbol before? Re-run the detector on earlier prefixes only.
function measureHistory(bars, atr, side) {
    let evaluated = 0, tested = 0, held = 0, repainted = 0, comparable = 0;
    const n = bars.length - 1;
    for (let e = MIN_HISTORY; e <= n - MEASURE_HORIZON; e += MEASURE_STEP) {
        const line = detectSide(bars, atr, e, side);
        if (!line || line.status !== 'active') continue;
        evaluated++;
        const a = atr[e];
        let touched = false, brokeDown = false;
        for (let k = e + 1; k <= e + MEASURE_HORIZON; k++) {
            const lv = line.at(k), bar = bars[k];
            if (side === 'support') { if (bar.low <= lv + TOUCH_ATR * a) touched = true; if (bar.close < lv - BREAK_ATR * a) brokeDown = true; }
            else { if (bar.high >= lv - TOUCH_ATR * a) touched = true; if (bar.close > lv + BREAK_ATR * a) brokeDown = true; }
        }
        if (touched) { tested++; if (!brokeDown) held++; }
        if (e + MEASURE_STEP <= n) {
            const later = detectSide(bars, atr, e + MEASURE_STEP, side);
            if (later && later.status !== 'broken') { comparable++; if (later.i1 !== line.i1 || later.i2 !== line.i2) repainted++; }
        }
    }
    return {
        linesEvaluated: evaluated, sampleSize: tested, respectRate: tested ? round(held / tested, 3) : null,
        repaintRate: comparable ? round(repainted / comparable, 3) : null, horizonBars: MEASURE_HORIZON, scope: 'หุ้นตัวนี้เท่านั้น',
        lowSample: tested < 20
    };
}

function buildPlans(bars, atr, lines, zones) {
    const n = bars.length - 1, close = bars[n].close, a = atr[n];
    const plans = [];
    if (!finite(a) || a <= 0) return plans;
    const sup = lines.find((l) => l.side === 'support' && l.status !== 'broken');
    const res = lines.find((l) => l.side === 'resistance' && l.status !== 'broken');
    const hiPivots = findConfirmedPivots(bars, PIVOT_WIDTH).high.filter((p) => p && p.index >= n - 120 && p.price > close);
    const loPivots = findConfirmedPivots(bars, PIVOT_WIDTH).low.filter((p) => p && p.index >= n - 120 && p.price < close);
    const tgtUp = hiPivots.length ? Math.min(...hiPivots.map((p) => p.price)) : null;
    const tgtDown = loPivots.length ? Math.max(...loPivots.map((p) => p.price)) : null;
    const rr = (entry, stop, target) => (Math.abs(entry - stop) > 0 ? round(Math.abs(target - entry) / Math.abs(entry - stop), 2) : null);
    const status = (entry) => { const d = Math.abs(close - entry) / a; return d <= 1 ? 'near' : 'waiting'; };
    const f2 = (v) => (finite(v) ? Number(v).toFixed(2) : '—');
    const note = 'ต้นแบบ: ยังไม่ได้วัดสถิติของแผนนี้ เป็นระดับอ้างอิงตามเงื่อนไข ไม่ใช่คำแนะนำ';
    if (sup) {
        const entry = round(sup.lineNow), stop = round(sup.lineNow - 1.0 * a);
        const t1 = tgtUp && tgtUp > entry ? tgtUp : null, t2 = round(entry + 2 * (entry - stop));
        plans.push({
            id: 'pullback_support_line', direction: 'bullish', basis: 'เส้นแนวรับขาขึ้น', basisLineId: 'support', status: status(entry), entry, stop,
            targets: [t1 ? { price: round(t1), label: 'ยอดสวิงล่าสุด', r: rr(entry, stop, t1) } : null, { price: t2, label: '2R', r: 2 }].filter(Boolean).sort((x, y) => x.r - y.r),
            riskReward: t1 ? rr(entry, stop, t1) : 2,
            th: 'ถ้าราคาย่อลงมาแตะเส้นแนวรับขาขึ้นราวระดับ ' + f2(entry) + ' แล้วปิดไม่หลุดเส้น ระดับที่แผนนี้ถือว่าผิดคือใต้ ' + f2(stop) + ' (เส้น − 1 ATR)',
            measured: null, note
        });
    }
    if (res) {
        const entry = round(res.lineNow), stop = round(res.lineNow + 1.0 * a);
        const t1 = tgtDown && tgtDown < entry ? tgtDown : null, t2 = round(entry - 2 * (stop - entry));
        plans.push({
            id: 'rejection_resistance_line', direction: 'bearish', basis: 'เส้นแนวต้านขาลง', basisLineId: 'resistance', status: status(entry), entry, stop,
            targets: [t1 ? { price: round(t1), label: 'ก้นสวิงล่าสุด', r: rr(entry, stop, t1) } : null, { price: t2, label: '2R', r: 2 }].filter(Boolean).sort((x, y) => x.r - y.r),
            riskReward: t1 ? rr(entry, stop, t1) : 2,
            th: 'ถ้าราคาเด้งขึ้นชนเส้นแนวต้านขาลงราวระดับ ' + f2(entry) + ' แล้วปิดไม่ผ่านเส้น ระดับที่แผนนี้ถือว่าผิดคือเหนือ ' + f2(stop) + ' (เส้น + 1 ATR)',
            measured: null, note
        });
    }
    const zUp = (zones && zones.resistance || []).filter((z) => z.price > close && z.price - close <= 3 * a).sort((x, y) => x.price - y.price)[0];
    if (zUp) {
        const entry = round(zUp.price + 0.2 * a), stop = round(zUp.price - 1.0 * a), t = round(entry + 2 * (entry - stop));
        plans.push({
            id: 'breakout_resistance_zone', direction: 'bullish', basis: 'โซนแนวต้านแนวนอน', basisLineId: null, status: 'waiting', entry, stop,
            targets: [{ price: t, label: '2R', r: 2 }], riskReward: 2,
            th: 'ถ้าราคาปิดเหนือโซนแนวต้าน ' + f2(round(zUp.price, 2)) + ' (ผ่านไปอย่างน้อย 0.2 ATR ที่ ' + f2(entry) + ') ระดับที่แผนนี้ถือว่าผิดคือกลับลงใต้ ' + f2(stop),
            measured: null, note
        });
    }
    return plans;
}

const MAX_BARS = 1500; // intraday series can be several thousand bars; lines only need the recent past
function buildTradeLines(bars, { startIndex = 0, zones = null } = {}) {
    if (bars.length > MAX_BARS) {
        const off = bars.length - MAX_BARS;
        return buildTradeLines(bars.slice(off), { startIndex: Math.max(0, startIndex - off), zones });
    }
    const n = bars.length - 1;
    const out = { prototype: true, tradeLines: [], plans: [], tradeLineStats: null, issues: [] };
    if (n < 80) { out.issues.push('insufficient_history_trade_lines'); return out; }
    const atr = atrSeries(bars, 14);
    const lines = [];
    for (const side of ['support', 'resistance']) {
        const line = detectSide(bars, atr, n, side);
        if (line) lines.push(line);
    }
    const close = bars[n].close;
    const shown = lines.filter((l) => l.status !== 'broken' || Math.abs(l.lineNow / close - 1) <= SHOW_BROKEN_WITHIN);
    out.tradeLines = shown.map((l) => {
        const g = geometry(bars, l, n, startIndex);
        return {
            id: l.side, type: l.side === 'support' ? 'trendline_support' : 'trendline_resistance', side: l.side,
            th: l.side === 'support' ? 'เส้นแนวรับขาขึ้น' : 'เส้นแนวต้านขาลง', status: l.status, touches: l.touches,
            anchors: [{ time: bars[l.i1].time, price: round(l.p1) }, { time: bars[l.i2].time, price: round(l.at(l.i2)) }],
            points: g.main, channel: g.channel, priceNow: round(l.lineNow), slopePctPerBar: round((Math.exp(l.slope) - 1) * 100, 4),
            repaintRisk: true, scale: 'log',
            note: 'ลากผ่านจุดสวิงที่ยืนยันแล้ว 2 จุด นับจุดแตะเพิ่มด้วยระยะ ±0.5 ATR เส้นอาจเปลี่ยนเมื่อมีแท่งใหม่'
        };
    });
    out.plans = buildPlans(bars, atr, lines, zones);
    if (n >= MIN_HISTORY + MEASURE_HORIZON) {
        out.tradeLineStats = {};
        for (const side of ['support', 'resistance']) out.tradeLineStats[side] = measureHistory(bars, atr, side);
    } else out.issues.push('insufficient_history_trade_line_stats');
    return out;
}

module.exports = { buildTradeLines, buildPlans, detectSide, atrSeries, constants: { PIVOT_WIDTH, LOOKBACK, MEASURE_HORIZON } };
