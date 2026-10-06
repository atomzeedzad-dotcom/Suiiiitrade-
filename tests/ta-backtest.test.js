'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { labelForwardReturns } = require('../services/ta/labels');
const { runRuleBacktest, chronologicalSplit } = require('../services/ta/backtest');
const { portfolioCurve } = require('../scripts/ta-data/backtest');

test('forward return and MFE/MAE use only bars strictly after the label timestamp', () => {
    const bars = [
        { date: '2025-01-01', open: 100, high: 101, low: 99, close: 100 },
        { date: '2025-01-02', open: 100, high: 110, low: 95, close: 105 },
        { date: '2025-01-03', open: 105, high: 115, low: 100, close: 110 }
    ];
    const labels = labelForwardReturns(bars, [0, 2], [1, 2]);
    assert.equal(labels[0][1].entryDate, '2025-01-01');
    assert.equal(labels[0][1].exitDate, '2025-01-02');
    assert.ok(Math.abs(labels[0][1].forwardReturn - 0.05) < 1e-12);
    assert.ok(Math.abs(labels[0][1].mfe - 0.1) < 1e-12);
    assert.ok(Math.abs(labels[0][1].mae + 0.05) < 1e-12);
    assert.ok(Math.abs(labels[0][2].mfe - 0.15) < 1e-12);
    assert.equal(labels[2][1], null);
});

test('backtest executes after signal close, never overlaps a symbol, and charges both sides', () => {
    const bars = Array.from({ length: 9 }, (_, i) => ({ date: `2025-01-${String(i + 1).padStart(2, '0')}`, open: 100 + i, high: 102 + i, low: 99 + i, close: 101 + i }));
    const signals = [false, true, true, true, false, true, false, false, false];
    const result = runRuleBacktest({ bars, signals, startIndex: 0, endIndex: bars.length - 1, holdingPeriod: 2, costPerSide: 0.001, side: 'long' });
    assert.equal(result.trades.length, 2);
    assert.equal(result.trades[0].entryIndex, 2);
    assert.equal(result.trades[0].exitIndex, 4);
    assert.ok(result.trades[0].netReturn < result.trades[0].grossReturn);
});

test('short returns use entry notional, exit-notional fees, and a full holding window', () => {
    const bars = Array.from({ length: 14 }, (_, i) => ({ date: `2025-01-${String(i + 1).padStart(2, '0')}`, open: 100, high: 101, low: 99, close: i < 11 ? 100 : 90 }));
    const result = runRuleBacktest({ bars, signals: [true, ...Array(13).fill(false)], holdingPeriod: 10, costPerSide: 0.01, side: 'short' });
    assert.equal(result.trades.length, 1);
    assert.equal(result.trades[0].exitIndex, 11);
    assert.ok(Math.abs(result.trades[0].grossReturn - 0.1) < 1e-12);
    assert.ok(Math.abs(result.trades[0].netReturn - (0.1 - 0.01 * (1 + 0.9))) < 1e-12);
    const boundary = runRuleBacktest({ bars: bars.slice(0, 11), signals: [true, ...Array(10).fill(false)], holdingPeriod: 10, costPerSide: 0, side: 'long' });
    assert.equal(boundary.trades.length, 0);
});

test('walk-forward splits remain chronological and cover all rows', () => {
    assert.deepEqual(chronologicalSplit(100), { train: [0, 59], validation: [60, 79], test: [80, 99] });
});

test('stop fills respect adverse opening gaps and portfolio drawdown uses daily marked equity', () => {
    const bars = [
        { date: '2025-01-01', open: 100, high: 101, low: 99, close: 100 },
        { date: '2025-01-02', open: 100, high: 101, low: 99, close: 100 },
        { date: '2025-01-03', open: 90, high: 92, low: 89, close: 91 },
        { date: '2025-01-04', open: 91, high: 93, low: 90, close: 92 }
    ];
    const trade = runRuleBacktest({ bars, signals: [true, false, false, false], holdingPeriod: 2, costPerSide: 0, stopAtr: 1, atr: [null, 5, 5, 5] }).trades[0];
    assert.equal(trade.exitReason, 'stop');
    assert.equal(trade.exit, 90);
    const symbols = [{ symbol: 'X', bars }];
    const curve = portfolioCurve([{ ...trade, symbol: 'X', costPerSide: 0 }], symbols, new Map([['X', [0, 3]]]));
    assert.ok(curve.maxDrawdown > 0.09);
    assert.ok(curve.equityReturn < 0);
});

test('short portfolio sleeves mark linear entry-notional P&L and charge exit-notional fee', () => {
    const bars = [
        { date: '2025-01-01', open: 100, high: 101, low: 99, close: 100 },
        { date: '2025-01-02', open: 100, high: 101, low: 99, close: 100 },
        { date: '2025-01-03', open: 100, high: 101, low: 89, close: 90 }
    ];
    const trade = runRuleBacktest({ bars, signals: [true, false, false], holdingPeriod: 1, costPerSide: 0.01, side: 'short' }).trades[0];
    const curve = portfolioCurve([{ ...trade, symbol: 'X' }], [{ symbol: 'X', bars }], new Map([['X', [0, 2]]]));
    assert.ok(Math.abs(curve.equityReturn - (0.1 - 0.01 - 0.009)) < 1e-12);
});

test('default labels include 5/10/20 bars and no label is created without its future window', () => {
    const bars = Array.from({ length: 22 }, (_, i) => ({ date: `2025-01-${String(i + 1).padStart(2, '0')}`, high: 100 + i, low: 99 + i, close: 99.5 + i }));
    const labels = labelForwardReturns(bars, [0, 2], undefined);
    assert.deepEqual(Object.keys(labels[0]).map(Number), [5, 10, 20]);
    assert.equal(labels[0][20].exitDate, bars[20].date);
    assert.equal(labels[2][20], null);
});

test('forward labels use adjusted closes and scale MFE/MAE by each bar adjustment factor', () => {
    const bars = [
        { date: '2025-01-01', high: 101, low: 99, close: 100, adjClose: 50 },
        { date: '2025-01-02', high: 110, low: 90, close: 100, adjClose: 50 },
        { date: '2025-01-03', high: 120, low: 100, close: 110, adjClose: 55 }
    ];
    const label = labelForwardReturns(bars, [0], [2])[0][2];
    assert.ok(Math.abs(label.forwardReturn - 0.1) < 1e-12);
    assert.ok(Math.abs(label.mfe - 0.2) < 1e-12);
    assert.ok(Math.abs(label.mae + 0.1) < 1e-12);
});

test('trade fills stay raw but measured P&L uses adjusted-price returns', () => {
    const bars = [
        { date: '2025-01-01', open: 100, high: 101, low: 99, close: 100, adjClose: 50 },
        { date: '2025-01-02', open: 100, high: 111, low: 99, close: 110, adjClose: 55 },
        { date: '2025-01-03', open: 110, high: 112, low: 109, close: 111, adjClose: 55.5 }
    ];
    const trade = runRuleBacktest({ bars, signals: [true, false, false], holdingPeriod: 1, costPerSide: 0 }).trades[0];
    assert.equal(trade.entry, 100);
    assert.equal(trade.exit, 111);
    assert.ok(Math.abs(trade.grossReturn - 0.11) < 1e-12);
});
