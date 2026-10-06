'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {
    applyStandardizerInPlace,
    auditLegacyRegularization,
    buildMatrix,
    fitLogistic,
    fitSmallGbm,
    minimumLeaf,
    predictLogistic,
    predictSmallGbm,
    standardizeInPlace
} = require('./learners');

const REPOSITORY_ROOT = path.resolve(__dirname, '../../..');
const EVENT_RELATIVE_ROOT = 'data/ta/model-improvement/events-v1';
const MANIFEST_RELATIVE_PATH = path.join(EVENT_RELATIVE_ROOT, 'manifest.json');
const FOLDS_RELATIVE_PATH = 'data/ta/model-improvement/folds-v1.json';
const SCHEMA_RELATIVE_PATH = 'data/ta/model-improvement/feature-schema-v1.json';
const AUDIT_RELATIVE_PATH = 'data/ta/model-improvement/dataset-audit-v3.json';
const LEARNER_RELATIVE_PATH = 'scripts/ta-data/model-improvement/learners.js';
const REPORT_RELATIVE_PATH = 'data/ta/model-improvement/learner-benchmark.json';
const REQUIRED_MANIFEST_STATUS = 'private_local_research_labels_not_release_approved';
const T22_SETUP_FEATURES = Object.freeze([
    'sideLong', 'sideShort', 'setupBreakoutRetest', 'setupTrendPullback',
    'setupLevelRejection', 'riskAtr', 'rewardRisk', 'minutesFromOpen', 'minutesToClose'
]);
const MAX_FIT_ROWS = 200_000;
const DEFAULT_TUNE_ROWS = 20_000;

function sha256(bytes) {
    return crypto.createHash('sha256').update(bytes).digest('hex');
}

function readJson(filePath) {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function assertDate(value, name) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new RangeError(`${name} must be YYYY-MM-DD`);
    const parsed = Date.parse(`${value}T00:00:00Z`);
    if (Number.isNaN(parsed) || new Date(parsed).toISOString().slice(0, 10) !== value) {
        throw new RangeError(`${name} must be a real calendar date in YYYY-MM-DD format`);
    }
}

