'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const {
    bootstrapSessionBlockCi,
    createNoGoEvaluation,
    evaluateRows,
    replayDelayedOutcome,
    readVerifiedJsonlGzip,
    simulatePolicyPortfolio,
    verifyFullEventFeatureSequence,
    verifyDelayedSourceBars,
    verifyDelayedLabelArtifact,
    verifyPreparedOuterJoins,
    writeEvaluationArtifacts
} = require('../scripts/ta-data/model-improvement/evaluate-pilot');

function sourceBar(minute, { hour = 14, open = 100, high = 101, low = 99, close = 100 } = {}) {
    return { timestamp: `2024-01-02T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00.000Z`,
        sessionDate: '2024-01-02', open, high, low, close, volume: 1000 };
}

function delayedReplayEvent(overrides = {}) {
    return { eventId: 'replay-event', symbol: 'AAPL', sessionDate: '2024-01-02',
        signalBarIndex: 0, signalAt: '2024-01-02T14:35:00.000Z', horizonMinutes: 15,
        side: 'long', plannedEntry: 100, stop: 95, target: 110, initialRisk: 5, ...overrides };
}

function outcome(netR, status = 'executed', entryAt = '2024-01-02T14:35:00.000Z', exitAt = '2024-01-02T15:00:00.000Z') {
    return { status, netR: status === 'executed' ? netR : 0, entryAt, exitAt,
        stopFirstApplied: status === 'executed' ? true : null };
}

function row({ eventId, sessionDate = '2024-01-02', symbol = 'AAPL', foldId = 'fold-1',
    selected = true, target = 1, probability = 0.8,
    netR = 0.5, regime = 'bull', setupId = 'breakout_retest', side = 'long', signalAt,
    entryAt, exitAt, stopRiskFraction = 0.01, costRiskBucket = 'low', atrBucket = 'medium', status = 'executed' } = {}) {
    const stamp = signalAt || `${sessionDate}T14:30:00.000Z`;
    const scheduledEntry = entryAt || stamp;
    const entry = status === 'executed' ? scheduledEntry : null;
    const exit = status === 'executed' ? (exitAt || `${sessionDate}T14:45:00.000Z`) : null;
    const delayEntryAt = new Date(Date.parse(stamp) + 5 * 60_000).toISOString();
    const delayExitAt = new Date(Date.parse(exitAt || `${sessionDate}T14:45:00.000Z`) + 5 * 60_000).toISOString();
    const delayedNetR = netR - 0.1;
    const delayedOutcome = { status: 'executed', scheduledEntryAt: delayEntryAt, entryAt: delayEntryAt, entryPrice: 100,
        exitAt: delayExitAt, outcomeReason: 'timeout', stopFirstApplied: true,
        netRByCost: { '0': delayedNetR + 0.05, '5': delayedNetR + 0.025, '10': delayedNetR } };
    const netRByCost = status === 'executed' ? { '0': netR + 0.05, '5': netR, '10': netR - 0.05 } : { '0': 0, '5': 0, '10': 0 };
    return {
        foldId, horizonMinutes: 15, candidateId: 'C01', eventId, symbol, sessionDate,
        featureEventId: eventId, schemaVersion: 'private-short-term-evaluation-row-v1',
        signalAt: stamp, entryAt: entry, plannedEntry: 100, initialRisk: stopRiskFraction * 100,
        exitAt: exit, labelEndAt: exit || stamp, setupId, side, status,
        target: Number(netRByCost['5'] > 0), netRByCost,
        targetNetPositiveByCost: { '0': netRByCost['0'] > 0, '5': netRByCost['5'] > 0, '10': netRByCost['10'] > 0 },
        outcomeReason: status === 'executed' ? 'timeout' : 'no_fill_next_bar_gap', targetBeforeStop: status === 'executed' ? false : null,
        probability, rawProbability: probability, calibratedProbability: probability, calibrated: false,
        threshold: selected ? 0.5 : 0.9, action: selected ? 'take' : 'no_trade',
        actionReason: selected ? 'threshold_pass' : 'below_threshold', selected, stopRiskFraction,
        oosSourceSha256: '1'.repeat(64), decisionSourceSha256: '2'.repeat(64),
        regime: { trend: regime, volatility: 'normalvol' }, timeOfDayBucket: 'open', atrBucket,
        costRiskBucket,
        outcomes: {
            cost0: outcome(netRByCost['0'], status, status === 'executed' ? entry : null, status === 'executed' ? exit : null),
            cost5: outcome(netRByCost['5'], status, status === 'executed' ? entry : null, status === 'executed' ? exit : null),
            cost10: outcome(netRByCost['10'], status, status === 'executed' ? entry : null, status === 'executed' ? exit : null),
            delay1Bar10Bps: delayedOutcome
        }
    };
}

