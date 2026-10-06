'use strict';

const EPSILON = 1e-12;
const { assessEventForBlock } = require('./splits');
const DEFAULT_LOGISTIC = Object.freeze({
    l2: 0.01,
    learningRate: 0.05,
    maxIterations: 500,
    relativeTolerance: 1e-6,
    patience: 10
});
const DEFAULT_SMALL_GBM = Object.freeze({
    learningRate: 0.08,
    maxRounds: 64,
    maxThresholds: 12,
    patience: 8,
    thresholdSampleSize: 4096
});

function sigmoid(value) {
    if (value <= -35) return 0;
    if (value >= 35) return 1;
    return 1 / (1 + Math.exp(-value));
}

function logit(probability) {
    const p = Math.max(EPSILON, Math.min(1 - EPSILON, probability));
    return Math.log(p / (1 - p));
}

function requirePositiveInteger(value, name) {
    if (!Number.isInteger(value) || value < 1) throw new RangeError(`${name} must be a positive integer`);
}

function assertMatrix(matrix, { checkValues = true } = {}) {
    if (!matrix || !(matrix.x instanceof Float32Array || matrix.x instanceof Float64Array)
        || !(matrix.y instanceof Uint8Array)) {
        throw new TypeError('matrix must contain Float32Array/Float64Array x and Uint8Array y');
    }
    requirePositiveInteger(matrix.nRows, 'matrix.nRows');
    requirePositiveInteger(matrix.nFeatures, 'matrix.nFeatures');
    if (matrix.x.length < matrix.nRows * matrix.nFeatures || matrix.y.length < matrix.nRows) {
        throw new RangeError('matrix storage is shorter than its declared shape');
    }
    if (!Array.isArray(matrix.featureNames) || matrix.featureNames.length !== matrix.nFeatures
        || matrix.featureNames.some((name) => typeof name !== 'string' || !name)) {
        throw new RangeError('matrix featureNames must match its declared width');
    }
    if (new Set(matrix.featureNames).size !== matrix.featureNames.length) throw new RangeError('featureNames must be unique');
    if (checkValues) {
        const length = matrix.nRows * matrix.nFeatures;
        for (let index = 0; index < length; index++) {
            if (!Number.isFinite(matrix.x[index])) throw new RangeError(`matrix contains a non-finite feature at offset ${index}`);
        }
        for (let index = 0; index < matrix.nRows; index++) {
            if (matrix.y[index] !== 0 && matrix.y[index] !== 1) throw new RangeError(`matrix contains a non-binary target at row ${index}`);
        }
    }
    return matrix;
}

function buildMatrix(rows, featureNames, { targetKey = 'target' } = {}) {
    if (!Array.isArray(rows) || !rows.length) throw new RangeError('rows must be a non-empty array');
    if (!Array.isArray(featureNames) || !featureNames.length
        || featureNames.some((name) => typeof name !== 'string' || !name)
        || new Set(featureNames).size !== featureNames.length) {
        throw new RangeError('featureNames must be a non-empty list of unique names');
    }
    const x = new Float32Array(rows.length * featureNames.length);
    const y = new Uint8Array(rows.length);
    for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
        const row = rows[rowIndex];
        const target = row?.[targetKey];
        if (target !== 0 && target !== 1 && target !== false && target !== true) {
            throw new RangeError(`target must be binary at row ${rowIndex}`);
        }
        y[rowIndex] = Number(target);
        for (let featureIndex = 0; featureIndex < featureNames.length; featureIndex++) {
            const value = row?.features?.[featureNames[featureIndex]];
            if (typeof value !== 'number' || !Number.isFinite(value)) {
                throw new RangeError(`feature ${featureNames[featureIndex]} must be finite at row ${rowIndex}`);
            }
            const offset = rowIndex * featureNames.length + featureIndex;
            x[offset] = value;
            if (!Number.isFinite(x[offset])) throw new RangeError(`feature ${featureNames[featureIndex]} cannot be represented as Float32 at row ${rowIndex}`);
        }
    }
    return { x, y, nRows: rows.length, nFeatures: featureNames.length, featureNames: featureNames.slice() };
}

function standardizeInPlace(matrix) {
    assertMatrix(matrix);
    const means = new Float64Array(matrix.nFeatures);
    const scales = new Float64Array(matrix.nFeatures);
    for (let row = 0; row < matrix.nRows; row++) {
        const offset = row * matrix.nFeatures;
        for (let column = 0; column < matrix.nFeatures; column++) means[column] += matrix.x[offset + column];
    }
    for (let column = 0; column < matrix.nFeatures; column++) means[column] /= matrix.nRows;
    for (let row = 0; row < matrix.nRows; row++) {
        const offset = row * matrix.nFeatures;
        for (let column = 0; column < matrix.nFeatures; column++) {
            const delta = matrix.x[offset + column] - means[column];
            scales[column] += delta * delta;
        }
    }
    for (let column = 0; column < matrix.nFeatures; column++) {
        scales[column] = Math.sqrt(scales[column] / matrix.nRows);
        if (!Number.isFinite(scales[column]) || scales[column] < 1e-12) scales[column] = 1;
    }
    applyStandardizerInPlace(matrix, { featureNames: matrix.featureNames, means, scales });
    return { featureNames: matrix.featureNames.slice(), means, scales };
}

