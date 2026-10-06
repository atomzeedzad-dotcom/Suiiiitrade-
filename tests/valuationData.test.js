'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const valuationData = require('../services/valuationData');

test('loadDailyBars can request an explicit period and include adjusted close and actions', async () => {
    const period1 = new Date('2015-01-01T00:00:00.000Z');
    let request;
    const yf = {
        async chart(symbol, options) {
            request = { symbol, options };
            return {
                quotes: [{ date: new Date('2024-01-02T00:00:00.000Z'), open: 10, high: 12, low: 9, close: 11, adjclose: 10.5, volume: 100 }],
                events: { dividends: { 1704153600: { date: new Date('2024-01-02T00:00:00.000Z'), amount: 0.25 } }, splits: { 1704153601: { date: new Date('2024-01-03T00:00:00.000Z'), numerator: 2, denominator: 1 } } }
            };
        }
    };

    const result = await valuationData.loadDailyBars(yf, 'TA_FIXTURE', { period1, includeMeta: true });

    assert.equal(request.symbol, 'TA_FIXTURE');
    assert.equal(request.options.period1, period1);
    assert.equal(request.options.events, 'div,splits');
    assert.equal(result.bars[0].adjClose, 10.5);
    assert.equal(result.events.dividends[0].amount, 0.25);
    assert.equal(result.events.splits[0].numerator, 2);
});

test('loadDailyBars default remains an array and keeps existing 420-day request behavior', async () => {
    let options;
    const yf = { async chart(_symbol, requested) { options = requested; return { quotes: [] }; } };
    const result = await valuationData.loadDailyBars(yf, 'TA_DEFAULT_FIXTURE');
    assert.ok(Array.isArray(result));
    assert.equal(options.interval, '1d');
    assert.ok(options.period1 instanceof Date);
    assert.equal(options.events, undefined);
});

test('loadDailyBars metadata mode preserves malformed quotes for the dataset validator', async () => {
    const yf = { async chart() { return { quotes: [
        { date: 'not-a-date', open: 1, high: 2, low: 1, close: null, volume: 5 },
        { date: new Date('2024-01-03T00:00:00.000Z'), open: 1, high: 2, low: 1, close: 1.5, volume: 5 }
    ] }; } };
    const result = await valuationData.loadDailyBars(yf, 'TA_INVALID_FIXTURE', { period1: new Date('2023-01-01T00:00:00Z'), includeMeta: true });
    assert.equal(result.bars.length, 2);
    assert.equal(result.bars[0].date, 'not-a-date');
    assert.equal(result.bars[0].close, null);
});