test('block bootstrap is deterministic and resamples session blocks, not individual trade rows', () => {
    const sessions = Array.from({ length: 60 }, (_, index) => ({
        sessionDate: `2024-${String(1 + Math.floor(index / 28)).padStart(2, '0')}-${String(1 + (index % 28)).padStart(2, '0')}`,
        sum: index < 20 ? 1 : 0, count: 1
    }));
    const first = bootstrapSessionBlockCi(sessions, { blockLength: 20, resamples: 100, seed: 20261005 });
    const second = bootstrapSessionBlockCi(sessions, { blockLength: 20, resamples: 100, seed: 20261005 });
    assert.deepEqual(first, second);
    assert.equal(first.blockLength, 20);
    assert.equal(first.resamples, 100);
    assert.ok(first.lower <= first.upper);
});

test('delayed replay enters one completed five-minute bar later and uses the frozen stop-first horizon', () => {
    const bars = [sourceBar(30), sourceBar(35), sourceBar(40), sourceBar(45, { high: 111 }),
        sourceBar(50), sourceBar(55)];
    const result = replayDelayedOutcome({ event: delayedReplayEvent(), bars, sessionLastIndex: 5 });
    assert.equal(result.status, 'executed');
    assert.equal(result.scheduledEntryAt, '2024-01-02T14:40:00.000Z');
    assert.equal(result.entryAt, result.scheduledEntryAt);
    assert.equal(result.entryPrice, 100);
    assert.equal(result.exitAt, '2024-01-02T14:50:00.000Z');
    assert.equal(result.outcomeReason, 'target_hit');
    assert.equal(result.stopFirstApplied, true);
    assert.deepEqual(Object.keys(result.netRByCost).sort(), ['0', '10', '5']);
    assert.ok(result.netRByCost['0'] > result.netRByCost['5']);
});

test('delayed replay reports an absent expected entry bar as protocol-defined zero-R no-fill', () => {
    const bars = [sourceBar(30), sourceBar(35), sourceBar(45), sourceBar(50), sourceBar(55)];
    const result = replayDelayedOutcome({ event: delayedReplayEvent(), bars, sessionLastIndex: 4 });
    assert.equal(result.status, 'no_fill');
    assert.equal(result.scheduledEntryAt, '2024-01-02T14:40:00.000Z');
    assert.equal(result.entryAt, null);
    assert.equal(result.entryPrice, null);
    assert.equal(result.exitAt, null);
    assert.equal(result.outcomeReason, 'no_fill_next_bar_gap');
    assert.deepEqual(result.netRByCost, { '0': 0, '5': 0, '10': 0 });
    assert.equal(result.stopFirstApplied, null);
});

test('delayed replay censors only after a fill when a later exit bar is missing', () => {
    const bars = [sourceBar(30), sourceBar(35), sourceBar(40), sourceBar(45), sourceBar(55), sourceBar(0, { hour: 15 })];
    const result = replayDelayedOutcome({ event: delayedReplayEvent(), bars, sessionLastIndex: 5 });
    assert.equal(result.status, 'censored');
    assert.equal(result.entryAt, '2024-01-02T14:40:00.000Z');
    assert.equal(result.entryPrice, 100);
    assert.equal(result.exitAt, null);
    assert.equal(result.outcomeReason, 'censored_data_gap');
    assert.deepEqual(result.netRByCost, { '0': null, '5': null, '10': null });
    assert.equal(result.stopFirstApplied, null);
});

