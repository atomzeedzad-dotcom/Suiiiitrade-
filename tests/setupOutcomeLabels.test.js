'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

function timestampAt(index) {
    return new Date(Date.UTC(2024, 0, 2, 14, 30) + index * 5 * 60 * 1000).toISOString();
}

function bar(index, { open = 100, high = 100.5, low = 99.5, close = 100 } = {}) {
    return { timestamp: timestampAt(index), sessionDate: '2024-01-02', open, high, low, close };
}

function event(bars, { side = 'long', plannedEntry = 100, stop = 98, target = 103 } = {}) {
    return {
        side, plannedEntry, stop, target, initialRisk: Math.abs(plannedEntry - stop),
        confirmationIndex: 0, confirmationTimestamp: new Date(Date.parse(bars[0].timestamp) + 300000).toISOString()
    };
}

function label(input) {
    let api;
    try { api = require('../services/ta/setupOutcomeLabels'); }
    catch (error) {
        if (error.code === 'MODULE_NOT_FOUND') assert.fail('setupOutcomeLabels module is not implemented yet');
        throw error;
    }
    assert.equal(typeof api.labelSetupOutcome, 'function');
    return api.labelSetupOutcome(input);
}

function eventBuilder() {
    let api;
    try { api = require('../scripts/ta-data/model-improvement/build-events'); }
    catch (error) {
        if (error.code === 'MODULE_NOT_FOUND') assert.fail('build-events script is not implemented yet');
        throw error;
    }
    return api;
}

test('enters at the next bar open and times out on the third future bar', () => {
    const bars = [bar(0), bar(1, { open: 100.2, high: 100.8, low: 99.8, close: 100.4 }), bar(2), bar(3, { high: 101.5, close: 101 })];
    const outcome = label({ bars, event: event(bars), horizonBars: 3, sessionLastIndex: 3 });

    assert.equal(outcome.status, 'executed');
    assert.equal(outcome.actualEntry, 100.2);
    assert.equal(outcome.entryAt, bars[1].timestamp);
    assert.equal(outcome.exitPrice, 101);
    assert.equal(outcome.outcomeReason, 'timeout');
    assert.equal(outcome.grossR, 0.4);
    assert.equal(outcome.targetBeforeStop, false);
    assert.equal(outcome.labelEndAt, new Date(Date.parse(bars[3].timestamp) + 300000).toISOString());
});

test('uses stop-first when one OHLC bar touches both stop and target', () => {
    const bars = [bar(0), bar(1), bar(2, { open: 100, high: 104, low: 97, close: 101 }), bar(3)];
    const outcome = label({ bars, event: event(bars), horizonBars: 3, sessionLastIndex: 3 });

    assert.equal(outcome.outcomeReason, 'stop_and_target_same_bar_stop_first');
    assert.equal(outcome.exitPrice, 98);
    assert.equal(outcome.targetBeforeStop, false);
});

test('records a target exit and evaluates target net-positive separately by cost scenario', () => {
    const bars = [bar(0), bar(1, { open: 102.9, high: 103.5, low: 102.8, close: 103.2 }), bar(2), bar(3)];
    const outcome = label({ bars, event: event(bars), horizonBars: 3, sessionLastIndex: 3 });

    assert.equal(outcome.outcomeReason, 'target_hit');
    assert.equal(outcome.exitPrice, 103);
    assert.equal(outcome.targetBeforeStop, true);
    assert.equal(outcome.targetNetPositiveByCost['0'], true);
    assert.equal(outcome.targetNetPositiveByCost['5'], true);
    assert.equal(outcome.targetNetPositiveByCost['10'], false);
});

test('cancels a next-bar entry that gaps through the stop or target', () => {
    for (const [side, open, stop, target, reason] of [
        ['long', 97, 98, 103, 'no_fill_entry_gap_through_stop'],
        ['long', 104, 98, 103, 'no_fill_entry_gap_through_target'],
        ['short', 104, 102, 97, 'no_fill_entry_gap_through_stop'],
        ['short', 96, 102, 97, 'no_fill_entry_gap_through_target']
    ]) {
        const bars = [bar(0), bar(1, { open, high: Math.max(open, 100.5), low: Math.min(open, 99.5), close: open }), bar(2), bar(3)];
        const outcome = label({ bars, event: event(bars, { side, plannedEntry: 100, stop, target }), horizonBars: 3, sessionLastIndex: 3 });

        assert.equal(outcome.status, 'no_fill');
        assert.equal(outcome.outcomeReason, reason);
        assert.equal(outcome.actualEntry, null);
        assert.equal(outcome.netRByCost['0'], 0);
        assert.equal(outcome.netRByCost['10'], 0);
        assert.equal(outcome.targetNetPositive, false);
    }
});

