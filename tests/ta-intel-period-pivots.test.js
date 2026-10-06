'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { aggregateCompletedPeriods, buildPivotLevels, buildPreviousPeriodLevels, currentPeriodOpen } = require('../services/ta/catalog/period-pivots');

const round = (value) => Math.round(value * 1e9) / 1e9;
const ohlc = {
    open: 100,
    high: 110,
    low: 90,
    close: 101,
    period: 'daily',
    sourcePeriodStartDate: '2024-01-31',
    sourcePeriodEndDate: '2024-01-31',
    confirmedAtDate: '2024-01-31'
};

test('Classic pivots use the prior period and include standard levels through level four', () => {
    const result = buildPivotLevels(ohlc, 'classic');
    assert.deepEqual(Object.fromEntries(Object.entries(result.levels).map(([key, value]) => [key, round(value)])), {
        P: 100.333333333,
        R1: 110.666666667, S1: 90.666666667,
        R2: 120.333333333, S2: 80.333333333,
        R3: 140.333333333, S3: 60.333333333,
        R4: 160.333333333, S4: 40.333333333
    });
    assert.equal(result.confirmedAtDate, '2024-01-31');
    assert.equal(result.sourcePeriodStartDate, '2024-01-31');
});

test('Woodie pivots use the target period open and conventional levels through four', () => {
    const result = buildPivotLevels(ohlc, 'woodie', { currentOpen: 100 });
    assert.deepEqual(Object.fromEntries(Object.entries(result.levels).map(([key, value]) => [key, round(value)])), {
        P: 100,
        R1: 110, S1: 90,
        R2: 120, S2: 80,
        R3: 130, S3: 70,
        R4: 150, S4: 50
    });
});

test('Camarilla levels use the prior close and range multipliers through level four', () => {
    const result = buildPivotLevels(ohlc, 'camarilla');
    assert.deepEqual(Object.fromEntries(Object.entries(result.levels).map(([key, value]) => [key, round(value)])), {
        P: 100.333333333,
        R1: 102.833333333, S1: 99.166666667,
        R2: 104.666666667, S2: 97.333333333,
        R3: 106.5, S3: 95.5,
        R4: 112, S4: 90,
        R5: 123.444444444, S5: 78.555555556
    });
});

test('Fibonacci pivots use the classic pivot with 0.382, 0.618, and 1.0 range offsets', () => {
    const result = buildPivotLevels(ohlc, 'fibonacci');
    assert.deepEqual(Object.fromEntries(Object.entries(result.levels).map(([key, value]) => [key, round(value)])), {
        P: 100.333333333,
        R1: 107.973333333, S1: 92.693333333,
        R2: 112.693333333, S2: 87.973333333,
        R3: 120.333333333, S3: 80.333333333
    });
});

test('DeMark pivot selects X from close versus open and returns its single resistance and support', () => {
    const cases = [
        { close: 99, open: 100, expected: { P: 97.25, R1: 104.5, S1: 84.5 } },
        { close: 101, open: 100, expected: { P: 102.75, R1: 115.5, S1: 95.5 } },
        { close: 100, open: 100, expected: { P: 100, R1: 110, S1: 90 } }
    ];
    for (const row of cases) {
        const result = buildPivotLevels({ ...ohlc, open: row.open, close: row.close }, 'demark');
        assert.deepEqual(Object.fromEntries(Object.entries(result.levels).map(([key, value]) => [key, round(value)])), row.expected);
    }
});

test('completed period aggregation keeps only dates before the active week or month', () => {
    const bars = [
        { date: '2024-01-29', open: 10, high: 12, low: 9, close: 11 },
        { date: '2024-01-30', open: 11, high: 13, low: 10, close: 12 },
        { date: '2024-01-31', open: 12, high: 14, low: 11, close: 13 },
        { date: '2024-02-01', open: 13, high: 15, low: 12, close: 14 },
        { date: '2024-02-02', open: 14, high: 16, low: 13, close: 15 },
        { date: '2024-02-05', open: 15, high: 99, low: 1, close: 50 },
        { date: '2024-02-06', open: 50, high: 100, low: 0, close: 80 }
    ];
    const weekly = aggregateCompletedPeriods(bars, 'weekly', { asOfDate: '2024-02-06' });
    const monthly = aggregateCompletedPeriods(bars, 'monthly', { asOfDate: '2024-02-06' });
    assert.equal(weekly.length, 1);
    assert.equal(weekly[0].open, 10);
    assert.equal(weekly[0].high, 16);
    assert.equal(weekly[0].low, 9);
    assert.equal(weekly[0].close, 15);
    assert.equal(weekly[0].confirmedAtDate, '2024-02-02');
    assert.equal(weekly[0].sourcePeriodStartDate, '2024-01-29');
    assert.equal(weekly[0].sourcePeriodEndDate, '2024-02-02');
    assert.equal(monthly.length, 1);
    assert.equal(monthly[0].high, 14);
    assert.equal(monthly[0].confirmedAtDate, '2024-01-31');
});

test('previous daily OHLC levels exclude the active date and carry explicit source dates', () => {
    const bars = [
        { date: '2024-02-01', open: 10, high: 12, low: 9, close: 11 },
        { date: '2024-02-02', open: 11, high: 13, low: 10, close: 12 },
        { date: '2024-02-05', open: 12, high: 14, low: 11, close: 13 },
        { date: '2024-02-06', open: 13, high: 99, low: 1, close: 50 }
    ];
    const previous = buildPreviousPeriodLevels(bars, 'daily', { asOfDate: '2024-02-06' });
    assert.equal(previous.status, 'available');
    assert.deepEqual(previous.levels, { O: 12, H: 14, L: 11, C: 13 });
    assert.equal(previous.confirmedAtDate, '2024-02-05');
    assert.equal(previous.sourcePeriodStartDate, '2024-02-05');
    assert.equal(previous.sourcePeriodEndDate, '2024-02-05');
});

test('completed period aggregation without an as-of date excludes the trailing possibly active bucket', () => {
    const bars = [
        { date: '2024-02-01', open: 10, high: 12, low: 9, close: 11 },
        { date: '2024-02-02', open: 11, high: 13, low: 10, close: 12 },
        { date: '2024-02-05', open: 12, high: 99, low: 1, close: 50 }
    ];
    const daily = aggregateCompletedPeriods(bars, 'daily');
    assert.deepEqual(daily.map((row) => row.sourcePeriodEndDate), ['2024-02-01', '2024-02-02']);
});

test('current weekly and monthly opens use the first daily bar in the active calendar period', () => {
    const bars = [
        { date: '2024-01-31', open: 10, high: 12, low: 9, close: 11 },
        { date: '2024-02-01', open: 11, high: 13, low: 10, close: 12 },
        { date: '2024-02-02', open: 12, high: 14, low: 11, close: 13 },
        { date: '2024-02-05', open: 13, high: 15, low: 12, close: 14 }
    ];
    assert.deepEqual(currentPeriodOpen(bars, 'weekly', '2024-02-06'), { status: 'available', period: 'weekly', open: 13, sourceDate: '2024-02-05' });
    assert.deepEqual(currentPeriodOpen(bars, 'monthly', '2024-02-06'), { status: 'available', period: 'monthly', open: 11, sourceDate: '2024-02-01' });
    assert.deepEqual(currentPeriodOpen(bars, 'daily', '2024-02-06'), { status: 'missing_current_period_open', period: 'daily', open: null, sourceDate: null });
});
