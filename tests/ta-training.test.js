'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
    buildExpandingFolds, purgeTrainingRows, scoreConditions, fitLogisticWeights,
    assignDeciles, benjaminiHochberg, stationaryBootstrapCI, selectPrimaryCandidate,
    verifyFreezeRecord
} = require('../services/ta/training');
const { buyAndHoldBenchmark, simulateLongPortfolio, summarizePortfolio } = require('../services/ta/portfolio');

test('expanding folds preserve time order and keep the configured final period separate', () => {
    const dates = Array.from({ length: 12 }, (_, i) => `${2010 + i}-01-01`);
    const folds = buildExpandingFolds(dates, { validationWindows: [[2014, 2015], [2016, 2017]], finalStart: '2020-01-01', purgeSessions: 2 });
    assert.equal(folds.folds.length, 2);
    assert.ok(folds.folds[0].validationStart > folds.folds[0].trainEnd);
    assert.ok(folds.folds[1].trainEnd > folds.folds[0].trainEnd);
    assert.equal(folds.final.startDate, '2020-01-01');
});

test('training rows are purged by signal date and label end before each validation boundary', () => {
    const sessions = Array.from({ length: 50 }, (_, i) => `2020-${String(Math.floor(i / 28) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}`);
    const rows = [{ date: sessions[20], labelEndDate: sessions[25] }, { date: sessions[28], labelEndDate: sessions[29] }, { date: sessions[30], labelEndDate: sessions[35] }];
    const kept = purgeTrainingRows(rows, { validationStartDate: sessions[31], sessionDates: sessions, purgeSessions: 5 });
    assert.deepEqual(kept.map((row) => row.date), [sessions[20]]);
});

test('condition score is a deterministic weighted sum with readable component weights', () => {
    const condition = { trend: 1, relativeStrength: 0, momentum: 1, volume: 1, structure: 0 };
    assert.equal(scoreConditions(condition, { trend: 30, relativeStrength: 20, momentum: 20, volume: 20, structure: 10 }), 70);
});

test('L2 logistic weights depend only on the supplied training rows and remain finite', () => {
    const rows = Array.from({ length: 200 }, (_, i) => ({ conditions: { trend: i % 2, relativeStrength: (i >> 1) % 2, momentum: (i >> 2) % 2, volume: (i >> 3) % 2, structure: (i >> 4) % 2 }, target: i % 2 }));
    const fitted = fitLogisticWeights(rows, { featureNames: ['trend', 'relativeStrength', 'momentum', 'volume', 'structure'], l2: 1, iterations: 30 });
    assert.ok(Object.values(fitted.weights).every(Number.isFinite));
    assert.ok(Number.isFinite(fitted.intercept));
    const alteredFuture = rows.map((row) => ({ ...row, target: 1 - row.target }));
    const refit = fitLogisticWeights(rows, { featureNames: Object.keys(fitted.weights), l2: 1, iterations: 30 });
    assert.deepEqual(refit, fitted);
    assert.notDeepEqual(fitLogisticWeights(alteredFuture, { featureNames: Object.keys(fitted.weights), l2: 1, iterations: 30 }), fitted);
});

test('score deciles are chronological-date-local and monotonic in score', () => {
    const scores = Array.from({ length: 100 }, (_, i) => ({ date: i < 50 ? '2020-01-01' : '2020-01-02', symbol: String(i), score: i % 50 }));
    const buckets = assignDeciles(scores);
    for (const date of ['2020-01-01', '2020-01-02']) {
        const day = buckets.filter((row) => row.date === date).sort((a, b) => a.score - b.score);
        assert.ok(day[0].bucket <= day.at(-1).bucket);
    }
});

test('Benjamini-Hochberg flags adjusted significance without changing trial count', () => {
    const result = benjaminiHochberg([{ id: 'a', p: 0.001 }, { id: 'b', p: 0.02 }, { id: 'c', p: 0.8 }]);
    assert.equal(result.length, 3);
    assert.ok(result[0].q <= result[1].q && result[1].q <= result[2].q);
    assert.equal(result.find((row) => row.id === 'a').supported, true);
    assert.equal(result.find((row) => row.id === 'c').supported, false);
});

