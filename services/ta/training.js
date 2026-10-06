'use strict';

const DEFAULT_CONDITIONS = ['trend', 'relativeStrength', 'momentum', 'volume', 'structure'];

function firstIndexOnOrAfter(dates, target) {
    let low = 0, high = dates.length;
    while (low < high) { const middle = (low + high) >> 1; if (dates[middle] < target) low = middle + 1; else high = middle; }
    return low;
}

function buildExpandingFolds(sessionDates, { validationWindows, finalStart, purgeSessions = 20 } = {}) {
    const dates = [...new Set(sessionDates)].sort();
    if (!dates.length) throw new RangeError('sessionDates is empty');
    if (!Array.isArray(validationWindows) || !validationWindows.length) throw new TypeError('validationWindows are required');
    const folds = validationWindows.map((window, index) => {
        const [firstYear, lastYear] = window, startDate = `${firstYear}-01-01`, nextYear = `${lastYear + 1}-01-01`;
        const validationStart = firstIndexOnOrAfter(dates, startDate), validationEndExclusive = firstIndexOnOrAfter(dates, nextYear);
        const trainEnd = validationStart - purgeSessions - 1;
        if (validationStart >= validationEndExclusive || trainEnd < 0) throw new RangeError(`Invalid expanding fold ${firstYear}-${lastYear}`);
        return { id: `fold_${index + 1}`, trainStart: 0, trainEnd, trainStartDate: dates[0], trainEndDate: dates[trainEnd], purgeSessions, validationStart, validationEnd: validationEndExclusive - 1, validationStartDate: dates[validationStart], validationEndDate: dates[validationEndExclusive - 1] };
    });
    const finalIndex = firstIndexOnOrAfter(dates, finalStart);
    return { folds, final: { startDate: dates[finalIndex] || finalStart, startIndex: finalIndex, endDate: dates.at(-1), endIndex: dates.length - 1 }, sessionDates: dates };
}

function purgeTrainingRows(rows, { validationStartDate, sessionDates, purgeSessions = 20, dateField = 'date', labelEndField = 'labelEndDate' } = {}) {
    const dates = [...new Set(sessionDates)].sort(), indexByDate = new Map(dates.map((date, index) => [date, index]));
    const startIndex = indexByDate.get(validationStartDate);
    if (startIndex == null) throw new RangeError(`validation date is absent from sessionDates: ${validationStartDate}`);
    const cutoff = startIndex - purgeSessions;
    return rows.filter((row) => {
        const dateIndex = indexByDate.get(row[dateField]), endIndex = indexByDate.get(row[labelEndField]);
        return dateIndex != null && endIndex != null && dateIndex < cutoff && endIndex < startIndex;
    });
}

function scoreConditions(conditions, weights = { trend: 20, relativeStrength: 20, momentum: 20, volume: 20, structure: 20 }) {
    let score = 0, availableWeight = 0;
    for (const [name, weightValue] of Object.entries(weights)) {
        const value = conditions[name];
        const weight = Number(weightValue);
        if (!Number.isFinite(weight) || weight < 0) throw new RangeError(`Invalid score weight: ${name}`);
        if (value == null || value === 255 || !Number.isFinite(Number(value))) continue;
        availableWeight += weight;
        score += Number(Boolean(value)) * weight;
    }
    return availableWeight ? score * 100 / availableWeight : null;
}

function sigmoid(value) {
    if (value < -35) return 0;
    if (value > 35) return 1;
    return 1 / (1 + Math.exp(-value));
}

function fitLogisticWeights(rows, { featureNames = DEFAULT_CONDITIONS, l2 = 1, iterations = 80, learningRate = 0.15 } = {}) {
    const usable = rows.filter((row) => Number.isFinite(Number(row.target)) && featureNames.every((name) => Number.isFinite(Number(row.conditions[name]))));
    if (usable.length < 20) throw new RangeError(`At least 20 complete training rows are required; received ${usable.length}`);
    let intercept = 0, weights = Object.fromEntries(featureNames.map((name) => [name, 0]));
    for (let step = 0; step < iterations; step++) {
        let gradient0 = 0;
        const gradient = Object.fromEntries(featureNames.map((name) => [name, 0]));
        for (const row of usable) {
            const prediction = sigmoid(intercept + featureNames.reduce((sum, name) => sum + weights[name] * Number(row.conditions[name]), 0));
            const error = prediction - Number(row.target);
            gradient0 += error;
            for (const name of featureNames) gradient[name] += error * Number(row.conditions[name]);
        }
        const rate = learningRate / Math.sqrt(1 + step / 10), scale = 1 / usable.length;
        intercept -= rate * gradient0 * scale;
        for (const name of featureNames) weights[name] -= rate * (gradient[name] * scale + l2 * weights[name] / usable.length);
    }
    return { intercept, weights, observations: usable.length, l2, iterations };
}

function predictLogistic(conditions, model, featureNames = Object.keys(model.weights)) {
    const linear = Number(model.intercept) + featureNames.reduce((sum, name) => sum + Number(model.weights[name] || 0) * Number(conditions[name] || 0), 0);
    return sigmoid(linear);
}