test('does not fill across a missing next interval or session boundary', () => {
    const gapBars = [bar(0), { ...bar(2), sessionDate: '2024-01-02' }, bar(3), bar(4)];
    const gap = label({ bars: gapBars, event: event(gapBars), horizonBars: 3, sessionLastIndex: 3 });
    assert.equal(gap.status, 'no_fill');
    assert.equal(gap.outcomeReason, 'no_fill_next_bar_gap');

    const boundaryBars = [bar(0), { ...bar(1), sessionDate: '2024-01-03' }];
    const boundary = label({ bars: boundaryBars, event: event(boundaryBars), horizonBars: 3, sessionLastIndex: 0 });
    assert.equal(boundary.status, 'no_fill');
    assert.equal(boundary.outcomeReason, 'no_fill_session_end_before_entry');
});

test('censors outcomes when a gap occurs after entry before any known exit', () => {
    const bars = [bar(0), bar(1), { ...bar(3), sessionDate: '2024-01-02' }, bar(4)];
    const outcome = label({ bars, event: event(bars), horizonBars: 3, sessionLastIndex: 3 });

    assert.equal(outcome.status, 'censored');
    assert.equal(outcome.outcomeReason, 'censored_data_gap');
    assert.equal(outcome.grossR, null);
    assert.equal(outcome.netRByCost['5'], null);
    assert.equal(outcome.targetBeforeStop, null);
});

test('closes at the verified session-final bar when the horizon extends past the close', () => {
    const bars = [bar(0), bar(1), bar(2, { close: 100.5 })];
    const outcome = label({ bars, event: event(bars), horizonBars: 6, sessionLastIndex: 2 });

    assert.equal(outcome.status, 'executed');
    assert.equal(outcome.outcomeReason, 'session_close');
    assert.equal(outcome.exitPrice, 100.5);
    assert.equal(outcome.exitBarIndex, 2);
    assert.equal(outcome.labelEndAt, new Date(Date.parse(bars[2].timestamp) + 300000).toISOString());
});

test('censors incomplete future history instead of manufacturing a timeout loss', () => {
    const bars = [bar(0), bar(1), bar(2)];
    const outcome = label({ bars, event: event(bars), horizonBars: 6, sessionLastIndex: null });

    assert.equal(outcome.status, 'censored');
    assert.equal(outcome.outcomeReason, 'censored_insufficient_future_bars');
    assert.equal(outcome.netRByCost['0'], null);
});

test('keeps a known stop outcome when the remaining horizon bars have not arrived', () => {
    const bars = [bar(0), bar(1), bar(2, { low: 97 })];
    const outcome = label({ bars, event: event(bars), horizonBars: 3, sessionLastIndex: null });

    assert.equal(outcome.status, 'executed');
    assert.equal(outcome.outcomeReason, 'stop_hit');
    assert.equal(outcome.exitBarIndex, 2);
    assert.equal(outcome.grossR, -1);
});

test('marks an observed gap as censored even when the requested horizon is incomplete', () => {
    const bars = [bar(0), bar(1), bar(3)];
    const outcome = label({ bars, event: event(bars), horizonBars: 3, sessionLastIndex: null });

    assert.equal(outcome.status, 'censored');
    assert.equal(outcome.outcomeReason, 'censored_data_gap');
    assert.equal(outcome.labelEndAt, new Date(Date.parse(bars[1].timestamp) + 300000).toISOString());
});

test('does not inspect bars after a known threshold exit', () => {
    const bars = [bar(0), bar(1), bar(2, { low: 97 }), { ...bar(3), high: NaN }];
    const outcome = label({ bars, event: event(bars), horizonBars: 6, sessionLastIndex: null });

    assert.equal(outcome.status, 'executed');
    assert.equal(outcome.outcomeReason, 'stop_hit');
    assert.equal(outcome.exitBarIndex, 2);
});

test('rejects unsupported horizons and inconsistent trade plans', () => {
    const bars = [bar(0), bar(1), bar(2), bar(3)];
    assert.throws(() => label({ bars, event: event(bars), horizonBars: 5, sessionLastIndex: 3 }), /horizon/i);
    assert.throws(() => label({ bars, event: event(bars, { stop: 102 }), horizonBars: 3, sessionLastIndex: 3 }), /stop/i);
});

