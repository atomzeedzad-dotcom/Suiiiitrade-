'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const protocolRoot = path.resolve(__dirname, '../data/ta/model-improvement');
const protocolV1Path = path.join(protocolRoot, 'protocol-v1.json');
const protocolV2Path = path.join(protocolRoot, 'protocol-v2.json');
const learners = require('../scripts/ta-data/model-improvement/learners');

function makeRows(count, rawFeatureValues, targetForIndex = (index) => Number(index % 2 === 0)) {
    return Array.from({ length: count }, (_, index) => ({
        target: targetForIndex(index),
        features: rawFeatureValues(index)
    }));
}

function makeMatrixRows(count, featureNames = ['x']) {
    return makeRows(count, (index) => ({ x: (index - count / 2) / 10 }),
        (index) => Number(index >= count / 2));
}

function executedEvent(overrides = {}) {
    return {
        signalAt: '2024-01-02T15:00:00.000Z',
        featureCutoffAt: '2024-01-02T15:00:00.000Z',
        labelEndAt: '2024-01-02T15:15:00.000Z',
        status: 'executed',
        executed: true,
        outcomeReason: 'timeout',
        netRByCost: { '5': 0.25 },
        targetNetPositiveByCost: { '5': true },
        targetNetPositive: true,
        ...overrides
    };
}

function noFillEvent(outcomeReason = 'no_fill_entry_gap_through_stop', overrides = {}) {
    return {
        signalAt: '2024-01-02T15:00:00.000Z',
        featureCutoffAt: '2024-01-02T15:00:00.000Z',
        labelEndAt: '2024-01-02T15:05:00.000Z',
        status: 'no_fill',
        executed: false,
        outcomeReason,
        netRByCost: { '5': 0 },
        targetNetPositiveByCost: { '5': false },
        targetNetPositive: false,
        ...overrides
    };
}

const sameSessionBlock = {
    startTimestamp: '2024-01-02T14:00:00.000Z',
    endTimestampExclusive: '2024-01-02T22:00:00.000Z'
};

test('protocol-v2 is an immutable v1 overlay with the same research scope and lineage hash', () => {
    const v1Bytes = fs.readFileSync(protocolV1Path);
    const v1 = JSON.parse(v1Bytes.toString('utf8'));
    const v2 = JSON.parse(fs.readFileSync(protocolV2Path, 'utf8'));

    assert.equal(v2.parentProtocolPath, 'data/ta/model-improvement/protocol-v1.json');
    assert.equal(v2.parentProtocolSha256, crypto.createHash('sha256').update(v1Bytes).digest('hex'));
    assert.deepEqual(v2.candidates, v1.candidates);
    assert.deepEqual(v2.training.candidates, v1.training.candidates);
    assert.deepEqual(v2.target, v1.target);
    assert.deepEqual(v2.execution, v1.execution);
    assert.deepEqual(v2.metrics, v1.metrics);
});

test('protocol-v2 freezes fit-only nullable preprocessing and doubled interleaved feature widths', () => {
    const v2 = JSON.parse(fs.readFileSync(protocolV2Path, 'utf8'));
    const prep = v2.training.preprocessing;

    assert.equal(prep.imputation.statistic, 'median');
    assert.equal(prep.imputation.fitRowsOnly, true);
    assert.equal(prep.imputation.allNullFitFeatureValue, 0);
    assert.deepEqual(prep.transformedColumnOrder, ['raw_feature', 'raw_feature__available']);
    assert.equal(prep.standardization.fitRowsOnly, true);
    assert.equal(prep.standardization.constantColumnScale, 1);
    assert.equal(prep.standardization.scaleFloor, 1e-12);
    assert.equal(prep.standardization.scaleBelowFloorUses, 1);
    assert.equal(prep.transformedWidthMultiplier, 2);
    assert.equal(v2.training.labelEligibility.primaryTarget, "targetNetPositiveByCost['5']");
    assert.equal(v2.training.labelEligibility.validateTopLevelAlias, true);
    assert.equal(v2.training.labelEligibility.excludeOutcomeReasons.includes('no_fill_next_bar_gap'), true);
});

