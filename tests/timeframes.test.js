const test = require('node:test');
const assert = require('node:assert/strict');
const tf = require('../services/ta/timeframes');
const { buildTechnical } = require('../services/ta/technical');

function intradayRows(days, stepMin, seed = 3) {
    let s = seed; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    const rows = []; let p = 100; const start = Date.UTC(2026, 8, 1, 13, 30);
    for (let d = 0, made = 0; made < days; d++) {
        const day = new Date(start + d * 86400000); if (day.getUTCDay() === 0 || day.getUTCDay() === 6) continue; made++;
        for (let m = 0; m < 390; m += stepMin) {
            const o = p, c = p * (1 + (rnd() - 0.5) * 0.004), h = Math.max(o, c) * (1 + rnd() * 0.001), l = Math.min(o, c) * (1 - rnd() * 0.001);
            p = c; rows.push({ date: new Date(day.getTime() + m * 60000), open: o, high: h, low: l, close: c, volume: 1000 + Math.round(rnd() * 500) });
        }
    }
    return rows;
}

test('resolve enforces the data limits of each interval', () => {
    assert.equal(tf.resolve('1m', '5d').ok, true);
    assert.equal(tf.resolve('1m', '1mo').ok, false);
    assert.equal(tf.resolve('5m', '1mo').ok, true);
    assert.equal(tf.resolve('5m', '3mo').ok, false);
    assert.equal(tf.resolve('1h', '1y').ok, true);
    assert.equal(tf.resolve('1h', '5y').ok, false);
    assert.equal(tf.resolve('1d', '5y').ok, true);
    assert.equal(tf.resolve('1d', 'max').ok, false);
    assert.equal(tf.resolve('1d', '1d').ok, false);
    assert.equal(tf.resolve('1wk', 'max').ok, true);
    assert.equal(tf.resolve('1wk', '3mo').ok, false);
    assert.equal(tf.resolve('2m', '1d').ok, true);
    assert.equal(tf.resolve('1d', 'bogus').ok, false);
    assert.ok(tf.resolve('1m', '1mo').error.includes('7'));
});

test('ytd range counts days since January 1 of the as-of year', () => {
    assert.equal(tf.rangeDays('ytd', Date.UTC(2026, 0, 1)), 1);
    assert.equal(tf.rangeDays('ytd', Date.UTC(2026, 9, 1)), 274);
});

test('intraday normalisation sorts, de-duplicates and drops invalid rows', () => {
    const rows = [
        { date: new Date(Date.UTC(2026, 9, 1, 14, 1)), open: 10, high: 11, low: 9, close: 10.5, volume: 5 },
        { date: new Date(Date.UTC(2026, 9, 1, 14, 0)), open: 10, high: 11, low: 9, close: 10, volume: 4 },
        { date: new Date(Date.UTC(2026, 9, 1, 14, 0)), open: 10, high: 12, low: 9, close: 11, volume: 6 },
        { date: new Date(Date.UTC(2026, 9, 1, 14, 2)), open: null, high: null, low: null, close: null, volume: 0 },
        { date: new Date(Date.UTC(2026, 9, 1, 14, 3)), open: 10, high: 9, low: 11, close: 10, volume: 1 },
        { date: 'not a date', open: 1, high: 1, low: 1, close: 1 }
    ];
    const out = tf.normalizeIntraday(rows);
    assert.equal(out.length, 2);
    assert.ok(out[0].time < out[1].time);
    assert.ok(Number.isInteger(out[0].time));
    assert.equal(out[0].close, 11, 'later duplicate wins');
});

test('buildTechnical works on 5-minute bars: numeric times, session pivots, no daily base rates, notice', () => {
    const rows = intradayRows(12, 5);
    const r = buildTechnical(rows, { symbol: 'AAA', range: '5d', interval: '5m', timezone: 'America/New_York', now: rows[rows.length - 1].date.getTime() });
    assert.equal(r.status, 'available'); assert.equal(r.intraday, true); assert.equal(r.interval, '5m');
    assert.ok(r.bars.every((b) => Number.isInteger(b.time)));
    assert.ok(r.bars.length > 150 && r.bars.length <= 3500);
    const last = r.bars[r.bars.length - 1].time, first = r.bars[0].time;
    assert.ok(last - first <= 5 * 86400 + 86400, 'window is about five days');
    assert.deepEqual(r.baseRates, []);
    assert.ok(r.timeframeNotice && r.timeframeNotice.includes('5 นาที'));
    assert.ok(r.levels.pivot && r.levels.pivot.basis.length === 10, 'pivot comes from the previous session');
    assert.equal(r.score, null);
    for (const p of r.patterns) assert.ok(typeof p.date === 'number', 'pattern dates follow bar times');
    for (const d of r.drawings) for (const pt of d.points) assert.ok(Number.isInteger(pt.time));
    const times = new Set(r.bars.map((b) => b.time));
    for (const k of ['rsi14', 'macd', 'adx']) assert.ok(r.series[k].every((p) => times.has(p.time)), k);
});

test('range 1d shows only the latest session; intraday on a long series stays bounded', () => {
    const rows = intradayRows(40, 5);
    const r = buildTechnical(rows, { symbol: 'AAA', range: '1d', interval: '5m', now: rows[rows.length - 1].date.getTime() });
    const days = new Set(r.bars.map((b) => Math.floor(b.time / 86400)));
    assert.equal(days.size, 1);
    const big = buildTechnical(intradayRows(30, 1), { symbol: 'AAA', range: '5d', interval: '1m', now: Date.UTC(2026, 11, 1) });
    assert.ok(big.bars.length <= 3500);
});

test('daily and weekly requests still work and carry the daily base rates only for 1d', () => {
    const rows = [];
    let p = 50; const d0 = Date.UTC(2023, 0, 2);
    for (let i = 0; i < 700; i++) { const d = new Date(d0 + i * 86400000); if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue; const c = p * (1 + Math.sin(i / 9) * 0.01); rows.push({ date: d.toISOString().slice(0, 10), open: p, high: Math.max(p, c) * 1.005, low: Math.min(p, c) * 0.995, close: c, volume: 1e6 }); p = c; }
    const d1 = buildTechnical(rows, { symbol: 'AAA', range: '1y', interval: '1d', now: Date.UTC(2026, 0, 1) });
    assert.ok(d1.baseRates.length === 3 && d1.timeframeNotice === null);
    const w = buildTechnical(rows, { symbol: 'AAA', range: 'max', interval: '1wk', now: Date.UTC(2026, 0, 1) });
    assert.equal(w.baseRates.length, 0); assert.ok(w.timeframeNotice);
    assert.throws(() => buildTechnical(rows, { symbol: 'AAA', interval: '0m' }), RangeError);
});
