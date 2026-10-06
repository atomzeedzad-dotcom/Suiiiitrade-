'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
    applyStandardizerInPlace,
    auditLegacyRegularization,
    buildMatrix,
    fitLogistic,
    fitSmallGbm,
    logisticObjectiveAndGradient,
    minimumLeaf,
    predictLogistic,
    predictSmallGbm,
    standardizeInPlace
} = require('../scripts/ta-data/model-improvement/learners');
const { collectChronologicalSample, computeFeatureUpdateThroughput, resolveVerifiedShard } = require('../scripts/ta-data/model-improvement/benchmark-learners');
const { fitSmallGbm: fitCoreSmallGbm, predictSmallGbm: predictCoreSmallGbm } = require('../scripts/ta-data/ml/core');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function makeRows(count = 80) {
    return Array.from({ length: count }, (_, index) => {
        const x = (index - count / 2) / 10;
        return {
            target: Number(x > 0),
            features: { x, binary: Number(index % 2 === 0) }
        };
    });
}

test('matrix builder packs finite, ordered feature values into typed arrays', () => {
    const matrix = buildMatrix(makeRows(24), ['x', 'binary']);
    assert.equal(matrix.nRows, 24);
    assert.equal(matrix.nFeatures, 2);
    assert.deepEqual(matrix.featureNames, ['x', 'binary']);
    assert.ok(matrix.x instanceof Float32Array);
    assert.ok(matrix.y instanceof Uint8Array);
    assert.ok(Math.abs(matrix.x[0] + 1.2) < 1e-6);
    assert.equal(matrix.y.at(-1), 1);
});

test('matrix builder rejects incomplete features and non-binary targets instead of silently dropping rows', () => {
    assert.throws(() => buildMatrix([{ target: 0, features: { x: null } }], ['x']), /finite/);
    assert.throws(() => buildMatrix([{ target: 2, features: { x: 1 } }], ['x']), /binary/);
    assert.throws(() => buildMatrix([{ target: 1, features: { x: 1e100 } }], ['x']), /Float32/);
});

test('standardization learns only from fit matrix and reuses its statistics on validation', () => {
    const fit = buildMatrix([
        { target: 0, features: { x: 0 } },
        { target: 1, features: { x: 2 } },
        { target: 0, features: { x: 4 } }
    ], ['x']);
    const validation = buildMatrix([{ target: 1, features: { x: 100 } }], ['x']);
    const stats = standardizeInPlace(fit);
    applyStandardizerInPlace(validation, stats);
    assert.equal(stats.means[0], 2);
    assert.equal(stats.scales[0], Math.sqrt(8 / 3));
    assert.ok(validation.x[0] > 60);
    assert.equal(fit.x[1], 0);
    assert.throws(() => applyStandardizerInPlace(validation, {
        featureNames: ['x'], means: new Float64Array([0]), scales: new Float64Array([Infinity])
    }), /invalid statistics/);
});

test('logistic objective is mean log-loss plus half lambda times squared weights', () => {
    const matrix = buildMatrix([
        { target: 0, features: { x: 0 } },
        { target: 1, features: { x: 1 } }
    ], ['x']);
    const result = logisticObjectiveAndGradient(matrix, new Float64Array([0.2]), 0.1);
    const expectedLogLoss = (Math.log(2) + Math.log(1 + Math.exp(-0.2))) / 2;
    assert.ok(Math.abs(result.logLoss - expectedLogLoss) < 1e-12);
    assert.ok(Math.abs(result.objective - (expectedLogLoss + 0.5 * 0.1 * 0.2 ** 2)) < 1e-12);
    assert.equal(result.gradient.length, 2);
    assert.ok(Number.isFinite(result.gradientNormL2));
});

