'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildCompleted15mContext, buildWalkForwardFolds, confirmedTechnicalStructure, developmentGate, runTrainingFromManifest, splitAtIntradayGaps } = require('../scripts/ta-data/train-short-term');
const { findConfirmedPivots } = require('../services/ta/patterns');

function fixtureRows(dayCount = 40, symbolCount = 10) {
    const dates = Array.from({ length: dayCount }, (_, i) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10));
    const symbols = Array.from({ length: symbolCount }, (_, index) => `STK${index + 1}`);
    return dates.flatMap((date, dayIndex) => symbols.map((symbol) => ({
        symbol, sessionDate: date, signalTimestamp: `${date}T14:30:00.000Z`,
        labelEndTimestamp: `${date}T14:45:00.000Z`, target: dayIndex % 3 === 0 ? 'up' : dayIndex % 3 === 1 ? 'sideways' : 'down', targetId: dayIndex % 3,
        features: [dayIndex, symbol === 'MSFT' ? 1 : -1]
    })));
}

test('walk-forward folds share session boundaries and purge labels reaching validation', () => {
    const folds = buildWalkForwardFolds(fixtureRows(500), { validationWindows: 6, devFraction: 0.8, purgeMinutes: 15 });
    assert.equal(folds.folds.length, 6);
    for (const fold of folds.folds) {
        assert.ok(fold.train.every((row) => Date.parse(row.labelEndTimestamp) < Date.parse(fold.validationStartTimestamp)));
        assert.ok(fold.validation.every((row) => row.sessionDate >= fold.validationStartDate && row.sessionDate < fold.validationEndDateExclusive));
    }
    assert.ok(folds.holdoutStartDate);
});

test('walk-forward sample guard blocks thin panels before model metrics are produced', () => {
    const sparse = buildWalkForwardFolds(fixtureRows(500, 2), { validationWindows: 6, devFraction: 0.8, purgeMinutes: 15 });
    assert.equal(sparse.reasonCode, 'insufficient_fold_sample');
    assert.equal(sparse.folds.length, 0);
    assert.ok(sparse.sample.validationInstruments < sparse.minimums.validationInstruments);
});

test('trainer reports no eligible data when no manifest is supplied and writes no weights', async () => {
    const result = await runTrainingFromManifest(null, { outputRoot: null });
    assert.equal(result.status, 'data_unavailable');
    assert.equal(result.reasonCode, 'manifest_required');
    assert.equal(result.modelWeightsWritten, false);
});

test('15-minute context aggregates only complete session-anchored groups of three closed 5-minute bars', () => {
    const start = Date.parse('2026-10-02T13:30:00.000Z'); // 09:30 New York
    const bars = Array.from({ length: 6 }, (_, index) => ({
        symbol: 'MSFT', timestamp: new Date(start + index * 300000).toISOString(),
        open: 100 + index, high: 101 + index, low: 99 + index, close: 100.5 + index,
        volume: 1000 + index, isClosed: true
    }));

    const contexts = buildCompleted15mContext(bars);
    assert.equal(contexts.length, 2);
    assert.equal(contexts[0].timestamp, '2026-10-02T13:45:00.000Z');
    assert.equal(contexts[0].open, 100);
    assert.equal(contexts[0].high, 103);
    assert.equal(contexts[0].low, 99);
    assert.equal(contexts[0].close, 102.5);
    assert.equal(contexts[0].volume, 3003);
    assert.deepEqual(buildCompleted15mContext(bars.slice(0, 2)), []);
});

test('15-minute buckets do not bridge missing 5-minute bars, session dates, or an unfinished bar', () => {
    const start = Date.parse('2026-10-02T13:30:00.000Z');
    const first = Array.from({ length: 3 }, (_, index) => ({
        symbol: 'MSFT', timestamp: new Date(start + index * 300000).toISOString(),
        open: 100, high: 101, low: 99, close: 100.5, volume: 1000, isClosed: true
    }));
    const missing = [first[0], first[2]];
    const unfinished = first.map((bar) => ({ ...bar })); unfinished[2].isClosed = false;
    assert.equal(buildCompleted15mContext(missing).length, 0);
    assert.equal(buildCompleted15mContext(unfinished).length, 0);
});

test('confirmed support, resistance, and trendline features ignore every bar after the signal index', () => {
    const start = Date.parse('2026-10-02T13:30:00.000Z');
    const source = Array.from({ length: 50 }, (_, index) => {
        const close = 100 + Math.sin(index / 3) * 2 + index * 0.03;
        return { timestamp: new Date(start + index * 300000).toISOString(), open: close - 0.1,
            high: close + 0.4, low: close - 0.4, close, volume: 1000 };
    });
    const cutoff = 35;
    const atr = require('../services/ta/indicators').atr(source, 14);
    const before = confirmedTechnicalStructure(source, atr, findConfirmedPivots(source, 5), cutoff);
    const changedFuture = source.map((bar, index) => index <= cutoff ? { ...bar } : {
        ...bar, open: 500 + index, close: 500 + index, high: 501 + index, low: 499 + index
    });
    const after = confirmedTechnicalStructure(changedFuture, require('../services/ta/indicators').atr(changedFuture, 14), findConfirmedPivots(changedFuture, 5), cutoff);
    assert.deepEqual(after, before);
});

test('missing intraday bars split feature history, while overnight session gaps remain normal', () => {
    const start = Date.parse('2026-10-02T13:30:00.000Z');
    const bars = [0, 1, 3, 78].map((slot) => ({ instrumentId: 'cusip:594918104', symbol: 'MSFT',
        timestamp: new Date(slot === 78 ? Date.parse('2026-10-05T13:30:00.000Z') : start + slot * 300000).toISOString() }));
    const split = splitAtIntradayGaps(bars);
    assert.equal(split.gaps.length, 1);
    assert.equal(split.gaps[0].missingIntervals, 1);
    assert.deepEqual(split.segments.map((segment) => segment.length), [2, 2]);
});

test('development metrics gate requires wins over each fixed baseline and positive date-block Brier skill', () => {
    assert.equal(developmentGate({ classPrior: 6, trendRule: 4, momentumRule: 6 }, 0.01), false);
    assert.equal(developmentGate({ classPrior: 5, trendRule: 5, momentumRule: 6 }, 0.01), true);
    assert.equal(developmentGate({ classPrior: 6, trendRule: 6, momentumRule: 6 }, 0), false);
});
