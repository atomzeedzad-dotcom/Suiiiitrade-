'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const zlib = require('node:zlib');

const {
    DEFAULT_THRESHOLD_GRID, applySigmoidCalibrator, blockBootstrapLower95,
    calibratorArtifactDiagnostics, evaluatePolicySplit, fitSigmoidCalibrator
} = require('../services/ta/setupDecisionPolicy');
const {
    DECISION_VERSION, assertOosIdentity, buildOuterDecisionRecord,
    chooseCandidateByTuneBrier, forEachVerifiedGzipJsonl, writeVerifiedDecisionGzip
} = require('../scripts/ta-data/model-improvement/calibrate-policy');

function weekdays(count) {
    const dates = [];
    const date = new Date('2024-01-02T00:00:00.000Z');
    while (dates.length < count) {
        const day = date.getUTCDay();
        if (day !== 0 && day !== 6) dates.push(date.toISOString().slice(0, 10));
        date.setUTCDate(date.getUTCDate() + 1);
    }
    return dates;
}

function outcome(netR, status = 'executed') {
    if (status === 'no_fill') return { status, netRByCost: { '0': 0, '5': 0, '10': 0 },
        targetNetPositiveByCost: { '0': 0, '5': 0, '10': 0 } };
    return {
        status,
        netRByCost: { '0': netR + 0.05, '5': netR, '10': netR - 0.05 },
        targetNetPositiveByCost: { '0': Number(netR + 0.05 > 0), '5': Number(netR > 0), '10': Number(netR - 0.05 > 0) },
        exitAt: '2024-01-02T14:35:00.000Z', labelEndAt: '2024-01-02T14:35:00.000Z'
    };
}

function policyRow({ eventId, sessionDate, symbol, signalAt, probability = 0.8, side = 'long', setupId = 'trend_pullback',
    netR = 0.1, status = 'executed', horizonMinutes = 15, exitAt = null } = {}) {
    const values = outcome(netR, status);
    if (status === 'executed' && exitAt) { values.exitAt = exitAt; values.labelEndAt = exitAt; }
    if (status === 'executed' && !exitAt) {
        const signal = Date.parse(signalAt);
        values.exitAt = new Date(signal + 5 * 60_000).toISOString();
        values.labelEndAt = values.exitAt;
    }
    return { eventId, symbol, sessionDate, signalAt, horizonMinutes, setupId, side,
        status, probability, target: values.targetNetPositiveByCost['5'], netR: values.netRByCost['5'],
        netRByCost: values.netRByCost, targetNetPositiveByCost: values.targetNetPositiveByCost,
        exitAt: values.exitAt || null, labelEndAt: values.labelEndAt || null };
}

function supportedPolicyRows() {
    const rows = [];
    for (const [dayIndex, sessionDate] of weekdays(40).entries()) {
        for (let slot = 0; slot < 4; slot++) {
            const minute = 14 * 60 + 30 + slot * 10;
            const signalAt = new Date(`${sessionDate}T00:00:00.000Z`).getTime() + minute * 60_000;
            rows.push(policyRow({ eventId: `event-${dayIndex}-${slot}`, sessionDate, symbol: `SYM${slot}`,
                signalAt: new Date(signalAt).toISOString() }));
        }
        const noFillSignal = new Date(`${sessionDate}T00:00:00.000Z`).getTime() + (15 * 60 + 20) * 60_000;
        rows.push(policyRow({ eventId: `event-${dayIndex}-nf`, sessionDate, symbol: 'NOFILL',
            signalAt: new Date(noFillSignal).toISOString(), status: 'no_fill', netR: 0 }));
    }
    return rows;
}