function applyStandardizerInPlace(matrix, standardizer) {
    assertMatrix(matrix);
    if (!standardizer || !Array.isArray(standardizer.featureNames)
        || standardizer.featureNames.length !== matrix.nFeatures
        || standardizer.featureNames.some((name, index) => name !== matrix.featureNames[index])
        || standardizer.means?.length !== matrix.nFeatures || standardizer.scales?.length !== matrix.nFeatures) {
        throw new RangeError('standardizer features do not match matrix');
    }
    for (let column = 0; column < matrix.nFeatures; column++) {
        if (!Number.isFinite(standardizer.means[column]) || !Number.isFinite(standardizer.scales[column]) || !(standardizer.scales[column] > 0)) {
            throw new RangeError(`standardizer has invalid statistics for ${matrix.featureNames[column]}`);
        }
    }
    for (let row = 0; row < matrix.nRows; row++) {
        const offset = row * matrix.nFeatures;
        for (let column = 0; column < matrix.nFeatures; column++) {
            matrix.x[offset + column] = (matrix.x[offset + column] - standardizer.means[column]) / standardizer.scales[column];
        }
    }
    return matrix;
}

function readNullableFeature(row, featureName, rowIndex) {
    const value = row?.features?.[featureName];
    if (value == null) return null;
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new RangeError(`feature ${featureName} must be finite or null at row ${rowIndex}`);
    }
    return value;
}

function median(values) {
    if (!values.length) return 0;
    values.sort((left, right) => left - right);
    const middle = Math.floor(values.length / 2);
    return values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
}

function selectEarliestWithinTolerance(records, metricKey, tolerance = EPSILON) {
    if (!Array.isArray(records) || records.length === 0 || typeof metricKey !== 'string' || !metricKey
        || !Number.isFinite(tolerance) || tolerance < 0) {
        throw new RangeError('records, metricKey, and a non-negative finite tolerance are required');
    }
    let minimum = Infinity;
    for (const record of records) {
        if (!record || !Number.isFinite(record[metricKey])) throw new RangeError(`each record needs finite ${metricKey}`);
        minimum = Math.min(minimum, record[metricKey]);
    }
    const cutoff = minimum + tolerance;
    return records.find((record) => record[metricKey] <= cutoff);
}

function fitFeaturePreprocessor(fitRows, rawFeatureNames) {
    if (!Array.isArray(fitRows) || !fitRows.length) throw new RangeError('fitRows must be a non-empty array');
    if (!Array.isArray(rawFeatureNames) || !rawFeatureNames.length
        || rawFeatureNames.some((name) => typeof name !== 'string' || !name)
        || new Set(rawFeatureNames).size !== rawFeatureNames.length) {
        throw new RangeError('rawFeatureNames must be a non-empty list of unique names');
    }
    const featureNames = rawFeatureNames.flatMap((name) => [name, `${name}__available`]);
    if (new Set(featureNames).size !== featureNames.length) throw new RangeError('raw features collide with availability-mask names');
    const medians = Object.fromEntries(rawFeatureNames.map((name) => [name, median(fitRows
        .map((row, rowIndex) => readNullableFeature(row, name, rowIndex))
        .filter((value) => value !== null))]));

    const buildTransformedMatrix = (rows, targetKey) => {
        if (!Array.isArray(rows) || !rows.length) throw new RangeError('rows must be a non-empty array');
        const transformedRows = rows.map((row, rowIndex) => {
            const features = {};
            for (const name of rawFeatureNames) {
                const value = readNullableFeature(row, name, rowIndex);
                features[name] = value === null ? medians[name] : value;
                features[`${name}__available`] = value === null ? 0 : 1;
            }
            return { [targetKey]: row?.[targetKey], features };
        });
        return buildMatrix(transformedRows, featureNames, { targetKey });
    };

    const fitMatrix = buildTransformedMatrix(fitRows, 'target');
    const standardizer = standardizeInPlace(fitMatrix);
    const preprocessor = {
        rawFeatureNames: rawFeatureNames.slice(),
        featureNames: featureNames.slice(),
        medians,
        standardizer,
        transform(rows, { targetKey = 'target' } = {}) {
            const matrix = buildTransformedMatrix(rows, targetKey);
            return applyStandardizerInPlace(matrix, standardizer);
        }
    };
    return preprocessor;
}

function deriveContiguousBars(event) {
    if (event?.status === 'executed' && event.executed === true) return true;
    if (event?.status === 'no_fill') {
        return typeof event.outcomeReason === 'string' && event.outcomeReason.length > 0
            && event.outcomeReason !== 'no_fill_next_bar_gap';
    }
    return false;
}

