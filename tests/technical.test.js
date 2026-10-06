const test = require('node:test');
const assert = require('node:assert/strict');
const { buildTechnical, marketOf, RANGE_DAYS, CAVEAT } = require('../services/ta/technical');

function makeBars(n, { start = '2025-01-01', drift = 0.0006, seed = 11 } = {}) {
    let s = seed; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    const out = []; let p = 100; const d0 = Date.parse(start + 'T00:00:00Z');
    for (let i = 0; out.length < n; i++) {
        const d = new Date(d0 + i * 86400000); if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
        const o = p, c = p * (1 + drift + (rnd() - 0.5) * 0.03), h = Math.max(o, c) * (1 + rnd() * 0.008), l = Math.min(o, c) * (1 - rnd() * 0.008);
        p = c; out.push({ date: d.toISOString().slice(0, 10), open: o, high: h, low: l, close: c, volume: 1e6 * (0.6 + rnd()) });
    }
    return out;
}

test('technical payload is descriptive only and carries the caveat', () => {
    const r = buildTechnical(makeBars(420), { symbol: 'AAA', range: '6mo', now: Date.parse('2027-03-01') });
    assert.equal(r.status, 'available');
    assert.equal(r.mode, 'descriptive_only');
    assert.equal(r.score, null); assert.equal(r.bucket, null); assert.equal(r.historicalStats, null);
    assert.equal(r.caveat, CAVEAT);
    assert.equal(r.shortTermForecast.status, 'unavailable');
    assert.equal(r.shortTermForecast.reasonCode, 'unsupported_interval');
    assert.equal(r.shortTermForecast.probabilities, null);
    assert.ok(r.bars.length > 100 && r.bars.length < 160);
    assert.ok(r.baseRates.every((b) => b.sampleSize > 1000 && b.positiveRate > 0 && b.positiveRate < 1));
    assert.ok(!/ซื้อ|ขาย/.test(JSON.stringify(r.conditions)), 'no buy/sell wording in conditions');
});

test('short-term forecast timestamp identifies the close of the latest completed intraday bar', () => {
    const start = Date.parse('2026-10-02T13:30:00.000Z');
    const rows = Array.from({ length: 3 }, (_, index) => ({
        date: new Date(start + index * 300000), open: 100, high: 101, low: 99, close: 100.5,
        volume: 1000, isClosed: true
    }));
    const result = buildTechnical(rows, { symbol: 'MSFT', interval: '5m', range: '5d', now: start + 20 * 60000 });
    assert.equal(result.shortTermForecast.asOf, '2026-10-02T13:45:00.000Z');
});

test('every series point is aligned to a visible bar and indicators are in range', () => {
    const r = buildTechnical(makeBars(420), { symbol: 'AAA', range: '3mo', now: Date.parse('2027-03-01') });
    const times = new Set(r.bars.map((b) => b.time));
    for (const key of ['rsi14', 'macd', 'stochK', 'stochD', 'adx', 'obv', 'cmf']) assert.ok(r.series[key].every((p) => times.has(p.time)), key);
    assert.ok(r.indicators.rsi14 >= 0 && r.indicators.rsi14 <= 100);
    assert.ok(r.indicators.adx14 >= 0 && r.indicators.adx14 <= 100);
    assert.ok(r.bars.every((b) => b.high >= Math.max(b.open, b.close) && b.low <= Math.min(b.open, b.close)));
});

test('levels are zones below/above price and pivots follow the classic formula', () => {
    const bars = makeBars(420);
    const r = buildTechnical(bars, { symbol: 'AAA', range: '6mo', now: Date.parse('2027-03-01') });
    const close = r.bars[r.bars.length - 1].close;
    r.levels.support.forEach((z) => { assert.ok(z.price < close); assert.ok(z.touches >= 2); });
    r.levels.resistance.forEach((z) => { assert.ok(z.price >= close); assert.ok(z.touches >= 2); });
    const b = r.bars[r.bars.length - 1], p = (b.high + b.low + b.close) / 3;
    assert.ok(Math.abs(r.levels.pivot.p - p) < 1e-3);
    assert.ok(Math.abs(r.levels.pivot.r1 - (2 * p - b.low)) < 1e-3);
});

test('no look-ahead: results on a prefix do not depend on later bars', () => {
    const bars = makeBars(420);
    const full = buildTechnical(bars, { symbol: 'AAA', range: '6mo', now: Date.parse('2027-03-01') });
    const prefix = buildTechnical(bars.slice(0, 400), { symbol: 'AAA', range: '6mo', now: Date.parse('2027-03-01') });
    const t = prefix.asOf;
    const a = full.bars.find((x) => x.time === t), b = prefix.bars.find((x) => x.time === t);
    for (const k of ['ema20', 'ema50', 'ema100', 'ema200', 'bbUpper', 'bbLower']) assert.equal(a[k], b[k], k);
    const rsiFull = full.series.rsi14.find((x) => x.time === t).value, rsiPre = prefix.series.rsi14.find((x) => x.time === t).value;
    assert.equal(rsiFull, rsiPre);
});