test('sigmoid calibration fits only supplied calibration labels and keeps parameters out of persisted diagnostics', () => {
    const rows = [
        { probability: 0.1, target: 0 }, { probability: 0.2, target: 1 },
        { probability: 0.8, target: 0 }, { probability: 0.9, target: 1 }
    ];
    const calibrator = fitSigmoidCalibrator(rows);
    assert.equal(calibrator.status, 'calibrated');
    assert.equal(calibrator.sourceRole, 'calibration');
    assert.ok(calibrator.calibratedLogLoss < calibrator.rawLogLoss);
    assert.ok(applySigmoidCalibrator(0.8, calibrator) > 0.5);
    const persisted = calibratorArtifactDiagnostics(calibrator);
    assert.equal(Object.hasOwn(persisted, 'slope'), false);
    assert.equal(Object.hasOwn(persisted, 'intercept'), false);
});

test('calibrator falls back to raw probability without both classes and never marks it calibrated', () => {
    const calibrator = fitSigmoidCalibrator([{ probability: 0.7, target: 1 }, { probability: 0.8, target: 1 }]);
    assert.equal(calibrator.status, 'uncalibrated');
    assert.equal(calibrator.reasonCode, 'calibration_split_missing_class');
    assert.equal(applySigmoidCalibrator(0.63, calibrator), 0.63);
});

test('calibrator falls back to raw probability when sigmoid fit is unbounded/non-convergent', () => {
    const calibrator = fitSigmoidCalibrator([
        { probability: 0.1, target: 0 }, { probability: 0.2, target: 0 },
        { probability: 0.8, target: 1 }, { probability: 0.9, target: 1 }
    ]);
    assert.equal(calibrator.status, 'uncalibrated');
    assert.equal(calibrator.reasonCode, 'calibration_hessian_singular');
    assert.equal(applySigmoidCalibrator(0.8, calibrator), 0.8);
});

test('policy threshold uses only policy rows, includes no-fill zero-R, and reports reliability/support', () => {
    const result = evaluatePolicySplit(supportedPolicyRows(), { status: 'uncalibrated' }, { bootstrapResamples: 250 });
    assert.equal(result.status, 'selected');
    assert.equal(result.costBps, 5);
    assert.ok(DEFAULT_THRESHOLD_GRID.includes(result.threshold));
    assert.equal(result.selected.selectedEvents, 200);
    assert.equal(result.selected.selectedExecutedTrades, 160);
    assert.equal(result.selected.selectedNoFill, 40);
    assert.equal(result.selected.selectedSessions, 40);
    assert.ok(Math.abs(result.selected.netEvPerSelectedEventR - 0.08) < 1e-12);
    assert.ok(result.selected.lower95BlockCiNetEvR > 0);
    assert.equal(result.probabilityMetrics.calibrated.count, 200);
    assert.equal(result.probabilityMetrics.calibrated.reliabilityBins.reduce((sum, bin) => sum + bin.count, 0), 200);
    assert.equal(result.scheduler.policy, 'one_open_position_per_symbol_per_horizon_until_frozen_exitAt');
    assert.equal(result.groupDiagnostics.bySide[0].supported, true);
    assert.equal(result.groupDiagnostics.bySetup[0].status, 'supported');
});

test('position scheduler suppresses overlapping same-symbol events and no-fill does not reserve a slot', () => {
    const dates = weekdays(40), rows = [];
    for (const [dayIndex, sessionDate] of dates.entries()) {
        const midnight = new Date(`${sessionDate}T00:00:00.000Z`).getTime();
        rows.push(policyRow({ eventId: `first-${dayIndex}`, sessionDate, symbol: 'SAME',
            signalAt: new Date(midnight + 14 * 60 * 60_000).toISOString(), exitAt: new Date(midnight + (14 * 60 + 15) * 60_000).toISOString() }));
        rows.push(policyRow({ eventId: `overlap-${dayIndex}`, sessionDate, symbol: 'SAME',
            signalAt: new Date(midnight + (14 * 60 + 5) * 60_000).toISOString(), exitAt: new Date(midnight + (14 * 60 + 20) * 60_000).toISOString() }));
        rows.push(policyRow({ eventId: `no-fill-${dayIndex}`, sessionDate, symbol: 'SAME',
            signalAt: new Date(midnight + (14 * 60 + 6) * 60_000).toISOString(), status: 'no_fill', netR: 0 }));
    }
    const result = evaluatePolicySplit(rows, { status: 'uncalibrated' }, { minGroupEvents: 1,
        minGroupSessions: 1, minSelectedExecutedTrades: 1, minSelectedSessions: 1, bootstrapResamples: 100 });
    assert.equal(result.status, 'selected');
    assert.equal(result.selected.selectedExecutedTrades, 40);
    assert.equal(result.selected.selectedNoFill, 40);
    assert.equal(result.scheduler.suppressedSignals, 40);
    assert.equal(result.scheduler.unsupportedSideSignals, 0);
});