test('stationary bootstrap is deterministic and reports percentile confidence bounds', () => {
    const values = Array.from({ length: 60 }, (_, i) => Math.sin(i / 3) / 100 + 0.002);
    const a = stationaryBootstrapCI(values, { resamples: 1000, blockLength: 5, seed: 17 });
    const b = stationaryBootstrapCI(values, { resamples: 1000, blockLength: 5, seed: 17 });
    assert.deepEqual(a, b);
    assert.equal(a.resamples, 1000);
    assert.ok(a.lower <= a.mean && a.mean <= a.upper);
});

test('primary candidate selection never consults final-test metrics', () => {
    const candidates = [{ id: 'safe', adjustedP: 0.2, monotonicFolds: 0 }, { id: 'edge', adjustedP: 0.01, monotonicFolds: 5, validationExpectancy: 0.01 }];
    assert.equal(selectPrimaryCandidate(candidates).id, 'edge');
    assert.equal(selectPrimaryCandidate([{ id: 'none', adjustedP: 0.5, monotonicFolds: 1 }]).id, 'descriptive_only');
});

test('freeze record rejects code, configuration, or dataset hash changes', () => {
    const freeze = { codeHash: 'a', configHash: 'b', dataHash: 'c' };
    assert.equal(verifyFreezeRecord(freeze, { codeHash: 'a', configHash: 'b', dataHash: 'c' }).ok, true);
    assert.equal(verifyFreezeRecord(freeze, { codeHash: 'changed', configHash: 'b', dataHash: 'c' }).ok, false);
});

test('portfolio enters at next open, respects risk and gross caps, exits at barrier, and reports risk metrics', () => {
    const rows = [];
    const closes = [100, 100, 105];
    const highs = [101, 101, 106];
    const lows = [99, 99, 99];
    const dates = ['2020-01-01', '2020-01-02', '2020-01-03'];
    dates.forEach((date, i) => rows.push({ date, symbol: 'AAA', score: i === 0 ? 100 : 0, open: 100, high: highs[i], low: lows[i], close: closes[i], atr: 2, market: 'US' }));
    const result = simulateLongPortfolio(rows, { initialCapital: 10000, maxPositions: 1, riskFraction: 0.01, grossLimit: 1, cooldownSessions: 2, holdingPeriod: 20, stopAtr: 1, targetAtr: 2, costPerSide: { US: 0.001, SET: 0.0025 }, topFraction: 1 });
    assert.equal(result.trades.length, 1);
    assert.equal(result.trades[0].entryDate, dates[1]);
    assert.equal(result.trades[0].exitReason, 'target');
    assert.ok(result.metrics.maxGrossExposure <= 1 + 1e-9);
    assert.ok(result.metrics.averageRiskPerTrade <= 0.01 + 1e-9);
    assert.ok(Number.isFinite(result.metrics.cagr));
    assert.ok(summarizePortfolio(result.equityCurve).observations > 0);
});

test('SPY buy-and-hold benchmark includes feasible entry and exit costs without negative-equity clamping', () => {
    const bars = [
        { date: '2024-01-02', open: 100, high: 102, low: 99, close: 101, adjClose: 101 },
        { date: '2024-01-03', open: 101, high: 103, low: 100, close: 102, adjClose: 102 },
        { date: '2024-01-04', open: 102, high: 104, low: 101, close: 103, adjClose: 103 }
    ];
    const result = buyAndHoldBenchmark(bars, { costPerSide: 0.001 });
    assert.equal(result.status, 'available');
    assert.equal(result.metrics.trades, 1);
    assert.equal(result.metrics.averageExposure, 1);
    assert.ok(result.equityCurve.every((row) => row.equity > 0 && Number.isFinite(row.equity)));
    assert.ok(result.netReturn < result.grossReturn);
    assert.ok(Number.isFinite(result.metrics.volatility));
});