test('delayed source replay verifies all 70 hash-pinned shards and independently relabels the outer event', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'portfolio-delayed-source-'));
    try {
        const rights = { externalSharing: false, modelWeightsRetained: false, appForecastApproved: false };
        const expectedSymbols = ['AAPL', ...Array.from({ length: 69 }, (_, index) => `T${String(index).padStart(2, '0')}`)].sort();
        const sourceDirectory = 'data/source';
        const expandedDirectory = path.join(root, sourceDirectory, 'expanded');
        const barsDirectory = path.join(expandedDirectory, 'symbols');
        const developmentBarsDirectory = path.join(expandedDirectory, 'symbols-development');
        const manifestRelativePath = `${sourceDirectory}/expanded/manifest.json`;
        const snapshotRelativePath = `${sourceDirectory}/snapshot.json`;
        const calendarRelativePath = `${sourceDirectory}/calendar.json`;
        const codeRelativePath = 'services/ta/setupOutcomeLabels.js';
        fs.mkdirSync(barsDirectory, { recursive: true });
        fs.mkdirSync(developmentBarsDirectory, { recursive: true });
        fs.mkdirSync(path.dirname(path.join(root, codeRelativePath)), { recursive: true });
        fs.copyFileSync(path.join(__dirname, '..', 'services', 'ta', 'setupOutcomeLabels.js'), path.join(root, codeRelativePath));
        const bar = (timestamp, { high = 101 } = {}) => ({ symbol: 'AAPL', timestamp, open: 100, high, low: 99, close: 100,
            volume: 1000, source: { provider: 'Alpaca', feed: 'sip', timeframe: '5Min', adjustment: 'split' } });
        const aaplBars = [bar('2024-01-02T14:30:00Z'), bar('2024-01-02T14:35:00Z'), bar('2024-01-02T14:40:00Z'),
            bar('2024-01-02T14:45:00Z', { high: 111 }), bar('2024-01-02T14:50:00Z'), bar('2024-01-02T14:55:00Z')];
        const expandedSymbols = [];
        const snapshotFiles = [];
        const eventSourceSymbols = [];
        for (const symbol of expectedSymbols) {
            const symbolBars = symbol === 'AAPL' ? aaplBars : [{ ...bar('2024-01-02T14:30:00Z'), symbol }];
            const bytes = Buffer.from(`${symbolBars.map((item) => JSON.stringify(item)).join('\n')}\n`);
            const file = `${symbol}.jsonl`;
            const isDevelopmentPartition = symbol === 'AAPL';
            const relativeBarPath = isDevelopmentPartition
                ? `${sourceDirectory}/expanded/symbols-development/${file}`
                : `${sourceDirectory}/expanded/symbols/${file}`;
            const absolute = path.join(root, relativeBarPath);
            fs.writeFileSync(absolute, bytes);
            const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
            if (isDevelopmentPartition) {
                snapshotFiles.push({ id: `development-partition:${symbol}`, path: relativeBarPath,
                    bytes: bytes.length, sha256 });
            } else {
                expandedSymbols.push({ symbol, file, group: 'us-listed-equity', bars: symbolBars.length, sha256 });
                snapshotFiles.push({ id: `expanded:${symbol}`, path: relativeBarPath,
                    bytes: bytes.length, sha256, manifestSha256: sha256, manifestHashMatches: true });
            }
            eventSourceSymbols.push({ symbol, path: relativeBarPath, sha256, inputRows: symbolBars.length,
                developmentBars: symbolBars.length });
        }
        const expandedManifest = { schemaVersion: 'alpaca-sip-expanded-private-exploratory-v1', symbolCount: expandedSymbols.length,
            provider: 'Alpaca', feed: 'sip', timeframe: '5Min', adjustment: 'split', rights,
            universe: { equities: expectedSymbols }, symbols: expandedSymbols };
        const expandedBytes = Buffer.from(`${JSON.stringify(expandedManifest, null, 2)}\n`);
        fs.writeFileSync(path.join(expandedDirectory, 'manifest.json'), expandedBytes);
        const expandedSha = crypto.createHash('sha256').update(expandedBytes).digest('hex');
        snapshotFiles.push({ id: 'expandedManifest', path: manifestRelativePath, bytes: expandedBytes.length, sha256: expandedSha });
        const sourceSnapshot = { schemaVersion: 'short-term-model-source-snapshot-v1', fileCount: snapshotFiles.length, files: snapshotFiles };
        const snapshotBytes = Buffer.from(`${JSON.stringify(sourceSnapshot, null, 2)}\n`);
        fs.writeFileSync(path.join(root, snapshotRelativePath), snapshotBytes);
        const snapshotSha = crypto.createHash('sha256').update(snapshotBytes).digest('hex');
        const calendar = [{ date: '2024-01-02', open: '09:30', close: '16:00' }];
        const calendarBytes = Buffer.from(`${JSON.stringify(calendar, null, 2)}\n`);
        fs.writeFileSync(path.join(root, calendarRelativePath), calendarBytes);
        const calendarSha = crypto.createHash('sha256').update(calendarBytes).digest('hex');
        const codeSha = crypto.createHash('sha256').update(fs.readFileSync(path.join(root, codeRelativePath))).digest('hex');
        const event = { eventId: 'outer-e1', symbol: 'AAPL', sessionDate: '2024-01-02', signalAt: '2024-01-02T14:35:00.000Z',
            signalBarIndex: 0, horizonMinutes: 15, setupId: 'breakout_retest', side: 'long', plannedEntry: 100,
            stop: 95, target: 110, initialRisk: 5 };
        const prepared = { foldId: 'fold-1', horizonMinutes: 15, eventId: event.eventId, symbol: event.symbol,
            sessionDate: event.sessionDate, signalAt: event.signalAt, setupId: event.setupId, side: event.side,
            plannedEntry: event.plannedEntry, initialRisk: event.initialRisk };
        const events = { source: { manifestPath: manifestRelativePath, manifestSha256: expandedSha,
            sourceSnapshotPath: snapshotRelativePath, sourceSnapshotSha256: snapshotSha,
            calendarPath: calendarRelativePath, calendarSha256: calendarSha, developmentCutoffExclusive: '2024-01-03T00:00:00.000Z',
            symbolCount: eventSourceSymbols.length, symbols: eventSourceSymbols } };
        const features = { codeSha256: { [codeRelativePath]: codeSha } };
        const sourceManifests = [
            { key: 'expandedManifest', relativePath: manifestRelativePath, sha256: expandedSha },
            { key: 'sourceSnapshot', relativePath: snapshotRelativePath, sha256: snapshotSha },
            { key: 'delayCode', relativePath: codeRelativePath, sha256: codeSha }
        ];
        const result = await verifyDelayedSourceBars({ root, sourceManifests, events, features, expectedSymbols,
            rows: [prepared], sourceEvents: new Map([[event.eventId, event]]) });
        assert.equal(result.status, 'pass');
        assert.equal(result.symbolShardCount, 70);
        assert.equal(result.shards.find((item) => item.symbol === 'AAPL').sourceKind, 'development-partition');
        assert.equal(result.replayedRows, 1);
        assert.equal(result.replayedLabels[0].status, 'executed');
        assert.equal(result.replayedLabels[0].scheduledEntryAt, '2024-01-02T14:40:00.000Z');
        assert.equal(result.replayedLabels[0].entryPrice, 100);
        assert.equal(result.replayedLabels[0].outcomeReason, 'target_hit');
        const aaplSource = events.source.symbols.find((item) => item.symbol === 'AAPL');
        const aaplSourcePath = aaplSource.path;
        aaplSource.path = `${sourceDirectory}/expanded/symbols/AAPL.jsonl`;
        await assert.rejects(() => verifyDelayedSourceBars({ root, sourceManifests, events, features, expectedSymbols,
            rows: [prepared], sourceEvents: new Map([[event.eventId, event]]) }), /T22 source roster.*disagree for AAPL/i);
        aaplSource.path = aaplSourcePath;
        await assert.rejects(() => verifyDelayedSourceBars({ root, sourceManifests, events, features,
            expectedSymbols: expectedSymbols.map((symbol) => symbol === 'T00' ? 'MISS' : symbol), rows: [prepared],
            sourceEvents: new Map([[event.eventId, event]]) }), /cohort|70 symbols/i);
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test('portfolio scheduler applies deterministic time/symbol ties, max positions, and one live position per symbol+horizon', () => {
    const rows = [
        row({ eventId: 'e3', symbol: 'MSFT', signalAt: '2024-01-02T14:30:00.000Z' }),
        row({ eventId: 'e2', symbol: 'AAPL', signalAt: '2024-01-02T14:30:00.000Z' }),
        row({ eventId: 'e1', symbol: 'AAPL', signalAt: '2024-01-02T14:31:00.000Z' }),
        row({ eventId: 'e4', symbol: 'NVDA', signalAt: '2024-01-02T14:32:00.000Z' }),
        row({ eventId: 'e5', symbol: 'TSLA', signalAt: '2024-01-02T14:33:00.000Z' }),
        row({ eventId: 'e6', symbol: 'XOM', signalAt: '2024-01-02T14:34:00.000Z' })
    ];
    const result = simulatePolicyPortfolio(rows, { selectionKey: 'selected', outcomeKey: 'cost5' });
    assert.deepEqual(result.acceptedEventIds, ['e2', 'e3', 'e4', 'e5', 'e6']);
    assert.equal(result.suppressed.duplicateSymbolHorizon, 1);
    assert.equal(result.maxConcurrentPositions, 5);
    assert.ok(result.maxGrossNotional <= 1 + 1e-12);
});

test('portfolio scheduler decides at signal time and cannot use a later fill timestamp to bypass an open position', () => {
    const rows = [
        row({ eventId: 'first', signalAt: '2024-01-02T14:30:00.000Z', entryAt: '2024-01-02T14:31:00.000Z',
            exitAt: '2024-01-02T14:36:00.000Z' }),
        row({ eventId: 'second', signalAt: '2024-01-02T14:34:00.000Z', entryAt: '2024-01-02T14:37:00.000Z',
            exitAt: '2024-01-02T14:40:00.000Z' })
    ];
    const result = simulatePolicyPortfolio(rows, { selectionKey: 'selected', outcomeKey: 'cost5' });
    assert.deepEqual(result.acceptedEventIds, ['first']);
    assert.equal(result.suppressed.duplicateSymbolHorizon, 1);
});

test('evaluation pairs all potential events and reports explicit failed gates without claiming promotion', () => {
    const rows = [
        row({ eventId: 'a', target: 1, probability: 0.9, netR: 0.5 }),
        row({ eventId: 'b', target: 0, probability: 0.2, selected: false, netR: -0.5 }),
        row({ eventId: 'c', sessionDate: '2024-01-03', target: 1, probability: 0.7, netR: 0.25 }),
        row({ eventId: 'd', sessionDate: '2024-01-03', target: 0, probability: 0.3, selected: false, netR: -0.25 })
    ];
    const result = evaluateRows(rows, { bootstrap: { blockLength: 20, resamples: 100, seed: 20261005 } });
    assert.equal(result.schemaVersion, 'private-short-term-model-evaluation-v1');
    assert.equal(result.support.potentialEvents, 4);
    assert.equal(result.support.sessions, 2);
    assert.equal(result.metrics.brier.pairedPotentialEvents, 4);
    assert.ok(result.metrics.brier.model < 1);
    assert.equal(result.decision.status, 'no-go');
    assert.ok(result.decision.gates.some((gate) => gate.id === 'minimum_trades' && gate.status === 'fail'));
    assert.equal(result.decision.promoted, false);
});

test('net EV includes selected no-fill decisions as zero-R opportunities while counting executed trades separately', () => {
    const rows = [
        row({ eventId: 'filled', netR: 1 }),
        row({ eventId: 'no-fill', status: 'no_fill', netR: 0, target: 0,
            entryAt: null, exitAt: null })
    ];
    const result = evaluateRows(rows, { bootstrap: { blockLength: 1, resamples: 100, seed: 20261005 } });
    const metrics = result.metrics.costs['5bps'];
    assert.equal(metrics.closedExecutedTrades, 1);
    assert.equal(metrics.noFill, 1);
    assert.equal(metrics.pointNetEVPerSelectedEventR, 0.5);
});

test('evaluator rejects duplicate potential event ids and incomplete stress/cost outcomes', () => {
    assert.throws(() => evaluateRows([row({ eventId: 'dup' }), row({ eventId: 'dup' })]), /duplicate/i);
    const missingStress = row({ eventId: 'missing' });
    delete missingStress.outcomes.delay1Bar10Bps;
    assert.throws(() => evaluateRows([missingStress]), /stress|outcome/i);
});

test('unreconstructed delayed stress stays blocked while verified base-cost metrics remain reportable', () => {
    const baseOnly = row({ eventId: 'base-only' });
    delete baseOnly.outcomes.delay1Bar10Bps;
    const result = evaluateRows([baseOnly], { delayedEntryStress: { status: 'blocked', reason: 'source bars unavailable' },
        bootstrap: { blockLength: 1, resamples: 50, seed: 20261005 } });
    assert.equal(result.metrics.costs['5bps'].pointNetEVPerSelectedEventR, 0.5);
    assert.equal(result.metrics.stress.status, 'blocked');
    assert.equal(result.metrics.stress.outcome, null);
    assert.ok(result.decision.gates.some((gate) => gate.id === 'delayed_entry_stress_coverage'
        && gate.status === 'no-go' && /source bars unavailable/.test(gate.reason)));
    assert.equal(result.decision.status, 'no-go');
});

test('censored delayed labels preserve exact reason counts and suppress delayed performance metrics', () => {
    const prepared = row({ eventId: 'censored-delayed' });
    prepared.outcomes.delay1Bar10Bps = { ...prepared.outcomes.delay1Bar10Bps, status: 'censored',
        entryAt: prepared.outcomes.delay1Bar10Bps.scheduledEntryAt, entryPrice: 100,
        exitAt: null, outcomeReason: 'censored_data_gap', stopFirstApplied: null,
        netRByCost: { '0': null, '5': null, '10': null } };
    const result = evaluateRows([prepared], { delayedEntryStress: { status: 'blocked', reason: 'censored delayed label',
        artifactVerified: true }, bootstrap: { blockLength: 1, resamples: 50, seed: 20261005 } });
    assert.equal(result.metrics.stress.status, 'blocked');
    assert.equal(result.metrics.stress.outcome, null);
    assert.equal(result.metrics.stress.portfolio, null);
    assert.deepEqual(result.metrics.stress.delayedStatusCounts, { executed: 0, no_fill: 0, censored: 1 });
    assert.deepEqual(result.metrics.stress.delayedReasonCounts, { censored_data_gap: 1 });
    assert.deepEqual(result.metrics.stress.delayedUnknownReasons, { censored_data_gap: 1 });
    assert.equal(result.decision.gates.find((gate) => gate.id === 'delayed_entry_stress_coverage').status, 'no-go');
});

test('prepared evaluation rows reject raw feature/bar/model payloads', () => {
    const contaminated = row({ eventId: 'private-row' });
    contaminated.featureValues = [1, 2, 3];
    assert.throws(() => evaluateRows([contaminated]), /cannot persist raw market bars, feature vectors/i);
});

test('under-supported bootstrap reports unavailable confidence bounds instead of fabricating them', () => {
    const ci = bootstrapSessionBlockCi([{ sessionDate: '2024-01-02', sum: 0.5, count: 1 }], {
        blockLength: 20, resamples: 2000, seed: 20261005
    });
    assert.equal(ci.status, 'unavailable_insufficient_sessions');
    assert.equal(ci.lower, null);
    assert.equal(ci.upper, null);
});

test('compressed evaluation rows are hash-verified in the same read before acceptance', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'portfolio-eval-hash-'));
    try {
        const bytes = zlib.gzipSync(Buffer.from('{"eventId":"a"}\n{"eventId":"b"}\n'));
        const file = path.join(directory, 'rows.jsonl.gz');
        fs.writeFileSync(file, bytes);
        const sha = crypto.createHash('sha256').update(bytes).digest('hex');
        const observed = [];
        for await (const value of readVerifiedJsonlGzip(file, sha)) observed.push(value.eventId);
        assert.deepEqual(observed, ['a', 'b']);
        await assert.rejects(async () => {
            for await (const _ of readVerifiedJsonlGzip(file, '0'.repeat(64))) { /* consume stream */ }
        }, /SHA-256|changed while/i);
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
});