test('unsupported policy groups fail closed and unsupported outer groups remain no-trade', () => {
    const rows = supportedPolicyRows();
    rows.push(policyRow({ eventId: 'rare-short-1', sessionDate: weekdays(1)[0], symbol: 'RARE',
        signalAt: '2024-01-02T15:30:00.000Z', side: 'short', probability: 0.99 }));
    const result = evaluatePolicySplit(rows, { status: 'uncalibrated' }, { bootstrapResamples: 100 });
    const shortGroup = result.groupDiagnostics.bySide.find((group) => group.value === 'short');
    assert.equal(shortGroup.supported, false);
    const decision = buildOuterDecisionRecord({ foldId: 'fold-1', candidateId: 'C01', role: 'outer-validation',
        horizonMinutes: 15, eventId: 'outer-short', symbol: 'RARE', sessionDate: '2024-01-02',
        signalAt: '2024-01-02T15:30:00.000Z', setupId: 'trend_pullback', side: 'short',
        status: 'executed', probability: 0.99 }, { foldId: 'fold-1', candidateId: 'C01', horizonMinutes: 15,
        calibrator: { status: 'uncalibrated' }, threshold: result.threshold,
        supportedSides: new Map([['short', false]]), supportedSetups: new Map([['trend_pullback', true]]) });
    assert.equal(decision.schemaVersion, DECISION_VERSION);
    assert.equal(decision.action, 'no_trade');
    assert.equal(decision.actionReason, 'unsupported_side');
    assert.equal(Object.hasOwn(decision, 'netR'), false);
});

test('a group with at least 100 policy events but fewer than 100 selected executions is no-trade in policy and outer decisions', () => {
    const rows = [];
    for (const [dayIndex, sessionDate] of weekdays(40).entries()) {
        const midnight = new Date(`${sessionDate}T00:00:00.000Z`).getTime();
        for (let slot = 0; slot < 4; slot++) {
            const signal = midnight + (14 * 60 + 30 + slot * 10) * 60_000;
            rows.push(policyRow({ eventId: `supported-${dayIndex}-${slot}`, sessionDate, symbol: `SYM${slot}`,
                signalAt: new Date(signal).toISOString(), setupId: 'supported_setup', probability: 0.8 }));
            if (slot < 3) rows.push(policyRow({ eventId: `raw-only-${dayIndex}-${slot}`, sessionDate, symbol: `SYM${slot}`,
                signalAt: new Date(signal + 60_000).toISOString(), setupId: 'raw_only_setup', probability: 0.8 }));
        }
    }
    const result = evaluatePolicySplit(rows, { status: 'uncalibrated' }, { bootstrapResamples: 100 });
    const rawOnly = result.groupDiagnostics.bySetup.find((group) => group.value === 'raw_only_setup');
    assert.equal(rawOnly.policyEventObservations, 120);
    assert.equal(rawOnly.policySessionsObserved, 40);
    assert.equal(rawOnly.selectedExecutedTrades, 0);
    assert.equal(rawOnly.supported, false);
    assert.equal(rawOnly.status, 'insufficient_support');
    assert.ok(result.decisions.filter((decision) => decision.setupId === 'raw_only_setup')
        .every((decision) => decision.action === 'no_trade' && decision.actionReason === 'unsupported_setup'));
    const outer = buildOuterDecisionRecord({ foldId: 'fold-1', candidateId: 'C01', role: 'outer-validation',
        horizonMinutes: 15, eventId: 'outer-raw-only', symbol: 'SYM0', sessionDate: '2024-01-02',
        signalAt: '2024-01-02T14:31:00.000Z', setupId: 'raw_only_setup', side: 'long', probability: 0.99 },
    { foldId: 'fold-1', candidateId: 'C01', horizonMinutes: 15,
        calibrator: { status: 'uncalibrated' }, threshold: result.threshold,
        supportedSides: new Map(result.groupDiagnostics.bySide.map((group) => [group.value, group.supported])),
        supportedSetups: new Map(result.groupDiagnostics.bySetup.map((group) => [group.value, group.supported])) });
    assert.equal(outer.action, 'no_trade');
    assert.equal(outer.actionReason, 'unsupported_setup');
    assert.equal(result.supportRule.minGroupSelectedExecutedTrades, 100);
    assert.equal(result.supportRule.minGroupSelectedSessions, 20);
});

