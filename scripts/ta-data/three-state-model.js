'use strict';

const CLASS_COUNT = 3;

function buildThreeStateTarget(forwardReturn, atrFraction, horizonSessions, neutralMultiplier = 0.5) {
    const values = [forwardReturn, atrFraction, horizonSessions, neutralMultiplier].map(Number);
    if (!values.every(Number.isFinite) || values[1] < 0 || values[2] <= 0 || values[3] < 0) {
        throw new RangeError('Return, ATR fraction, horizon, and neutral multiplier must be finite and non-negative');
    }
    const [change, atr, horizon, multiplier] = values;
    const neutralBand = atr * Math.sqrt(horizon) * multiplier;
    if (change > neutralBand) return 2;
    if (change < -neutralBand) return 0;
    return 1;
}

function softmax(logits) {
    if (!Array.isArray(logits) || !logits.length || !logits.every(Number.isFinite)) {
        throw new TypeError('Softmax logits must be a non-empty array of finite numbers');
    }
    const maximum = Math.max(...logits);
    const exponentials = logits.map((value) => Math.exp(value - maximum));
    const total = exponentials.reduce((sum, value) => sum + value, 0);
    return exponentials.map((value) => value / total);
}

function fitSoftmax(rows, { classCount = CLASS_COUNT, classWeights = null, l2 = 1, iterations = 60, learningRate = 0.12 } = {}) {
    if (!Array.isArray(rows) || !rows.length) throw new RangeError('At least one training row is required');
    if (!Number.isInteger(classCount) || classCount < 2) throw new RangeError('classCount must be an integer greater than one');
    if (!Number.isFinite(l2) || l2 < 0 || !Number.isInteger(iterations) || iterations < 1 || !Number.isFinite(learningRate) || learningRate <= 0) {
        throw new RangeError('Invalid softmax fit settings');
    }
    const featureCount = rows[0]?.x?.length;
    const usable = rows.filter((row) => Array.isArray(row.x) && row.x.length === featureCount
        && row.x.every(Number.isFinite) && Number.isInteger(row.target) && row.target >= 0 && row.target < classCount);
    if (usable.length !== rows.length || !Number.isInteger(featureCount) || featureCount < 1) {
        throw new TypeError('Training rows must contain equal-length finite features and valid integer classes');
    }
    const weightsByClass = classWeights == null ? new Array(classCount).fill(1) : classWeights.map(Number);
    if (weightsByClass.length !== classCount || !weightsByClass.every((weight) => Number.isFinite(weight) && weight > 0)) {
        throw new RangeError('classWeights must contain one positive finite weight per class');
    }
    const weightSum = usable.reduce((sum, row) => sum + weightsByClass[row.target], 0);

    const intercepts = new Array(classCount).fill(0);
    const weights = Array.from({ length: classCount }, () => new Array(featureCount).fill(0));
    for (let step = 0; step < iterations; step++) {
        const interceptGradient = new Array(classCount).fill(0);
        const weightGradient = Array.from({ length: classCount }, () => new Array(featureCount).fill(0));
        for (const row of usable) {
            const logits = intercepts.map((intercept, classIndex) => intercept
                + row.x.reduce((sum, value, featureIndex) => sum + weights[classIndex][featureIndex] * value, 0));
            const probabilities = softmax(logits);
            for (let classIndex = 0; classIndex < classCount; classIndex++) {
                const error = (probabilities[classIndex] - Number(row.target === classIndex)) * weightsByClass[row.target];
                interceptGradient[classIndex] += error;
                for (let featureIndex = 0; featureIndex < featureCount; featureIndex++) {
                    weightGradient[classIndex][featureIndex] += error * row.x[featureIndex];
                }
            }
        }
        const rate = learningRate / Math.sqrt(1 + step / 10), scale = 1 / weightSum;
        for (let classIndex = 0; classIndex < classCount; classIndex++) {
            intercepts[classIndex] -= rate * interceptGradient[classIndex] * scale;
            for (let featureIndex = 0; featureIndex < featureCount; featureIndex++) {
                weights[classIndex][featureIndex] -= rate * (weightGradient[classIndex][featureIndex] * scale
                + l2 * weights[classIndex][featureIndex] / usable.length);
            }
        }
    }
    return { classCount, featureCount, intercepts, weights, observations: usable.length, l2, iterations };
}