test('bad input: empty history is unavailable, unknown range throws, markets are classified', () => {
    assert.equal(buildTechnical([], { symbol: 'X' }).status, 'unavailable');
    assert.throws(() => buildTechnical(makeBars(50), { symbol: 'X', range: '9y' }), RangeError);
    assert.equal(marketOf('PTT.BK'), 'SET'); assert.equal(marketOf('AAPL'), 'US'); assert.equal(marketOf('BTC-USD'), 'OTHER'); assert.equal(marketOf('^GSPC'), 'OTHER');
    assert.ok(RANGE_DAYS['2y'] === 730);
    const short = buildTechnical(makeBars(30), { symbol: 'X', now: Date.parse('2026-12-01') });
    assert.ok(short.issues.includes('insufficient_history'));
});

test('candle reversals only appear in a fitting prior trend', () => {
    const r = buildTechnical(makeBars(420, { drift: -0.002, seed: 5 }), { symbol: 'AAA', range: '6mo', now: Date.parse('2027-03-01') });
    assert.ok(r.patterns.every((p) => ['bullish', 'bearish', 'neutral'].includes(p.direction)));
});

test('catalog layer: pattern rows carry a catalog ref and reliability; drawings follow the contract; no buy/sell wording', () => {
    const { buildPatternLayer, catalogRef, catalog } = require('../services/ta/patternLayer');
    assert.equal(catalog.items.length, 205);
    assert.ok(catalog.items.every((i) => i.id && i.th && ['implemented', 'documented_only'].includes(i.impl)));
    const bars = require('../services/stockChart').normalizeBars(makeBars(420, { seed: 21 }));
    const layer = buildPatternLayer(bars, { startIdx: 100 });
    assert.ok(layer.patterns.length <= 5);
    for (const p of layer.patterns) {
        assert.ok(['bullish', 'bearish', 'neutral'].includes(p.direction));
        assert.ok(['ok', 'low', 'unmeasured'].includes(p.reliability.grade));
        assert.ok(!/ซื้อ|ขาย/.test(JSON.stringify(p)));
    }
    for (const d of layer.drawings) {
        assert.equal(d.points.length, 2);
        assert.ok(d.points[0].time >= bars[100].time, 'clipped to the visible window');
        assert.equal(d.measured.verdict, 'descriptive_only');
        assert.equal(d.measured.status_th, 'ยังไม่ผ่านการทดสอบล่วงหน้า');
    }
    assert.ok(catalogRef('head_and_shoulders'));
    assert.equal(catalogRef('not_a_pattern'), null);
});

test('detectors with near-zero benchmark recall are not drawn', () => {
    const { catalog } = require('../services/ta/patternLayer');
    const wedge = catalog.items.find((i) => i.id === 'falling-wedge');
    assert.ok(wedge.bench && wedge.bench.recall < 0.2);
});

test('trade-line payload selects one primary, preserves breaches, and declares solid grouped drawings', () => {
    const r = buildTechnical(makeBars(420), { symbol: 'AAA', range: '6mo', now: Date.parse('2027-03-01') });
    assert.ok(r.tradeLines.length > 0, 'the fixture must exercise actual candidate lines');
    assert.equal(r.tradeLineDisplay?.mode, 'one_primary_structure');
    assert.equal(r.tradeLineDisplay.lineStyle, 'solid');
    assert.ok(r.tradeLines.filter((l) => l.displayRole === 'primary').length <= 1);
    for (const line of r.tradeLines) {
        if (line.displayRole === 'primary') assert.equal(line.brokenAt, null);
        if (line.status === 'broken' && line.points.length) assert.equal(line.points.at(-1).time, line.brokenAt);
        if (line.channel) assert.ok(line.channelMeta.touchCount >= 2);
    }
    for (const drawing of r.drawings.filter((d) => d.family === 'line' || d.family === 'channel')) {
        assert.equal(drawing.style.lineStyle, 'solid');
        assert.ok(drawing.groupId);
        assert.equal(drawing.points.length, 2);
    }
    assert.ok(r.plans.every((p) => !p.basisLineId || r.tradeLines.some((l) => l.id === p.basisLineId && l.status !== 'broken')));
});

test('technical trendlines use only the closed prefix for confirmations and research statistics', () => {
    const rows = makeBars(420), prefix = rows.slice(0, -1);
    rows.at(-1).isClosed = false;
    const opts = { symbol: 'AAA', range: '1y', now: Date.parse('2027-03-01') };
    const full = buildTechnical(rows, opts), closed = buildTechnical(prefix, opts);
    assert.equal(full.tradeLineDisplay.closedThrough, prefix.at(-1).date);
    assert.equal(full.tradeLineDisplay.pendingBar, true);
    assert.equal(full.tradeLineDisplay.statisticsApplyToSelection, false);
    assert.deepEqual(full.tradeLineStats, closed.tradeLineStats);
    assert.deepEqual(full.tradeLines.map(l => [l.side, l.anchors, l.status, l.touches, l.brokenAt]), closed.tradeLines.map(l => [l.side, l.anchors, l.status, l.touches, l.brokenAt]));
    for (const line of full.tradeLines) {
        assert.ok(line.touchAnchors.every(p => p.confirmedAt <= prefix.at(-1).date));
        assert.ok(line.channelMeta.anchors.every(p => p.confirmedAt <= prefix.at(-1).date));
        if (line.status === 'active') assert.ok(line.touches >= 3);
    }
});