test('protocol-v2 selection is fold-local tune Brier with deterministic candidate and 30m pack ties', () => {
    const v2 = JSON.parse(fs.readFileSync(protocolV2Path, 'utf8'));
    const selection = v2.training.foldLocalSelection;

    assert.equal(selection.metric, 'tune Brier score');
    assert.equal(selection.tieEpsilonAbsolute, 1e-12);
    assert.deepEqual(selection.candidateIdsByHorizon['15'], ['C01', 'C02', 'C03', 'C04', 'C05', 'C06', 'C07', 'C08', 'C11', 'C12']);
    assert.deepEqual(selection.candidateIdsByHorizon['30'], ['C09', 'C10']);
    assert.deepEqual(selection.thirtyMinutePackSourceCandidateIdsByFamily, {
        logistic: ['C01', 'C02', 'C03', 'C04', 'C11'],
        small_gbm: ['C05', 'C06', 'C07', 'C08', 'C12']
    });
    assert.equal(selection.thirtyMinuteFeaturePackSource, 'best same-family 15m raw F0-F3 pack by tune Brier');
    assert.equal(selection.thirtyMinutePackTieBreak, 'smaller raw feature pack first');
    assert.deepEqual(selection.thirtyMinutePackTieBreakOrder, ['F0', 'F1', 'F2', 'F3', 'expanding', 'rolling_2y', 'rolling_5y', 'candidate_id_ascending']);
    assert.deepEqual(selection.tieBreakOrder, ['logistic', 'small_gbm', 'expanding', 'rolling_2y', 'rolling_5y', 'candidate_id_ascending']);
    assert.equal(selection.outerWindowMetricUse, 'never_select');
});

test('protocol-v2 names the actual learner knobs and fixed-step refit policy', () => {
    const v2 = JSON.parse(fs.readFileSync(protocolV2Path, 'utf8'));
    const config = v2.training.learnerConfigurations;

    assert.equal(config.logistic.relativeTolerance, 1e-6);
    assert.equal(Object.hasOwn(config.logistic, 'relativeLossChange'), false);
    assert.equal(config.smallGbm.patience, 8);
    assert.equal(config.smallGbm.minLeaf.rule, 'max(30, ceil(0.005*nFit))');
    assert.equal(v2.training.refit.logistic, 'refit on fit+tune using the selected fixed gradient-step count');
    assert.equal(v2.training.refit.smallGbm, 'refit on fit+tune using the selected fixed round count');
    assert.equal(v2.training.modelPersistence, 'in_memory_only_no_serialization');
});

test('protocol-v2 rolling windows use fold-local anchors and become unavailable when coverage is short', () => {
    const v2 = JSON.parse(fs.readFileSync(protocolV2Path, 'utf8'));
    const rolling = v2.training.rollingHistory;

    assert.equal(rolling.selectionAnchor, 'immediately_before_tune_start');
    assert.equal(rolling.refitAnchor, 'immediately_before_calibration_start');
    assert.equal(rolling.windowType, 'calendar_years');
    assert.equal(rolling.insufficientCoverage, 'mark_fold_candidate_unavailable');
    assert.equal(rolling.shorteningAllowed, false);
});

test('fit-only preprocessing median-imputes nullable values, interleaves masks, and standardizes from fit rows', () => {
    const fitRows = [
        { target: 0, features: { x: 1, flat: 7, empty: null } },
        { target: 1, features: { x: null, flat: 7, empty: undefined } },
        { target: 0, features: { x: 5, flat: 7, empty: null } }
    ];
    const tuneRows = [{ target: 1, features: { x: 101, flat: 70, empty: null } }];
    const preprocessor = learners.fitFeaturePreprocessor(fitRows, ['x', 'flat', 'empty']);
    const fit = preprocessor.transform(fitRows);
    const tune = preprocessor.transform(tuneRows);

    assert.deepEqual(preprocessor.featureNames, ['x', 'x__available', 'flat', 'flat__available', 'empty', 'empty__available']);
    assert.deepEqual(preprocessor.medians, { x: 3, flat: 7, empty: 0 });
    assert.equal(fit.nFeatures, 6);
    assert.equal(tune.nFeatures, 6);
    assert.equal(preprocessor.standardizer.scales[2], 1);
    assert.ok(Math.abs(fit.x[1] - Math.sqrt(0.5)) < 1e-6);
    assert.ok(Math.abs(fit.x[7] + Math.sqrt(2)) < 1e-6);
    assert.equal(fit.x[3], 0);
    assert.equal(fit.x[5], 0);
    assert.ok(tune.x[0] > 30);
    assert.ok(tune.x[2] > 30);
});