function predictSoftmax(features, model) {
    if (!Array.isArray(features) || features.length !== model?.featureCount || !features.every(Number.isFinite)) {
        throw new TypeError('Prediction features must be finite and match the fitted feature count');
    }
    const logits = model.intercepts.map((intercept, classIndex) => intercept
        + features.reduce((sum, value, featureIndex) => sum + model.weights[classIndex][featureIndex] * value, 0));
    return softmax(logits);
}

function correctClassWeightedProbabilities(probabilities, classWeights) {
    if (!Array.isArray(probabilities) || probabilities.length !== CLASS_COUNT || !probabilities.every((value) => Number.isFinite(value) && value >= 0)
        || !Array.isArray(classWeights) || classWeights.length !== CLASS_COUNT || !classWeights.every((weight) => Number.isFinite(weight) && weight > 0)) {
        throw new TypeError('Probabilities and class weights must contain three valid values');
    }
    const corrected = probabilities.map((probability, index) => probability / classWeights[index]);
    const total = corrected.reduce((sum, value) => sum + value, 0);
    if (!(total > 0)) throw new RangeError('At least one probability must be positive');
    return corrected.map((value) => value / total);
}

function multiclassMetrics(rows, probabilityRows) {
    if (!Array.isArray(rows) || rows.length !== probabilityRows?.length) throw new RangeError('Metric rows and probabilities must have equal lengths');
    const counts = new Array(CLASS_COUNT).fill(0), predictedCounts = new Array(CLASS_COUNT).fill(0);
    const confusion = Array.from({ length: CLASS_COUNT }, () => new Array(CLASS_COUNT).fill(0));
    let correct = 0, brier = 0, logLoss = 0;
    for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
        const target = rows[rowIndex].target, probabilities = probabilityRows[rowIndex];
        if (!Number.isInteger(target) || target < 0 || target >= CLASS_COUNT || !Array.isArray(probabilities)
            || probabilities.length !== CLASS_COUNT || !probabilities.every((value) => Number.isFinite(value) && value >= 0)) {
            throw new TypeError('Metric rows must contain valid three-state targets and probabilities');
        }
        const predicted = probabilities.indexOf(Math.max(...probabilities));
        counts[target]++;
        predictedCounts[predicted]++;
        confusion[target][predicted]++;
        if (predicted === target) correct++;
        logLoss -= Math.log(Math.max(1e-8, probabilities[target]));
        for (let classIndex = 0; classIndex < CLASS_COUNT; classIndex++) {
            const error = probabilities[classIndex] - Number(target === classIndex);
            brier += error * error / CLASS_COUNT;
        }
    }
    const supportedClasses = counts.map((count, index) => count ? index : null).filter((index) => index != null);
    const recalls = counts.map((count, index) => count ? confusion[index][index] / count : null);
    const f1 = counts.map((count, index) => {
        const truePositive = confusion[index][index], falsePositive = predictedCounts[index] - truePositive;
        const falseNegative = count - truePositive, denominator = 2 * truePositive + falsePositive + falseNegative;
        return denominator ? 2 * truePositive / denominator : 0;
    });
    return {
        observations: rows.length,
        classRates: counts.map((count) => rows.length ? count / rows.length : null),
        predictedClassRates: predictedCounts.map((count) => rows.length ? count / rows.length : null),
        accuracy: rows.length ? correct / rows.length : null,
        balancedAccuracy: supportedClasses.length ? supportedClasses.reduce((sum, index) => sum + recalls[index], 0) / supportedClasses.length : null,
        macroF1: supportedClasses.length ? supportedClasses.reduce((sum, index) => sum + f1[index], 0) / supportedClasses.length : null,
        brier: rows.length ? brier / rows.length : null,
        logLoss: rows.length ? logLoss / rows.length : null,
        confusionMatrix: confusion
    };
}