function prepareTrainingLabel(event) {
    if (event?.status === 'censored') {
        return { eligible: false, reasonCode: 'censored_label', target: null, netR: null };
    }
    if (event?.status === 'no_fill' && event.outcomeReason === 'no_fill_next_bar_gap') {
        return { eligible: false, reasonCode: 'no_fill_next_bar_gap', target: null, netR: null };
    }
    if (event?.status === 'executed') {
        const netR = event.netRByCost?.['5'];
        const nestedTarget = event.targetNetPositiveByCost?.['5'];
        if (event.executed !== true || !Number.isFinite(netR) || typeof nestedTarget !== 'boolean'
            || typeof event.targetNetPositive !== 'boolean' || event.targetNetPositive !== nestedTarget) {
            throw new RangeError('executed label target and netR values must be present and agree');
        }
        if (nestedTarget !== (netR > 0)) throw new RangeError('nested target must agree with five-basis-point netR');
        return { eligible: true, reasonCode: null, target: Number(nestedTarget), netR };
    }
    if (event?.status === 'no_fill') {
        const netR = event.netRByCost?.['5'];
        const nestedTarget = event.targetNetPositiveByCost?.['5'];
        if (event.executed !== false || netR !== 0 || nestedTarget !== false || event.targetNetPositive !== false) {
            throw new RangeError('no-fill target and netR values must be zero and agree');
        }
        return { eligible: true, reasonCode: null, target: 0, netR: 0 };
    }
    return { eligible: false, reasonCode: 'unsupported_label_status', target: null, netR: null };
}

function assessTrainingEventForBlock(event, block) {
    const assessment = assessEventForBlock({ ...event, contiguousBars: deriveContiguousBars(event) }, block);
    if (!assessment.eligible) return { ...assessment, target: null, netR: null };
    const label = prepareTrainingLabel(event);
    if (!label.eligible) return { ...label, eligible: false };
    return { ...assessment, ...label };
}

function parseTimestamp(value, label) {
    const timestamp = Date.parse(value || '');
    if (!Number.isFinite(timestamp)) throw new RangeError(`${label} must be a valid timestamp`);
    return timestamp;
}

function subtractCalendarYears(timestamp, years) {
    const source = new Date(timestamp);
    const targetYear = source.getUTCFullYear() - years;
    const month = source.getUTCMonth();
    const day = source.getUTCDate();
    const lastTargetDay = new Date(Date.UTC(targetYear, month + 1, 0)).getUTCDate();
    return Date.UTC(targetYear, month, Math.min(day, lastTargetDay), source.getUTCHours(), source.getUTCMinutes(),
        source.getUTCSeconds(), source.getUTCMilliseconds());
}

function rollingHistoryWindow(rows, { history, anchorAt, coverageStartAt, coverageEndAtExclusive, timestampKey = 'signalAt' } = {}) {
    if (!Array.isArray(rows)) throw new TypeError('rows must be an array');
    const years = history === 'rolling_2y' ? 2 : history === 'rolling_5y' ? 5 : null;
    if (years === null) throw new RangeError('history must be rolling_2y or rolling_5y');
    const end = parseTimestamp(anchorAt, 'anchorAt');
    const start = subtractCalendarYears(end, years);
    const coverageStart = Date.parse(coverageStartAt || '');
    const coverageEnd = Date.parse(coverageEndAtExclusive || '');
    const startAt = new Date(start).toISOString();
    const endAtExclusive = new Date(end).toISOString();
    if (!Number.isFinite(coverageStart) || !Number.isFinite(coverageEnd) || coverageStart > start || coverageEnd < end) {
        return { available: false, reasonCode: 'incomplete_history_window', startAt, endAtExclusive, rows: [] };
    }
    const selected = [];
    for (const row of rows) {
        const timestamp = parseTimestamp(row?.[timestampKey], `${timestampKey} row value`);
        if (timestamp >= start && timestamp < end) selected.push({ row, timestamp });
    }
    selected.sort((left, right) => left.timestamp - right.timestamp);
    return {
        available: selected.length > 0,
        reasonCode: selected.length ? null : 'empty_history_window',
        startAt,
        endAtExclusive,
        rows: selected.map(({ row }) => row)
    };
}

function logisticObjectiveAndGradient(matrix, weights, l2, intercept = 0) {
    assertMatrix(matrix);
    if ((!Array.isArray(weights) && !(weights instanceof Float64Array)) || weights.length !== matrix.nFeatures
        || Array.from(weights).some((weight) => !Number.isFinite(weight))) {
        throw new RangeError('logistic weights must be finite and match matrix width');
    }
    if (!Number.isFinite(l2) || l2 < 0 || !Number.isFinite(intercept)) throw new RangeError('logistic parameters must be finite and non-negative');
    let loss = 0;
    let interceptGradient = 0;
    const gradient = new Float64Array(matrix.nFeatures);
    for (let row = 0; row < matrix.nRows; row++) {
        const offset = row * matrix.nFeatures;
        let score = intercept;
        for (let column = 0; column < matrix.nFeatures; column++) score += weights[column] * matrix.x[offset + column];
        const probability = sigmoid(score);
        const target = matrix.y[row];
        loss -= target ? Math.log(Math.max(EPSILON, probability)) : Math.log(Math.max(EPSILON, 1 - probability));
        const error = probability - target;
        interceptGradient += error;
        for (let column = 0; column < matrix.nFeatures; column++) gradient[column] += error * matrix.x[offset + column];
    }
    loss /= matrix.nRows;
    interceptGradient /= matrix.nRows;
    let penalty = 0;
    let gradientSquared = interceptGradient * interceptGradient;
    for (let column = 0; column < matrix.nFeatures; column++) {
        gradient[column] = gradient[column] / matrix.nRows + l2 * weights[column];
        penalty += weights[column] * weights[column];
        gradientSquared += gradient[column] * gradient[column];
    }
    penalty *= 0.5 * l2;
    return {
        logLoss: loss,
        penalty,
        objective: loss + penalty,
        gradient: Float64Array.from([interceptGradient, ...gradient]),
        gradientNormL2: Math.sqrt(gradientSquared)
    };
}

