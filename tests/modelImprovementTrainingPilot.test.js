'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const {
    fitFeaturePreprocessor
} = require('../scripts/ta-data/model-improvement/learners');
const {
    assessEventForBlockWithAudit,
    auditEventLevelSplits,
    buildOosPredictionRecord,
    canonicalEventFeatureShardPairs,
    chooseInnerFeaturePack,
    collectRoleData,
    collectCandidateRefitMatrix,
    assertMemoryHeadroom,
    countRoleRows,
    createV2Run,
    createPrivateOosJsonlGzip,
    dateRangeForTimestamps,
    estimateCandidatePeakBytes,
    fitTypedArrayPreprocessor,
    logisticModelAtSteps,
    main,
    readJsonLines,
    runFoldCandidates,
    finalizeV2Run,
    createRollingWindowCountPlans,
    accumulateRollingWindowCounts,
    getRollingHistoryWindows,
    getFrozenFeatureNames,
    validateExactEventFeatureJoin,
    validateFeatureGroup,
    validateFrozenProtocol,
    validateResumeCheckpoint,
    validateTrainingRights,
    shardOverlapsDateRange,
    writeWriteOnceJson,
    validatePrivateArtifactSchema,
    validateOosPredictionRecord,
    verifyCandidateCheckpoint
} = require('../scripts/ta-data/model-improvement/train-pilot');

function event(eventId, overrides = {}) {
    return {
        eventId, symbol: 'AAPL', sessionDate: '2024-01-02', signalAt: '2024-01-02T14:35:00.000Z',
        featureCutoffAt: '2024-01-02T14:35:00.000Z', exitAt: '2024-01-02T14:45:00.000Z', labelEndAt: '2024-01-02T14:45:00.000Z',
        horizonMinutes: 15, setupId: 'breakout_retest', side: 'long', status: 'executed', executed: true,
        netRByCost: { '0': 0.6, '5': 0.5, '10': 0.4 },
        targetNetPositiveByCost: { '0': true, '5': true, '10': true }, targetNetPositive: true,
        ...overrides
    };
}

function candidateLedger(candidate, foldId, featurePack, artifacts, brier) {
    const selection = candidate.model === 'logistic' ? { selectedSteps: 1, tuneLogLoss: 0.5 }
        : { selectedRounds: 1, tuneLogLoss: 0.5 };
    const rows = 20, positives = 10, negatives = 10;
    return { foldId, candidateId: candidate.id, status: 'complete', model: candidate.model, featurePack,
        horizonMinutes: candidate.horizonMinutes, history: candidate.history,
        fitRows: rows, tuneRows: rows, fitPositives: positives, fitNegatives: negatives,
        tunePositives: positives, tuneNegatives: negatives, selection,
        tuneMetrics: { rows, brier, logLoss: 0.5 },
        memory: { peakArrayBytes: 100, reserveBytes: 100, requiredBytes: 200, availableBytesAtFitStart: 300 },
        predictions: { expectedRows: { tune: 0, calibration: 0, policy: 0, 'outer-validation': 0 },
            observedRows: { tune: 0, calibration: 0, policy: 0, 'outer-validation': 0 }, artifacts } };
}

function validPreflightAudit(runId, inputHashes) {
    const roles = ['fit', 'tune', 'calibration', 'policy', 'outer-validation'];
    const folds = Array.from({ length: 6 }, (_, foldIndex) => ({
        id: `fold-${foldIndex + 1}`, roleAssignmentCount: 100,
        roles: roles.map((role) => ({ id: `fold-${foldIndex + 1}-${role}`, role,
            startTimestamp: '2020-01-01T00:00:00.000Z', endTimestampExclusive: '2020-02-01T00:00:00.000Z',
            sourceSignals: 20, eligibleRows: 20, positiveTargets: 10, negativeTargets: 10,
            executedRows: 20, noFillRows: 0, excludedRows: 0, exclusions: {},
            byHorizon: { '15': { eligibleRows: 10, positiveTargets: 5, negativeTargets: 5 },
                '30': { eligibleRows: 10, positiveTargets: 5, negativeTargets: 5 } } }))
    }));
    const reserveBytes = 2 * 1024 ** 3, estimatedPeakBytes = 100, availableBytes = reserveBytes + 200;
    const byFold = Array.from({ length: 6 }, (_, foldIndex) => ({ foldId: `fold-${foldIndex + 1}`,
        candidates: Array.from({ length: 12 }, (_, candidateIndex) => ({
            candidateId: `C${String(candidateIndex + 1).padStart(2, '0')}`, available: true, reasonCode: null,
            estimatedPeakBytes, reserveBytes, estimatedPeakPlusReserveBytes: estimatedPeakBytes + reserveBytes,
            requiredBytes: estimatedPeakBytes + reserveBytes, availableBytes
        })) }));
    return { schemaVersion: 'private-short-term-model-preflight-audit-v1', runId, inputHashes,
        eventFeatureJoin: { exactOneToOne: true, fullDataset: true, eventRows: 100, featureGroups: 50,
            joinedEventIds: 100, eventIdSequenceSha256: 'f'.repeat(64), featureIdSequenceSha256: 'f'.repeat(64) },
        splitAudit: { status: 'pass', foldCount: 6, folds },
        memoryPreflight: { ready: true, allCandidatesAvailable: true, availableBytes, reserveBytes, byFold, blocked: [],
            worstRequiredBytes: estimatedPeakBytes + reserveBytes,
            worstEstimatedPeakPlusReserveBytes: estimatedPeakBytes + reserveBytes },
        rights: { externalSharing: false, modelWeightsRetained: false, appForecastApproved: false } };
}

function featureGroup(overrides = {}) {
    return {
        schemaVersion: 'us-short-term-f3-signal-feature-v1', featureVersion: 'short-term-setup-pattern-v1',
        symbol: 'AAPL', sessionDate: '2024-01-02', signalAt: '2024-01-02T14:35:00.000Z',
        signalBarIndex: 1, setupId: 'breakout_retest', side: 'long', anchorIndex: 0, breakoutIndex: 0,
        eventIds: ['e1', 'e2'], eventOrdinals: [0, 1],
        eventAudit: [
            { eventId: 'e1', labelEndAt: '2024-01-02T14:45:00.000Z', contiguousBars: true },
            { eventId: 'e2', labelEndAt: '2024-01-02T15:00:00.000Z', contiguousBars: true }
        ],
        featureValues: [1, null, 3], availability: [true, false, true],
        ...overrides
    };
}