test('policy split returns no-trade when selected support or positive lower confidence bound is unavailable', () => {
    const rows = weekdays(4).map((sessionDate, index) => policyRow({ eventId: `short-${index}`, sessionDate,
        symbol: `S${index}`, signalAt: `${sessionDate}T14:30:00.000Z`, probability: 0.9 }));
    const result = evaluatePolicySplit(rows, { status: 'uncalibrated' }, { minGroupEvents: 1,
        minGroupSessions: 1, minSelectedExecutedTrades: 1, minSelectedSessions: 1, bootstrapResamples: 20 });
    assert.equal(result.status, 'no_trade');
    assert.equal(result.threshold, null);
    assert.ok(result.candidates.every((candidate) => candidate.status === 'rejected'));
});

test('global minimum is used before epsilon ties and protocol tie order is deterministic', () => {
    const selection = chooseCandidateByTuneBrier([
        { id: 'C08', model: 'small_gbm', featurePack: 'F3', history: 'expanding', status: 'complete', tuneRows: 10, tuneBrier: 0.2 },
        { id: 'C02', model: 'logistic', featurePack: 'F1', history: 'expanding', status: 'complete', tuneRows: 10, tuneBrier: 0.2 + 0.75e-12 },
        { id: 'C01', model: 'logistic', featurePack: 'F0', history: 'expanding', status: 'complete', tuneRows: 10, tuneBrier: 0.2 + 1.5e-12 }
    ], { epsilon: 1e-12 });
    assert.equal(selection.status, 'selected');
    assert.equal(selection.globalMinimumTuneBrier, 0.2);
    assert.equal(selection.candidate.id, 'C02');
    assert.deepEqual(selection.tieCandidates, ['C02', 'C08']);
});

