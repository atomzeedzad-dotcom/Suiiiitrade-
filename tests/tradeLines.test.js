const test = require('node:test');
const assert = require('node:assert/strict');
const { buildTradeLines, detectSide, atrSeries } = require('../services/ta/tradeLinesPrototype');
const { normalizeBars } = require('../services/stockChart');

// Rising channel: price oscillates between a rising floor and a rising ceiling (deterministic).
function risingChannel(n) {
    const bars = []; const d0 = Date.parse('2024-01-01T00:00:00Z'); let day = 0;
    for (let i = 0; bars.length < n; i++) {
        const d = new Date(d0 + i * 86400000); if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
        const k = bars.length, floor = 100 * Math.exp(0.002 * k), ceil = floor * 1.12;
        const phase = (Math.sin(k / 6) + 1) / 2;
        const mid = floor + (ceil - floor) * phase;
        const o = mid * 0.998, c = mid, h = Math.max(o, c) * 1.004, l = Math.min(o, c) * 0.996;
        bars.push({ date: d.toISOString().slice(0, 10), open: o, high: h, low: Math.max(l, floor * 0.999), close: c, volume: 1e6 });
        day++;
    }
    return normalizeBars(bars);
}

test('finds a rising support line with several touches in a rising channel', () => {
    const bars = risingChannel(260), atr = atrSeries(bars);
    const line = detectSide(bars, atr, bars.length - 1, 'support');
    assert.ok(line, 'line found');
    assert.ok(line.touches >= 3, 'touches ' + line.touches);
    assert.ok(line.slope > 0);
    assert.notEqual(line.status, 'broken');
});

test('no look-ahead: a line chosen at bar e is identical when later bars are removed', () => {
    const bars = risingChannel(300), atr = atrSeries(bars);
    const e = 240;
    const full = detectSide(bars, atr, e, 'support');
    const cut = detectSide(bars.slice(0, e + 1), atrSeries(bars.slice(0, e + 1)), e, 'support');
    assert.deepEqual([full.i1, full.i2, full.touches], [cut.i1, cut.i2, cut.touches]);
    assert.ok(Math.abs(full.lineNow - cut.lineNow) < 1e-9);
});

test('output is descriptive: conditional wording, invalidation below entry for bullish plans, no buy/sell words', () => {
    const bars = risingChannel(320);
    const r = buildTradeLines(bars, { startIndex: 120 });
    assert.equal(r.prototype, true);
    for (const l of r.tradeLines) {
        assert.equal(l.points.length, 2);
        assert.ok(l.points[0].time >= bars[120].time, 'points are clipped to the visible window');
        assert.equal(l.repaintRisk, true);
    }
    for (const p of r.plans) {
        assert.ok(!/ซื้อ|ขาย/.test(p.th + p.note), 'no buy/sell wording');
        assert.equal(p.measured, null, 'plan statistics are not claimed');
        if (p.direction === 'bullish') assert.ok(p.stop < p.entry); else assert.ok(p.stop > p.entry);
        p.targets.reduce((prev, t) => { assert.ok(t.r >= prev); return t.r; }, 0);
    }
    if (r.tradeLineStats) for (const s of Object.values(r.tradeLineStats)) { assert.ok(s.sampleSize <= s.linesEvaluated); if (s.respectRate !== null) assert.ok(s.respectRate >= 0 && s.respectRate <= 1); }
});

test('too little history returns an issue instead of lines', () => {
    const r = buildTradeLines(risingChannel(40));
    assert.deepEqual(r.tradeLines, []);
    assert.ok(r.issues.includes('insufficient_history_trade_lines'));
});
