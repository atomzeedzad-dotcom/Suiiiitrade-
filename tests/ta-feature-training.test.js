'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { FEATURE_MANIFEST, buildFeatureSeries, rankNormalizeCrossSection, pruneCorrelatedFeatures } = require('../services/ta/features');
const { buildTrainingLabels } = require('../services/ta/trainingLabels');

function makeBars(length = 420, offset = 0) {
    return Array.from({ length }, (_, i) => {
        const close = 100 + offset + i * 0.08 + Math.sin(i / 5) * 3;
        return { date: new Date(Date.UTC(2010, 0, 1 + i)).toISOString().slice(0, 10), open: close - 0.2, high: close + 1, low: close - 1, close, adjClose: close, volume: i % 41 === 0 ? 0 : 100000 + i * 23 };
    });
}

test('feature manifest covers required feature families and records lookbacks and NaN policies', () => {
    const families = new Set(FEATURE_MANIFEST.map((row) => row.family));
    for (const family of ['trend', 'momentum', 'volatility', 'volume', 'structure', 'relative_strength', 'regime']) assert.ok(families.has(family), family);
    for (const row of FEATURE_MANIFEST) {
        assert.ok(row.name && row.definition && row.lookback != null && row.nanPolicy, row.name);
    }
});

test('feature values through bar t are unchanged when only bars after t change', () => {
    const original = makeBars(), changed = structuredClone(original);
    const t = 300;
    for (let i = t + 1; i < changed.length; i++) {
        changed[i].open *= 1.7; changed[i].high *= 1.7; changed[i].low *= 1.7; changed[i].close *= 1.7; changed[i].adjClose *= 1.7;
        changed[i].volume *= 2;
    }
    const a = buildFeatureSeries({ symbol: 'AAA', market: 'US', bars: original, benchmarkBars: original, spyBars: original });
    const b = buildFeatureSeries({ symbol: 'AAA', market: 'US', bars: changed, benchmarkBars: changed, spyBars: changed });
    for (const name of Object.keys(a.features)) assert.equal(a.features[name][t], b.features[name][t], `${name} used future data`);
    assert.notEqual(a.features.close_ema50_atr.at(-1), b.features.close_ema50_atr.at(-1));
});

test('relative strength is explicitly unavailable when no same-market proxy is supplied', () => {
    const result = buildFeatureSeries({ symbol: 'AAA.BK', market: 'SET', bars: makeBars(300) });
    assert.ok(Number.isNaN(result.features.rs63.at(-1)));
    assert.equal(result.statuses.relative_strength, 'benchmark_unavailable');
});

test('daily cross-sectional ranks preserve order, clip extremes, and are deterministic', () => {
    const rows = [{ x: -100 }, { x: 0 }, { x: 1 }, { x: 2 }, { x: 500 }];
    const ranks = rankNormalizeCrossSection(rows, ['x']);
    assert.ok(ranks.every((row) => Number.isFinite(row.x) && row.x >= -1 && row.x <= 1));
    for (let i = 1; i < ranks.length; i++) assert.ok(ranks[i].x >= ranks[i - 1].x);
    assert.deepEqual(ranks, rankNormalizeCrossSection(rows, ['x']));
});

test('correlation pruning drops one member of a highly redundant pair and reports the evidence', () => {
    const rows = Array.from({ length: 100 }, (_, i) => ({ a: i, b: i * 2, c: 100 - i }));
    const result = pruneCorrelatedFeatures(rows, ['a', 'b', 'c'], { threshold: 0.9 });
    assert.ok(result.dropped.length >= 1);
    assert.ok(result.dropped.every((row) => Math.abs(row.correlation) > 0.9 && row.reason));
});

test('training labels use only future bars, carry label end dates, and expose required horizons', () => {
    const bars = makeBars(40), labels = buildTrainingLabels(bars);
    const originIndex = 15;
    for (const horizon of [5, 10, 20]) {
        const label = labels[`forward_${horizon}`];
        assert.equal(label.endIndex[originIndex], originIndex + horizon);
        assert.equal(label.endDate[originIndex], bars[originIndex + horizon].date);
        assert.ok(Number.isFinite(label.forwardReturn[originIndex]));
        assert.ok(Number.isFinite(label.atrReturn[originIndex]));
        assert.equal(label.valid.at(-1), 0);
    }
    assert.ok(labels['barrier_2_1'].outcome.some((value) => value !== 0));
    assert.equal(labels['barrier_2_1'].endIndex.at(-1), -1);
});

test('a label end cannot cross the final-test boundary and labels change only when future bars change', () => {
    const bars = makeBars(80), origin = 20, cutoff = bars[45].date;
    const baseline = buildTrainingLabels(bars, { endDateExclusive: cutoff });
    assert.equal(baseline.forward_20.valid[origin], 1);
    assert.equal(baseline.forward_20.endIndex[origin], 40);
    assert.equal(baseline.forward_20.valid[30], 0);
    const changed = structuredClone(bars);
    changed[40].close *= 1.3; changed[40].adjClose *= 1.3; changed[40].high *= 1.3;
    const revised = buildTrainingLabels(changed, { endDateExclusive: cutoff });
    assert.notEqual(revised.forward_20.forwardReturn[origin], baseline.forward_20.forwardReturn[origin]);
});

test('same-day triple-barrier target and stop ambiguity is classified stop-first', () => {
    const bars = makeBars(60);
    const origin = 20;
    const adjusted = bars[origin].close;
    bars[origin + 1].low = adjusted * 0.8;
    bars[origin + 1].high = adjusted * 1.2;
    const labels = buildTrainingLabels(bars);
    assert.equal(labels.barrier_2_1.exitReason[origin], 'stop');
    assert.equal(labels.barrier_2_1.outcome[origin], -1);
});