test('delayed-label artifact hash and exact event-order outcomes are independently verified', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'portfolio-delayed-labels-'));
    try {
        const prepared = row({ eventId: 'delayed-e1' });
        const delayed = prepared.outcomes.delay1Bar10Bps;
        const record = { foldId: prepared.foldId, horizonMinutes: prepared.horizonMinutes, eventId: prepared.eventId,
            status: delayed.status, scheduledEntryAt: delayed.scheduledEntryAt, entryAt: delayed.entryAt,
            entryPrice: delayed.entryPrice, exitAt: delayed.exitAt, outcomeReason: delayed.outcomeReason,
            netRByCost: delayed.netRByCost, stopFirstApplied: delayed.stopFirstApplied };
        const bytes = zlib.gzipSync(Buffer.from(`${JSON.stringify(record)}\n`));
        fs.writeFileSync(path.join(directory, 'delayed-labels.jsonl.gz'), bytes);
        const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
        const delayedEntryStress = { artifact: { fileName: 'delayed-labels.jsonl.gz', sha256, recordCount: 1 },
            rowCount: 1, sourceDataSha256: '1'.repeat(64), labelCodeSha256: '2'.repeat(64) };
        const result = await verifyDelayedLabelArtifact({ runDirectory: directory, delayedEntryStress, rows: [prepared],
            replayedLabels: [record] });
        assert.equal(result.status, 'pass');
        assert.equal(result.recordCount, 1);
        const mismatch = { ...prepared, outcomes: { ...prepared.outcomes, delay1Bar10Bps: {
            ...prepared.outcomes.delay1Bar10Bps, entryPrice: 101
        } } };
        await assert.rejects(() => verifyDelayedLabelArtifact({ runDirectory: directory, delayedEntryStress, rows: [mismatch],
            replayedLabels: [record] }),
            /differs from separately materialized labels/i);
        await assert.rejects(() => verifyDelayedLabelArtifact({ runDirectory: directory, delayedEntryStress, rows: [prepared],
            replayedLabels: [{ ...record, entryPrice: 101 }] }), /independent source-bar replay/i);
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
});