function fitLogistic(matrix, options = {}) {
    assertMatrix(matrix);
    if (matrix.nRows < 20) throw new RangeError(`At least 20 complete rows are required; received ${matrix.nRows}`);
    const config = { ...DEFAULT_LOGISTIC, ...options };
    if (!Number.isFinite(config.l2) || config.l2 < 0 || !Number.isFinite(config.learningRate) || config.learningRate <= 0
        || !Number.isInteger(config.maxIterations) || config.maxIterations < 1
        || !Number.isFinite(config.relativeTolerance) || config.relativeTolerance <= 0
        || !Number.isInteger(config.patience) || config.patience < 1) {
        throw new RangeError('invalid logistic learner configuration');
    }
    let positives = 0;
    for (let row = 0; row < matrix.nRows; row++) positives += matrix.y[row];
    if (positives === 0 || positives === matrix.nRows) throw new RangeError('logistic fit needs both target classes');
    let intercept = logit(positives / matrix.nRows);
    let weights = new Float64Array(matrix.nFeatures);
    let bestIntercept = intercept;
    let bestWeights = weights.slice();
    let bestObjective = Infinity;
    let previousObjective = Infinity;
    let stableIterations = 0;
    let iterations = 0;
    let stopReason = 'max_iterations';
    let objectiveIncreaseCount = 0;
    const objectiveTrace = [];

    for (let step = 0; step < config.maxIterations; step++) {
        const diagnostics = logisticObjectiveAndGradient(matrix, weights, config.l2, intercept);
        if (!Number.isFinite(diagnostics.objective) || !Number.isFinite(diagnostics.gradientNormL2)) {
            stopReason = 'non_finite_fit';
            break;
        }
        objectiveTrace.push(diagnostics.objective);
        iterations = step;
        if (diagnostics.objective < bestObjective) {
            bestObjective = diagnostics.objective;
            bestIntercept = intercept;
            bestWeights = weights.slice();
        }
        if (Number.isFinite(previousObjective)) {
            const relativeChange = Math.abs(previousObjective - diagnostics.objective) / Math.max(Math.abs(previousObjective), EPSILON);
            if (relativeChange < config.relativeTolerance) stableIterations++;
            else stableIterations = 0;
            if (diagnostics.objective > previousObjective + 1e-12 * Math.max(1, Math.abs(previousObjective))) {
                objectiveIncreaseCount++;
                stopReason = 'objective_increased';
                break;
            }
            if (stableIterations >= config.patience) {
                stopReason = 'converged_relative_objective';
                break;
            }
        }
        previousObjective = diagnostics.objective;
        const rate = config.learningRate / Math.sqrt(1 + step / 20);
        intercept -= rate * diagnostics.gradient[0];
        for (let column = 0; column < matrix.nFeatures; column++) weights[column] -= rate * diagnostics.gradient[column + 1];
        if (typeof config.onIteration === 'function') config.onIteration({ iteration: step + 1, objective: diagnostics.objective });
        iterations = step + 1;
    }

    const terminalDiagnostics = logisticObjectiveAndGradient(matrix, weights, config.l2, intercept);
    if (Number.isFinite(terminalDiagnostics.objective) && terminalDiagnostics.objective < bestObjective) {
        bestObjective = terminalDiagnostics.objective;
        bestIntercept = intercept;
        bestWeights = weights.slice();
    }
    const finalDiagnostics = logisticObjectiveAndGradient(matrix, bestWeights, config.l2, bestIntercept);
    if (!Number.isFinite(finalDiagnostics.objective)) stopReason = 'non_finite_fit';
    const convergenceTrace = objectiveTrace.slice(-50);
    return {
        type: 'logistic_mean_logloss_l2',
        intercept: bestIntercept,
        weights: bestWeights,
        featureNames: matrix.featureNames.slice(),
        observations: matrix.nRows,
        l2: config.l2,
        learningRate: config.learningRate,
        maxIterations: config.maxIterations,
        iterations,
        converged: stopReason === 'converged_relative_objective',
        stopReason,
        objectiveIncreaseCount,
        stableIterations,
        fitLogLoss: finalDiagnostics.logLoss,
        penalty: finalDiagnostics.penalty,
        objective: finalDiagnostics.objective,
        gradientNormL2: finalDiagnostics.gradientNormL2,
        objectiveTrace: convergenceTrace
    };
}

function assertAlignedMatrices(fit, tune) {
    assertMatrix(fit);
    assertMatrix(tune);
    if (fit.nFeatures !== tune.nFeatures || fit.featureNames.some((name, index) => name !== tune.featureNames[index])) {
        throw new RangeError('fit and tune matrices must use the same ordered features');
    }
}

