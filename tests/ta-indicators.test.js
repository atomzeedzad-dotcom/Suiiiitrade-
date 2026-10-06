'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const swing = require('../services/swingTrade');
const ta = require('../services/ta/indicators');
const { verifyReferences } = require('../scripts/ta-data/reference-check');

const bars = [
    { date: '2025-01-01', open: 9, high: 10, low: 8, close: 9, volume: 10 },
    { date: '2025-01-02', open: 10, high: 12, low: 9, close: 11, volume: 20 },
    { date: '2025-01-03', open: 10, high: 11, low: 7, close: 9, volume: 30 }
];

test('EMA, RSI, ATR, and MACD reuse the existing swing engine exactly', () => {
    const closes = Array.from({ length: 60 }, (_, i) => 20 + Math.sin(i / 3) * 2 + i * 0.1);
    const ohlc = closes.map((close, i) => ({ high: close + 1 + i % 3, low: close - 1, close }));
    assert.deepEqual(ta.ema(closes, 20), swing.ema(closes, 20));
    assert.deepEqual(ta.rsi(closes, 14), swing.rsi(closes, 14));
    assert.deepEqual(ta.atr(ohlc, 14), swing.atr(ohlc, 14));
    assert.deepEqual(ta.macd(closes), swing.macd(closes));
});

test('SMA, stochastic, CCI, and Williams %R match hand-computed values', () => {
    assert.deepEqual(ta.sma([1, 2, 3, 4], 2), [null, 1.5, 2.5, 3.5]);
    assert.deepEqual(ta.stochastic(bars, { period: 3, smoothK: 1, smoothD: 1 }).k, [null, null, 40]);
    const cciBars = [10, 11, 12].map((price) => ({ high: price, low: price, close: price }));
    assert.ok(Math.abs(ta.cci(cciBars, 3).at(-1) - 100) < 1e-10);
    assert.equal(ta.williamsR(bars, 3).at(-1), -60);
});

test('OBV, MFI, and CMF preserve volume direction and use explicit warm-up nulls', () => {
    assert.deepEqual(ta.obv(bars), [0, 20, -10]);
    assert.ok(Math.abs(ta.mfi(bars, 2).at(-1) - 44.13793103448276) < 1e-10);
    assert.equal(ta.cmf(bars, 1).at(-1), (2 * 9 - 7 - 11) / (11 - 7));
});

test('DMI, bands, channels, and volatility return aligned arrays without look-ahead', () => {
    const longBars = Array.from({ length: 80 }, (_, i) => ({ date: `2025-01-${String(i + 1).padStart(2, '0')}`, open: i + 10, high: i + 12, low: i + 9, close: i + 11, volume: 100 + i }));
    const closes = longBars.map((bar) => bar.close);
    for (const series of [ta.dmi(longBars, 14).adx, ta.bollingerBands(closes, 20, 2).middle, ta.donchian(longBars, 20).upper, ta.realizedVolatility(closes, 20)]) assert.equal(series.length, longBars.length);
    assert.equal(ta.dmi(longBars, 14).adx[0], null);
    const channel = ta.donchian(longBars, 3);
    assert.equal(channel.upper[3], Math.max(...longBars.slice(1, 4).map((bar) => bar.high)));
});

test('indicator functions do not mutate their inputs and handle zero-volume windows explicitly', () => {
    const input = bars.map((bar) => ({ ...bar }));
    const before = structuredClone(input);
    ta.stochastic(input);
    ta.cci(input);
    ta.mfi(input);
    ta.cmf(input);
    assert.deepEqual(input, before);
    assert.equal(ta.cmf(input.map((bar) => ({ ...bar, volume: 0 })), 2).at(-1), null);
});

test('flat RSI windows return neutral 50, not an artificial overbought reading', () => {
    assert.equal(ta.rsi(new Array(20).fill(10), 14).at(-1), 50);
});

test('EMA, RSI, ATR, and MACD agree with independent reference implementations', () => {
    const result = verifyReferences();
    assert.ok(Object.values(result.maximumAbsoluteDeviation).every((deviation) => deviation <= 1e-10), JSON.stringify(result));
});

test('remaining overlays, trend measures, transformations, and price-volume formulas match fixtures', () => {
    const bb = ta.bollingerBands([1, 2, 3], 3, 2);
    assert.equal(bb.middle[2], 2);
    assert.ok(Math.abs(bb.upper[2] - (2 + 2 * Math.sqrt(2 / 3))) < 1e-12);
    assert.equal(ta.percentB([3], { upper: [4], lower: [2], middle: [3] })[0], 0.5);
    assert.equal(ta.bandWidthPercent({ upper: [4], lower: [2], middle: [3] })[0], 200 / 3);
    assert.equal(ta.percentile([1, 2, 3, 4, 5], 5, 0.4)[4], 2);

    const trending = [
        { date: '2025-01-01', open: 9, high: 10, low: 8, close: 9, volume: 10 },
        { date: '2025-01-02', open: 10, high: 12, low: 9, close: 11, volume: 20 },
        { date: '2025-01-03', open: 11, high: 13, low: 10, close: 12, volume: 30 }
    ];
    assert.equal(ta.dmi(trending, 2).plusDi[2], 50);
    assert.equal(ta.dmi(trending, 2).minusDi[2], 0);
    assert.equal(ta.donchian(trending, 2).upper[2], 13);
    assert.equal(ta.parabolicSar(trending)[2], 8);
    const kc = ta.keltner(trending, { emaPeriod: 1, atrPeriod: 1, multiplier: 2 });
    assert.equal(kc.middle[2], 12);
    assert.equal(kc.upper[2], 18);
    const st = ta.supertrend(trending, 1, 2);
    assert.equal(st.direction[1], 1);
    assert.equal(st.line[1], 4.5);
    const pivots = ta.classicPivots(trending);
    assert.equal(pivots.pivot[1], 9);
    assert.equal(pivots.resistance1[1], 10);
    assert.equal(pivots.support1[1], 8);
    assert.equal(ta.volumeRatio(trending, 2)[2], 1.2);
    assert.deepEqual(ta.obv(trending), [0, 20, 50]);
    assert.ok(Math.abs(ta.cmf(trending, 1)[1] - 1 / 3) < 1e-12);

    const cloudBars = [...trending, { date: '2025-01-04', open: 12, high: 14, low: 11, close: 13, volume: 40 }];
    const cloud = ta.ichimoku(cloudBars, { conversion: 1, base: 2, spanBPeriod: 3 });
    assert.equal(cloud.tenkan[2], 11.5);
    assert.equal(cloud.kijun[2], 11);
    assert.equal(cloud.cloudAAtCurrent[2], null);
    assert.equal(cloud.cloudAAtCurrent[3], (cloud.tenkan[1] + cloud.kijun[1]) / 2);
    assert.equal(cloud.chikouReferenceClose[2], trending[0].close);
    const ha = ta.heikinAshi(trending.slice(0, 2));
    assert.equal(ha[0].close, 9);
    assert.equal(ha[1].open, 9);
    assert.equal(ha[1].close, 10.5);
    const rv = ta.realizedVolatility([100, 110, 100], 2)[2];
    const expectedRv = Math.sqrt((((Math.log(1.1) + Math.log(100 / 110)) / 2) ** 2 + ((Math.log(1.1) - Math.log(100 / 110)) / 2) ** 2) * 252);
    assert.ok(Math.abs(rv - expectedRv) < 1e-12);
    assert.deepEqual(ta.relativeStrength(trending, trending).map((row) => row.value), [100, 100, 100]);
});
