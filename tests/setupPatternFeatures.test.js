'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { FEATURES: TECHNICAL_FEATURES } = require('../scripts/ta-data/train-short-term');
const { injectPattern, makeBackground } = require('../services/ta/catalog/synth');
const { buildSetupPatternFeatures, buildFeatureSchema, createPreparedSetupPatternFeatureBuilder } = require('../services/ta/setupPatternFeatures');
const indicators = require('../services/ta/indicators');

const CONTEXT_FEATURES = [
    'spyReturn15m', 'spyReturn60m', 'spyRealizedVol60m', 'spyPrior20dReturn', 'spyPrior20dRealizedVol',
    'symbolRelativeReturn15m', 'spyReturn15mAvailable', 'spyReturn60mAvailable', 'spyPriorDailyContextAvailable',
    'sampleBreadthUp15m', 'sampleBreadthDown15m', 'sampleBreadthMedian15m', 'sampleBreadthDispersion15m',
    'sampleBreadthAboveEma20', 'sampleBreadthNScaled', 'sampleBreadthAvailable',
    'gldReturn15m', 'gldReturn60m', 'gld15mAvailable', 'gld60mAvailable',
    'slvReturn15m', 'slvReturn60m', 'slv15mAvailable', 'slv60mAvailable',
    'usoReturn15m', 'usoReturn60m', 'uso15mAvailable', 'uso60mAvailable'
];

function timestamp(index, base = Date.UTC(2024, 0, 2, 14, 30)) {
    return new Date(base + index * 5 * 60_000).toISOString();
}

function bar(index, values = {}, base) {
    const close = values.close ?? 100;
    return {
        timestamp: timestamp(index, base), sessionDate: '2024-01-02', open: values.open ?? close,
        high: values.high ?? close + 0.5, low: values.low ?? close - 0.5, close,
        volume: values.volume ?? 100, isClosed: true
    };
}

function makeEvent(signalIndex, bars, overrides = {}) {
    const signalBar = bars[signalIndex];
    const setupWindowStartIndex = Math.max(0, signalIndex - 1), setupWindowEndIndex = signalIndex;
    const signalAtr = indicators.atr(bars, 14)[signalIndex];
    const windowBars = bars.slice(setupWindowStartIndex, setupWindowEndIndex + 1);
    const stop = Math.min(...windowBars.map((item) => item.low)) - 0.1 * signalAtr;
    const plannedEntry = signalBar.close, initialRisk = plannedEntry - stop;
    return {
        type: 'breakout_retest', side: 'long', anchorIndex: Math.max(0, signalIndex - 5),
        confirmationIndex: signalIndex, signalIndex,
        signalTimestamp: new Date(Date.parse(signalBar.timestamp) + 5 * 60_000).toISOString(),
        level: 99.5, invalidationLevel: 99.5, breakoutIndex: Math.max(0, signalIndex - 1),
        setupWindowStartIndex, setupWindowEndIndex,
        plannedEntry, stop, initialRisk,
        target: plannedEntry + 1.5 * initialRisk, ...overrides
    };
}

function baseFeatures(overrides = {}) {
    return Object.fromEntries(TECHNICAL_FEATURES.map((name) => [name, Object.hasOwn(overrides, name) ? overrides[name] : 0.1]));
}

function dailySameSlotBars() {
    const dates = [];
    for (let day = new Date('2024-01-02T00:00:00.000Z'); dates.length < 16; day.setUTCDate(day.getUTCDate() + 1)) {
        if (day.getUTCDay() === 0 || day.getUTCDay() === 6) continue;
        dates.push(day.toISOString().slice(0, 10));
    }
    return dates.map((date, index) => ({
        timestamp: new Date(`${date}T14:30:00.000Z`).toISOString(), sessionDate: date,
        open: 100, high: 100.5, low: 99.5, close: 100, volume: (index + 1) * 100, isClosed: true
    }));
}