function insideRoot(root, filePath) {
    const relative = path.relative(root, filePath);
    return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

function resolveVerifiedShard(eventsRoot, reference) {
    if (!reference || typeof reference.path !== 'string' || path.isAbsolute(reference.path)
        || reference.path.includes('\0') || typeof reference.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(reference.sha256)
        || !Number.isInteger(reference.rows) || reference.rows < 1) {
        throw new Error('invalid event shard manifest entry');
    }
    const relativePath = reference.path.replaceAll('/', path.sep);
    const unresolved = path.resolve(eventsRoot, relativePath);
    if (!insideRoot(eventsRoot, unresolved)) throw new Error(`event shard path escapes its root: ${reference.path}`);
    let resolved;
    try { resolved = fs.realpathSync(unresolved); }
    catch { throw new Error(`event shard is unavailable: ${reference.path}`); }
    if (!insideRoot(eventsRoot, resolved) || !fs.statSync(resolved).isFile()) {
        throw new Error(`event shard resolves outside its root or is not a regular file: ${reference.path}`);
    }
    return resolved;
}

function parseShardLocation(relativePath) {
    const match = String(relativePath).replaceAll('\\', '/').match(/^symbol=([A-Z0-9.-]+)\/session=(\d{4}-\d{2}-\d{2})\.jsonl$/);
    if (!match) throw new Error(`unexpected event shard layout: ${relativePath}`);
    return { symbol: match[1], sessionDate: match[2] };
}

function compareEvents(left, right) {
    return left.signalAt.localeCompare(right.signalAt)
        || left.symbol.localeCompare(right.symbol)
        || String(left.setupId || '').localeCompare(String(right.setupId || ''))
        || left.eventId.localeCompare(right.eventId);
}

function collectChronologicalSample({
    eventsRoot,
    manifest,
    startDate,
    endDateExclusive,
    maxRows,
    horizonMinutes = 15,
    costBps = 5,
    featureNames = T22_SETUP_FEATURES
}) {
    assertDate(startDate, 'startDate');
    assertDate(endDateExclusive, 'endDateExclusive');
    if (startDate >= endDateExclusive) throw new RangeError('date range must be non-empty and chronological');
    if (!Number.isInteger(maxRows) || maxRows < 1 || maxRows > MAX_FIT_ROWS) {
        throw new RangeError(`maxRows must be between 1 and ${MAX_FIT_ROWS}`);
    }
    if (!Number.isInteger(horizonMinutes) || horizonMinutes < 1 || !Number.isFinite(costBps) || costBps < 0) {
        throw new RangeError('horizonMinutes and costBps must be valid');
    }
    if (manifest?.status !== REQUIRED_MANIFEST_STATUS || !Array.isArray(manifest.eventShards)) {
        throw new Error('event manifest status is not eligible for private local benchmark');
    }
    if (!Array.isArray(featureNames) || featureNames.length !== T22_SETUP_FEATURES.length
        || featureNames.some((name, index) => name !== T22_SETUP_FEATURES[index])) {
        throw new Error('T25 benchmark is pinned to the nine currently stored T22 setup descriptor features');
    }

    const realEventsRoot = fs.realpathSync(eventsRoot);
    const refsByDate = new Map();
    const manifestPaths = new Set();
    for (const reference of manifest.eventShards) {
        if (manifestPaths.has(reference?.path)) throw new Error('event manifest contains a duplicate shard path');
        manifestPaths.add(reference?.path);
        const location = parseShardLocation(reference.path);
        if (location.sessionDate < startDate || location.sessionDate >= endDateExclusive) continue;
        if (!refsByDate.has(location.sessionDate)) refsByDate.set(location.sessionDate, []);
        refsByDate.get(location.sessionDate).push({ reference, ...location });
    }
    const dates = [...refsByDate.keys()].sort();
    const matrix = {
        x: new Float32Array(maxRows * featureNames.length),
        y: new Uint8Array(maxRows),
        nRows: 0,
        nFeatures: featureNames.length,
        featureNames: featureNames.slice()
    };
    const inputHash = crypto.createHash('sha256');
    const usedEventIds = new Set();
    const featureVersions = new Set();
    const selectedSignalAt = [];
    let shardsVerified = 0;
    let sourceRowsRead = 0;
    let eligibleRowsRead = 0;
    let positives = 0;
    let firstSessionDate = null;
    let lastSessionDate = null;
    let previousSignalAt = '';

    for (const sessionDate of dates) {
        const dailyRows = [];
        const references = refsByDate.get(sessionDate).sort((a, b) => a.symbol.localeCompare(b.symbol));
        for (const item of references) {
            const shardPath = resolveVerifiedShard(realEventsRoot, item.reference);
            const bytes = fs.readFileSync(shardPath);
            const actualHash = sha256(bytes);
            if (actualHash.toLowerCase() !== item.reference.sha256.toLowerCase()) {
                throw new Error(`event shard SHA-256 mismatch: ${item.reference.path}`);
            }
            const lines = bytes.toString('utf8').split(/\r?\n/).filter(Boolean);
            if (lines.length !== item.reference.rows) throw new Error(`event shard row-count mismatch: ${item.reference.path}`);
            shardsVerified++;
            inputHash.update(item.reference.path).update('\0').update(actualHash).update('\n');
            for (const line of lines) {
                const row = JSON.parse(line);
                sourceRowsRead++;
                if (row.symbol !== item.symbol || row.sessionDate !== sessionDate) {
                    throw new Error(`event shard identity mismatch: ${item.reference.path}`);
                }
                if (row.horizonMinutes !== horizonMinutes || row.status !== 'executed') continue;
                const target = row.targetNetPositiveByCost?.[String(costBps)];
                if (typeof target !== 'boolean') throw new Error('executed benchmark row lacks the frozen net-positive target');
                if (typeof row.signalAt !== 'string' || !Number.isFinite(Date.parse(row.signalAt))
                    || typeof row.eventId !== 'string' || !row.eventId
                    || typeof row.featureVersion !== 'string' || !row.featureVersion) {
                    throw new Error('eligible benchmark row lacks chronological identity fields');
                }
                featureVersions.add(row.featureVersion);
                if (!row.features || Object.keys(row.features).length !== featureNames.length
                    || featureNames.some((name) => typeof row.features[name] !== 'number' || !Number.isFinite(row.features[name]))) {
                    throw new Error('T22 setup feature vector is incomplete or differs from the frozen feature list');
                }
                eligibleRowsRead++;
                dailyRows.push({
                    eventId: row.eventId,
                    symbol: row.symbol,
                    setupId: row.setupId,
                    signalAt: row.signalAt,
                    target: Number(target),
                    features: row.features
                });
            }
        }
        dailyRows.sort(compareEvents);
        for (const row of dailyRows) {
            if (matrix.nRows >= maxRows) break;
            if (row.signalAt < previousSignalAt) throw new Error('chronological benchmark sample ordering regressed');
            if (usedEventIds.has(row.eventId)) throw new Error('duplicate event id in chronological benchmark sample');
            usedEventIds.add(row.eventId);
            if (matrix.nRows === 0) firstSessionDate = sessionDate;
            lastSessionDate = sessionDate;
            previousSignalAt = row.signalAt;
            const offset = matrix.nRows * featureNames.length;
            for (let column = 0; column < featureNames.length; column++) {
                matrix.x[offset + column] = row.features[featureNames[column]];
            }
            matrix.y[matrix.nRows] = row.target;
            positives += row.target;
            matrix.nRows++;
            selectedSignalAt.push(row.signalAt);
        }
        if (matrix.nRows >= maxRows) break;
    }
    if (matrix.nRows < maxRows) throw new Error(`chronological benchmark window produced only ${matrix.nRows} of ${maxRows} required rows`);
    if (featureVersions.size !== 1) throw new Error('eligible benchmark rows do not share one frozen feature version');
    matrix.x = matrix.x.subarray(0, matrix.nRows * matrix.nFeatures);
    matrix.y = matrix.y.subarray(0, matrix.nRows);
    return {
        matrix,
        horizonMinutes,
        costBps,
        startDate,
        endDateExclusive,
        firstSessionDate,
        lastSessionDate,
        firstSignalAt: selectedSignalAt[0],
        lastSignalAt: selectedSignalAt.at(-1),
        selectedSignalAt,
        shardsVerified,
        sourceRowsRead,
        eligibleRowsRead,
        positives,
        positiveRate: positives / matrix.nRows,
        featureVersions: [...featureVersions].sort(),
        inputDigestSha256: inputHash.digest('hex')
    };
}

function fitWindow(folds, foldId, role) {
    const fold = folds.folds.find((item) => item.id === foldId);
    const split = fold?.innerSplits?.find((item) => item.role === role);
    if (!split) throw new Error(`missing frozen ${foldId} ${role} window`);
    return split;
}

function samePredictions(left, right) {
    if (left.length !== right.length) return false;
    for (let index = 0; index < left.length; index++) {
        if (!Number.isFinite(left[index]) || left[index] !== right[index]) return false;
    }
    return true;
}

function elapsedMilliseconds(start) {
    return Number(process.hrtime.bigint() - start) / 1e6;
}

function computeFeatureUpdateThroughput(rows, features, iterations, elapsedMs) {
    if (!Number.isInteger(rows) || rows < 1 || !Number.isInteger(features) || features < 1
        || !Number.isInteger(iterations) || iterations < 0 || !Number.isFinite(elapsedMs) || elapsedMs <= 0) {
        throw new RangeError('throughput requires positive row, feature, iteration and elapsed values');
    }
    return rows * features * iterations / (elapsedMs / 1_000);
}

function benchmarkSummary(model, elapsedMs) {
    return {
        elapsedMs: Number(elapsedMs.toFixed(3)),
        observations: model.observations,
        featureCount: model.featureNames.length,
        iterations: model.iterations,
        converged: model.converged,
        stopReason: model.stopReason,
        objectiveIncreaseCount: model.objectiveIncreaseCount,
        fitLogLoss: model.fitLogLoss,
        regularizationPenalty: model.penalty,
        objective: model.objective,
        gradientNormL2: model.gradientNormL2,
        rowFeatureUpdatesPerSecond: computeFeatureUpdateThroughput(
            model.observations, model.featureNames.length, model.iterations, elapsedMs),
        throughputUnit: 'observations × features × completed optimizer updates per second',
        allDiagnosticsFinite: [model.fitLogLoss, model.penalty, model.objective, model.gradientNormL2].every(Number.isFinite)
    };
}

function runBenchmark({
    repositoryRoot = REPOSITORY_ROOT,
    fitRows = MAX_FIT_ROWS,
    tuneRows = DEFAULT_TUNE_ROWS,
    reportPath = path.join(repositoryRoot, REPORT_RELATIVE_PATH)
} = {}) {
    if (!Number.isInteger(fitRows) || fitRows < 200 || fitRows > MAX_FIT_ROWS) throw new RangeError(`fitRows must be 200..${MAX_FIT_ROWS}`);
    if (!Number.isInteger(tuneRows) || tuneRows < 20 || tuneRows > 100_000) throw new RangeError('tuneRows must be 20..100000');
    const started = process.hrtime.bigint();
    let peakRssBytes = process.memoryUsage().rss;
    const samplePeak = () => { peakRssBytes = Math.max(peakRssBytes, process.memoryUsage().rss); };
    const eventRoot = path.join(repositoryRoot, EVENT_RELATIVE_ROOT);
    const manifestPath = path.join(repositoryRoot, MANIFEST_RELATIVE_PATH);
    const foldsPath = path.join(repositoryRoot, FOLDS_RELATIVE_PATH);
    const schemaPath = path.join(repositoryRoot, SCHEMA_RELATIVE_PATH);
    const auditPath = path.join(repositoryRoot, AUDIT_RELATIVE_PATH);
    const learnerSourceBytes = fs.readFileSync(path.join(repositoryRoot, LEARNER_RELATIVE_PATH));
    const benchmarkSourceBytes = fs.readFileSync(__filename);
    const manifestBytes = fs.readFileSync(manifestPath);
    const foldsBytes = fs.readFileSync(foldsPath);
    const schemaBytes = fs.readFileSync(schemaPath);
    const auditBytes = fs.readFileSync(auditPath);
    const manifest = JSON.parse(manifestBytes.toString('utf8'));
    const folds = JSON.parse(foldsBytes.toString('utf8'));
    const schema = JSON.parse(schemaBytes.toString('utf8'));
    const audit = JSON.parse(auditBytes.toString('utf8'));
    if (audit.status !== 'pass' || !schema.packs?.F3?.count || schema.packs.F3.count !== 128) {
        throw new Error('dataset audit or frozen F3 feature schema is not ready');
    }
    if (manifest.status !== REQUIRED_MANIFEST_STATUS) throw new Error('event labels are not approved for private local research use');
    const fitWindowFrozen = fitWindow(folds, 'fold-1', 'fit');
    const tuneWindowFrozen = fitWindow(folds, 'fold-1', 'tune');
    const fitSample = collectChronologicalSample({
        eventsRoot: eventRoot,
        manifest,
        startDate: fitWindowFrozen.startDate,
        endDateExclusive: fitWindowFrozen.endDateExclusive,
        maxRows: fitRows
    });
    samplePeak();
    const tuneSample = collectChronologicalSample({
        eventsRoot: eventRoot,
        manifest,
        startDate: tuneWindowFrozen.startDate,
        endDateExclusive: tuneWindowFrozen.endDateExclusive,
        maxRows: tuneRows
    });
    samplePeak();

    const standardizer = standardizeInPlace(fitSample.matrix);
    applyStandardizerInPlace(tuneSample.matrix, standardizer);
    samplePeak();

    const logisticStart = process.hrtime.bigint();
    const logisticModel = fitLogistic(fitSample.matrix, {
        onIteration: samplePeak
    });
    const logisticElapsed = elapsedMilliseconds(logisticStart);
    const logisticPredictionPassA = predictLogistic(tuneSample.matrix, logisticModel);
    const logisticPredictionPassB = predictLogistic(tuneSample.matrix, logisticModel);
    const logisticReproducible = samePredictions(logisticPredictionPassA, logisticPredictionPassB);
    const logistic = { ...benchmarkSummary(logisticModel, logisticElapsed), reproduciblePrediction: logisticReproducible };
    logisticModel.weights.fill(0);
    logisticModel.objectiveTrace.fill(0);

    const minLeaf = minimumLeaf(fitSample.matrix.nRows);
    const gbmStart = process.hrtime.bigint();
    const gbmModel = fitSmallGbm(fitSample.matrix, tuneSample.matrix, {
        minLeaf,
        onRound: samplePeak
    });
    const gbmElapsed = elapsedMilliseconds(gbmStart);
    const gbmPredictionPassA = predictSmallGbm(tuneSample.matrix, gbmModel);
    const gbmPredictionPassB = predictSmallGbm(tuneSample.matrix, gbmModel);
    const gbmReproducible = samePredictions(gbmPredictionPassA, gbmPredictionPassB);
    const gbm = {
        elapsedMs: Number(gbmElapsed.toFixed(3)),
        observations: gbmModel.observations,
        featureCount: gbmModel.featureNames.length,
        learningRate: gbmModel.learningRate,
        maxRounds: gbmModel.maxRounds,
        roundsFit: gbmModel.roundsFit,
        selectedRounds: gbmModel.rounds,
        maxThresholds: gbmModel.maxThresholds,
        minLeaf: gbmModel.minLeaf,
        patience: gbmModel.patience,
        bestTuneLogLoss: gbmModel.bestTuneLogLoss,
        stopReason: gbmModel.stopReason,
        rowFeatureUpdatesPerSecond: computeFeatureUpdateThroughput(
            gbmModel.observations, gbmModel.featureNames.length, gbmModel.roundsFit, gbmElapsed),
        throughputUnit: 'observations × features × fitted boosting rounds per second',
        allDiagnosticsFinite: Number.isFinite(gbmModel.bestTuneLogLoss) && gbmModel.tuneLossTrace.every(Number.isFinite),
        reproduciblePrediction: gbmReproducible
    };
    gbmModel.trees.fill(null);
    gbmModel.trees.length = 0;
    gbmModel.tuneLossTrace.fill(0);

    const totalRows = manifest.counts?.eventRows;
    if (!Number.isInteger(totalRows) || totalRows < fitSample.matrix.nRows) throw new Error('manifest total event count is invalid');
    const widthProjection = schema.packs.F3.count;
    const fullWidthMatrixBytes = totalRows * widthProjection * Float32Array.BYTES_PER_ELEMENT;
    const fullWidthTargetBytes = totalRows * Uint8Array.BYTES_PER_ELEMENT;
    const workScale = (totalRows / fitSample.matrix.nRows) * (widthProjection / fitSample.matrix.nFeatures);
    const logisticWorkProjectionMs = logisticElapsed * workScale * 500 / Math.max(1, logisticModel.iterations);
    const gbmWorkProjectionMs = gbmElapsed * workScale * 64 / Math.max(1, gbmModel.roundsFit);
    const legacyPenaltyAudit = auditLegacyRegularization(0.01, fitSample.matrix.nRows);
    const report = {
        schemaVersion: 'stf09-learner-resource-benchmark-v1',
        task: 'T25',
        status: 'bounded_t22_descriptor_feature_benchmark_complete_f3_training_blocked',
        generatedAt: new Date().toISOString(),
        scope: {
            purpose: 'Measure learner convergence and resource use on a chronological private fit subset; this is not an OOS model evaluation or a forecast release.',
            sourceProvider: manifest.source?.provider || 'Alpaca',
            feed: manifest.source?.feed || 'sip',
            timeframe: manifest.source?.timeframe || '5Min',
            adjustment: manifest.source?.adjustment || 'split',
            target: 'Executed 15-minute event with targetNetPositiveByCost[5] from the frozen label set.',
            fitWindow: { id: fitWindowFrozen.id, startDate: fitWindowFrozen.startDate, endDateExclusive: fitWindowFrozen.endDateExclusive },
            tuneWindow: { id: tuneWindowFrozen.id, startDate: tuneWindowFrozen.startDate, endDateExclusive: tuneWindowFrozen.endDateExclusive },
            fitSample: {
                rows: fitSample.matrix.nRows,
                features: fitSample.matrix.featureNames,
                featureCount: fitSample.matrix.nFeatures,
                featureVersions: fitSample.featureVersions,
                firstSessionDate: fitSample.firstSessionDate,
                lastSessionDate: fitSample.lastSessionDate,
                firstSignalAt: fitSample.firstSignalAt,
                lastSignalAt: fitSample.lastSignalAt,
                positiveRate: fitSample.positiveRate,
                shardsVerified: fitSample.shardsVerified,
                sourceRowsRead: fitSample.sourceRowsRead,
                eligibleRowsRead: fitSample.eligibleRowsRead,
                selectedInputDigestSha256: fitSample.inputDigestSha256
            },
            tuneSample: {
                rows: tuneSample.matrix.nRows,
                firstSessionDate: tuneSample.firstSessionDate,
                lastSessionDate: tuneSample.lastSessionDate,
                firstSignalAt: tuneSample.firstSignalAt,
                lastSignalAt: tuneSample.lastSignalAt,
                positiveRate: tuneSample.positiveRate,
                shardsVerified: tuneSample.shardsVerified,
                sourceRowsRead: tuneSample.sourceRowsRead,
                eligibleRowsRead: tuneSample.eligibleRowsRead,
                selectedInputDigestSha256: tuneSample.inputDigestSha256
            },
            featureLineage: {
                t22EventFeatureCount: fitSample.matrix.nFeatures,
                expectedF0F1F2F3Widths: Object.fromEntries(Object.entries(schema.packs).map(([name, pack]) => [name, pack.count])),
                F0F3JoinedIntoEventShards: false,
                t23FeatureVectorsUsed: false,
                status: 'resource benchmark only; do not use the T22 setup descriptors as the planned technical forecasting feature packs'
            },
            frozenInputSha256: {
                eventManifest: sha256(manifestBytes),
                folds: sha256(foldsBytes),
                featureSchema: sha256(schemaBytes),
                datasetAudit: sha256(auditBytes),
                learnerSource: sha256(learnerSourceBytes),
                benchmarkRunnerSource: sha256(benchmarkSourceBytes)
            },
            modelWeightsPersisted: false,
            appForecastApproved: false
        },
        learnerProtocol: {
            logistic: {
                objective: 'mean binary log-loss + 0.5 * lambda * sum(featureWeight^2); intercept is not regularized',
                lambda: 0.01,
                learningRate: 0.05,
                maxIterations: 500,
                stopRule: 'relative objective change < 1e-6 for 10 consecutive fit iterations',
                classWeighting: 'none'
            },
            existingGlobalLogisticAudit: legacyPenaltyAudit,
            regularizationImplementationsAudited: [
                {
                    path: 'scripts/ta-data/ml/core.js::fitLogistic',
                    gradientPenaltyTerm: 'l2*weight/clean.length',
                    impliedMeanLogLossPenalty: 'l2/(2*clean.length) * sum(weight^2)'
                },
                {
                    path: 'data/ta/us-model-exploratory/train-expanded-two-stage.js::fitBinarySoftmax',
                    gradientPenaltyTerm: 'l2*coefficient/rows.length after weighted-likelihood normalization',
                    impliedMeanLogLossPenalty: 'l2/(2*rows.length) * sum(coefficient^2)'
                }
            ],
            smallGbm: {
                kind: 'gradient residual stumps baseline',
                learningRate: 0.08,
                maxRounds: 64,
                maxThresholds: 12,
                minLeaf,
                minLeafRule: 'max(30, ceil(0.005*nFit))',
                earlyStopping: 'tune log-loss; patience 8',
                classWeighting: 'none'
            },
            scaling: 'Fit mean and population standard deviation on the chronological fit subset only; transform tune subset with those fit statistics. Constant features use scale 1.'
        },
        measured: {
            peakRssBytes: peakRssBytes,
            processRssAtEndBytes: process.memoryUsage().rss,
            totalBenchmarkElapsedMs: Number(elapsedMilliseconds(started).toFixed(3)),
            fitMatrixBytes: fitSample.matrix.x.byteLength + fitSample.matrix.y.byteLength,
            tuneMatrixBytes: tuneSample.matrix.x.byteLength + tuneSample.matrix.y.byteLength,
            logistic,
            smallGbm: gbm
        },
        projection: {
            eventRowsInFrozenManifest: totalRows,
            featureWidthProjected: widthProjection,
            featureWidthSource: 'F3 width in frozen schema; feature vectors are not present in T22 event shards',
            fullSingleMatrixFloat32Bytes: fullWidthMatrixBytes,
            fullSingleTargetUint8Bytes: fullWidthTargetBytes,
            measuredWorkScale: Number(workScale.toFixed(6)),
            logisticConfiguredWorkMs: Number(logisticWorkProjectionMs.toFixed(3)),
            smallGbmConfiguredWorkMs: Number(gbmWorkProjectionMs.toFixed(3)),
            runtimeMethod: 'Linear row-feature operation-count extrapolation, normalized to the configured maximum 500 logistic updates / 64 GBM rounds; workload projection only, not an observed full-run measurement.',
            matrixEstimate: 'One full Float32 feature matrix plus one Uint8 target vector; fold-by-fold/candidate-by-candidate execution is required to avoid retaining multiple full matrices.'
        },
        limitations: [
            'The benchmark uses the nine T22 setup descriptor columns because the frozen event shards do not contain T23 F0-F3 feature vectors.',
            'The runtime projection extrapolates compute from nine columns to F3=128 and all event rows; it is approximate and must not be presented as observed runtime.',
            'The measured fit and tune losses are learner diagnostics only. No out-of-sample predictions, calibration, trading policy, model weights, or app forecast were saved.',
            'T26 candidate scoring is blocked until causal T23 feature vectors are joined to regenerated event rows and the dataset audit/splits are refreshed.'
        ]
    };
    if (!logistic.allDiagnosticsFinite || !logistic.reproduciblePrediction || !gbm.allDiagnosticsFinite || !gbm.reproduciblePrediction) {
        report.status = 'benchmark_failed_diagnostics';
    }
    fs.mkdirSync(path.dirname(reportPath), { recursive: true });
    fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    return report;
}

function parseArgs(argv) {
    const options = {};
    for (let index = 0; index < argv.length; index++) {
        const name = argv[index];
        if (!name.startsWith('--')) throw new Error(`unexpected argument: ${name}`);
        const value = argv[index + 1];
        if (!value) throw new Error(`missing value for ${name}`);
        index++;
        if (name === '--fit-rows') options.fitRows = Number(value);
        else if (name === '--tune-rows') options.tuneRows = Number(value);
        else if (name === '--report') options.reportPath = path.resolve(value);
        else throw new Error(`unknown option: ${name}`);
    }
    return options;
}

if (require.main === module) {
    try {
        const report = runBenchmark(parseArgs(process.argv.slice(2)));
        process.stdout.write(`${JSON.stringify({
            status: report.status,
            fitRows: report.scope.fitSample.rows,
            tuneRows: report.scope.tuneSample.rows,
            featureCount: report.scope.fitSample.featureCount,
            logistic: report.measured.logistic,
            smallGbm: report.measured.smallGbm,
            peakRssBytes: report.measured.peakRssBytes,
            reportPath: REPORT_RELATIVE_PATH
        }, null, 2)}\n`);
        if (report.status !== 'bounded_t22_descriptor_feature_benchmark_complete_f3_training_blocked') process.exitCode = 1;
    } catch (error) {
        process.stderr.write(`Learner benchmark failed: ${error.message}\n`);
        process.exitCode = 1;
    }
}

module.exports = { collectChronologicalSample, computeFeatureUpdateThroughput, parseShardLocation, resolveVerifiedShard, runBenchmark };
