'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseImport } = require('../services/ta/prototypeImport');
const { buildTechnical } = require('../services/ta/technical');
// Artificial bars here are validator fixtures only, never displayed as market data.
const rows = Array.from({ length: 260 }, (_, i) => `${new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10)},100,102,99,101,1000`);
const csv = ['date,open,high,low,close,volume', ...rows].join('\n');
test('strict import preserves input, rejects invalid prices, dates, duplicates and mixed columns', () => {
    assert.equal(parseImport(csv, 'msft').bars.length, 260);
    for (const broken of [csv.replace('100,102,99,101', '100,98,99,101'), csv.replace('2020-01-01', '2020-02-30'), csv.replace('2020-01-02', '2020-01-01'), csv.replace('volume', 'symbol'), csv.replace(',1000', ',')]) assert.throws(() => parseImport(broken, 'MSFT'));
    assert.throws(() => parseImport(csv, 'PTT.BK'));
    assert.throws(() => parseImport(csv, 'MSFT', '2020-01-30'));
});
test('replay cutoff excludes future bars from analysis', () => {
    const input = parseImport(csv, 'MSFT', '2020-05-01');
    assert.equal(input.bars.at(-1).date, '2020-05-01');
    assert.equal(input.allBars.length, 260);
    const a = buildTechnical(input.bars, { symbol: input.symbol, range: 'max', interval: '1d' });
    assert.equal(a.asOf, '2020-05-01');
    assert.ok(a.bars.every(b => b.time <= a.asOf));
    assert.ok(a.drawings.every(d => d.points.every(p => p.time <= a.asOf)));
    assert.equal(a.score, null);
});