test('local research permission gate requires private training scope and forbids app/export/weight retention', () => {
    const { validatePrivateLocalRights } = eventBuilder();
    const rights = {
        basis: 'User-reported Alpaca Support permission for local model training; support documents were not shared with or processed by AI.',
        use: 'Private exploratory training and validation on this computer only.',
        modelWeightsRetained: false, appForecastApproved: false, externalSharing: false
    };

    assert.deepEqual(validatePrivateLocalRights({ rights }), { eligible: true, reasons: [] });
    assert.deepEqual(validatePrivateLocalRights({ rights: { ...rights, externalSharing: true } }).reasons, ['external_sharing_not_permitted']);
    assert.deepEqual(validatePrivateLocalRights({ rights: { ...rights, modelWeightsRetained: true } }).reasons, ['model_weight_retention_not_permitted']);
    assert.deepEqual(validatePrivateLocalRights({ rights: { ...rights, appForecastApproved: true } }).reasons, ['app_output_not_permitted']);
    assert.deepEqual(validatePrivateLocalRights({ rights: { ...rights, basis: 'unspecified' } }).reasons, ['local_training_permission_unverified']);
});

test('rejects a setup plan with a nonpositive target instead of attempting to label it', () => {
    const { tradePlanRejection } = eventBuilder();

    assert.equal(tradePlanRejection({ side: 'short', plannedEntry: 100, stop: 200, target: -50, initialRisk: 100 }), 'nonpositive_target');
    assert.equal(tradePlanRejection({ side: 'long', plannedEntry: 100, stop: 98, target: 103, initialRisk: 2 }), null);
});

