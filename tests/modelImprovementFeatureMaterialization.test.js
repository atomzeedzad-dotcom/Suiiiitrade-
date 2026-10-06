'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
    assertF3FeatureParity,
    assertTechnicalFeatureParity,
    buildBreadthBySignalClose,
    buildEventAudit,
    collectExistingFeatureShards,
    deriveEventContinuity,
    FROZEN_CODE_PATHS,
    groupEventRowsBySignal,
    materializeFeatures,
    packF3FeatureRecord,
    prepareTechnicalFeatures,
    validateEventFeatureJoin
} = require('../scripts/ta-data/model-improvement/materialize-features');
const { technicalFeaturesAt: referenceTechnicalFeaturesAt } = require('../scripts/ta-data/model-improvement/audit-parity');

function event(eventId, horizonMinutes = 15, overrides = {}) {
    return {
        eventId, symbol: 'AAPL', sessionDate: '2024-01-02', signalAt: '2024-01-02T15:00:00.000Z',
        signalBarIndex: 100, setupId: 'breakout_retest', side: 'long', anchorIndex: 98,
        breakoutIndex: 99, horizonMinutes, ...overrides
    };
}

test('prepared technical indicators retain prior-session bars like the T24 reference', () => {
    const firstSession = Array.from({ length: 45 }, (_, index) => {
        const close = 100 + index * 0.1;
        return {
            timestamp: new Date(Date.UTC(2024, 0, 2, 14, 30) + index * 5 * 60_000).toISOString(),
            sessionDate: '2024-01-02', open: close, high: close + 0.5, low: close - 0.5,
            close, volume: 100 + index
        };
    });
    const nextSession = [{
        timestamp: '2024-01-03T14:30:00.000Z', sessionDate: '2024-01-03',
        open: 105, high: 105.5, low: 104.5, close: 105, volume: 200
    }];
    const bars = [...firstSession, ...nextSession];
    const prepared = prepareTechnicalFeatures('AAPL', bars);
    const slot = prepared.byIndex[bars.length - 1];
    const actual = slot.segment.series.features.ema20_slope20[slot.localIndex];
    const reference = referenceTechnicalFeaturesAt('AAPL', bars, bars.length - 1);
    assert.equal(Number.isFinite(actual), true);
    assert.equal(actual, reference.ema20_slope20);
});

test('groups the 15m and 30m outcome rows under one causal setup signal', () => {
    const groups = groupEventRowsBySignal([
        event('event-30', 30), event('event-15', 15)
    ]);
    assert.equal(groups.length, 1);
    assert.deepEqual(groups[0].eventIds, ['event-30', 'event-15']);
    assert.equal(groups[0].signalAt, '2024-01-02T15:00:00.000Z');
});

test('rejects signal groups missing either frozen 15-minute or 30-minute outcome row', () => {
    assert.throws(() => groupEventRowsBySignal([event('only-15m', 15)]), /must contain exactly 15m and 30m outcomes/);
    assert.throws(() => groupEventRowsBySignal([event('only-30m', 30)]), /must contain exactly 15m and 30m outcomes/);
});

test('bounded pilot requires an explicit symbol list instead of defaulting to the full universe', async () => {
    await assert.rejects(materializeFeatures({ root: __dirname, pilot: true, sessions: 1 }),
        /--pilot requires explicit --symbols/);
    await assert.rejects(materializeFeatures({ root: __dirname, pilot: true, symbols: ['AAPL'] }),
        /--pilot requires explicit --sessions/);
});

test('resume removes a regular stale manifest temp so atomic publication can be retried', () => {
    const stagePath = fs.mkdtempSync(path.join(os.tmpdir(), 'feature-stage-'));
    const staleManifest = path.join(stagePath, 'manifest.json.tmp');
    try {
        fs.writeFileSync(staleManifest, '{ partial');
        assert.deepEqual([...collectExistingFeatureShards(stagePath)], []);
        assert.equal(fs.existsSync(staleManifest), false);
    } finally {
        fs.rmSync(stagePath, { recursive: true, force: true });
    }
});