test('feature schema freezes the existing 40 technical and 28 market-context names in order', () => {
    const schema = buildFeatureSchema();
    const persistedSchema = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data/ta/model-improvement/feature-schema-v1.json'), 'utf8'));
    assert.deepEqual(persistedSchema, schema);
    assert.equal(schema.version, 'short-term-setup-pattern-v1');
    assert.deepEqual(schema.packs.F0.featureNames.slice(0, 40), TECHNICAL_FEATURES);
    assert.deepEqual(schema.packs.F3.featureNames.slice(-30, -2), CONTEXT_FEATURES);
    const allNames = Object.values(schema.packs).flatMap((pack) => pack.featureNames);
    const uniqueNames = [...new Set(allNames)];
    assert.equal(Object.keys(schema.featureDefinitions).length, uniqueNames.length);
    for (const name of uniqueNames) {
        assert.ok(Object.hasOwn(schema.featureDefinitions, name), `${name} must have a frozen definition`);
        assert.equal(schema.featureDefinitions[name].availability, `availability.${name}`);
    }
    for (const name of ['sampleBreadthNScaled', 'sampleBreadthAvailable']) assert.ok(schema.packs.F3.featureNames.includes(name));
    assert.match(schema.limitations.sampleBreadth, /selected 70/i);
    assert.match(schema.limitations.flagPattern, /unavailable/i);
});

test('prepared feature builder matches the causal per-event builder while reusing symbol history', () => {
    const bars = dailySameSlotBars();
    bars[4].volume = 0;
    const signalIndex = bars.length - 1;
    const event = makeEvent(signalIndex, bars);
    const input = { event, technicalFeatures: baseFeatures(), roundTripCostBps: 5 };
    const expected = buildSetupPatternFeatures({ bars, ...input });
    const prepared = createPreparedSetupPatternFeatureBuilder(bars);
    const actual = prepared.build(input);

    assert.deepEqual(actual.featurePacks, expected.featurePacks);
    assert.deepEqual(actual.availability, expected.availability);
    assert.deepEqual(actual.patterns, expected.patterns);
    assert.deepEqual(actual.details, expected.details);

    const extended = [...bars, { ...bars.at(-1), timestamp: new Date(Date.parse(bars.at(-1).timestamp) + 5 * 60_000).toISOString(), volume: 900 }];
    const extendedBuilder = createPreparedSetupPatternFeatureBuilder(extended);
    const withFutureBars = extendedBuilder.build(input);
    assert.deepEqual(withFutureBars.featurePacks, expected.featurePacks);
    assert.deepEqual(withFutureBars.patterns, expected.patterns);
});

test('missing inputs stay null with an availability mask instead of becoming a negative pattern', () => {
    const bars = dailySameSlotBars();
    const signalIndex = bars.length - 1;
    const result = buildSetupPatternFeatures({ bars, event: makeEvent(signalIndex, bars),
        technicalFeatures: baseFeatures({ context15_close_ema20_atr: null }), marketContextFeatures: null });
    assert.equal(result.features.context15_close_ema20_atr, null);
    assert.equal(result.availability.context15_close_ema20_atr, false);
    assert.equal(result.features.flag_present, null);
    assert.equal(result.availability.flag_present, false);
    assert.equal(result.patterns.flags.reason, 'detector_not_implemented');
    assert.equal(result.features.setup_trend_pullback, 0);
    assert.equal(result.features.setup_breakout_retest, 1);
});

test('unavailable rectangle detector does not emit a numeric absence value', () => {
    const bars = dailySameSlotBars();
    const signalIndex = bars.length - 1;
    const result = buildSetupPatternFeatures({ bars, event: makeEvent(signalIndex, bars),
        technicalFeatures: baseFeatures() });
    assert.equal(result.availability.rectangle_present, false);
    assert.equal(result.features.rectangle_present, null);
    assert.equal(result.featurePacks.F3[buildFeatureSchema().packs.F3.featureNames.indexOf('rectangle_present')], null);
});

test('same-clock-slot relative volume uses only earlier sessions and exposes sample availability', () => {
    const bars = dailySameSlotBars();
    const signalIndex = bars.length - 1;
    const result = buildSetupPatternFeatures({ bars, event: makeEvent(signalIndex, bars), technicalFeatures: baseFeatures() });
    assert.equal(result.features.volume_vs_prior_same_slot, 2);
    assert.equal(result.availability.volume_vs_prior_same_slot, true);
    assert.equal(result.details.sameSlotVolumePriorSessionCount, 15);
    assert.equal(result.features.confirmation_age_bars, 0);
});

