'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { detectBreakoutSignal, evaluateBracketTrade, buildWalkForwardEventFolds,
    buildFeatureAt, trainingVolatilityThreshold, shouldRearmBreakout } = require('../data/ta/us-model-exploratory/train-expert-breakout');

function feature(overrides = {}) {
    return {
        close: 105, resistance: 104, atr: 1, rangeAtr: 5, ema20: 104, ema50: 103,
        ema20FourBarsAgo: 103.5, relativeVolume: 1.7, closeLocation: 0.85,
        ...overrides
    };
}

test('breakout requires a close beyond prior resistance, trend, compressed range and volume confirmation', () => {
    assert.equal(detectBreakoutSignal(feature()), true);
    assert.equal(detectBreakoutSignal(feature({ close: 104.05 })), false, 'a wick/tiny close through resistance is insufficient');
    assert.equal(detectBreakoutSignal(feature({ relativeVolume: 1.49 })), false);
    assert.equal(detectBreakoutSignal(feature({ ema20: 102 })), false);
    assert.equal(detectBreakoutSignal(feature({ rangeAtr: 8.01 })), false);
    assert.equal(detectBreakoutSignal(feature({ closeLocation: 0.69 })), false);
});

test('signal-bar high is excluded from resistance and a wick-only breakout fails close-location confirmation', () => {
    const bars = Array.from({ length: 21 }, (_, index) => ({
        timestamp: new Date(Date.parse('2025-01-02T14:30:00.000Z') + index * 5 * 60 * 1000).toISOString(),
        open: 99.5, high: 100, low: 99, close: 99.5, volume: 100
    }));
    bars[20] = { ...bars[20], open: 100, high: 105, low: 100, close: 101, volume: 150 };
    const featureRow = buildFeatureAt(bars, 20, {
        atr: Array(21).fill(1), ema20: Array(21).fill(104), ema50: Array(21).fill(103),
        rsi14: Array(21).fill(60), segmentStart: 0
    });
    assert.equal(featureRow.resistance, 100);
    assert.equal(featureRow.closeLocation, 0.2);
    assert.equal(detectBreakoutSignal(featureRow), false);
});

test('a breakout level rearms only after the configured close-back-through or a new segment', () => {
    assert.equal(shouldRearmBreakout(99.8, 1, 100), false);
    assert.equal(shouldRearmBreakout(99.75, 1, 100), true);
    assert.equal(shouldRearmBreakout(99, 0, 100), false);
});

test('bracket enters at next-bar open and resolves same-bar stop and target ambiguity against the trade', () => {
    const bars = [
        { timestamp: '2025-01-02T15:00:00.000Z', open: 105, high: 106, low: 104, close: 105 },
        { timestamp: '2025-01-02T15:05:00.000Z', open: 105, high: 110, low: 102, close: 108 }
    ];
    const trade = evaluateBracketTrade({ bars, signalIndex: 0, resistance: 104, atr: 1, maxHoldBars: 1 });
    assert.equal(trade.entryIndex, 1);
    assert.equal(trade.entry, 105);
    assert.equal(trade.stop, 103.5);
    assert.equal(trade.target, 108);
    assert.equal(trade.exitReason, 'stop_and_target_same_bar_stop_first');
    assert.equal(trade.exit, 103.5);
    assert.equal(trade.grossR, -1);
});

test('bracket stop gap fills at the adverse opening price and time stop uses the last close', () => {
    const gapTrade = evaluateBracketTrade({
        bars: [
            { timestamp: '2025-01-02T15:00:00.000Z', open: 105, high: 106, low: 104, close: 105 },
            { timestamp: '2025-01-02T15:05:00.000Z', open: 105, high: 106, low: 104, close: 105 },
            { timestamp: '2025-01-02T15:10:00.000Z', open: 102, high: 104, low: 101, close: 103 }
        ], signalIndex: 0, resistance: 104, atr: 1, maxHoldBars: 2
    });
    assert.equal(gapTrade.exit, 102);
    assert.equal(gapTrade.exitReason, 'stop_gap');

    const timeTrade = evaluateBracketTrade({
        bars: [
            { timestamp: '2025-01-02T15:00:00.000Z', open: 105, high: 106, low: 104, close: 105 },
            { timestamp: '2025-01-02T15:05:00.000Z', open: 105, high: 106, low: 104, close: 105.25 }
        ], signalIndex: 0, resistance: 104, atr: 1, maxHoldBars: 1
    });
    assert.equal(timeTrade.exit, 105.25);
    assert.equal(timeTrade.exitReason, 'time_stop');
});

test('walk-forward event folds keep label outcomes strictly before validation with an embargo', () => {
    const events = [];
    for (let day = 1; day <= 120; day++) {
        const sessionDate = new Date(Date.UTC(2025, 0, day)).toISOString().slice(0, 10);
        events.push({ sessionDate, signalTimestamp: `${sessionDate}T15:00:00.000Z`, labelEndTimestamp: `${sessionDate}T16:00:00.000Z` });
    }
    const split = buildWalkForwardEventFolds(events, { validationWindows: 6, devFraction: 0.95, purgeMinutes: 65 });
    assert.equal(split.folds.length, 6);
    for (const fold of split.folds) {
        const firstValidation = Date.parse(fold.validationStartTimestamp);
        for (const row of fold.train) assert.ok(Date.parse(row.labelEndTimestamp) < firstValidation - 65 * 60 * 1000);
        for (const row of fold.validation) assert.ok(row.sessionDate >= fold.validationStartDate);
    }
});

test('volatility regime cutoff uses training dates only', () => {
    const regimes = new Map([
        ['2025-01-01', { realizedVol20: 0.1 }], ['2025-01-02', { realizedVol20: 0.2 }],
        ['2025-01-03', { realizedVol20: 99 }]
    ]);
    assert.ok(Math.abs(trainingVolatilityThreshold(regimes, '2025-01-03') - 0.175) < 1e-12);
});

test('exported breakout report contains no fitted model parameters', () => {
    const reportPath = path.join(__dirname, '..', 'data', 'ta', 'us-model-exploratory', 'expert-breakout-report.json');
    const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
    const forbiddenKeys = new Set(['coefficients', 'weights', 'intercept', 'featureMeans', 'featureScales']);
    const retained = [];
    const visit = (value, parentPath = '') => {
        if (!value || typeof value !== 'object') return;
        for (const [key, child] of Object.entries(value)) {
            const nextPath = parentPath ? `${parentPath}.${key}` : key;
            if (forbiddenKeys.has(key)) retained.push(nextPath);
            visit(child, nextPath);
        }
    };
    visit(report);
    assert.deepEqual(retained, []);
    assert.equal(report.rights.modelWeightsRetained, false);
});