function combineAlignedMatrices(fitMatrix, tuneMatrix) {
    assertAlignedMatrices(fitMatrix, tuneMatrix);
    const nRows = fitMatrix.nRows + tuneMatrix.nRows;
    const MatrixArray = fitMatrix.x.constructor;
    const x = new MatrixArray(nRows * fitMatrix.nFeatures);
    const y = new Uint8Array(nRows);
    x.set(fitMatrix.x.subarray(0, fitMatrix.nRows * fitMatrix.nFeatures), 0);
    x.set(tuneMatrix.x.subarray(0, tuneMatrix.nRows * tuneMatrix.nFeatures), fitMatrix.nRows * fitMatrix.nFeatures);
    y.set(fitMatrix.y.subarray(0, fitMatrix.nRows), 0);
    y.set(tuneMatrix.y.subarray(0, tuneMatrix.nRows), fitMatrix.nRows);
    return { x, y, nRows, nFeatures: fitMatrix.nFeatures, featureNames: fitMatrix.featureNames.slice() };
}

function validateLogisticConfig(config) {
    if (!Number.isFinite(config.l2) || config.l2 < 0 || !Number.isFinite(config.learningRate) || config.learningRate <= 0
        || !Number.isInteger(config.maxIterations) || config.maxIterations < 1
        || !Number.isFinite(config.relativeTolerance) || config.relativeTolerance <= 0
        || !Number.isInteger(config.patience) || config.patience < 1) {
        throw new RangeError('invalid logistic learner configuration');
    }
}

function countPositiveTargets(matrix) {
    let positives = 0;
    for (let row = 0; row < matrix.nRows; row++) positives += matrix.y[row];
    if (positives === 0 || positives === matrix.nRows) throw new RangeError('logistic fit needs both target classes');
    return positives;
}

function scoresForLogistic(matrix, intercept, weights) {
    const scores = new Float64Array(matrix.nRows);
    for (let row = 0; row < matrix.nRows; row++) {
        const offset = row * matrix.nFeatures;
        let score = intercept;
        for (let column = 0; column < matrix.nFeatures; column++) score += weights[column] * matrix.x[offset + column];
        scores[row] = score;
    }
    return scores;
}

function selectLogisticSteps(fitMatrix, tuneMatrix, options = {}) {
    assertAlignedMatrices(fitMatrix, tuneMatrix);
    if (fitMatrix.nRows < 20) throw new RangeError(`At least 20 complete fit rows are required; received ${fitMatrix.nRows}`);
    const config = { ...DEFAULT_LOGISTIC, ...options };
    validateLogisticConfig(config);
    const positives = countPositiveTargets(fitMatrix);
    let intercept = logit(positives / fitMatrix.nRows);
    const weights = new Float64Array(fitMatrix.nFeatures);
    let tuneLogLoss = meanLogLoss(tuneMatrix, scoresForLogistic(tuneMatrix, intercept, weights));
    const trace = [{ steps: 0, tuneLogLoss }];
    let previousObjective = Infinity;
    let stableIterations = 0;

    for (let step = 0; step < config.maxIterations; step++) {
        const diagnostics = logisticObjectiveAndGradient(fitMatrix, weights, config.l2, intercept);
        if (!Number.isFinite(diagnostics.objective) || !Number.isFinite(diagnostics.gradientNormL2)) break;
        if (Number.isFinite(previousObjective)) {
            const relativeChange = Math.abs(previousObjective - diagnostics.objective)
                / Math.max(Math.abs(previousObjective), EPSILON);
            if (relativeChange < config.relativeTolerance) stableIterations++;
            else stableIterations = 0;
            if (diagnostics.objective > previousObjective + 1e-12 * Math.max(1, Math.abs(previousObjective))) break;
            if (stableIterations >= config.patience) break;
        }
        previousObjective = diagnostics.objective;
        const rate = config.learningRate / Math.sqrt(1 + step / 20);
        intercept -= rate * diagnostics.gradient[0];
        for (let column = 0; column < fitMatrix.nFeatures; column++) weights[column] -= rate * diagnostics.gradient[column + 1];
        tuneLogLoss = meanLogLoss(tuneMatrix, scoresForLogistic(tuneMatrix, intercept, weights));
        if (!Number.isFinite(tuneLogLoss)) throw new RangeError('logistic learner produced non-finite tune log-loss');
        const steps = step + 1;
        trace.push({ steps, tuneLogLoss });
    }
    const selected = selectEarliestWithinTolerance(trace, 'tuneLogLoss', EPSILON);
    return { selectedSteps: selected.steps, tuneLogLoss: selected.tuneLogLoss,
        minimumTuneLogLoss: Math.min(...trace.map((item) => item.tuneLogLoss)), trace };
}

function refitLogisticFixedSteps(fitMatrix, tuneMatrix, selectedSteps, options = {}) {
    const matrix = combineAlignedMatrices(fitMatrix, tuneMatrix);
    return refitLogisticFixedStepsOnMatrix(matrix, selectedSteps, options);
}