test('derives continuity to each event label end from exact same-session five-minute bars', () => {
    const bars = [0, 5, 10].map((minute) => ({
        timestamp: new Date(Date.parse('2024-01-02T14:55:00.000Z') + minute * 60_000).toISOString(),
        sessionDate: '2024-01-02'
    }));
    const eventRow = { eventId: 'event-15', status: 'executed', signalBarIndex: 0,
        signalAt: '2024-01-02T15:00:00.000Z', sessionDate: '2024-01-02',
        labelEndAt: '2024-01-02T15:05:00.000Z', exitBarIndex: 1 };
    assert.deepEqual(deriveEventContinuity(eventRow, bars), {
        eventId: 'event-15', labelEndAt: eventRow.labelEndAt, contiguousBars: true, reason: null
    });
    assert.equal(deriveEventContinuity({ ...eventRow, exitBarIndex: 2 }, bars).contiguousBars, false);
    assert.equal(deriveEventContinuity({ ...eventRow, exitBarIndex: undefined }, bars).contiguousBars, false);
    assert.equal(deriveEventContinuity({ ...eventRow, status: 'censored', exitBarIndex: undefined,
        labelEndAt: '2024-01-02T15:05:00.000Z' }, bars).contiguousBars, false);
    assert.equal(deriveEventContinuity({ ...eventRow, status: 'unknown' }, bars).contiguousBars, false);
});

test('derives no-fill continuity from entry-bar and session-end semantics without exposing outcome fields', () => {
    const signalBar = { timestamp: '2024-01-02T14:55:00.000Z', sessionDate: '2024-01-02' };
    const nextBar = { timestamp: '2024-01-02T15:00:00.000Z', sessionDate: '2024-01-02' };
    for (const outcomeReason of ['no_fill_entry_gap_through_stop', 'no_fill_entry_gap_through_target']) {
        const row = { eventId: `event-${outcomeReason}`, status: 'no_fill', outcomeReason, signalBarIndex: 0,
            signalAt: '2024-01-02T15:00:00.000Z', sessionDate: '2024-01-02',
            scheduledEntryAt: '2024-01-02T15:00:00.000Z', labelEndAt: '2024-01-02T15:00:00.000Z' };
        const continuity = deriveEventContinuity(row, [signalBar, nextBar]);
        assert.deepEqual(continuity, { eventId: row.eventId, labelEndAt: row.labelEndAt, contiguousBars: true, reason: null });
        assert.equal(deriveEventContinuity({ ...row, scheduledEntryAt: '2024-01-02T15:05:00.000Z' }, [signalBar, nextBar]).contiguousBars, false);
        assert.equal(deriveEventContinuity({ ...row, status: 'censored' }, [signalBar, nextBar]).contiguousBars, false);
    }

    const sessionEndRow = { eventId: 'session-end', status: 'no_fill', outcomeReason: 'no_fill_session_end_before_entry',
        signalBarIndex: 0, signalAt: '2024-01-02T15:00:00.000Z', sessionDate: '2024-01-02',
        scheduledEntryAt: null, labelEndAt: '2024-01-02T15:00:00.000Z' };
    assert.equal(deriveEventContinuity(sessionEndRow, [signalBar,
        { timestamp: '2024-01-03T14:30:00.000Z', sessionDate: '2024-01-03' }]).contiguousBars, true);
    assert.equal(deriveEventContinuity(sessionEndRow, [signalBar, nextBar]).contiguousBars, false);

    const nextBarGap = { ...sessionEndRow, outcomeReason: 'no_fill_next_bar_gap', labelEndAt: '2024-01-02T15:05:00.000Z' };
    assert.equal(deriveEventContinuity(nextBarGap, [signalBar, nextBar]).contiguousBars, false);
});