test('delayed-label audit blocks censored outcomes and reports exact status and reason counts', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'portfolio-delayed-censored-'));
    try {
        const prepared = row({ eventId: 'delayed-censored' });
        const delayed = { ...prepared.outcomes.delay1Bar10Bps, status: 'censored',
            entryAt: prepared.outcomes.delay1Bar10Bps.scheduledEntryAt, entryPrice: 100,
            exitAt: null, outcomeReason: 'censored_data_gap', stopFirstApplied: null,
            netRByCost: { '0': null, '5': null, '10': null } };
        prepared.outcomes.delay1Bar10Bps = delayed;
        const record = { foldId: prepared.foldId, horizonMinutes: prepared.horizonMinutes, eventId: prepared.eventId,
            status: delayed.status, scheduledEntryAt: delayed.scheduledEntryAt, entryAt: delayed.entryAt,
            entryPrice: delayed.entryPrice, exitAt: delayed.exitAt, outcomeReason: delayed.outcomeReason,
            netRByCost: delayed.netRByCost, stopFirstApplied: delayed.stopFirstApplied };
        const bytes = zlib.gzipSync(Buffer.from(`${JSON.stringify(record)}\n`));
        fs.writeFileSync(path.join(directory, 'delayed-labels.jsonl.gz'), bytes);
        const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
        const audit = await verifyDelayedLabelArtifact({ runDirectory: directory,
            delayedEntryStress: { artifact: { fileName: 'delayed-labels.jsonl.gz', sha256, recordCount: 1 },
                rowCount: 1, sourceDataSha256: '3'.repeat(64), labelCodeSha256: '4'.repeat(64) }, rows: [prepared],
            replayedLabels: [record] });
        assert.equal(audit.status, 'blocked');
        assert.deepEqual(audit.statusCounts, { executed: 0, no_fill: 0, censored: 1 });
        assert.deepEqual(audit.reasonCounts, { censored_data_gap: 1 });
        assert.deepEqual(audit.unknownReasons, { censored_data_gap: 1 });
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
});

