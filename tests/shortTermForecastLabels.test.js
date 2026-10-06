'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildShortTermLabels } = require('../services/ta/shortTermForecastLabels');

function bars({ count = 30, start = Date.parse('2026-10-02T13:30:00.000Z'), step = 300000, closeFn = (i) => 100 + i * 0.1 } = {}) {
    return Array.from({ length: count }, (_, i) => {
        const close = closeFn(i), open = i ? closeFn(i - 1) : close - 0.05;
        return { symbol: 'MSFT', timestamp: new Date(start + i * step).toISOString(), open, high: Math.max(open, close) + 0.05,
            low: Math.min(open, close) - 0.05, close, volume: 1000, isClosed: true };
    });
}

test('label enters at the next five-minute open and exits after three complete bars', () => {
    const rows = buildShortTermLabels(bars(), { roundTripCost: 0, neutralAtrMultiplier: 0.1 });
    const row = rows.find((item) => item.signalIndex === 20);
    assert.equal(row.entryIndex, 21);
    assert.equal(row.exitIndex, 23);
    assert.equal(row.signalTimestamp, '2026-10-02T15:15:00.000Z');
    assert.equal(row.entryTimestamp, bars().at(21).timestamp);
    assert.equal(row.labelEndTimestamp, '2026-10-02T15:30:00.000Z');
    assert.equal(row.horizonBars, 3);
    assert.equal(row.target, 'up');
});

test('neutral band includes round-trip cost and classifies a small move as sideways', () => {
    const data = bars({ closeFn: (i) => 100 + (i % 2 ? 0.001 : 0) });
    const rows = buildShortTermLabels(data, { roundTripCost: 0.002, neutralAtrMultiplier: 0 });
    assert.equal(rows.find((item) => item.signalIndex === 20).target, 'sideways');
});

test('labels never cross a session gap or use unfinished bars', () => {
    const source = bars({ count: 32 });
    source[22].timestamp = '2026-10-05T13:30:00.000Z';
    source[25].isClosed = false;
    const rows = buildShortTermLabels(source, { roundTripCost: 0, neutralAtrMultiplier: 0.1 });
    assert.equal(rows.some((item) => item.signalIndex >= 20 && item.signalIndex <= 22), false);
    assert.equal(rows.some((item) => item.signalIndex === 24), false);
});

test('insufficient history and missing future bars emit no label', () => {
    assert.deepEqual(buildShortTermLabels(bars({ count: 17 }), { roundTripCost: 0, neutralAtrMultiplier: 0.5 }), []);
    const shortTail = buildShortTermLabels(bars({ count: 16 }), { roundTripCost: 0, neutralAtrMultiplier: 0.5 });
    assert.equal(shortTail.some((row) => row.exitIndex >= 15), false);
});