test('exact shard join preserves every source event ID, ordinal, and setup identity', () => {
    const source = [
        event('e1', { signalBarIndex: 1, anchorIndex: 0, breakoutIndex: 0 }),
        event('e2', { horizonMinutes: 30, labelEndAt: '2024-01-02T15:00:00.000Z', signalBarIndex: 1, anchorIndex: 0, breakoutIndex: 0 })
    ];
    assert.deepEqual(validateExactEventFeatureJoin(source, [featureGroup()], { featureNames: ['a', 'b', 'c'] }), {
        eventRows: 2, featureGroups: 1, joinedEventIds: 2
    });
    assert.throws(() => validateExactEventFeatureJoin(source, [featureGroup({ eventIds: ['e1'] })], {
        featureNames: ['a', 'b', 'c']
    }), /missing|ordinal/);
    assert.throws(() => validateExactEventFeatureJoin(source, [featureGroup({ eventIds: ['e2', 'e1'] })], {
        featureNames: ['a', 'b', 'c']
    }), /eventId|identity/);
    assert.throws(() => validateExactEventFeatureJoin(source, [featureGroup({ eventIds: ['e1', 'e1'] })], {
        featureNames: ['a', 'b', 'c']
    }), /duplicate/);
});

test('full audit orders manifest shards by codepoint path so its sequence hash matches feature materialization order', () => {
    const eventShards = [
        { path: 'symbol=BAC/session=2024-01-02.jsonl', rows: 1, sha256: 'a'.repeat(64) },
        { path: 'symbol=BA/session=2024-01-02.jsonl', rows: 1, sha256: 'b'.repeat(64) }
    ];
    const featureShards = eventShards.map((eventShard) => ({
        eventShardPath: eventShard.path, eventShardSha256: eventShard.sha256, eventRows: 1,
        path: eventShard.path.replace(/\.jsonl$/, '.jsonl.gz'), rows: 1, sha256: 'c'.repeat(64)
    }));
    const pairs = canonicalEventFeatureShardPairs({ eventShards }, { eventShards: featureShards });
    assert.deepEqual(pairs.map((pair) => pair.eventShard.path), [
        'symbol=BA/session=2024-01-02.jsonl',
        'symbol=BAC/session=2024-01-02.jsonl'
    ]);
    assert.deepEqual(pairs.map((pair) => pair.featureShard.eventShardPath), pairs.map((pair) => pair.eventShard.path));
});

test('feature vectors keep nullable values separate from availability and reject schema drift', () => {
    assert.equal(validateFeatureGroup(featureGroup(), ['a', 'b', 'c']), true);
    assert.throws(() => validateFeatureGroup(featureGroup({ availability: [true, true, true] }), ['a', 'b', 'c']), /availability/);
    assert.throws(() => validateFeatureGroup(featureGroup({ featureValues: [1, null] }), ['a', 'b', 'c']), /width/);
});

test('label preparation validates net-R targets and excludes censored and next-bar-gap labels', () => {
    const positives = event('positive');
    const noFill = event('no-fill', { status: 'no_fill', executed: false, netRByCost: { '5': 0 },
        targetNetPositiveByCost: { '5': false }, targetNetPositive: false });
    const { prepareTargetLabel } = require('../scripts/ta-data/model-improvement/train-pilot');
    assert.deepEqual(prepareTargetLabel(positives), { eligible: true, target: 1, netR: 0.5 });
    assert.deepEqual(prepareTargetLabel(noFill), { eligible: true, target: 0, netR: 0 });
    assert.equal(prepareTargetLabel(event('censored', { status: 'censored' })).eligible, false);
    assert.equal(prepareTargetLabel(event('gap', { status: 'no_fill', outcomeReason: 'no_fill_next_bar_gap' })).eligible, false);
    assert.throws(() => prepareTargetLabel(event('mismatch', { targetNetPositive: false })), /agree/);
});

test('event role assignment applies strict label-end purge and frozen continuity', () => {
    const block = { id: 'fold-1-fit', startTimestamp: '2024-01-02T14:30:00.000Z', endTimestampExclusive: '2024-01-02T14:45:00.000Z' };
    assert.equal(assessEventForBlockWithAudit(event('ok'), { contiguousBars: true }, block).eligible, false);
    const before = event('before', { labelEndAt: '2024-01-02T14:44:59.999Z' });
    assert.equal(assessEventForBlockWithAudit(before, { contiguousBars: true }, block).eligible, true);
    assert.equal(assessEventForBlockWithAudit(before, { contiguousBars: false }, block).reasonCode, 'incomplete_or_gapped_bars');
});

test('event-level split audit counts eligible rows after strict purge across all five chronological roles', () => {
    const row = event('split-row', { labelEndAt: '2024-01-02T14:45:00.000Z' });
    const group = featureGroup({ eventIds: ['split-row'], eventOrdinals: [0], eventAudit: [
        { eventId: 'split-row', labelEndAt: row.labelEndAt, contiguousBars: true }
    ] });
    const fold = { id: 'fold-1', innerSplits: [
        { id: 'fit', role: 'fit', startTimestamp: '2024-01-02T14:30:00.000Z', endTimestampExclusive: '2024-01-02T14:50:00.000Z' },
        { id: 'tune', role: 'tune', startTimestamp: '2024-01-02T15:00:00.000Z', endTimestampExclusive: '2024-01-02T15:15:00.000Z' },
        { id: 'calibration', role: 'calibration', startTimestamp: '2024-01-02T15:15:00.000Z', endTimestampExclusive: '2024-01-02T15:30:00.000Z' },
        { id: 'policy', role: 'policy', startTimestamp: '2024-01-02T15:30:00.000Z', endTimestampExclusive: '2024-01-02T15:45:00.000Z' }
    ], outerValidation: { id: 'outer', role: 'outer-validation', startTimestamp: '2024-01-02T15:45:00.000Z', endTimestampExclusive: '2024-01-02T16:00:00.000Z' } };
    const audit = auditEventLevelSplits([row], [group], [fold]);
    assert.equal(audit.status, 'pass');
    assert.equal(audit.folds[0].roles[0].eligibleRows, 1);
    assert.equal(audit.folds[0].roles[0].positiveTargets, 1);
    assert.equal(audit.folds[0].roles[0].byHorizon['15'].eligibleRows, 1);
    assert.equal(audit.folds[0].roleAssignmentCount, 1);
});