function assignDeciles(rows, scoreField = 'score') {
    const groups = new Map();
    for (const row of rows) {
        const key = `${row.date}|${row.market || 'ALL'}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(row);
    }
    const output = [];
    for (const group of groups.values()) {
        const sorted = group.filter((row) => Number.isFinite(Number(row[scoreField]))).sort((a, b) => Number(a[scoreField]) - Number(b[scoreField]) || String(a.symbol).localeCompare(String(b.symbol)));
        sorted.forEach((row, rank) => output.push({ ...row, bucket: Math.min(10, Math.floor(rank / Math.max(sorted.length, 1) * 10) + 1) }));
        for (const row of group) if (!Number.isFinite(Number(row[scoreField]))) output.push({ ...row, bucket: null });
    }
    return output;
}

function benjaminiHochberg(trials, alpha = 0.05) {
    const sorted = trials.map((trial, index) => ({ ...trial, p: Math.max(0, Math.min(1, Number(trial.p))), originalIndex: index })).sort((a, b) => a.p - b.p);
    let running = 1;
    for (let i = sorted.length - 1; i >= 0; i--) {
        running = Math.min(running, sorted[i].p * sorted.length / (i + 1));
        sorted[i].q = Math.min(1, running);
        sorted[i].supported = sorted[i].q <= alpha;
    }
    return sorted.sort((a, b) => a.originalIndex - b.originalIndex).map(({ originalIndex, ...trial }) => trial);
}

function makeRandom(seed) {
    let state = seed >>> 0;
    return () => { state = (1664525 * state + 1013904223) >>> 0; return state / 4294967296; };
}

function quantile(sorted, fraction) {
    const position = (sorted.length - 1) * fraction, low = Math.floor(position), high = Math.ceil(position);
    return sorted[low] + (sorted[high] - sorted[low]) * (position - low);
}

function stationaryBootstrapCI(values, { resamples = 1000, blockLength = 20, seed = 20261001, confidence = 0.95 } = {}) {
    const clean = values.map(Number).filter(Number.isFinite);
    if (!clean.length) return { mean: null, lower: null, upper: null, resamples, blockLength, confidence };
    if (!Number.isInteger(resamples) || resamples < 1000) throw new RangeError('At least 1,000 bootstrap resamples are required');
    const random = makeRandom(seed), n = clean.length, means = new Array(resamples);
    for (let sample = 0; sample < resamples; sample++) {
        let index = Math.floor(random() * n), total = 0;
        for (let i = 0; i < n; i++) {
            total += clean[index];
            if (random() < 1 / blockLength) index = Math.floor(random() * n);
            else index = (index + 1) % n;
        }
        means[sample] = total / n;
    }
    means.sort((a, b) => a - b);
    const alpha = (1 - confidence) / 2;
    return { mean: clean.reduce((sum, value) => sum + value, 0) / n, lower: quantile(means, alpha), upper: quantile(means, 1 - alpha), resamples, blockLength, confidence };
}

function selectPrimaryCandidate(candidates, { alpha = 0.05, minimumMonotonicFolds = 3 } = {}) {
    const supported = candidates.filter((candidate) => Number(candidate.adjustedP) <= alpha && Number(candidate.monotonicFolds) >= minimumMonotonicFolds)
        .sort((a, b) => Number(b.validationExpectancy) - Number(a.validationExpectancy));
    return supported[0] || { id: 'descriptive_only', verdict: 'not_supported' };
}

function verifyFreezeRecord(freeze, current) {
    const fields = ['codeHash', 'configHash', 'dataHash'];
    const mismatches = fields.filter((field) => freeze[field] !== current[field]);
    return { ok: mismatches.length === 0, mismatches };
}

function hacMeanTest(values, { maxLag = 20 } = {}) {
    const clean = values.map(Number).filter(Number.isFinite), n = clean.length;
    if (n < 3) return { mean: null, standardError: null, z: null, p: 1, observations: n };
    const mean = clean.reduce((sum, value) => sum + value, 0) / n, centered = clean.map((value) => value - mean);
    let longRunVariance = centered.reduce((sum, value) => sum + value * value, 0) / n;
    for (let lag = 1; lag <= Math.min(maxLag, n - 1); lag++) {
        let covariance = 0;
        for (let i = lag; i < n; i++) covariance += centered[i] * centered[i - lag];
        covariance /= n;
        const weight = 1 - lag / (maxLag + 1);
        longRunVariance += 2 * weight * covariance;
    }
    const standardError = Math.sqrt(Math.max(longRunVariance, 0) / n), z = standardError ? mean / standardError : 0;
    const p = Math.min(1, 2 * (1 - normalCdf(Math.abs(z))));
    return { mean, standardError, z, p, observations: n, maxLag };
}

function normalCdf(value) {
    const x = Math.abs(value), t = 1 / (1 + 0.2316419 * x), d = 0.3989423 * Math.exp(-x * x / 2);
    const probability = 1 - d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
    return value >= 0 ? probability : 1 - probability;
}

module.exports = { DEFAULT_CONDITIONS, assignDeciles, benjaminiHochberg, buildExpandingFolds, fitLogisticWeights, hacMeanTest, predictLogistic, purgeTrainingRows, scoreConditions, selectPrimaryCandidate, stationaryBootstrapCI, verifyFreezeRecord };