test('delayed-label audit keeps a missing scheduled interval as a rule-defined no-fill', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'portfolio-delayed-gap-'));
    try {
        const prepared = row({ eventId: 'delayed-gap' });
        const delayed = { ...prepared.outcomes.delay1Bar10Bps, status: 'no_fill', entryAt: null, entryPrice: null,
            exitAt: null, outcomeReason: 'no_fill_next_bar_gap', stopFirstApplied: null,
            netRByCost: { '0': 0, '5': 0, '10': 0 } };
        prepared.outcomes.delay1Bar10Bps = delayed;
        const record = { foldId: prepared.foldId, horizonMinutes: prepared.horizonMinutes, eventId: prepared.eventId,
            status: delayed.status, scheduledEntryAt: delayed.scheduledEntryAt, entryAt: delayed.entryAt,
            entryPrice: delayed.entryPrice, exitAt: delayed.exitAt, outcomeReason: delayed.outcomeReason,
            netRByCost: delayed.netRByCost, stopFirstApplied: delayed.stopFirstApplied };
        const bytes = zlib.gzipSync(Buffer.from(`${JSON.stringify(record)}\n`));
        fs.writeFileSync(path.join(directory, 'delayed-labels.jsonl.gz'), bytes);
        const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
        const audit = await verifyDelayedLabelArtifact({ runDirectory: directory,
            delayedEntryStress: { artifact: { fileName: 'delayed-labels.jsonl.gz', sha256, recordCount: 1 },
                rowCount: 1, sourceDataSha256: '5'.repeat(64), labelCodeSha256: '6'.repeat(64) }, rows: [prepared],
            replayedLabels: [record] });
        assert.equal(audit.status, 'pass');
        assert.deepEqual(audit.statusCounts, { executed: 0, no_fill: 1, censored: 0 });
        assert.deepEqual(audit.reasonCounts, { no_fill_next_bar_gap: 1 });
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
});