test('logistic analytic gradients match finite differences of the stated objective', () => {
    const matrix = buildMatrix([
        { target: 0, features: { x: -1.3 } },
        { target: 1, features: { x: 0.2 } },
        { target: 1, features: { x: 1.1 } },
        { target: 0, features: { x: 0.6 } }
    ], ['x']);
    const theta = [0.17, -0.31];
    const lambda = 0.07;
    const result = logisticObjectiveAndGradient(matrix, new Float64Array([theta[1]]), lambda, theta[0]);
    const evaluate = (intercept, weight) => logisticObjectiveAndGradient(matrix, new Float64Array([weight]), lambda, intercept).objective;
    const h = 1e-6;
    const numericIntercept = (evaluate(theta[0] + h, theta[1]) - evaluate(theta[0] - h, theta[1])) / (2 * h);
    const numericWeight = (evaluate(theta[0], theta[1] + h) - evaluate(theta[0], theta[1] - h)) / (2 * h);
    assert.ok(Math.abs(result.gradient[0] - numericIntercept) < 1e-8);
    assert.ok(Math.abs(result.gradient[1] - numericWeight) < 1e-8);
});

test('legacy lambda*w/n gradient corresponds to a different objective than the planned penalty', () => {
    assert.deepEqual(auditLegacyRegularization(0.01, 200_000), {
        requestedLambda: 0.01,
        observations: 200_000,
        legacyObjectivePenaltyCoefficient: 0.01 / (2 * 200_000),
        intendedObjectivePenaltyCoefficient: 0.01 / 2,
        intendedToLegacyPenaltyRatio: 200_000
    });
});

test('logistic fit reports finite loss and convergence status and predicts reproducibly', () => {
    const fit = buildMatrix(makeRows(240), ['x', 'binary']);
    standardizeInPlace(fit);
    const first = fitLogistic(fit);
    const second = fitLogistic(fit);
    assert.equal(first.type, 'logistic_mean_logloss_l2');
    assert.equal(first.l2, 0.01);
    assert.equal(first.learningRate, 0.05);
    assert.equal(first.maxIterations, 500);
    assert.ok(first.iterations <= 500);
    assert.ok(['converged_relative_objective', 'max_iterations', 'objective_increased'].includes(first.stopReason));
    assert.ok(Number.isFinite(first.fitLogLoss));
    assert.ok(Number.isFinite(first.objective));
    assert.ok(Number.isFinite(first.gradientNormL2));
    assert.deepEqual(Array.from(predictLogistic(fit, first)), Array.from(predictLogistic(fit, second)));
});

test('logistic fit rejects a one-class fit and non-finite matrix', () => {
    const oneClass = buildMatrix(Array.from({ length: 20 }, () => ({ target: 0, features: { x: 1 } })), ['x']);
    assert.throws(() => fitLogistic(oneClass), /both target classes/);
    const invalid = { x: new Float32Array([Number.NaN]), y: new Uint8Array([0]), nRows: 1, nFeatures: 1, featureNames: ['x'] };
    assert.throws(() => logisticObjectiveAndGradient(invalid, new Float64Array([0]), 0.01), /finite/);
});

test('logistic fit reports a finite but nonconverged max-iteration stop instead of hiding it', () => {
    const fit = buildMatrix(makeRows(80), ['x', 'binary']);
    standardizeInPlace(fit);
    const model = fitLogistic(fit, { maxIterations: 1 });
    assert.equal(model.iterations, 1);
    assert.equal(model.converged, false);
    assert.equal(model.stopReason, 'max_iterations');
    assert.ok(Number.isFinite(model.fitLogLoss));
    assert.ok(Number.isFinite(model.gradientNormL2));
});

test('small GBM uses planned thresholds, minimum leaf and tune-only early stopping', () => {
    const fit = buildMatrix(makeRows(240), ['x', 'binary']);
    const tune = buildMatrix(makeRows(120), ['x', 'binary']);
    const model = fitSmallGbm(fit, tune, { maxRounds: 16, minLeaf: 8 });
    assert.equal(model.type, 'small_gbm_stumps');
    assert.equal(model.learningRate, 0.08);
    assert.equal(model.maxThresholds, 12);
    assert.equal(model.minLeaf, 8);
    assert.ok(model.rounds <= 16);
    assert.ok(model.rounds <= model.roundsFit);
    assert.ok(Number.isFinite(model.bestTuneLogLoss));
    assert.ok(model.stopReason === 'patience' || model.stopReason === 'max_rounds' || model.stopReason === 'no_eligible_split');
    assert.deepEqual(Array.from(predictSmallGbm(tune, model)), Array.from(predictSmallGbm(tune, model)));
});