test('event audit sidecar retains only event identity, label time, and derived continuity', () => {
    const rows = [
        { eventId: 'censored', status: 'censored', outcomeReason: 'future_label_missing', signalBarIndex: 0,
            signalAt: '2024-01-02T15:00:00.000Z', sessionDate: '2024-01-02', labelEndAt: '2024-01-02T15:05:00.000Z' },
        { eventId: 'gap', status: 'no_fill', outcomeReason: 'no_fill_next_bar_gap', signalBarIndex: 0,
            signalAt: '2024-01-02T15:00:00.000Z', sessionDate: '2024-01-02', labelEndAt: '2024-01-02T15:05:00.000Z' }
    ];
    const bars = [
        { timestamp: '2024-01-02T14:55:00.000Z', sessionDate: '2024-01-02' },
        { timestamp: '2024-01-02T15:00:00.000Z', sessionDate: '2024-01-02' }
    ];
    const audit = buildEventAudit(rows, bars);
    assert.deepEqual(audit.map(Object.keys), [['eventId', 'labelEndAt', 'contiguousBars'], ['eventId', 'labelEndAt', 'contiguousBars']]);
    assert.deepEqual(audit.map((entry) => entry.contiguousBars), [false, false]);
});

test('does not merge different setups at the same signal timestamp', () => {
    const groups = groupEventRowsBySignal([
        event('event-15', 15), event('event-30', 30),
        event('other-15', 15, { setupId: 'level_rejection', anchorIndex: 90, breakoutIndex: null }),
        event('other-30', 30, { setupId: 'level_rejection', anchorIndex: 90, breakoutIndex: null })
    ]);
    assert.equal(groups.length, 2);
});

test('rejects inconsistent shared setup identity within a signal group', () => {
    assert.throws(() => groupEventRowsBySignal([
        event('event-15', 15), event('event-30', 30, { plannedEntry: 10 })
    ]), /inconsistent/);
});

test('keeps same-time T21 candidates separate when their anchor or breakout identity differs', () => {
    const groups = groupEventRowsBySignal([
        event('event-15', 15), event('event-30', 30),
        event('other-anchor-15', 15, { anchorIndex: 97 }), event('other-anchor-30', 30, { anchorIndex: 97 }),
        event('other-breakout-15', 15, { breakoutIndex: 96 }), event('other-breakout-30', 30, { breakoutIndex: 96 })
    ]);
    assert.equal(groups.length, 3);
});

test('freezes executable feature and T24 parity dependencies in the output provenance set', () => {
    for (const dependency of [
        'services/ta/structure.js', 'services/ta/catalog/detectors.js',
        'services/ta/catalog/period-pivots.js', 'services/ta/shortTermSetupFeatures.js',
        'services/ta/timeframes.js'
    ]) assert.ok(FROZEN_CODE_PATHS.includes(dependency), `${dependency} must be hashed`);
});

test('event-feature join requires every event exactly once and no unreferenced event ids', () => {
    const rows = [event('event-15', 15), event('event-30', 30)];
    const groups = groupEventRowsBySignal(rows);
    assert.deepEqual(validateEventFeatureJoin(rows, groups), { eventRows: 2, featureGroups: 1, joinedEventIds: 2 });
    assert.throws(() => validateEventFeatureJoin(rows, [{ ...groups[0], eventIds: ['event-15'] }]), /missing event/);
    assert.throws(() => validateEventFeatureJoin(rows, [{ ...groups[0], eventIds: ['event-15', 'event-15', 'event-30'] }]), /duplicate event/);
    assert.throws(() => validateEventFeatureJoin(rows, [...groups, { ...groups[0], signalAt: '2024-01-03T15:00:00.000Z', eventIds: ['orphan'] }]), /unknown event/);
});

