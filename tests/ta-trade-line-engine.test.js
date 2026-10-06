'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
    buildLineFeaturesAt, labelLineFuture, simulatePlanOutcome, buildTradeLineRows
} = require('../services/ta/tradeLines/engine');

function barsFrom(closes) {
    return closes.map((close, i) => ({
        date: new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10),
        open: close, high: close + 1, low: close - 1, close, adjClose: close, volume: 1000 + i
    }));
}

test('line features use only the supplied prefix and expose their evaluation timestamp', () => {
    const bars = barsFrom(Array.from({ length: 150 }, (_, i) => 100 + 0.15 * i + 2 * Math.sin(i / 4)));
    const evalIndex = 119;
    const prefixResult = buildLineFeaturesAt('FIXTURE', bars.slice(0, evalIndex + 1), evalIndex);
    const fullResult = buildLineFeaturesAt('FIXTURE', bars, evalIndex);
    assert.deepEqual(prefixResult, fullResult);
    assert.ok(prefixResult.every((row) => row.date === bars[evalIndex].date));
    assert.ok(prefixResult.every((row) => row.features_available_through === bars[evalIndex].date));
});

test('future labels do not alter the causal feature row', () => {
    const base = barsFrom(Array.from({ length: 150 }, (_, i) => 100 + 0.1 * i + Math.sin(i / 3)));
    const changedFuture = structuredClone(base);
    for (let i = 121; i < changedFuture.length; i++) {
        changedFuture[i].open *= 0.5; changedFuture[i].high *= 0.5; changedFuture[i].low *= 0.5;
        changedFuture[i].close *= 0.5; changedFuture[i].adjClose *= 0.5;
    }
    const featuresA = buildLineFeaturesAt('FIXTURE', base.slice(0, 121), 120);
    const featuresB = buildLineFeaturesAt('FIXTURE', changedFuture.slice(0, 121), 120);
    assert.deepEqual(featuresA, featuresB);
    assert.notDeepEqual(labelLineFuture(base, 120), labelLineFuture(changedFuture, 120));
});

test('plan simulator applies stop-first ordering when stop and target share a bar', () => {
    const bars = barsFrom([100, 100, 100, 100]);
    bars[2] = { ...bars[2], open: 100, high: 112, low: 88, close: 101 };
    const outcome = simulatePlanOutcome(bars, 1, { direction: 'long', entry: 100, stop: 90, target: 110 }, { horizon: 2, costPerSide: 0 });
    assert.equal(outcome.outcome, 'stopped_first');
    assert.equal(outcome.realizedR, -1);
});

test('line labels separate touch respect, volume-confirmed break, false break, and post-event horizons', () => {
    const bars = barsFrom(Array.from({ length: 60 }, () => 100));
    bars[21] = { ...bars[21], low: 100.2, high: 100.4, close: 100.3 };
    bars[22] = { ...bars[22], low: 100.1, high: 101.1, close: 100.8 };
    bars[23] = { ...bars[23], low: 98.8, high: 99.2, close: 99.2, volume: 10000 };
    bars[24] = { ...bars[24], low: 99.4, high: 100.2, close: 100.1 };
    const result = labelLineFuture(bars, 20, { line: { value: 100, atr14: 1, side: 'support', horizon: 20 }, horizons: [5, 10, 20] });
    assert.equal(result.touch, true);
    assert.equal(result.respect, true);
    assert.equal(result.break, true);
    assert.equal(result.breakVolumeConfirmed, true);
    assert.equal(result.falseBreak, true);
    assert.ok(result.afterTouch.metrics.some((row) => row.horizon === 5));
    assert.ok(result.afterBreak.metrics.some((row) => row.horizon === 10));
});

test('dataset rows have separate causal features and future labels with exact horizon availability', () => {
    const bars = barsFrom(Array.from({ length: 180 }, (_, i) => 50 + Math.sin(i / 5) * 5 + i * 0.03));
    const rows = buildTradeLineRows('FIXTURE', bars, { stride: 10, minHistory: 80, labelHorizons: [5, 10, 20] });
    assert.ok(rows.length > 0);
    for (const row of rows) {
        assert.equal(row.features_available_through, row.date);
        assert.ok(row.labels.horizons.every((h) => h.endDate > row.date));
        assert.equal(row.labels.horizons.find((h) => h.horizon === 20).status, 'measured');
    }
});