function refitLogisticFixedStepsOnMatrix(matrix, selectedSteps, options = {}) {
    assertMatrix(matrix);
    if (!Number.isInteger(selectedSteps) || selectedSteps < 0) throw new RangeError('selectedSteps must be a non-negative integer');
    if (matrix.nRows < 20) throw new RangeError(`At least 20 complete refit rows are required; received ${matrix.nRows}`);
    const config = { ...DEFAULT_LOGISTIC, ...options };
    validateLogisticConfig(config);
    if (selectedSteps > config.maxIterations) throw new RangeError('selectedSteps cannot exceed maxIterations');
    const positives = countPositiveTargets(matrix);
    let intercept = logit(positives / matrix.nRows);
    const weights = new Float64Array(matrix.nFeatures);
    const objectiveTrace = [];
    for (let step = 0; step < selectedSteps; step++) {
        const diagnostics = logisticObjectiveAndGradient(matrix, weights, config.l2, intercept);
        if (!Number.isFinite(diagnostics.objective) || !Number.isFinite(diagnostics.gradientNormL2)) {
            throw new RangeError('logistic fixed-step refit produced non-finite fit statistics');
        }
        objectiveTrace.push(diagnostics.objective);
        const rate = config.learningRate / Math.sqrt(1 + step / 20);
        intercept -= rate * diagnostics.gradient[0];
        for (let column = 0; column < matrix.nFeatures; column++) weights[column] -= rate * diagnostics.gradient[column + 1];
    }
    const diagnostics = logisticObjectiveAndGradient(matrix, weights, config.l2, intercept);
    return {
        type: 'logistic_mean_logloss_l2',
        intercept,
        weights,
        featureNames: matrix.featureNames.slice(),
        observations: matrix.nRows,
        l2: config.l2,
        learningRate: config.learningRate,
        maxIterations: config.maxIterations,
        iterations: selectedSteps,
        selectedSteps,
        converged: false,
        stopReason: 'fixed_steps',
        objectiveIncreaseCount: 0,
        stableIterations: 0,
        fitLogLoss: diagnostics.logLoss,
        penalty: diagnostics.penalty,
        objective: diagnostics.objective,
        gradientNormL2: diagnostics.gradientNormL2,
        objectiveTrace: objectiveTrace.slice(-50)
    };
}

function minimumLeaf(nFit) {
    requirePositiveInteger(nFit, 'nFit');
    return Math.max(30, Math.ceil(0.005 * nFit));
}

function candidateThresholds(matrix, featureIndex, maximum, sampleSize) {
    const sampleCount = Math.min(matrix.nRows, sampleSize);
    const values = new Float64Array(sampleCount);
    for (let sample = 0; sample < sampleCount; sample++) {
        const row = Math.min(matrix.nRows - 1, Math.floor((sample + 0.5) * matrix.nRows / sampleCount));
        values[sample] = matrix.x[row * matrix.nFeatures + featureIndex];
    }
    values.sort();
    const thresholds = [];
    for (let quantile = 1; quantile <= maximum; quantile++) {
        const boundary = Math.floor(quantile * sampleCount / (maximum + 1));
        if (boundary <= 0 || boundary >= sampleCount) continue;
        const lower = values[boundary - 1], upper = values[boundary];
        if (lower >= upper) continue;
        const threshold = lower + (upper - lower) / 2;
        if (!thresholds.length || threshold > thresholds.at(-1)) thresholds.push(threshold);
    }
    return thresholds;
}

function meanLogLoss(matrix, scores) {
    let loss = 0;
    for (let row = 0; row < matrix.nRows; row++) {
        const probability = sigmoid(scores[row]);
        loss -= matrix.y[row] ? Math.log(Math.max(EPSILON, probability)) : Math.log(Math.max(EPSILON, 1 - probability));
    }
    return loss / matrix.nRows;
}

function fitSmallGbm(fitMatrix, tuneMatrix, options = {}) {
    return fitSmallGbmInternal(fitMatrix, tuneMatrix, options, null);
}