test('full source join audit checks canonical shard order, every shard hash, ordinals, and event/feature sequence equality', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'portfolio-eval-source-join-'));
    try {
        const eventPath = path.join(root, 'data', 'events-v1', 'symbol=AAPL', 'session=2024-01-02.jsonl');
        const featurePath = path.join(root, 'data', 'features-v1', 'symbol=AAPL', 'session=2024-01-02.jsonl.gz');
        fs.mkdirSync(path.dirname(eventPath), { recursive: true });
        fs.mkdirSync(path.dirname(featurePath), { recursive: true });
        const eventRows = [
            { eventId: 'event-a', labelEndAt: '2024-01-02T15:00:00.000Z' },
            { eventId: 'event-b', labelEndAt: '2024-01-02T15:05:00.000Z' }
        ];
        const eventBytes = Buffer.from(`${eventRows.map((item) => JSON.stringify(item)).join('\n')}\n`);
        const featureGroups = [{ eventIds: ['event-a', 'event-b'], eventOrdinals: [0, 1], eventAudit: eventRows.map((item) => ({
            eventId: item.eventId, labelEndAt: item.labelEndAt
        })) }];
        const featureBytes = zlib.gzipSync(Buffer.from(`${JSON.stringify(featureGroups[0])}\n`));
        fs.writeFileSync(eventPath, eventBytes);
        fs.writeFileSync(featurePath, featureBytes);
        const eventSha = crypto.createHash('sha256').update(eventBytes).digest('hex');
        const featureSha = crypto.createHash('sha256').update(featureBytes).digest('hex');
        const sequenceSha = crypto.createHash('sha256').update('event-a\nevent-b\n').digest('hex');
        const rights = { externalSharing: false, modelWeightsRetained: false, appForecastApproved: false };
        const events = { rights, eventShardCount: 1, counts: { eventRows: 2 }, eventShards: [{
            path: 'symbol=AAPL/session=2024-01-02.jsonl', rows: 2, sha256: eventSha
        }] };
        const features = { rights, featureContract: { pack: 'F3' }, eventJoinAudit: { exactOneToOne: true,
            exactEventIdOrder: true, fullDataset: true, eventRows: 2, joinedEventIds: 2, featureGroups: 1,
            eventIdSequenceSha256: sequenceSha }, eventShards: [{ path: 'symbol=AAPL/session=2024-01-02.jsonl.gz',
            rows: 1, eventRows: 2, sha256: featureSha, eventShardPath: events.eventShards[0].path, eventShardSha256: eventSha }] };
        const joinAudit = { fullEventIdSequenceSha256: sequenceSha, fullFeatureIdSequenceSha256: sequenceSha };
        const result = await verifyFullEventFeatureSequence({ root, eventManifestPath: 'data/events-v1/manifest.json',
            events, featureManifestPath: 'data/features-v1/manifest.json', features, joinAudit });
        assert.equal(result.eventRows, 2);
        assert.equal(result.featureGroups, 1);
        assert.equal(result.eventIdSequenceSha256, sequenceSha);
        await assert.rejects(() => verifyFullEventFeatureSequence({ root, eventManifestPath: 'data/events-v1/manifest.json',
            events, featureManifestPath: 'data/features-v1/manifest.json', features,
            joinAudit: { ...joinAudit, fullFeatureIdSequenceSha256: '0'.repeat(64) } }), /sequence digest/i);
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test('prepared outer join rechecks OOS labels, decision provenance, row order, and paired feature sequence', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'portfolio-eval-outer-join-'));
    try {
        const eventId = 'event-outer';
        const identity = { foldId: 'fold-1', candidateId: 'C01', horizonMinutes: 15, eventId,
            symbol: 'AAPL', sessionDate: '2024-01-02', signalAt: '2024-01-02T14:30:00.000Z',
            setupId: 'breakout_retest', side: 'long' };
        const oos = { ...identity, role: 'outer-validation', status: 'executed', target: 1, netR: 0.5,
            probability: 0.8, calibrated: false, netRByCost: { '0': 0.55, '5': 0.5, '10': 0.45 },
            targetNetPositiveByCost: { '0': true, '5': true, '10': true },
            exitAt: '2024-01-02T14:45:00.000Z', labelEndAt: '2024-01-02T14:45:00.000Z' };
        const decision = { schemaVersion: 'short-term-outer-decision-v1', ...identity, rawProbability: 0.8,
            calibratedProbability: 0.8, calibrated: false, threshold: 0.75, action: 'take', actionReason: 'threshold_pass' };
        const rowData = { ...decision, featureEventId: eventId, probability: 0.8, selected: true,
            target: 1, exitAt: oos.exitAt, labelEndAt: oos.labelEndAt, oosSourceSha256: '1'.repeat(64),
            decisionSourceSha256: '2'.repeat(64), targetNetPositiveByCost: oos.targetNetPositiveByCost,
            netRByCost: oos.netRByCost,
            outcomes: { cost0: outcome(0.55, 'executed'), cost5: outcome(0.5, 'executed'),
                cost10: outcome(0.45, 'executed'), delay1Bar10Bps: outcome(0.4, 'executed',
                    '2024-01-02T14:40:00.000Z', '2024-01-02T14:50:00.000Z') } };
        const gzip = (value) => zlib.gzipSync(Buffer.from(`${JSON.stringify(value)}\n`));
        const oosBytes = gzip(oos), decisionBytes = gzip(decision);
        fs.writeFileSync(path.join(directory, 'oos.jsonl.gz'), oosBytes);
        fs.writeFileSync(path.join(directory, 'decisions.jsonl.gz'), decisionBytes);
        const oosSha = crypto.createHash('sha256').update(oosBytes).digest('hex');
        const decisionSha = crypto.createHash('sha256').update(decisionBytes).digest('hex');
        rowData.oosSourceSha256 = oosSha;
        rowData.decisionSourceSha256 = decisionSha;
        const sequenceSha = crypto.createHash('sha256').update(`${eventId}\n`).digest('hex');
        const result = await verifyPreparedOuterJoins({ runDirectory: directory, rows: [rowData],
            outerSources: [{ ...identity, oos: { fileName: 'oos.jsonl.gz', sha256: oosSha, recordCount: 1 },
                decisions: { fileName: 'decisions.jsonl.gz', sha256: decisionSha, recordCount: 1 } }],
            joinAudit: { outerEventIdSequenceSha256: sequenceSha, outerFeatureIdSequenceSha256: sequenceSha } });
        assert.equal(result.joinedRows, 1);
        assert.equal(result.eventIdSequenceSha256, sequenceSha);
        const wrongOrderRows = [{ ...rowData, eventId: 'different' }];
        await assert.rejects(() => verifyPreparedOuterJoins({ runDirectory: directory, rows: wrongOrderRows,
            outerSources: [{ ...identity, oos: { fileName: 'oos.jsonl.gz', sha256: oosSha, recordCount: 1 },
                decisions: { fileName: 'decisions.jsonl.gz', sha256: decisionSha, recordCount: 1 } }],
            joinAudit: { outerEventIdSequenceSha256: sequenceSha, outerFeatureIdSequenceSha256: sequenceSha } }), /preserve frozen outer source order/i);
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
});

test('no-go artifacts disclose missing evidence without emitting performance numbers and are write-once', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'portfolio-eval-nogo-'));
    try {
        const evaluation = createNoGoEvaluation('T26 outer rows are not available yet', 'outer_rows_missing');
        assert.equal(evaluation.decision.status, 'no-go');
        assert.equal(evaluation.metrics, null);
        const files = writeEvaluationArtifacts(directory, evaluation, { runId: 'synthetic-test-only', createdAt: '2026-01-01T00:00:00.000Z' });
        assert.deepEqual([path.basename(files.evaluationPath), path.basename(files.decisionPath), path.basename(files.reportPath)],
            ['evaluation.json', 'promotion-decision.json', 'report.md']);
        const saved = JSON.parse(fs.readFileSync(files.evaluationPath, 'utf8'));
        assert.equal(saved.metrics, null);
        assert.throws(() => writeEvaluationArtifacts(directory, evaluation), /immutable evaluation output/i);
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
});
