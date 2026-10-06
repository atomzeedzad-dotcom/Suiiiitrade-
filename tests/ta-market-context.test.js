'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { buildSpyMarketContext, featuresForRow } = require('../data/ta/us-model-exploratory/train-market-context');

function barsFromCloses(closes, start = '2026-01-05T14:30:00.000Z') {
    const startMs = Date.parse(start);
    return closes.map((close, index) => ({
        symbol: 'SPY', timestamp: new Date(startMs + index * 5 * 60 * 1000).toISOString(),
        open: close, high: close + 0.1, low: close - 0.1, close, volume: 1000
    }));
}

test('SPY context at a signal timestamp uses only completed bars up to that timestamp', () => {
    const context = buildSpyMarketContext(barsFromCloses([100, 101, 102, 103, 104]));
    const signalClose = Date.parse('2026-01-05T14:50:00.000Z');
    const row = context.get(signalClose);

    assert.ok(row);
    assert.equal(row.return15m, 103 / 100 - 1);
    assert.equal(context.get(Date.parse('2026-01-05T14:55:00.000Z')).return15m, 104 / 101 - 1);
});

test('SPY rolling returns reset across session gaps', () => {
    const first = barsFromCloses([100, 101, 102, 103]);
    const second = barsFromCloses([200], '2026-01-06T14:30:00.000Z');
    const context = buildSpyMarketContext([...first, ...second]);

    assert.equal(context.get(Date.parse('2026-01-06T14:35:00.000Z')).return15m, null);
});

test('relative-return feature is computed from the matched SPY close and stock feature', () => {
    const closeTime = Date.parse('2026-01-05T14:50:00.000Z');
    const context = new Map([[closeTime, {
        return15m: 0.02, return60m: 0.05, realizedVol60m: 0.01,
        prior20dReturn: 0.1, prior20dRealizedVol: 0.2
    }]]);
    const features = featuresForRow({ signalTimestamp: new Date(closeTime).toISOString(), rawFeatures: { roc3: 0.03 } }, context);

    assert.ok(Math.abs(features.symbolRelativeReturn15m - 0.01) < 1e-12);
    assert.equal(features.spyReturn15mAvailable, 1);
    assert.equal(features.spyReturn60mAvailable, 1);
    assert.equal(features.spyPriorDailyContextAvailable, 1);
});
