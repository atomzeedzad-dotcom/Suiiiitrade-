'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { detectCandles, findConfirmedPivots, detectDoubleTopsAndBottoms } = require('../services/ta/patterns');
const { aggregateCompletedWeeks, dailyVolumeProfile, fibonacciFromConfirmedSwings, matchPivotDivergence, pivotFamilies } = require('../services/ta/structure');

const candle = (date, open, high, low, close, volume = 100) => ({ date, open, high, low, close, volume });

test('candle patterns use objective ratios for doji, hammer, engulfing, and inside bars', () => {
    const bars = [
        candle('2025-01-01', 12, 13, 11, 11.5),
        candle('2025-01-02', 10, 10.2, 7, 10.1),
        candle('2025-01-03', 11, 12, 10, 10),
        candle('2025-01-04', 9.5, 12.2, 9.4, 12),
        candle('2025-01-05', 11.1, 11.8, 10.2, 11.3)
    ];
    const found = detectCandles(bars);
    assert.equal(found.hammer[1], true);
    assert.equal(found.bearishEngulfing[2], true);
    assert.equal(found.bullishEngulfing[3], true);
    assert.equal(found.insideBar[4], true);
});

test('three white soldiers and three black crows confirm on their third candle', () => {
    const bars = [
        candle('2025-01-01', 10, 12, 9.8, 11.8),
        candle('2025-01-02', 11.3, 13, 11.2, 12.8),
        candle('2025-01-03', 12.3, 14, 12.2, 13.8),
        candle('2025-01-06', 13.9, 14.1, 13.4, 13.5),
        candle('2025-01-07', 20, 20.2, 18, 18.2),
        candle('2025-01-08', 18.7, 18.8, 16.5, 16.7),
        candle('2025-01-09', 17.2, 17.3, 15, 15.2)
    ];
    const found = detectCandles(bars);
    assert.equal(found.threeWhiteSoldiers[2], true);
    assert.equal(found.threeWhiteSoldiers[3], false);
    assert.equal(found.threeBlackCrows[6], true);
});

test('confirmed pivots are timestamped only after the right-side bars arrive', () => {
    const bars = [
        candle('2025-01-01', 1, 2, 0, 1), candle('2025-01-02', 1, 3, 0, 1),
        candle('2025-01-03', 1, 5, 0, 1), candle('2025-01-04', 1, 4, 0, 1),
        candle('2025-01-05', 1, 3, 0, 1)
    ];
    const pivots = findConfirmedPivots(bars, 1);
    assert.deepEqual(pivots.high.filter(Boolean), [{ index: 2, confirmedAt: 3, price: 5 }]);
});

test('double top event occurs after pivot confirmation and a later neckline break', () => {
    const values = [10, 12, 14, 12, 10, 12, 14.1, 12, 10, 9];
    const bars = values.map((close, i) => candle(`2025-01-${String(i + 1).padStart(2, '0')}`, close, close + 0.2, close - 0.2, close));
    const events = detectDoubleTopsAndBottoms(bars, { pivotWidth: 1, minSeparation: 2, toleranceAtr: 1, atrPeriod: 2 });
    const top = events.find((event) => event.type === 'double_top');
    assert.ok(top);
    assert.ok(top.confirmIndex > top.secondPivotIndex);
    assert.ok(top.target < top.neckline);
    assert.ok(top.invalidation > top.peak);
});

test('candle and pivot calculations do not mutate source bars', () => {
    const bars = [candle('2025-01-01', 1, 2, 0, 1), candle('2025-01-02', 1, 3, 0, 1), candle('2025-01-03', 1, 2, 0, 1)];
    const before = structuredClone(bars);
    detectCandles(bars);
    findConfirmedPivots(bars, 1);
    assert.deepEqual(bars, before);
});

test('swing retracements, pivot families, and divergence use confirmed historical inputs', () => {
    const closes = [12, 10, 8, 10, 12, 11, 9, 12, 14, 13, 11, 13, 16, 14, 12];
    const bars = closes.map((close, i) => candle(`2025-01-${String(i + 1).padStart(2, '0')}`, close, close + 1, close - 1, close));
    const fib = fibonacciFromConfirmedSwings(bars, { pivotWidth: 1 });
    assert.equal(fib.status, 'available');
    assert.ok(fib.anchor.usableAt >= fib.anchor.high.index);
    assert.equal(pivotFamilies(bars).woodie[1].pivot, (bars[0].high + bars[0].low + 2 * bars[1].open) / 4);
    assert.deepEqual(Object.keys(pivotFamilies(bars)), ['classic', 'camarilla', 'woodie', 'fibonacci', 'demark']);
    const priceCloses = [11, 9, 7, 9, 10, 9, 6, 9, 10];
    const priceBars = priceCloses.map((close, i) => candle(`2025-02-${String(i + 1).padStart(2, '0')}`, close, close + 1, close - 1, close));
    const oscillator = [40, 30, 20, 35, 40, 25, 30, 40, 45];
    const events = matchPivotDivergence(priceBars, oscillator, { pivotWidth: 1, maxPairDistance: 1 });
    assert.ok(events.some((event) => event.type === 'regular_bullish' && event.confirmedAt > event.secondPricePivot));
});

test('weekly aggregation withholds the incomplete final week and daily bars cannot make a volume profile', () => {
    const weekdays = ['2025-01-06', '2025-01-07', '2025-01-08', '2025-01-09', '2025-01-10', '2025-01-13', '2025-01-14'];
    const bars = weekdays.map((date, i) => candle(date, 10 + i, 12 + i, 9 + i, 11 + i));
    const weekly = aggregateCompletedWeeks(bars);
    assert.equal(weekly.length, 1);
    assert.equal(weekly[0].date, '2025-01-10');
    assert.equal(dailyVolumeProfile().status, 'unavailable_daily_ohlcv');
});