test('small GBM first stump matches the existing core learner when both use the same data and settings', () => {
    const rows = makeRows(240);
    const matrix = buildMatrix(rows, ['x', 'binary']);
    const local = fitSmallGbm(matrix, matrix, { maxRounds: 1, maxThresholds: 12, minLeaf: 8 });
    const core = fitCoreSmallGbm(rows, ['x', 'binary'], { rounds: 1, maxThresholds: 12, minLeaf: 8 });
    const localPredictions = predictSmallGbm(matrix, local);
    for (let row = 0; row < rows.length; row++) {
        assert.ok(Math.abs(localPredictions[row] - predictCoreSmallGbm(rows[row].features, core)) < 1e-6);
    }
});

test('benchmark throughput is reported as measured row-feature updates per second', () => {
    assert.equal(computeFeatureUpdateThroughput(200_000, 9, 177, 4_211.063),
        200_000 * 9 * 177 / (4_211.063 / 1_000));
    assert.equal(computeFeatureUpdateThroughput(200, 9, 0, 1_000), 0);
    assert.throws(() => computeFeatureUpdateThroughput(200, 9, 1, 0), /elapsed/);
});

test('minimum leaf follows max(30, ceil(0.005*nFit))', () => {
    assert.equal(minimumLeaf(100), 30);
    assert.equal(minimumLeaf(10_000), 50);
    assert.equal(minimumLeaf(200_000), 1_000);
});

test('benchmark sample loader verifies shards and selects rows in global chronological order', (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stf09-sample-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const eventsRoot = path.join(root, 'events-v1');
    fs.mkdirSync(eventsRoot);
    const refs = [];
    const refByPath = new Map();
    const featureNames = ['sideLong', 'sideShort', 'setupBreakoutRetest', 'setupTrendPullback',
        'setupLevelRejection', 'riskAtr', 'rewardRisk', 'minutesFromOpen', 'minutesToClose'];
    const writeShard = (relativePath, symbol, sessionDate, eventAt, target, horizonMinutes = 15) => {
        const featureValues = Object.fromEntries(featureNames.map((name, index) => [name, index === 6 ? 1.5 : index === 7 ? 30 : index === 8 ? 360 : Number(name === 'sideLong')]));
        const row = {
            eventId: `${symbol}-${sessionDate}-${eventAt}-${horizonMinutes}`,
            symbol, sessionDate, horizonMinutes, signalAt: eventAt, status: 'executed',
            featureVersion: 'setup-spec-v1',
            features: featureValues,
            targetNetPositiveByCost: { 5: target }
        };
        const fullPath = path.join(eventsRoot, relativePath);
        fs.mkdirSync(path.dirname(fullPath), { recursive: true });
        const content = `${fs.existsSync(fullPath) ? fs.readFileSync(fullPath, 'utf8') : ''}${JSON.stringify(row)}\n`;
        fs.writeFileSync(fullPath, content);
        const ref = { path: relativePath.replaceAll(path.sep, '/'), rows: content.trimEnd().split(/\r?\n/).length,
            sha256: crypto.createHash('sha256').update(content).digest('hex') };
        if (refByPath.has(ref.path)) refs[refByPath.get(ref.path)] = ref;
        else { refByPath.set(ref.path, refs.length); refs.push(ref); }
    };
    writeShard('symbol=ZZZ/session=2016-01-04.jsonl', 'ZZZ', '2016-01-04', '2016-01-04T15:00:00.000Z', true);
    writeShard('symbol=AAA/session=2016-01-04.jsonl', 'AAA', '2016-01-04', '2016-01-04T15:00:00.000Z', false);
    writeShard('symbol=AAA/session=2016-01-05.jsonl', 'AAA', '2016-01-05', '2016-01-05T15:00:00.000Z', true, 30);
    writeShard('symbol=AAA/session=2016-01-05.jsonl', 'AAA', '2016-01-05', '2016-01-05T15:30:00.000Z', true);
    const sample = collectChronologicalSample({
        eventsRoot,
        manifest: { status: 'private_local_research_labels_not_release_approved', eventShards: refs },
        startDate: '2016-01-04', endDateExclusive: '2016-02-01', maxRows: 3
    });
    assert.equal(sample.matrix.nRows, 3);
    assert.equal(sample.matrix.nFeatures, 9);
    assert.deepEqual(Array.from(sample.matrix.y), [0, 1, 1]);
    assert.deepEqual(sample.selectedSignalAt, [
        '2016-01-04T15:00:00.000Z', '2016-01-04T15:00:00.000Z', '2016-01-05T15:30:00.000Z'
    ]);
    assert.equal(sample.shardsVerified, 3);
    assert.deepEqual(sample.featureVersions, ['setup-spec-v1']);
    assert.ok(sample.inputDigestSha256.length === 64);
});