test('role counting precedes exact typed-array allocation and collection preserves null masks', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'training-loader-'));
    const eventRow = event('loader-1', { signalBarIndex: 1, anchorIndex: 0, breakoutIndex: 0 });
    const group = featureGroup({ eventIds: ['loader-1'], eventOrdinals: [0], eventAudit: [
        { eventId: 'loader-1', labelEndAt: eventRow.labelEndAt, contiguousBars: true }
    ] });
    const eventPath = path.join(root, 'data/ta/model-improvement/events-v1/symbol=AAPL/session=2024-01-02.jsonl');
    const featurePath = path.join(root, 'data/ta/model-improvement/features-v1/symbol=AAPL/session=2024-01-02.jsonl.gz');
    fs.mkdirSync(path.dirname(eventPath), { recursive: true });
    fs.mkdirSync(path.dirname(featurePath), { recursive: true });
    const eventBytes = Buffer.from(`${JSON.stringify(eventRow)}\n`);
    const featureBytes = zlib.gzipSync(Buffer.from(`${JSON.stringify(group)}\n`));
    fs.writeFileSync(eventPath, eventBytes);
    fs.writeFileSync(featurePath, featureBytes);
    const eventSha = crypto.createHash('sha256').update(eventBytes).digest('hex');
    const featureSha = crypto.createHash('sha256').update(featureBytes).digest('hex');
    const eventsManifest = { eventShards: [{ path: 'symbol=AAPL/session=2024-01-02.jsonl', sha256: eventSha, rows: 1 }] };
    const featuresManifest = { featureContract: { featureNames: ['a', 'b', 'c'] }, eventShards: [{
        path: 'symbol=AAPL/session=2024-01-02.jsonl.gz', sha256: featureSha,
        eventShardPath: 'symbol=AAPL/session=2024-01-02.jsonl', eventShardSha256: eventSha, eventRows: 1, rows: 1
    }] };
    const block = { id: 'fit', role: 'fit', startTimestamp: '2024-01-02T14:30:00.000Z', endTimestampExclusive: '2024-01-02T15:00:00.000Z' };
    try {
        const counts = await countRoleRows({ root, eventsManifest, featuresManifest, block, horizonMinutes: 15 });
        assert.deepEqual(counts, { rows: 1, positives: 1, negatives: 0 });
        await assert.rejects(async () => {
            for await (const row of readJsonLines(eventPath, { expectedSha256: 'f'.repeat(64) })) void row;
        }, /SHA-256 mismatch/);
        await assert.rejects(async () => {
            for await (const row of readJsonLines(featurePath, { gzip: true, expectedSha256: 'f'.repeat(64) })) void row;
        }, /SHA-256 mismatch/);
        const data = await collectRoleData({ root, eventsManifest, featuresManifest, block, horizonMinutes: 15,
            featureNames: ['a', 'b', 'c'], expectedRows: counts.rows });
        assert.equal(data.nRows, 1);
        assert.deepEqual(Array.from(data.availability), [1, 0, 1]);
        assert.deepEqual(Array.from(data.rawValues).map(Number.isNaN), [false, true, false]);
        assert.equal(data.targets[0], 1);
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test('refit reread builds one fit-then-tune matrix from hash-verified rows and applies the rolling window to both roles', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'training-refit-loader-'));
    const rows = [
        event('fit-out', { signalAt: '2024-01-02T14:35:00.000Z', featureCutoffAt: '2024-01-02T14:35:00.000Z',
            labelEndAt: '2024-01-02T14:45:00.000Z', signalBarIndex: 1, anchorIndex: 0, breakoutIndex: 0 }),
        event('fit-in', { signalAt: '2024-01-02T14:40:00.000Z', featureCutoffAt: '2024-01-02T14:40:00.000Z',
            labelEndAt: '2024-01-02T14:50:00.000Z', signalBarIndex: 2, anchorIndex: 1, breakoutIndex: 1 }),
        event('tune-in', { signalAt: '2024-01-02T15:05:00.000Z', featureCutoffAt: '2024-01-02T15:05:00.000Z',
            labelEndAt: '2024-01-02T15:15:00.000Z', signalBarIndex: 3, anchorIndex: 2, breakoutIndex: 2 }),
        event('tune-out', { signalAt: '2024-01-02T15:10:00.000Z', featureCutoffAt: '2024-01-02T15:10:00.000Z',
            labelEndAt: '2024-01-02T15:20:00.000Z', signalBarIndex: 4, anchorIndex: 3, breakoutIndex: 3 })
    ];
    const groups = rows.map((row, index) => featureGroup({ symbol: row.symbol, sessionDate: row.sessionDate,
        signalAt: row.signalAt, signalBarIndex: row.signalBarIndex, setupId: row.setupId, side: row.side,
        anchorIndex: row.anchorIndex, breakoutIndex: row.breakoutIndex, eventIds: [row.eventId], eventOrdinals: [index],
        eventAudit: [{ eventId: row.eventId, labelEndAt: row.labelEndAt, contiguousBars: true }],
        featureValues: [index + 1, null, index + 3], availability: [true, false, true] }));
    const eventPath = path.join(root, 'data/ta/model-improvement/events-v1/symbol=AAPL/session=2024-01-02.jsonl');
    const featurePath = path.join(root, 'data/ta/model-improvement/features-v1/symbol=AAPL/session=2024-01-02.jsonl.gz');
    fs.mkdirSync(path.dirname(eventPath), { recursive: true });
    fs.mkdirSync(path.dirname(featurePath), { recursive: true });
    const eventBytes = Buffer.from(`${rows.map((row) => JSON.stringify(row)).join('\n')}\n`);
    const featureBytes = zlib.gzipSync(Buffer.from(`${groups.map((group) => JSON.stringify(group)).join('\n')}\n`));
    fs.writeFileSync(eventPath, eventBytes);
    fs.writeFileSync(featurePath, featureBytes);
    const eventSha = crypto.createHash('sha256').update(eventBytes).digest('hex');
    const featureSha = crypto.createHash('sha256').update(featureBytes).digest('hex');
    const eventsManifest = { eventShards: [{ path: 'symbol=AAPL/session=2024-01-02.jsonl', sha256: eventSha, rows: rows.length }] };
    const featuresManifest = { featureContract: { featureNames: ['a', 'b', 'c'] }, eventShards: [{
        path: 'symbol=AAPL/session=2024-01-02.jsonl.gz', sha256: featureSha,
        eventShardPath: 'symbol=AAPL/session=2024-01-02.jsonl', eventShardSha256: eventSha,
        eventRows: rows.length, rows: groups.length
    }] };
    const fitBlock = { id: 'fit', role: 'fit', startTimestamp: '2024-01-02T14:30:00.000Z', endTimestampExclusive: '2024-01-02T15:00:00.000Z' };
    const tuneBlock = { id: 'tune', role: 'tune', startTimestamp: '2024-01-02T15:00:00.000Z', endTimestampExclusive: '2024-01-02T15:30:00.000Z' };
    const preprocessor = fitTypedArrayPreprocessor({ rawValues: Float64Array.from([1, 3]),
        availability: Uint8Array.from([1, 1]), nRows: 1, rawFeatureNames: ['a', 'c'] });
    try {
        const matrix = await collectCandidateRefitMatrix({ root, eventsManifest, featuresManifest,
            featureNames: ['a', 'c'], fitBlock, tuneBlock, horizonMinutes: 15, fitRows: 1, tuneRows: 1,
            fitWindow: { startAt: '2024-01-02T14:39:00.000Z', endAtExclusive: '2024-01-02T15:06:00.000Z' },
            preprocessor, expectedFitCounts: { rows: 1, positives: 1, negatives: 0 },
            expectedTuneCounts: { rows: 1, positives: 1, negatives: 0 } });
        assert.deepEqual(Array.from(matrix.y), [1, 1]);
        const expectedFit = new Float32Array(preprocessor.featureNames.length);
        const expectedTune = new Float32Array(preprocessor.featureNames.length);
        const selectedGroup = (group) => ({ featureValues: [group.featureValues[0], group.featureValues[2]],
            availability: [group.availability[0], group.availability[2]] });
        preprocessor.transformFeatureGroup(selectedGroup(groups[1]), expectedFit, 0);
        preprocessor.transformFeatureGroup(selectedGroup(groups[2]), expectedTune, 0);
        assert.deepEqual(Array.from(matrix.x.slice(0, expectedFit.length)), Array.from(expectedFit));
        assert.deepEqual(Array.from(matrix.x.slice(expectedFit.length)), Array.from(expectedTune));
        await assert.rejects(() => collectCandidateRefitMatrix({ root, eventsManifest, featuresManifest,
            featureNames: ['a', 'c'], fitBlock, tuneBlock, horizonMinutes: 15, fitRows: 1, tuneRows: 1,
            fitWindow: { startAt: '2024-01-02T14:39:00.000Z', endAtExclusive: '2024-01-02T15:06:00.000Z' },
            preprocessor, expectedFitCounts: { rows: 1, positives: 0, negatives: 1 },
            expectedTuneCounts: { rows: 1, positives: 1, negatives: 0 } }), /refit fit counts changed/);
        const tamperedEventsManifest = { eventShards: [{ ...eventsManifest.eventShards[0], sha256: 'f'.repeat(64) }] };
        const linkedFeaturesManifest = { ...featuresManifest, eventShards: [{ ...featuresManifest.eventShards[0],
            eventShardSha256: 'f'.repeat(64) }] };
        await assert.rejects(() => collectCandidateRefitMatrix({ root, eventsManifest: tamperedEventsManifest,
        featuresManifest: linkedFeaturesManifest, featureNames: ['a', 'c'], fitBlock, tuneBlock, horizonMinutes: 15,
        fitRows: 1, tuneRows: 1, fitWindow: { startAt: '2024-01-02T14:39:00.000Z',
            endAtExclusive: '2024-01-02T15:06:00.000Z' }, preprocessor,
        expectedFitCounts: { rows: 1, positives: 1, negatives: 0 },
        expectedTuneCounts: { rows: 1, positives: 1, negatives: 0 } }), /SHA-256 mismatch/);
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test('typed-array preprocessor matches the frozen fit-only medians, masks, and standardization', () => {
    const featureNames = ['alpha', 'beta'];
    const rows = [
        { target: 0, features: { alpha: 1, beta: null } },
        { target: 1, features: { alpha: 3, beta: 4 } },
        { target: 0, features: { alpha: null, beta: 8 } },
        { target: 1, features: { alpha: 9, beta: 12 } }
    ];
    const rawValues = Float64Array.from(rows.flatMap((row) => featureNames.map((name) => row.features[name] ?? NaN)));
    const availability = Uint8Array.from(rows.flatMap((row) => featureNames.map((name) => row.features[name] == null ? 0 : 1)));
    const typed = fitTypedArrayPreprocessor({ rawValues, availability, nRows: rows.length, rawFeatureNames: featureNames });
    const expected = fitFeaturePreprocessor(rows, featureNames).transform(rows, { targetKey: 'target' });
    const actual = typed.transform(rawValues, availability, rows.length);
    assert.deepEqual(typed.featureNames, ['alpha', 'alpha__available', 'beta', 'beta__available']);
    assert.deepEqual(actual, expected.x);
    const fromGroup = new Float32Array(typed.featureNames.length);
    typed.transformFeatureGroup({ featureValues: [null, 8], availability: [false, true] }, fromGroup, 0);
    assert.deepEqual(fromGroup, expected.x.slice(2 * typed.featureNames.length, 3 * typed.featureNames.length));
});

test('local logistic replay at the selected steps matches the learner selection trace', () => {
    const x = new Float32Array(40 * 2), y = new Uint8Array(40);
    for (let row = 0; row < 40; row++) {
        y[row] = row % 2;
        x[row * 2] = y[row] ? 1 + (row % 5) / 10 : -1 - (row % 5) / 10;
        x[row * 2 + 1] = (row % 7) / 7;
    }
    const fitMatrix = { x: x.slice(0, 40), y: y.slice(0, 20), nRows: 20, nFeatures: 2, featureNames: ['x', 'y'] };
    const tuneMatrix = { x: x.slice(40), y: y.slice(20), nRows: 20, nFeatures: 2, featureNames: ['x', 'y'] };
    const learner = require('../scripts/ta-data/model-improvement/learners');
    const options = { l2: 0.01, learningRate: 0.05, maxIterations: 20, patience: 10, relativeTolerance: 1e-6 };
    const selected = learner.selectLogisticSteps(fitMatrix, tuneMatrix, options);
    const replay = logisticModelAtSteps(fitMatrix, selected.selectedSteps, options);
    const probabilities = learner.predictLogistic(tuneMatrix, replay);
    const replayLogLoss = probabilities.reduce((sum, probability, index) => sum
        - (tuneMatrix.y[index] ? Math.log(Math.max(1e-12, probability)) : Math.log(Math.max(1e-12, 1 - probability))), 0) / tuneMatrix.nRows;
    assert.ok(Math.abs(replayLogLoss - selected.tuneLogLoss) <= 1e-12);
});

test('30 minute inner pack selection uses 15 minute tune Brier and frozen deterministic tie-breaks', () => {
    const records = [
        { candidateId: 'C03', status: 'complete', featurePack: 'F2', history: 'expanding', tuneMetrics: { brier: 0.2 } },
        { candidateId: 'C01', status: 'complete', featurePack: 'F0', history: 'expanding', tuneMetrics: { brier: 0.2 + 5e-13 } },
        { candidateId: 'C11', status: 'complete', featurePack: 'F3', history: 'rolling_2y', tuneMetrics: { brier: 0.2000000000003 } },
        { candidateId: 'C05', status: 'complete', featurePack: 'F0', history: 'expanding', tuneMetrics: { brier: 0.3 } }
    ];
    assert.deepEqual(chooseInnerFeaturePack(records, 'logistic'), {
        available: true, featurePack: 'F0', sourceCandidateId: 'C01', tuneBrier: 0.2000000000005, tieEpsilon: 1e-12
    });
    assert.deepEqual(chooseInnerFeaturePack(records, 'small_gbm'), {
        available: true, featurePack: 'F0', sourceCandidateId: 'C05', tuneBrier: 0.3, tieEpsilon: 1e-12
    });
});

test('30 minute inner pack epsilon tie is measured against the global minimum before pack order', () => {
    const records = [
        { candidateId: 'C01', status: 'complete', featurePack: 'F0', history: 'expanding', tuneMetrics: { brier: 0.2 + 1.5e-12 } },
        { candidateId: 'C02', status: 'complete', featurePack: 'F1', history: 'expanding', tuneMetrics: { brier: 0.2 + 0.75e-12 } },
        { candidateId: 'C03', status: 'complete', featurePack: 'F2', history: 'expanding', tuneMetrics: { brier: 0.2 } }
    ];
    assert.deepEqual(chooseInnerFeaturePack(records, 'logistic'), {
        available: true, featurePack: 'F1', sourceCandidateId: 'C02', tuneBrier: 0.2 + 0.75e-12, tieEpsilon: 1e-12
    });
});

test('frozen pack widths and ordered prefixes are checked from schema v1', () => {
    const schema = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../data/ta/model-improvement/feature-schema-v1.json'), 'utf8'));
    assert.equal(getFrozenFeatureNames(schema).length, 128);
    assert.throws(() => getFrozenFeatureNames({ ...schema, packs: { ...schema.packs, F2: { ...schema.packs.F2, featureNames: [] } } }), /width/);
});

test('protocol v2 rejects a changed candidate roster or target-cost contract', () => {
    const protocol = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../data/ta/model-improvement/protocol-v2.json'), 'utf8'));
    assert.equal(validateFrozenProtocol(protocol), true);
    assert.throws(() => validateFrozenProtocol({ ...protocol, candidates: protocol.candidates.slice(1) }), /12-candidate/);
    assert.throws(() => validateFrozenProtocol({ ...protocol, execution: { ...protocol.execution, primaryAssumedRoundTripCostBps: 0 } }), /contract/);
});

test('rolling candidates are unavailable until their whole UTC history window is covered', () => {
    const protocol = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../data/ta/model-improvement/protocol-v2.json'), 'utf8'));
    const folds = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../data/ta/model-improvement/folds-v1.json'), 'utf8'));
    assert.equal(getRollingHistoryWindows(protocol.candidates[10], folds.folds[0], protocol).available, true);
    assert.equal(getRollingHistoryWindows(protocol.candidates[11], folds.folds[0], protocol).reasonCode, 'incomplete_history_window');
});

test('rolling-window role counts come from the exact joined event shard and respect each frozen window', () => {
    const protocol = { source: { requestedFrom: '2016-01-01' }, dataCutoffExclusive: '2026-01-01T00:00:00.000Z' };
    const fitBlock = { role: 'fit', startTimestamp: '2016-01-04T14:30:00.000Z', endTimestampExclusive: '2022-01-01T00:00:00.000Z' };
    const tuneBlock = { role: 'tune', startTimestamp: '2022-01-01T00:00:00.000Z', endTimestampExclusive: '2023-01-01T00:00:00.000Z' };
    const calibration = { role: 'calibration', startTimestamp: '2023-01-01T00:00:00.000Z', endTimestampExclusive: '2024-01-01T00:00:00.000Z' };
    const fold = { id: 'rolling-count-test', innerSplits: [fitBlock, tuneBlock, calibration],
        outerValidation: { role: 'outer-validation', startTimestamp: '2024-01-01T00:00:00.000Z', endTimestampExclusive: '2025-01-01T00:00:00.000Z' } };
    const plans = createRollingWindowCountPlans([fold], protocol);
    const row = event('e1', { signalAt: '2020-01-02T14:35:00.000Z', featureCutoffAt: '2020-01-02T14:35:00.000Z',
        exitAt: '2020-01-02T14:45:00.000Z', labelEndAt: '2020-01-02T14:45:00.000Z' });
    const group = featureGroup({ signalAt: row.signalAt, eventIds: [row.eventId], eventOrdinals: [0],
        eventAudit: [{ eventId: row.eventId, labelEndAt: row.labelEndAt, contiguousBars: true }] });

    accumulateRollingWindowCounts([row], [group], plans);

    const counts = plans[0].byCandidate;
    assert.deepEqual(counts.C11.counts.selectionFit, { rows: 1, positives: 1, negatives: 0 });
    assert.deepEqual(counts.C11.counts.refitFit, { rows: 0, positives: 0, negatives: 0 });
    assert.deepEqual(counts.C12.counts.selectionFit, { rows: 1, positives: 1, negatives: 0 });
    assert.deepEqual(counts.C12.counts.refitFit, { rows: 1, positives: 1, negatives: 0 });
    assert.deepEqual(counts.C12.counts.refitTune, { rows: 0, positives: 0, negatives: 0 });
    assert.throws(() => accumulateRollingWindowCounts([row], [featureGroup({ eventIds: ['different'] })], plans), /continuity audit/);
});

test('private rights gate rejects pilot sidecars and any weight retention or app approval', () => {
    const protocol = { status: 'frozen_pretraining_overlay_before_candidate_training', rights: {
        basis: 'User-reported Alpaca Support permission for local model training', modelWeightsRetained: false, appForecastApproved: false
    } };
    const events = { status: 'private_local_research_labels_not_release_approved', rights: { externalSharing: false, modelWeightsRetained: false, appForecastApproved: false } };
    const features = { status: 'private_local_research_features_not_release_approved', rights: { externalSharing: false, modelWeightsRetained: false, appForecastApproved: false }, eventJoinAudit: { exactOneToOne: true, fullDataset: true } };
    assert.equal(validateTrainingRights(protocol, events, features), true);
    assert.throws(() => validateTrainingRights(protocol, events, { ...features, status: 'private_bounded_pilot_not_full_dataset' }), /full|pilot/);
    assert.throws(() => validateTrainingRights(protocol, events, { ...features, rights: { ...features.rights, appForecastApproved: true } }), /rights/);
});

test('resume requires matching provenance and emits allowlisted private prediction fields only', () => {
    const hashes = { protocol: 'a'.repeat(64), features: 'b'.repeat(64) };
    assert.equal(validateResumeCheckpoint({ foldId: 'fold-1', status: 'complete', inputHashes: hashes,
        outputSha256: 'c'.repeat(64) }, { foldId: 'fold-1', inputHashes: hashes, outputSha256: 'c'.repeat(64) }), true);
    assert.throws(() => validateResumeCheckpoint({ foldId: 'fold-1', status: 'complete', inputHashes: hashes,
        outputSha256: 'c'.repeat(64) }, { foldId: 'fold-1', inputHashes: { ...hashes, features: 'd'.repeat(64) }, outputSha256: 'c'.repeat(64) }), /provenance/);
    const record = buildOosPredictionRecord({ foldId: 'fold-1', candidateId: 'C01', role: 'outer-validation',
        event: event('e1'), probability: 0.6, weights: new Float64Array([1, 2]), bars: [{ close: 1 }] });
    assert.equal(record.probability, 0.6);
    assert.equal(Object.hasOwn(record, 'weights'), false);
    assert.equal(Object.hasOwn(record, 'bars'), false);
    assert.deepEqual(record.netRByCost, { '0': 0.6, '5': 0.5, '10': 0.4 });
    assert.equal(record.exitAt, record.labelEndAt);
    const noFill = buildOosPredictionRecord({ foldId: 'fold-1', candidateId: 'C01', role: 'policy', probability: 0.4,
        event: event('e-no-fill', { status: 'no_fill', executed: false, exitAt: null, outcomeReason: 'no_fill_reason',
            netRByCost: { '0': 0, '5': 0, '10': 0 }, targetNetPositiveByCost: { '0': false, '5': false, '10': false }, targetNetPositive: false }) });
    assert.equal(noFill.exitAt, null);
    assert.deepEqual(noFill.netRByCost, { '0': 0, '5': 0, '10': 0 });
    assert.equal(validateOosPredictionRecord(noFill), true);
    assert.throws(() => buildOosPredictionRecord({ foldId: 'fold-1', candidateId: 'C01', role: 'calibration',
        event: event('wrong-label'), probability: 0.6, target: 0, netR: 0 }), /event label/);
    assert.throws(() => buildOosPredictionRecord({ foldId: 'fold-1', candidateId: 'C09', role: 'calibration',
        event: { ...event('wrong-horizon'), horizonMinutes: 15 }, probability: 0.6 }), /candidate horizon/);
    assert.throws(() => writeWriteOnceJson(os.tmpdir(), 'unsafe.json', { weights: [1] }), /cannot serialize model state/);
    assert.throws(() => writeWriteOnceJson(os.tmpdir(), 'unsafe.json', { model_state: { coefficients: [1] } }), /cannot serialize model state/);
    const safeCompletion = { schemaVersion: 'private-short-term-run-complete-v2', inputHashes: hashes,
        foldIds: [], foldCheckpoints: [], preflightAudit: { fileName: 'preflight-audit.json', sha256: 'd'.repeat(64) },
        modelPersistence: 'in_memory_only_no_serialization',
        rights: { externalSharing: false, modelWeightsRetained: false, appForecastApproved: false } };
    assert.equal(validatePrivateArtifactSchema('run-complete.json', safeCompletion), true);
    assert.throws(() => validatePrivateArtifactSchema('run-complete.json', { ...safeCompletion,
        learner: { bias: [1], splitRules: [{ feature: 0 }] } }), /unexpected field/);
    assert.throws(() => validatePrivateArtifactSchema('run-complete.json', { ...safeCompletion,
        rights: { ...safeCompletion.rights, modelWeightsRetained: true } }), /rights/);
    assert.equal(validatePrivateArtifactSchema('preflight-audit.json', validPreflightAudit('run-1', hashes)), true);
    assert.throws(() => validatePrivateArtifactSchema('preflight-audit.json', { ...validPreflightAudit('run-1', hashes),
        eventFeatureJoin: { ...validPreflightAudit('run-1', hashes).eventFeatureJoin, featureIdSequenceSha256: 'e'.repeat(64) } }), /exact full-dataset/);
    assert.throws(() => validatePrivateArtifactSchema('preflight-audit.json', { ...validPreflightAudit('run-1', hashes),
        memoryPreflight: { ...validPreflightAudit('run-1', hashes).memoryPreflight, reserveBytes: 1024 } }), /2 GiB/);
    assert.throws(() => validatePrivateArtifactSchema('candidate-fold-1-C01.json', { learner: { bias: [1], splitRules: [] } }), /unexpected field/);
});

test('memory guard uses full fit/tune row counts and aborts before an allocation can start', () => {
    const estimate = estimateCandidatePeakBytes({ fitRows: 200_000, tuneRows: 20_000, rawFeatureCount: 128, model: 'small_gbm' });
    const reserve = 2 * 1024 ** 3;
    assert.equal(estimate.transformedMatrixBytes, 220_000 * 128 * 8);
    assert.equal(estimate.signalTimeBytes, 220_000 * 8);
    assert.ok(estimate.peakArrayBytes >= estimate.transformedMatrixBytes);
    assert.equal(estimate.peakArrayBytes, Math.max(estimate.phases.preprocessingPeakBytes,
        estimate.phases.selectionPeakBytes, estimate.phases.refitPeakBytes));
    assert.equal(estimate.phases.refitIncludesRawArrays, false);
    assert.equal(estimate.phases.refitUsesSingleTransformedMatrix, true);
    assert.equal(estimate.phases.refitPeakBytes, estimate.refitTransformedMatrixBytes + 220_000 + estimate.refitLearnerScratchBytes);
    assert.throws(() => assertMemoryHeadroom(estimate, { availableBytes: estimate.peakArrayBytes + reserve - 1 }), /no fitting started/);
    assert.equal(assertMemoryHeadroom(estimate, { availableBytes: estimate.peakArrayBytes + reserve + 1024, reserveBytes: reserve }).allowed, true);
    assert.throws(() => assertMemoryHeadroom(estimate, { availableBytes: estimate.peakArrayBytes + reserve, reserveBytes: reserve - 1 }), /2 GiB/);
});

test('training CLI requires an explicit preflight or immutable train run id before loading data', async () => {
    await assert.rejects(() => main([]), /choose exactly one/);
    await assert.rejects(() => main(['--preflight-only', '--train', '--run-id', 'pilot']), /choose exactly one/);
    await assert.rejects(() => main(['--resume', '--preflight-only']), /choose exactly one/);
    await assert.rejects(() => main(['--train']), /--run-id/);
    await assert.rejects(() => main(['--train', '--run-id', '../unsafe']), /Invalid run id/);
});

test('incomplete memory preflight cannot enter fold execution even when its audit finished', async () => {
    await assert.rejects(() => runFoldCandidates({ memoryPlan: { ready: false, auditComplete: true } }), /global memory preflight/);
});

test('event shard range pruning uses inclusive start and exclusive end session dates', () => {
    const range = dateRangeForTimestamps('2024-02-01T14:30:00.000Z', '2024-03-01T14:30:00.000Z');
    assert.deepEqual(range, { startDate: '2024-02-01', endDateExclusive: '2024-03-02' });
    assert.equal(shardOverlapsDateRange('symbol=AAPL/session=2024-02-01.jsonl', range), true);
    assert.equal(shardOverlapsDateRange('symbol=MSFT/session=2024-02-29.jsonl', range), true);
    assert.equal(shardOverlapsDateRange('symbol=NVDA/session=2024-03-01.jsonl', range), true);
    assert.equal(shardOverlapsDateRange('symbol=NVDA/session=2024-03-02.jsonl', range), false);
    assert.equal(shardOverlapsDateRange('symbol=NVDA/session=2024-01-31.jsonl', range), false);
    assert.throws(() => dateRangeForTimestamps('2024-03-01T00:00:00.000Z', '2024-02-01T00:00:00.000Z'), /timestamp interval/);
});

test('v2 run staging is immutable and resumes only under matching protocol and input hashes', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'training-pilot-'));
    const hashes = { protocol: 'a'.repeat(64), features: 'b'.repeat(64) };
    const preflightAudit = validPreflightAudit('test-run', hashes);
    try {
        const run = await createV2Run({ root, runId: 'test-run', inputHashes: hashes, preflightAudit, createdAt: '2026-10-05T00:00:00.000Z' });
        assert.equal(run.manifest.schemaVersion, 'private-short-term-model-run-v2');
        assert.equal(run.preflightAuditReference.fileName, 'preflight-audit.json');
        assert.equal(fs.existsSync(path.join(run.directory, 'preflight-audit.json')), true);
        const artifact = writeWriteOnceJson(run.directory, 'run-complete.json', { schemaVersion: 'private-short-term-run-complete-v2',
            inputHashes: hashes, foldIds: [], foldCheckpoints: [], preflightAudit: run.preflightAuditReference,
            modelPersistence: 'in_memory_only_no_serialization',
            rights: { externalSharing: false, modelWeightsRetained: false, appForecastApproved: false } });
        assert.equal(fs.existsSync(artifact.outputPath), true);
        assert.throws(() => writeWriteOnceJson(run.directory, 'run-complete.json', { status: 'different' }), /already exists|EEXIST/);
        const resumed = await createV2Run({ root, runId: 'test-run', inputHashes: hashes, preflightAudit, resume: true });
        assert.equal(resumed.resumed, true);
        await assert.rejects(() => createV2Run({ root, runId: 'test-run', inputHashes: { ...hashes, features: 'c'.repeat(64) }, resume: true }), /provenance/);
        const manifestPath = path.join(run.directory, 'run-manifest.json'), originalManifest = fs.readFileSync(manifestPath, 'utf8');
        const tamperedManifest = JSON.parse(originalManifest); tamperedManifest.learner = { bias: [1] };
        fs.writeFileSync(manifestPath, JSON.stringify(tamperedManifest));
        await assert.rejects(() => createV2Run({ root, runId: 'test-run', inputHashes: hashes, resume: true }), /unexpected field/);
        fs.writeFileSync(manifestPath, originalManifest);
        const oos = await createPrivateOosJsonlGzip(run.directory, 'oos-C01-fold-1-calibration.jsonl.gz');
        const prediction = buildOosPredictionRecord({ foldId: 'fold-1', candidateId: 'C01', role: 'calibration',
            event: event('e-oos'), probability: 0.55 });
        await assert.rejects(() => oos.write({ ...prediction, role: 'fit' }), /role/);
        await assert.rejects(() => oos.write({ ...prediction, calibrated: 'yes' }), /calibrated/);
        await oos.write(prediction);
        const written = await oos.close();
        assert.equal(written.recordCount, 1);
        const rows = require('node:zlib').gunzipSync(fs.readFileSync(written.outputPath)).toString('utf8').trim().split('\n').map(JSON.parse);
        assert.equal(rows[0].eventId, 'e-oos');
        await assert.rejects(() => oos.write(prediction), /already closed/);
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test('fold runner executes all frozen candidates sequentially and resumes only from hash-verified fold checkpoints', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'training-fold-runner-'));
    const inputHashes = Object.fromEntries(['protocol', 'events', 'features', 'schema', 'folds', 'script', 'learners', 'splits']
        .map((name, index) => [name, String(index + 1).repeat(64)]));
    const fold = { id: 'fold-1', innerSplits: [], outerValidation: {} };
    const inputs = { folds: { folds: [fold] } };
    const splitAudit = { status: 'pass', folds: [{ id: fold.id }] };
    const memoryPlan = { ready: true };
    const invoked = [];
    try {
        const run = await createV2Run({ root, runId: 'fold-test', inputHashes });
        const runCandidate = async ({ foldId, candidate, resolvedFeaturePack, runDirectory }) => {
            invoked.push(candidate.id);
            const roles = ['tune', 'calibration', 'policy', 'outer-validation'];
            const artifacts = {};
            for (const role of roles) {
                const fileName = `oos-${candidate.id}-${foldId}-${role}.jsonl.gz`;
                const outputPath = path.join(runDirectory, fileName);
                fs.writeFileSync(outputPath, zlib.gzipSync(Buffer.alloc(0)));
                artifacts[role] = { outputPath, sha256: crypto.createHash('sha256').update(fs.readFileSync(outputPath)).digest('hex'), recordCount: 0 };
            }
            const brier = candidate.id === 'C01' ? 0.1 : candidate.id === 'C12' ? 0.05 : 0.2;
            return candidateLedger(candidate, foldId, resolvedFeaturePack || candidate.featurePack, artifacts, brier);
        };
        const first = await runFoldCandidates({ root, inputs, fold, splitAudit, memoryPlan, runDirectory: run.directory,
            inputHashes, runCandidate });
        assert.equal(first.resumed, false);
        assert.deepEqual(invoked, ['C01', 'C02', 'C03', 'C04', 'C05', 'C06', 'C07', 'C08', 'C11', 'C12', 'C09', 'C10']);
        assert.equal(first.checkpoint.innerSelectedPacks.logistic.featurePack, 'F0');
        assert.equal(first.checkpoint.innerSelectedPacks.smallGbm.featurePack, 'F3');
        const resumed = await runFoldCandidates({ root, inputs, fold, splitAudit, memoryPlan, runDirectory: run.directory,
            inputHashes, runCandidate, resume: true });
        assert.equal(resumed.resumed, true);
        assert.equal(invoked.length, 12, 'a complete hash-verified fold must not refit on resume');
        const candidateFile = path.join(run.directory, 'candidate-fold-1-C01.json');
        const originalCandidate = JSON.parse(fs.readFileSync(candidateFile, 'utf8'));
        const tamperedCandidate = { ...originalCandidate, learner: { bias: [1], splitRules: [] } };
        await assert.rejects(() => verifyCandidateCheckpoint(run.directory, tamperedCandidate,
            { foldId: 'fold-1', candidateId: 'C01', inputHashes }), /unexpected field/);
        const foldFile = path.join(run.directory, 'fold-fold-1-checkpoint.json'), originalFold = fs.readFileSync(foldFile, 'utf8');
        const tamperedFold = JSON.parse(originalFold); tamperedFold.model = { bias: [1] };
        fs.writeFileSync(foldFile, JSON.stringify(tamperedFold));
        await assert.rejects(() => runFoldCandidates({ root, inputs, fold, splitAudit, memoryPlan,
            runDirectory: run.directory, inputHashes, runCandidate, resume: true }), /unexpected field/);
        fs.writeFileSync(foldFile, originalFold);
        const completion = { schemaVersion: 'private-short-term-run-complete-v2', inputHashes, foldIds: ['fold-1'],
            foldCheckpoints: [{ foldId: 'fold-1', fileName: 'fold-fold-1-checkpoint.json',
                sha256: crypto.createHash('sha256').update(originalFold).digest('hex') }],
            modelPersistence: 'in_memory_only_no_serialization',
            rights: { externalSharing: false, modelWeightsRetained: false, appForecastApproved: false } };
        fs.writeFileSync(path.join(run.directory, 'run-complete.json'), JSON.stringify({ ...completion, learner: { bias: [1] } }));
        await assert.rejects(() => finalizeV2Run({ runDirectory: run.directory, completedDirectory: run.completedDirectory,
            folds: [fold], inputHashes }), /unexpected field/);
        fs.rmSync(path.join(run.directory, 'run-complete.json'));
        const damaged = path.join(run.directory, 'oos-C01-fold-1-tune.jsonl.gz');
        fs.appendFileSync(damaged, Buffer.from([1]));
        await assert.rejects(() => runFoldCandidates({ root, inputs, fold, splitAudit, memoryPlan,
            runDirectory: run.directory, inputHashes, runCandidate, resume: true }), /hash mismatch/);
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test('partial fold resume reuses only complete candidate checkpoints', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'training-partial-resume-'));
    const inputHashes = Object.fromEntries(['protocol', 'events', 'features', 'schema', 'folds', 'script', 'learners', 'splits']
        .map((name, index) => [name, String(index + 1).repeat(64)]));
    const fold = { id: 'fold-1', innerSplits: [], outerValidation: {} };
    const inputs = { folds: { folds: [fold] } }, splitAudit = { status: 'pass', folds: [{ id: fold.id }] };
    const memoryPlan = { ready: true }, invoked = [];
    let interruptOnce = true;
    const runCandidate = async ({ foldId, candidate, resolvedFeaturePack, runDirectory }) => {
        invoked.push(candidate.id);
        if (candidate.id === 'C04' && interruptOnce) { interruptOnce = false; throw new Error('simulated stop'); }
        const artifacts = {};
        for (const role of ['tune', 'calibration', 'policy', 'outer-validation']) {
            const fileName = `oos-${candidate.id}-${foldId}-${role}.jsonl.gz`, outputPath = path.join(runDirectory, fileName);
            fs.writeFileSync(outputPath, zlib.gzipSync(Buffer.alloc(0)));
            artifacts[role] = { outputPath, sha256: crypto.createHash('sha256').update(fs.readFileSync(outputPath)).digest('hex'), recordCount: 0 };
        }
        return candidateLedger(candidate, foldId, resolvedFeaturePack || candidate.featurePack, artifacts,
            candidate.id === 'C01' ? 0.1 : 0.2);
    };
    try {
        const run = await createV2Run({ root, runId: 'partial-resume', inputHashes });
        await assert.rejects(() => runFoldCandidates({ root, inputs, fold, splitAudit, memoryPlan,
            runDirectory: run.directory, inputHashes, runCandidate }), /simulated stop/);
        const resumed = await runFoldCandidates({ root, inputs, fold, splitAudit, memoryPlan,
            runDirectory: run.directory, inputHashes, runCandidate, resume: true });
        assert.equal(resumed.checkpoint.candidates.length, 12);
        assert.equal(invoked.filter((id) => id === 'C01').length, 1);
        assert.equal(invoked.filter((id) => id === 'C02').length, 1);
        assert.equal(invoked.filter((id) => id === 'C03').length, 1);
        assert.equal(invoked.filter((id) => id === 'C04').length, 2);
        assert.equal(invoked.length, 13);
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});