test('future bars cannot change feature values or lifecycle timestamps for a fixed signal prefix', () => {
    const bars = dailySameSlotBars();
    const signalIndex = bars.length - 1;
    const input = { bars, event: makeEvent(signalIndex, bars), technicalFeatures: baseFeatures(),
        marketContextFeatures: Object.fromEntries(CONTEXT_FEATURES.map((name) => [name, name.endsWith('Available') ? 1 : 0.25])) };
    const before = buildSetupPatternFeatures(input);
    const withFuture = [...bars, { ...bars.at(-1), timestamp: '2024-01-10T14:30:00.000Z', sessionDate: '2024-01-10', close: 10_000, high: 10_001, low: 9_999, volume: 99_999_999 }];
    const after = buildSetupPatternFeatures({ ...input, bars: withFuture });
    assert.deepEqual(after.features, before.features);
    assert.deepEqual(after.patterns, before.patterns);
    assert.deepEqual(after.featurePacks, before.featurePacks);
});

test('failed double-top lifecycle stays visible and all lifecycle times are known by the signal cutoff', () => {
    const values = Array.from({ length: 29 }, () => ({ open: 100, high: 100.5, low: 99.5, close: 100, volume: 100 }));
    values[10] = { open: 104, high: 105, low: 103, close: 104, volume: 200 };
    values[15] = { open: 96, high: 97, low: 95, close: 96, volume: 120 };
    values[20] = { open: 103.9, high: 104.9, low: 103, close: 104, volume: 180 };
    values[24] = { open: 95, high: 95.5, low: 93.5, close: 94, volume: 300 };
    values[26] = { open: 109, high: 111, low: 108, close: 110, volume: 700 };
    const bars = values.map((value, index) => bar(index, value));
    const signalIndex = bars.length - 1;
    const result = buildSetupPatternFeatures({ bars, event: makeEvent(signalIndex, bars), technicalFeatures: baseFeatures() });
    assert.ok(result.patterns.doubleTops.some((pattern) => pattern.status === 'invalidated'));
    assert.ok(result.features.double_top_failed_count >= 1);
    for (const pattern of [...result.patterns.doubleTops, ...result.patterns.doubleBottoms, ...result.patterns.rectangles, ...result.patterns.triangles]) {
        for (const key of ['formingAt', 'confirmedAt', 'brokenAt', 'retestAt', 'invalidatedAt']) {
            if (pattern[key] != null) assert.ok(Date.parse(pattern[key]) <= Date.parse(result.signalTimestamp), `${key} must not be in the future`);
        }
    }
});

test('triangle geometry remains an unconfirmed candidate until a confirmation rule exists', () => {
    const background = makeBackground({ seed: 39, length: 120, gapProbability: 0 });
    const injected = injectPattern(background, 'ascending_triangle', { start: 24, length: 56, scale: 1, timeWarp: 1 });
    const bars = injected.bars.map((row, index) => ({ ...row,
        timestamp: timestamp(index), sessionDate: '2024-01-02', isClosed: true }));
    const signalIndex = injected.truth.endIndex;
    const result = buildSetupPatternFeatures({ bars, event: makeEvent(signalIndex, bars), technicalFeatures: baseFeatures() });
    assert.ok(result.patterns.triangles.length > 0);
    assert.equal(result.patterns.triangles[0].status, 'forming_candidate');
    assert.equal(result.patterns.triangles[0].confirmedAt, null);
    assert.equal(result.features.compression_candidate_present, 1);
    assert.equal(result.features.compression_confirmed, null);
    assert.equal(result.availability.compression_confirmed, false);
    assert.ok(Date.parse(result.patterns.triangles[0].formingAt) <= Date.parse(result.signalTimestamp));
});

test('rejects event anchors or breakout indices that occur after the signal cutoff', () => {
    const bars = dailySameSlotBars();
    const signalIndex = bars.length - 1;
    const event = makeEvent(signalIndex, bars, { anchorIndex: signalIndex + 1 });
    assert.throws(() => buildSetupPatternFeatures({ bars, event, technicalFeatures: baseFeatures() }), /after the signal cutoff/);
});