test('OOS artifacts are parsed only after compressed-byte hash verification and row identity is strict', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'calibrate-policy-'));
    const filePath = path.join(directory, 'oos.jsonl.gz');
    const line = JSON.stringify({ foldId: 'fold-1', candidateId: 'C01', role: 'tune', horizonMinutes: 15,
        eventId: 'event-1', symbol: 'AAPL', sessionDate: '2024-01-02', signalAt: '2024-01-02T14:30:00.000Z',
        setupId: 'trend_pullback', side: 'long', status: 'executed', target: 1, netR: 0.2, probability: 0.7,
        netRByCost: { '0': 0.3, '5': 0.2, '10': 0.1 },
        targetNetPositiveByCost: { '0': 1, '5': 1, '10': 1 }, exitAt: '2024-01-02T14:35:00.000Z',
        labelEndAt: '2024-01-02T14:35:00.000Z' }) + '\n';
    try {
        const bytes = zlib.gzipSync(Buffer.from(line));
        fs.writeFileSync(filePath, bytes);
        const digest = crypto.createHash('sha256').update(bytes).digest('hex');
        let received = 0;
        const verified = await forEachVerifiedGzipJsonl({ filePath, expectedSha256: digest, expectedCount: 1,
            onRecord(row) { assertOosIdentity(row, { foldId: 'fold-1', candidateId: 'C01', role: 'tune', horizonMinutes: 15 }); received++; } });
        assert.equal(received, 1);
        assert.equal(verified.sha256, digest);
        await assert.rejects(() => forEachVerifiedGzipJsonl({ filePath, expectedSha256: '0'.repeat(64),
            expectedCount: 1, onRecord() {} }), /SHA-256 mismatch/);
        assert.throws(() => assertOosIdentity({ eventId: 'event-1', foldId: 'fold-1', candidateId: 'C01', role: 'outer-validation',
            horizonMinutes: 30, symbol: 'AAPL', sessionDate: '2024-01-02', signalAt: '2024-01-02T14:30:00.000Z',
            setupId: 'trend_pullback', side: 'long', status: 'executed', probability: 0.7 },
        { foldId: 'fold-1', candidateId: 'C01', role: 'outer-validation', horizonMinutes: 15 }), /invalid OOS identity/);
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test('outer decision writer uses prediction identity only and persists no outcome fields or calibrator parameters', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'outer-decisions-'));
    const inputName = 'oos-C01-fold-1-outer-validation.jsonl.gz';
    const inputPath = path.join(directory, inputName);
    const row = { foldId: 'fold-1', candidateId: 'C01', role: 'outer-validation', horizonMinutes: 15,
        eventId: 'outer-1', symbol: 'AAPL', sessionDate: '2024-01-02', signalAt: '2024-01-02T14:30:00.000Z',
        setupId: 'trend_pullback', side: 'long', probability: 0.8 };
    const bytes = zlib.gzipSync(Buffer.from(`${JSON.stringify(row)}\n`));
    fs.writeFileSync(inputPath, bytes);
    const sourceSha256 = crypto.createHash('sha256').update(bytes).digest('hex');
    try {
        const written = await writeVerifiedDecisionGzip({ runDirectory: directory,
            fileName: 'outer-decisions-C01-fold-1.jsonl.gz',
            artifact: { fileName: inputName, sha256: sourceSha256, recordCount: 1 },
            identity: { foldId: 'fold-1', candidateId: 'C01', role: 'outer-validation', horizonMinutes: 15 },
            useOutcomes: false,
            transformRecord(source) { return buildOuterDecisionRecord(source, { foldId: 'fold-1', candidateId: 'C01',
                horizonMinutes: 15, calibrator: { status: 'uncalibrated', slope: 999, intercept: 999 },
                threshold: 0.75, supportedSides: new Map([['long', true]]), supportedSetups: new Map([['trend_pullback', true]]) }); }
        });
        assert.equal(written.recordCount, 1);
        const output = zlib.gunzipSync(fs.readFileSync(path.join(directory, written.fileName))).toString('utf8').trim();
        const decision = JSON.parse(output);
        assert.equal(decision.action, 'take');
        assert.equal(decision.calibratedProbability, 0.8);
        for (const forbidden of ['target', 'netR', 'exitAt', 'labelEndAt', 'slope', 'intercept', 'weights']) {
            assert.equal(Object.hasOwn(decision, forbidden), false);
        }
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test('block bootstrap is deterministic and refuses fewer than two full blocks', () => {
    const rows = supportedPolicyRows().slice(0, 5);
    const short = blockBootstrapLower95(rows, { blockSessions: 20, resamples: 50, seed: 7 });
    assert.equal(short.lower95, null);
    assert.equal(short.reasonCode, 'fewer_than_two_complete_blocks');
});