function fitSmallGbmInternal(fitMatrix, tuneMatrix, options = {}, fixedRounds = null) {
    const fixedRoundMode = fixedRounds !== null;
    assertAlignedMatrices(fitMatrix, tuneMatrix);
    if (!fixedRoundMode && tuneMatrix.nRows < 20) throw new RangeError('small GBM requires at least 20 tune rows for log-loss early stopping');
    if (fixedRoundMode && (!Number.isInteger(fixedRounds) || fixedRounds < 0)) {
        throw new RangeError('fixedRounds must be a non-negative integer');
    }
    const config = {
        ...DEFAULT_SMALL_GBM,
        minLeaf: minimumLeaf(fitMatrix.nRows),
        ...options,
        ...(fixedRoundMode ? { maxRounds: fixedRounds } : {})
    };
    if (!Number.isFinite(config.learningRate) || config.learningRate <= 0
        || !Number.isInteger(config.maxRounds) || config.maxRounds < (fixedRoundMode ? 0 : 1)
        || !Number.isInteger(config.maxThresholds) || config.maxThresholds < 1
        || !Number.isInteger(config.minLeaf) || config.minLeaf < 1
        || !Number.isInteger(config.patience) || config.patience < 1
        || !Number.isInteger(config.thresholdSampleSize) || config.thresholdSampleSize < 20) {
        throw new RangeError('invalid small GBM configuration');
    }
    if (fitMatrix.nRows < 2 * config.minLeaf) throw new RangeError(`At least ${2 * config.minLeaf} fit rows are required for small GBM; received ${fitMatrix.nRows}`);
    let positives = 0;
    for (let row = 0; row < fitMatrix.nRows; row++) positives += fitMatrix.y[row];
    if (positives === 0 || positives === fitMatrix.nRows) throw new RangeError('small GBM fit needs both target classes');

    const baseRate = positives / fitMatrix.nRows;
    const intercept = logit(baseRate);
    const fitScores = new Float64Array(fitMatrix.nRows);
    const tuneScores = fixedRoundMode ? null : new Float64Array(tuneMatrix.nRows);
    fitScores.fill(intercept);
    if (tuneScores) tuneScores.fill(intercept);
    const residuals = new Float64Array(fitMatrix.nRows);
    const thresholdsByFeature = fitMatrix.featureNames.map((_, index) =>
        candidateThresholds(fitMatrix, index, config.maxThresholds, config.thresholdSampleSize));
    let bestTuneLogLoss = fixedRoundMode ? null : meanLogLoss(tuneMatrix, tuneScores);
    let bestRound = 0;
    let roundsWithoutImprovement = 0;
    let stopReason = 'max_rounds';
    const trees = [];
    const tuneLossTrace = fixedRoundMode ? [] : [bestTuneLogLoss];

    for (let round = 0; round < config.maxRounds; round++) {
        let residualSquareSum = 0;
        let residualSum = 0;
        for (let row = 0; row < fitMatrix.nRows; row++) {
            const residual = fitMatrix.y[row] - sigmoid(fitScores[row]);
            residuals[row] = residual;
            residualSum += residual;
            residualSquareSum += residual * residual;
        }
        let bestSplit = null;
        for (let featureIndex = 0; featureIndex < fitMatrix.nFeatures; featureIndex++) {
            const thresholds = thresholdsByFeature[featureIndex];
            if (!thresholds.length) continue;
            const bucketCount = new Float64Array(thresholds.length + 1);
            const bucketResidual = new Float64Array(thresholds.length + 1);
            for (let row = 0; row < fitMatrix.nRows; row++) {
                const value = fitMatrix.x[row * fitMatrix.nFeatures + featureIndex];
                let bucket = 0;
                while (bucket < thresholds.length && value > thresholds[bucket]) bucket++;
                bucketCount[bucket]++;
                bucketResidual[bucket] += residuals[row];
            }
            let leftCount = 0, leftResidual = 0;
            for (let splitIndex = 0; splitIndex < thresholds.length; splitIndex++) {
                leftCount += bucketCount[splitIndex];
                leftResidual += bucketResidual[splitIndex];
                const rightCount = fitMatrix.nRows - leftCount;
                if (leftCount < config.minLeaf || rightCount < config.minLeaf) continue;
                const rightResidual = residualSum - leftResidual;
                const gain = leftResidual * leftResidual / leftCount
                    + rightResidual * rightResidual / rightCount
                    - residualSum * residualSum / fitMatrix.nRows;
                if (!bestSplit || gain > bestSplit.gain + 1e-15) {
                    bestSplit = {
                        feature: fitMatrix.featureNames[featureIndex],
                        featureIndex,
                        threshold: thresholds[splitIndex],
                        left: leftResidual / leftCount,
                        right: rightResidual / rightCount,
                        leftCount,
                        rightCount,
                        gain
                    };
                }
            }
        }
        if (!bestSplit || bestSplit.gain <= 1e-15 || !Number.isFinite(residualSquareSum)) {
            if (fixedRoundMode) throw new RangeError(`small GBM could not fit all ${fixedRounds} requested fixed rounds`);
            stopReason = 'no_eligible_split';
            break;
        }
        const tree = {
            feature: bestSplit.feature,
            threshold: bestSplit.threshold,
            left: bestSplit.left,
            right: bestSplit.right,
            leftCount: bestSplit.leftCount,
            rightCount: bestSplit.rightCount,
            gain: bestSplit.gain
        };
        trees.push(tree);
        for (let row = 0; row < fitMatrix.nRows; row++) {
            const value = fitMatrix.x[row * fitMatrix.nFeatures + bestSplit.featureIndex];
            fitScores[row] += config.learningRate * (value <= bestSplit.threshold ? bestSplit.left : bestSplit.right);
        }
        if (tuneScores) for (let row = 0; row < tuneMatrix.nRows; row++) {
            const value = tuneMatrix.x[row * tuneMatrix.nFeatures + bestSplit.featureIndex];
            tuneScores[row] += config.learningRate * (value <= bestSplit.threshold ? bestSplit.left : bestSplit.right);
        }
        if (fixedRoundMode) continue;
        const tuneLoss = meanLogLoss(tuneMatrix, tuneScores);
        tuneLossTrace.push(tuneLoss);
        if (!Number.isFinite(tuneLoss)) throw new RangeError('small GBM produced non-finite tune log-loss');
        if (tuneLoss < bestTuneLogLoss - 1e-12) {
            bestTuneLogLoss = tuneLoss;
            bestRound = trees.length;
            roundsWithoutImprovement = 0;
        } else {
            roundsWithoutImprovement++;
        }
        if (typeof config.onRound === 'function') config.onRound({ round: trees.length, tuneLogLoss: tuneLoss });
        if (roundsWithoutImprovement >= config.patience) {
            stopReason = 'patience';
            break;
        }
    }
    const bestTrees = fixedRoundMode ? trees : trees.slice(0, bestRound);
    return {
        type: 'small_gbm_stumps',
        intercept,
        trees: bestTrees,
        featureNames: fitMatrix.featureNames.slice(),
        observations: fitMatrix.nRows,
        learningRate: config.learningRate,
        maxRounds: config.maxRounds,
        maxThresholds: config.maxThresholds,
        minLeaf: config.minLeaf,
        patience: config.patience,
        rounds: bestTrees.length,
        roundsFit: trees.length,
        ...(fixedRoundMode ? { selectedRounds: fixedRounds } : {}),
        bestTuneLogLoss: fixedRoundMode ? null : bestTuneLogLoss,
        stopReason: fixedRoundMode ? 'fixed_rounds' : stopReason,
        tuneLossTrace: fixedRoundMode ? [] : tuneLossTrace
    };
}