test('combined refit matrices preserve the input typed-array width for memory control', () => {
    const fit = learners.buildMatrix([
        { target: 0, features: { x: -1 } }, { target: 1, features: { x: 1 } }
    ], ['x']);
    const tune = learners.buildMatrix([{ target: 0, features: { x: -2 } }], ['x']);
    const combined = learners.combineAlignedMatrices(fit, tune);
    assert.ok(combined.x instanceof Float32Array);
    assert.deepEqual([...combined.x], [-1, 1, -2]);
});

test('executed labels use five-basis-point nested targets and require top-level target agreement', () => {
    const label = learners.prepareTrainingLabel(executedEvent());
    assert.deepEqual(label, { eligible: true, reasonCode: null, target: 1, netR: 0.25 });
    assert.throws(() => learners.prepareTrainingLabel(executedEvent({ targetNetPositive: false })), /target.*agree/i);
    assert.throws(() => learners.prepareTrainingLabel(executedEvent({
        netRByCost: { '5': -0.25 }, targetNetPositiveByCost: { '5': true }
    })), /netR|target/i);
});

test('valid no-fill labels are zero outcomes while next-bar-gap and censored labels are excluded', () => {
    assert.deepEqual(learners.prepareTrainingLabel(noFillEvent()), {
        eligible: true, reasonCode: null, target: 0, netR: 0
    });
    assert.deepEqual(learners.prepareTrainingLabel(noFillEvent('no_fill_next_bar_gap')), {
        eligible: false, reasonCode: 'no_fill_next_bar_gap', target: null, netR: null
    });
    assert.deepEqual(learners.prepareTrainingLabel({
        status: 'censored', executed: true, outcomeReason: 'censored_data_gap',
        netRByCost: { '5': null }, targetNetPositiveByCost: { '5': null }, targetNetPositive: null
    }), { eligible: false, reasonCode: 'censored_label', target: null, netR: null });
});

test('split contiguity is derived only from frozen label status and reason', () => {
    const executed = learners.assessTrainingEventForBlock(executedEvent(), sameSessionBlock);
    const noFill = learners.assessTrainingEventForBlock(noFillEvent(), sameSessionBlock);
    const gap = learners.assessTrainingEventForBlock(noFillEvent('no_fill_next_bar_gap'), sameSessionBlock);
    const censored = learners.assessTrainingEventForBlock({
        ...executedEvent(), status: 'censored', outcomeReason: 'censored_data_gap',
        netRByCost: { '5': null }, targetNetPositiveByCost: { '5': null }, targetNetPositive: null
    }, sameSessionBlock);

    assert.equal(executed.eligible, true);
    assert.equal(noFill.eligible, true);
    assert.equal(gap.eligible, false);
    assert.equal(censored.eligible, false);
    assert.equal(learners.deriveContiguousBars(executedEvent()), true);
    assert.equal(learners.deriveContiguousBars(noFillEvent()), true);
    assert.equal(learners.deriveContiguousBars(noFillEvent('no_fill_next_bar_gap')), false);
    assert.equal(learners.deriveContiguousBars({ status: 'censored', executed: true }), false);
});