test('resumes only byte-identical symbol/session shards and rejects stale output', () => {
    const { collectExistingShards, writeOrVerifyShard } = eventBuilder();
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'portfolio-ta-resume-'));
    try {
        const staging = path.join(root, 'events.building');
        const relativePath = 'symbol=MSFT/session=2024-01-02.jsonl';
        const contents = '{"eventId":"frozen"}\n';
        fs.mkdirSync(staging);

        assert.equal(writeOrVerifyShard(staging, relativePath, contents), true);
        const existing = collectExistingShards(staging);
        assert.deepEqual([...existing], [relativePath]);
        assert.equal(writeOrVerifyShard(staging, relativePath, contents, { resume: true, existingShards: existing }), false);
        assert.equal(existing.size, 0);
        assert.throws(() => writeOrVerifyShard(staging, relativePath, `${contents}stale\n`, {
            resume: true, existingShards: collectExistingShards(staging)
        }), /differs from regenerated content/i);
        assert.throws(() => writeOrVerifyShard(staging, '../outside.jsonl', contents), /layout/i);
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test('recovers publication after a staged manifest was written before directory rename', () => {
    const { collectExistingShards, manifestsMatchForResume, publishOutputManifest } = eventBuilder();
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'portfolio-ta-manifest-recovery-'));
    const staging = path.join(root, 'events.building');
    const relativePath = 'symbol=MSFT/session=2024-01-02.jsonl';
    const expected = {
        schemaVersion: 'us-short-term-event-dataset-v1', createdAt: '2026-10-05T12:00:00.000Z',
        resumedShardCount: 1, counts: { eventRows: 1 }, eventShardCount: 1,
        eventShards: [{ path: relativePath, rows: 1, sha256: 'a'.repeat(64) }]
    };
    const previousBuild = { ...expected, createdAt: '2026-10-05T11:00:00.000Z', resumedShardCount: 0 };
    try {
        fs.mkdirSync(path.join(staging, 'symbol=MSFT'), { recursive: true });
        fs.writeFileSync(path.join(staging, 'symbol=MSFT', 'session=2024-01-02.jsonl'), '{"eventId":"frozen"}\n');
        fs.writeFileSync(path.join(staging, 'manifest.json'), `${JSON.stringify(previousBuild)}\n`);
        fs.writeFileSync(path.join(staging, 'manifest.json.tmp'), 'leftover partial temp file');

        assert.deepEqual([...collectExistingShards(staging)], [relativePath]);
        assert.equal(manifestsMatchForResume(previousBuild, expected), true);
        assert.equal(manifestsMatchForResume(previousBuild, {
            ...expected, eventShards: [{ ...expected.eventShards[0], sha256: 'b'.repeat(64) }]
        }), false);
        assert.deepEqual(publishOutputManifest(staging, expected), previousBuild);
        assert.equal(fs.existsSync(path.join(staging, 'manifest.json.tmp')), false);
        assert.deepEqual(JSON.parse(fs.readFileSync(path.join(staging, 'manifest.json'), 'utf8')), previousBuild);
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test('rebuilds an interrupted temporary manifest after resumed shards are verified', () => {
    const { collectExistingShards, publishOutputManifest } = eventBuilder();
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'portfolio-ta-manifest-temp-'));
    const staging = path.join(root, 'events.building');
    const expected = { schemaVersion: 'us-short-term-event-dataset-v1', counts: { eventRows: 0 }, eventShards: [] };
    try {
        fs.mkdirSync(staging);
        fs.writeFileSync(path.join(staging, 'manifest.json.tmp'), '{"incomplete":');
        assert.deepEqual([...collectExistingShards(staging)], []);
        assert.deepEqual(publishOutputManifest(staging, expected), expected);
        assert.equal(fs.existsSync(path.join(staging, 'manifest.json.tmp')), false);
        assert.deepEqual(JSON.parse(fs.readFileSync(path.join(staging, 'manifest.json'), 'utf8')), expected);
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test('rejects a symlinked resume staging root before reading or writing through it', (t) => {
    const { assertSafeProjectPath, assertSafeStagingDirectory } = eventBuilder();
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'portfolio-ta-staging-link-'));
    const project = path.join(root, 'project');
    const outside = path.join(root, 'outside');
    const staging = path.join(project, 'events.building');
    fs.mkdirSync(project);
    fs.mkdirSync(outside);
    try {
        try { fs.symlinkSync(outside, staging, 'junction'); }
        catch (error) {
            if (['EPERM', 'EACCES', 'ENOTSUP'].includes(error.code)) return t.skip('directory symlinks are unavailable on this host');
            throw error;
        }

        assert.throws(() => assertSafeStagingDirectory(project, staging), /symlink|link|inside/i);
        assert.deepEqual(fs.readdirSync(outside), []);

        const ancestorLink = path.join(project, 'data');
        const nestedStaging = path.join(ancestorLink, 'ta', 'model-improvement', 'events-v1.building');
        fs.symlinkSync(outside, ancestorLink, 'junction');
        assert.throws(() => assertSafeProjectPath(project, nestedStaging), /symlink|junction/i);
        assert.deepEqual(fs.readdirSync(outside), []);
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test('builds deterministic potential event rows with signal-time setup features and separate horizon labels', () => {
    const { buildEventRowsForSymbol } = eventBuilder();
    const bars = Array.from({ length: 40 }, (_, i) => ({
        timestamp: timestampAt(i), date: timestampAt(i), interval: '5m', sessionDate: '2024-01-02',
        open: 100, high: 101, low: 99, close: 100, volume: 1000
    }));
    bars[30] = { ...bars[30], open: 101, high: 101.6, low: 100.8, close: 101.3 };
    bars[31] = { ...bars[31], open: 101.2, high: 101.6, low: 101.05, close: 101.15 };
    const options = {
        symbol: 'MSFT', bars, sourceHash: 'a'.repeat(64),
        sessionByDate: new Map([['2024-01-02', { openMinute: 570, closeMinute: 960 }]]),
        sessionLastIndexByDate: new Map()
    };
    const first = buildEventRowsForSymbol(options).rows.filter((row) => row.setupId === 'breakout_retest' && row.signalBarIndex === 31);
    const second = buildEventRowsForSymbol(options).rows.filter((row) => row.setupId === 'breakout_retest' && row.signalBarIndex === 31);

    assert.deepEqual(first.map((row) => row.horizonMinutes), [15, 30]);
    assert.equal(new Set(first.map((row) => row.eventId)).size, 2);
    assert.deepEqual(first, second);
    assert.ok(first.every((row) => row.features.riskAtr > 0 && row.features.rewardRisk === 1.5));
    assert.ok(first.every((row) => row.featureCutoffAt === row.signalAt && row.sourceHash === options.sourceHash));
    assert.ok(first.every((row) => !Object.hasOwn(row.features, 'netRByCost') && !Object.hasOwn(row.features, 'actualEntry')));
});

test('keeps simultaneous retests of different frozen breakout levels as distinct events', () => {
    const { buildEventRowsForSymbol } = eventBuilder();
    const bars = Array.from({ length: 50 }, (_, i) => ({
        timestamp: timestampAt(i), date: timestampAt(i), interval: '5m', sessionDate: '2024-01-02',
        open: 100, high: 101, low: 99, close: 100, volume: 1000
    }));
    bars[30] = { ...bars[30], open: 101, high: 101.6, low: 100.8, close: 101.3 };
    bars[31] = { ...bars[31], open: 101.7, high: 102, low: 101.6, close: 101.9 };
    bars[32] = { ...bars[32], open: 101.8, high: 102.1, low: 101.4, close: 101.95 };
    const result = buildEventRowsForSymbol({
        symbol: 'MSFT', bars, sourceHash: 'b'.repeat(64),
        sessionByDate: new Map([['2024-01-02', { openMinute: 570, closeMinute: 960 }]])
    });
    const rows = result.rows.filter((row) => row.setupId === 'breakout_retest' && row.signalBarIndex === 32);

    assert.equal(rows.length, 4);
    assert.equal(new Set(rows.map((row) => row.anchorIndex)).size, 2);
    assert.equal(new Set(rows.map((row) => row.eventId)).size, 4);
    assert.deepEqual(rows.filter((row) => row.horizonMinutes === 15).map((row) => row.sameTimestampPriorityRank), [0, 1]);
    assert.deepEqual(rows.filter((row) => row.horizonMinutes === 15).map((row) => row.preferredAtTimestamp), [true, false]);
});