test('rejects trade plans that do not follow signal close, setup-window stop, and fixed 1.5R target', () => {
    const bars = dailySameSlotBars();
    const signalIndex = bars.length - 1;
    const invalidPlans = [
        { ...makeEvent(signalIndex, bars), plannedEntry: 100.01 },
        { ...makeEvent(signalIndex, bars), stop: 98 },
        { ...makeEvent(signalIndex, bars), target: 101 }
    ];
    for (const event of invalidPlans) {
        event.initialRisk = Math.abs(event.plannedEntry - event.stop);
        event.target = event.target === 101 ? 101 : event.plannedEntry + 1.5 * event.initialRisk;
        assert.throws(() => buildSetupPatternFeatures({ bars, event, technicalFeatures: baseFeatures() }), /trade plan/);
    }
});

test('requires the setup-type-specific stop window to end on the signal bar', () => {
    const bars = dailySameSlotBars();
    const signalIndex = bars.length - 1;
    const event = makeEvent(signalIndex, bars);
    event.type = 'trend_pullback';
    event.anchorIndex = signalIndex - 2;
    event.breakoutIndex = undefined;
    event.setupWindowStartIndex = signalIndex - 3;
    event.setupWindowEndIndex = signalIndex - 1;
    const signalAtr = indicators.atr(bars, 14)[signalIndex];
    event.stop = Math.min(...bars.slice(event.setupWindowStartIndex, event.setupWindowEndIndex + 1).map((bar) => bar.low)) - 0.1 * signalAtr;
    event.initialRisk = event.plannedEntry - event.stop;
    event.target = event.plannedEntry + 1.5 * event.initialRisk;
    assert.throws(() => buildSetupPatternFeatures({ bars, event, technicalFeatures: baseFeatures() }), /setup window/);
});

test('context availability fields are binary and unavailable groups cannot carry numeric values', () => {
    const bars = dailySameSlotBars();
    const signalIndex = bars.length - 1;
    const context = Object.fromEntries(CONTEXT_FEATURES.map((name) => [name, name.endsWith('Available') ? 1 : 0.25]));
    context.spyReturn15mAvailable = 0.5;
    assert.throws(() => buildSetupPatternFeatures({ bars, event: makeEvent(signalIndex, bars), technicalFeatures: baseFeatures(), marketContextFeatures: context }), /availability flag/);
    context.spyReturn15mAvailable = 0;
    assert.throws(() => buildSetupPatternFeatures({ bars, event: makeEvent(signalIndex, bars), technicalFeatures: baseFeatures(), marketContextFeatures: context }), /unavailable context/);
});

test('zero-filled research placeholders become null features with closed availability masks', () => {
    const bars = dailySameSlotBars();
    const signalIndex = bars.length - 1;
    const context = Object.fromEntries(CONTEXT_FEATURES.map((name) => [name, name.endsWith('Available') ? 0 : 0]));
    context.sampleBreadthNScaled = 0.25;
    const result = buildSetupPatternFeatures({ bars, event: makeEvent(signalIndex, bars), technicalFeatures: baseFeatures(), marketContextFeatures: context });
    assert.equal(result.features.spyReturn15m, null);
    assert.equal(result.availability.spyReturn15m, false);
    assert.equal(result.features.gldReturn60m, null);
    assert.equal(result.availability.gldReturn60m, false);
    assert.equal(result.features.sampleBreadthMedian15m, null);
    assert.equal(result.availability.sampleBreadthMedian15m, false);
    assert.equal(result.features.sampleBreadthNScaled, 0.25);
    assert.equal(result.availability.sampleBreadthNScaled, true);
});

test('pack values follow the frozen schema order and cost interaction is only present for declared cost scenarios', () => {
    const bars = dailySameSlotBars();
    const signalIndex = bars.length - 1;
    const context = Object.fromEntries(CONTEXT_FEATURES.map((name) => [name, name.endsWith('Available') ? 1 : 0.2]));
    const result = buildSetupPatternFeatures({ bars, event: makeEvent(signalIndex, bars), technicalFeatures: baseFeatures(), marketContextFeatures: context, roundTripCostBps: 5 });
    const schema = buildFeatureSchema();
    for (const [pack, definition] of Object.entries(schema.packs)) {
        assert.equal(result.featurePacks[pack].length, definition.featureNames.length);
        assert.deepEqual(result.featurePacks[pack], definition.featureNames.map((name) => result.features[name]));
    }
    assert.ok(Number.isFinite(result.features.cost_risk_x_atr_regime));
    assert.equal(result.availability.spyReturn15m, true);
    assert.equal(result.limitations.sampleBreadth, 'selected_70_us_equities_only');
});