test('benchmark sample loader rejects modified shard bytes and paths outside its root', (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stf09-integrity-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const eventsRoot = path.join(root, 'events-v1');
    fs.mkdirSync(eventsRoot);
    const relativePath = 'symbol=AAA/session=2016-01-04.jsonl';
    const fullPath = path.join(eventsRoot, relativePath);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, '{}\n');
    const ref = { path: relativePath, rows: 1, sha256: '0'.repeat(64) };
    const manifest = { status: 'private_local_research_labels_not_release_approved', eventShards: [ref] };
    assert.throws(() => collectChronologicalSample({ eventsRoot, manifest, startDate: '2016-01-04', endDateExclusive: '2016-02-01', maxRows: 1 }), /SHA-256/);
    assert.throws(() => collectChronologicalSample({ eventsRoot,
        manifest: { ...manifest, eventShards: [{ ...ref, path: '../outside.jsonl' }] },
        startDate: '2016-01-04', endDateExclusive: '2016-02-01', maxRows: 1 }), /escapes|invalid|layout/);
});

test('benchmark sample loader rejects normalized invalid calendar dates', () => {
    assert.throws(() => collectChronologicalSample({
        eventsRoot: '.',
        manifest: { status: 'private_local_research_labels_not_release_approved', eventShards: [] },
        startDate: '2016-02-30', endDateExclusive: '2016-03-10', maxRows: 1
    }), /YYYY-MM-DD/);
});

test('benchmark shard resolver rejects a symlink that resolves outside the frozen dataset', (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stf09-symlink-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const eventsRoot = path.join(root, 'events-v1');
    const outsideDirectory = path.join(root, 'outside-data');
    const relativePath = 'symbol=AAA/session=2016-01-04.jsonl';
    const linkPath = path.join(eventsRoot, relativePath);
    fs.mkdirSync(path.dirname(linkPath), { recursive: true });
    fs.mkdirSync(outsideDirectory);
    const outsideFile = path.join(outsideDirectory, 'outside.jsonl');
    fs.writeFileSync(outsideFile, '{}\n');
    let linkedPath = linkPath;
    try {
        fs.symlinkSync(outsideFile, linkPath, 'file');
    } catch (error) {
        try {
            fs.rmdirSync(path.dirname(linkPath));
            fs.symlinkSync(outsideDirectory, path.dirname(linkPath), 'junction');
            linkedPath = path.join(path.dirname(linkPath), 'session=2016-01-04.jsonl');
            fs.writeFileSync(linkedPath, '{}\n');
        } catch (junctionError) {
            t.skip(`symlink and junction creation are unavailable on this host: ${junctionError.code || junctionError.message}`);
            return;
        }
    }
    const ref = { path: relativePath, rows: 1, sha256: crypto.createHash('sha256').update('{}\n').digest('hex') };
    assert.throws(() => resolveVerifiedShard(eventsRoot, ref), /outside its root/);
});