function combineMulticlassMetrics(foldMetrics) {
    if (!Array.isArray(foldMetrics) || foldMetrics.some((metrics) => !Number.isInteger(metrics?.observations)
        || !Array.isArray(metrics.confusionMatrix) || metrics.confusionMatrix.length !== CLASS_COUNT)) {
        throw new TypeError('Fold metrics must include observation counts and a three-state confusion matrix');
    }
    const observations = foldMetrics.reduce((sum, metrics) => sum + metrics.observations, 0);
    const confusionMatrix = Array.from({ length: CLASS_COUNT }, (_, actual) => Array.from({ length: CLASS_COUNT }, (_, predicted) =>
        foldMetrics.reduce((sum, metrics) => sum + Number(metrics.confusionMatrix[actual]?.[predicted] || 0), 0)));
    const classCounts = confusionMatrix.map((row) => row.reduce((sum, count) => sum + count, 0));
    const predictedCounts = Array.from({ length: CLASS_COUNT }, (_, predicted) => confusionMatrix.reduce((sum, row) => sum + row[predicted], 0));
    const supportedClasses = classCounts.map((count, index) => count ? index : null).filter((index) => index != null);
    const correct = confusionMatrix.reduce((sum, row, index) => sum + row[index], 0);
    const recalls = classCounts.map((count, index) => count ? confusionMatrix[index][index] / count : null);
    const f1 = classCounts.map((count, index) => {
        const truePositive = confusionMatrix[index][index], falsePositive = predictedCounts[index] - truePositive;
        const falseNegative = count - truePositive, denominator = 2 * truePositive + falsePositive + falseNegative;
        return denominator ? 2 * truePositive / denominator : 0;
    });
    const brierTotal = foldMetrics.reduce((sum, metrics) => sum + (metrics.brier ?? 0) * metrics.observations, 0);
    const logLossTotal = foldMetrics.reduce((sum, metrics) => sum + (metrics.logLoss ?? 0) * metrics.observations, 0);
    return {
        observations,
        classRates: classCounts.map((count) => observations ? count / observations : null),
        predictedClassRates: predictedCounts.map((count) => observations ? count / observations : null),
        accuracy: observations ? correct / observations : null,
        balancedAccuracy: supportedClasses.length ? supportedClasses.reduce((sum, index) => sum + recalls[index], 0) / supportedClasses.length : null,
        macroF1: supportedClasses.length ? supportedClasses.reduce((sum, index) => sum + f1[index], 0) / supportedClasses.length : null,
        brier: observations ? brierTotal / observations : null,
        logLoss: observations ? logLossTotal / observations : null,
        confusionMatrix
    };
}

function stationaryBlockBootstrapCI(foldDateScores, { resamples = 1000, blockLength = 20, seed = 20261004, confidence = 0.95 } = {}) {
    if (!Array.isArray(foldDateScores) || !Number.isInteger(resamples) || resamples < 1000
        || !Number.isInteger(blockLength) || blockLength < 1 || !Number.isFinite(confidence) || confidence <= 0 || confidence >= 1) {
        throw new RangeError('Invalid date-block bootstrap settings');
    }
    const folds = foldDateScores.map((scores) => scores.map(Number).filter(Number.isFinite)).filter((scores) => scores.length);
    const observed = folds.flat();
    if (!observed.length) return { mean: null, lower: null, upper: null, resamples, blockLength, confidence, dateClusters: 0 };
    let randomState = seed >>> 0;
    const random = () => { randomState = (1664525 * randomState + 1013904223) >>> 0; return randomState / 4294967296; };
    const means = new Array(resamples);
    for (let sample = 0; sample < resamples; sample++) {
        let total = 0, count = 0;
        for (const scores of folds) {
            for (let written = 0; written < scores.length;) {
                const start = Math.floor(random() * scores.length);
                const length = Math.min(blockLength, scores.length - written);
                for (let offset = 0; offset < length; offset++) {
                    total += scores[(start + offset) % scores.length];
                    count++;
                }
                written += length;
            }
        }
        means[sample] = total / count;
    }
    means.sort((a, b) => a - b);
    const quantile = (fraction) => {
        const position = (means.length - 1) * fraction, low = Math.floor(position), high = Math.ceil(position);
        return means[low] + (means[high] - means[low]) * (position - low);
    };
    const alpha = (1 - confidence) / 2;
    return { mean: observed.reduce((sum, value) => sum + value, 0) / observed.length, lower: quantile(alpha), upper: quantile(1 - alpha), resamples, blockLength, confidence, dateClusters: observed.length };
}

module.exports = { CLASS_COUNT, buildThreeStateTarget, combineMulticlassMetrics, correctClassWeightedProbabilities, fitSoftmax, multiclassMetrics, predictSoftmax, softmax, stationaryBlockBootstrapCI };