test('rolling history windows preserve full calendar spans and do not shorten for missing coverage', () => {
    const rows = [
        { signalAt: '2022-02-27T15:00:00.000Z', marker: 'before' },
        { signalAt: '2022-02-28T15:00:00.000Z', marker: 'start' },
        { signalAt: '2023-02-28T15:00:00.000Z', marker: 'middle' },
        { signalAt: '2024-02-29T14:30:00.000Z', marker: 'anchor' }
    ];
    const window = learners.rollingHistoryWindow(rows, {
        history: 'rolling_2y', anchorAt: '2024-02-29T14:30:00.000Z',
        coverageStartAt: '2020-01-01T00:00:00.000Z', coverageEndAtExclusive: '2025-01-01T00:00:00.000Z'
    });
    const unavailable = learners.rollingHistoryWindow(rows, {
        history: 'rolling_5y', anchorAt: '2024-02-29T14:30:00.000Z',
        coverageStartAt: '2020-01-01T00:00:00.000Z', coverageEndAtExclusive: '2025-01-01T00:00:00.000Z'
    });

    assert.equal(window.available, true);
    assert.equal(window.startAt, '2022-02-28T14:30:00.000Z');
    assert.deepEqual(window.rows.map((row) => row.marker), ['start', 'middle']);
    assert.deepEqual(unavailable, {
        available: false, reasonCode: 'incomplete_history_window', startAt: '2019-02-28T14:30:00.000Z',
        endAtExclusive: '2024-02-29T14:30:00.000Z', rows: []
    });
});

test('logistic tune log-loss step selection is deterministic and refits fit+tune at the selected fixed count', () => {
    const fitRows = makeMatrixRows(120);
    const tuneRows = makeRows(80, (index) => ({ x: (index - 40) / 10 }), (index) => Number(index >= 40));
    const fit = learners.buildMatrix(fitRows, ['x']);
    const tune = learners.buildMatrix(tuneRows, ['x']);
    const options = { maxIterations: 40, relativeTolerance: 1e-8, patience: 10 };
    const first = learners.selectLogisticSteps(fit, tune, options);
    const second = learners.selectLogisticSteps(fit, tune, options);
    const refit = learners.refitLogisticFixedSteps(fit, tune, first.selectedSteps, options);

    assert.deepEqual(first, second);
    assert.equal(first.tuneLogLoss, Math.min(...first.trace.map((entry) => entry.tuneLogLoss)));
    assert.equal(refit.selectedSteps, first.selectedSteps);
    assert.equal(refit.iterations, first.selectedSteps);
    assert.equal(refit.observations, fit.nRows + tune.nRows);
    const combined = learners.combineAlignedMatrices(fit, tune);
    const singleMatrixRefit = learners.refitLogisticFixedStepsOnMatrix(combined, first.selectedSteps, options);
    assert.equal(singleMatrixRefit.intercept, refit.intercept);
    assert.deepEqual(singleMatrixRefit.weights, refit.weights);
    assert.equal(singleMatrixRefit.objective, refit.objective);
});

test('logistic tie-breaking selects the earliest trace within epsilon of the final minimum', () => {
    const selected = learners.selectEarliestWithinTolerance([
        { steps: 10, tuneLogLoss: 0.8 },
        { steps: 11, tuneLogLoss: 0.8 - 0.6e-12 },
        { steps: 12, tuneLogLoss: 0.8 - 1.2e-12 }
    ], 'tuneLogLoss', 1e-12);
    assert.deepEqual(selected, { steps: 11, tuneLogLoss: 0.8 - 0.6e-12 });
});

test('small GBM fixed-round refit trains on combined rows for exactly the selected tune rounds', () => {
    const fit = learners.buildMatrix(makeMatrixRows(120), ['x']);
    const tune = learners.buildMatrix(makeRows(80, (index) => ({ x: (index - 40) / 10 }), (index) => Number(index >= 40)), ['x']);
    const selected = learners.selectSmallGbmRounds(fit, tune, { maxRounds: 8, patience: 3 });
    const refit = learners.refitSmallGbmFixedRounds(fit, tune, selected.selectedRounds, { maxRounds: 8 });

    assert.ok(selected.selectedRounds > 0);
    assert.equal(refit.rounds, selected.selectedRounds);
    assert.equal(refit.observations, fit.nRows + tune.nRows);
    assert.equal(refit.minLeaf, learners.minimumLeaf(fit.nRows + tune.nRows));
    assert.equal(refit.stopReason, 'fixed_rounds');
    const combined = learners.combineAlignedMatrices(fit, tune);
    const singleMatrixRefit = learners.refitSmallGbmFixedRoundsOnMatrix(combined, selected.selectedRounds, { maxRounds: 8 });
    assert.deepEqual(singleMatrixRefit.trees, refit.trees);
    assert.equal(singleMatrixRefit.intercept, refit.intercept);
    assert.equal(singleMatrixRefit.observations, refit.observations);
});