function selectSmallGbmRounds(fitMatrix, tuneMatrix, options = {}) {
    const selectionModel = fitSmallGbm(fitMatrix, tuneMatrix, options);
    return {
        selectedRounds: selectionModel.rounds,
        tuneLogLoss: selectionModel.bestTuneLogLoss,
        selectionModel
    };
}

function refitSmallGbmFixedRounds(fitMatrix, tuneMatrix, selectedRounds, options = {}) {
    const matrix = combineAlignedMatrices(fitMatrix, tuneMatrix);
    return refitSmallGbmFixedRoundsOnMatrix(matrix, selectedRounds, options);
}

function refitSmallGbmFixedRoundsOnMatrix(matrix, selectedRounds, options = {}) {
    assertMatrix(matrix);
    if (!Number.isInteger(selectedRounds) || selectedRounds < 0) throw new RangeError('selectedRounds must be a non-negative integer');
    const refitOptions = { ...options };
    delete refitOptions.minLeaf;
    return fitSmallGbmInternal(matrix, matrix, refitOptions, selectedRounds);
}

function predictLogistic(matrix, model) {
    assertMatrix(matrix);
    if (matrix.nFeatures !== model?.featureNames?.length
        || matrix.featureNames.some((name, index) => name !== model.featureNames[index])
        || model.weights?.length !== matrix.nFeatures || !Number.isFinite(model.intercept)) {
        throw new RangeError('logistic model and matrix features do not match');
    }
    const output = new Float64Array(matrix.nRows);
    for (let row = 0; row < matrix.nRows; row++) {
        const offset = row * matrix.nFeatures;
        let score = model.intercept;
        for (let column = 0; column < matrix.nFeatures; column++) score += model.weights[column] * matrix.x[offset + column];
        output[row] = sigmoid(score);
    }
    return output;
}

function predictSmallGbm(matrix, model) {
    assertMatrix(matrix);
    if (matrix.nFeatures !== model?.featureNames?.length
        || matrix.featureNames.some((name, index) => name !== model.featureNames[index])) {
        throw new RangeError('small GBM model and matrix features do not match');
    }
    const output = new Float64Array(matrix.nRows);
    const featureIndices = model.trees.map((tree) => model.featureNames.indexOf(tree.feature));
    if (featureIndices.some((index) => index < 0)) throw new RangeError('small GBM tree references an unknown feature');
    for (let row = 0; row < matrix.nRows; row++) {
        let score = model.intercept;
        const offset = row * matrix.nFeatures;
        for (let index = 0; index < model.trees.length; index++) {
            const tree = model.trees[index];
            const value = matrix.x[offset + featureIndices[index]];
            score += model.learningRate * (value <= tree.threshold ? tree.left : tree.right);
        }
        output[row] = sigmoid(score);
    }
    return output;
}

function auditLegacyRegularization(lambda, observations) {
    if (!Number.isFinite(lambda) || lambda < 0) throw new RangeError('lambda must be finite and non-negative');
    requirePositiveInteger(observations, 'observations');
    return {
        requestedLambda: lambda,
        observations,
        legacyObjectivePenaltyCoefficient: lambda / (2 * observations),
        intendedObjectivePenaltyCoefficient: lambda / 2,
        intendedToLegacyPenaltyRatio: observations
    };
}

module.exports = {
    applyStandardizerInPlace,
    assessTrainingEventForBlock,
    assertMatrix,
    auditLegacyRegularization,
    buildMatrix,
    combineAlignedMatrices,
    deriveContiguousBars,
    fitFeaturePreprocessor,
    fitLogistic,
    fitSmallGbm,
    logisticObjectiveAndGradient,
    minimumLeaf,
    prepareTrainingLabel,
    predictLogistic,
    predictSmallGbm,
    refitLogisticFixedSteps,
    refitLogisticFixedStepsOnMatrix,
    refitSmallGbmFixedRounds,
    refitSmallGbmFixedRoundsOnMatrix,
    rollingHistoryWindow,
    selectLogisticSteps,
    selectEarliestWithinTolerance,
    selectSmallGbmRounds,
    standardizeInPlace
};