test('packs F3 vectors in frozen schema order and preserves a separate availability mask', () => {
    const names = ['alpha', 'beta', 'gamma'];
    const packed = packF3FeatureRecord({
        featureNames: names,
        features: { alpha: 2, beta: null, gamma: 0 },
        availability: { alpha: true, beta: false, gamma: true },
        featurePacks: { F3: [2, null, 0] }
    }, names);
    assert.deepEqual(packed, { featureNames: names, values: [2, null, 0], availability: [true, false, true] });
    assert.throws(() => packF3FeatureRecord({
        featureNames: names, features: { alpha: 2, beta: null, gamma: 0 },
        availability: { alpha: true, beta: true, gamma: true }, featurePacks: { F3: [2, null, 0] }
    }, names), /availability/);
    assert.throws(() => packF3FeatureRecord({
        featureNames: names, features: { alpha: 2, beta: null, gamma: 0 },
        availability: { alpha: true, beta: false, gamma: true }, featurePacks: { F3: [2, null] }
    }, names), /length/);
});

test('parity gate compares technical raw values and masks within the frozen float tolerance', () => {
    const parity = assertTechnicalFeatureParity({ alpha: 1, beta: null }, { alpha: 1 + 5e-10, beta: null }, ['alpha', 'beta']);
    assert.equal(parity.featuresCompared, 2);
    assert.ok(Math.abs(parity.maxAbsoluteError - 5e-10) < 1e-15);
    assert.throws(() => assertTechnicalFeatureParity({ alpha: null }, { alpha: 0 }, ['alpha']), /availability mismatch/);
    assert.throws(() => assertTechnicalFeatureParity({ alpha: 1 }, { alpha: 1.01 }, ['alpha']), /value mismatch/);
});

test('parity gate compares prepared and direct F3 vectors plus availability', () => {
    const result = (alpha, available = true) => ({
        featureNames: ['alpha', 'beta'], featurePacks: { F3: [alpha, null] },
        features: { alpha, beta: null }, availability: { alpha: available, beta: false }
    });
    const parity = assertF3FeatureParity(result(1), result(1 + 5e-10), ['alpha', 'beta']);
    assert.equal(parity.featuresCompared, 2);
    assert.ok(Math.abs(parity.maxAbsoluteError - 5e-10) < 1e-15);
    assert.throws(() => assertF3FeatureParity(result(1), result(1.01), ['alpha', 'beta']), /F3 value mismatch/);
    assert.throws(() => assertF3FeatureParity(result(1), result(1, false), ['alpha', 'beta']), /availability/);
});

test('computes breadth only from one observation per symbol at the exact signal close', () => {
    const rows = Array.from({ length: 70 }, (_, index) => ({
        symbol: `S${String(index).padStart(2, '0')}`, signalTimestamp: '2024-01-02T15:00:00.000Z',
        roc3: index < 35 ? 0.01 : -0.01, close_ema20_atr: index % 2 ? 1 : -1
    }));
    const breadth = buildBreadthBySignalClose(rows, rows.map((row) => row.symbol));
    const value = breadth.get(Date.parse('2024-01-02T15:00:00.000Z'));
    assert.equal(value.available, true);
    assert.equal(value.n, 70);
    assert.equal(value.up, 0.5);
    assert.equal(value.down, 0.5);
    assert.equal(value.aboveEma20, 0.5);
    assert.equal(value.nScaled, 1);
});

test('marks sparse breadth unavailable and rejects duplicate or out-of-universe observations', () => {
    const universe = Array.from({ length: 70 }, (_, index) => `S${String(index).padStart(2, '0')}`);
    const rows = universe.slice(0, 34).map((symbol) => ({
        symbol, signalTimestamp: '2024-01-02T15:00:00.000Z', roc3: 0.01, close_ema20_atr: 1
    }));
    assert.equal(buildBreadthBySignalClose(rows, universe).get(Date.parse(rows[0].signalTimestamp)).available, false);
    assert.throws(() => buildBreadthBySignalClose([rows[0], rows[0]], universe), /duplicate/);
    assert.throws(() => buildBreadthBySignalClose([{ ...rows[0], symbol: 'OUTSIDE' }], universe), /universe/);
});
