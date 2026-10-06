'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { checksumRaw, fileNameForSymbol } = require('./lib');
const { FEATURE_MANIFEST, buildFeatureSeries, featureRowAt, featureNames, pruneCorrelatedFeatures, rankNormalizeCrossSection } = require('../../services/ta/features');
const { LABELS, buildTrainingLabels } = require('../../services/ta/trainingLabels');
const {
    assignDeciles, benjaminiHochberg, buildExpandingFolds, fitLogisticWeights, hacMeanTest,
    predictLogistic, purgeTrainingRows, scoreConditions, selectPrimaryCandidate, stationaryBootstrapCI, verifyFreezeRecord
} = require('../../services/ta/training');
const { buyAndHoldBenchmark, simulateLongPortfolio } = require('../../services/ta/portfolio');

const ROOT = path.resolve(__dirname, '../..'), DATA = path.join(ROOT, 'data/ta');
const OUTPUT = path.join(DATA, 'training-results.json'), FREEZE_FILE = path.join(DATA, 'training-freeze.json'), FEATURE_MANIFEST_FILE = path.join(DATA, 'feature-manifest.json');
const CONFIG = Object.freeze({
    schemaVersion: 1,
    validationWindows: [[2012, 2013], [2014, 2015], [2016, 2017], [2018, 2019], [2020, 2021], [2022, 2023]],
    finalStart: '2024-01-01', purgeSessions: 20, minBars: 252, fitStride: 53, maxFitRows: 12000,
    conditions: ['trend', 'relativeStrength', 'momentum', 'volume', 'structure'],
    equalWeights: { trend: 20, relativeStrength: 20, momentum: 20, volume: 20, structure: 20 },
    methods: ['equal', 'logistic'], costs: { base: { multiplier: 1 }, double: { multiplier: 2 } },
    labels: LABELS.map((label) => label.id), alpha: 0.05, bootstrapResamples: 1000, bootstrapBlockLength: 20,
    portfolio: { initialCapital: 100000, maxPositions: 20, riskFraction: 0.01, grossLimit: 1, cooldownSessions: 10, holdingPeriod: 20, stopAtr: 1, targetAtr: 2, topFraction: 0.1 }
});

function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
function sha256(value) { return crypto.createHash('sha256').update(value).digest('hex'); }
function pct(value) { return Number.isFinite(value) ? value * 100 : null; }
function finite(value) { return value != null && Number.isFinite(Number(value)) ? Number(value) : null; }

function cleanRows(rawBars) {
    const out = [], seen = new Set();
    for (const bar of rawBars || []) {
        const priceOk = bar && ['open', 'high', 'low', 'close'].every((key) => Number.isFinite(Number(bar[key])) && Number(bar[key]) > 0);
        const rangeOk = priceOk && Number(bar.high) >= Number(bar.low) && Number(bar.open) >= Number(bar.low) && Number(bar.open) <= Number(bar.high) && Number(bar.close) >= Number(bar.low) && Number(bar.close) <= Number(bar.high);
        if (!rangeOk || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(String(bar.date)) || seen.has(bar.date) || out.length && bar.date <= out.at(-1).date) continue;
        seen.add(bar.date);
        out.push({ date: bar.date, open: Number(bar.open), high: Number(bar.high), low: Number(bar.low), close: Number(bar.close), adjClose: bar.adjClose == null ? null : Number(bar.adjClose), volume: bar.volume == null ? null : Number(bar.volume) });
    }
    return out;
}

function loadResearchData() {
    const manifest = readJson(path.join(DATA, 'manifest.json'));
    const excluded = [], sources = [], rawBySymbol = new Map();
    for (const item of manifest.symbols) {
        if (item.status !== 'verified' || ['^SET', '^SET50', 'QUBT', 'BTC-USD'].includes(item.symbol)) {
            excluded.push({ symbol: item.symbol, reason: item.symbol === 'QUBT' ? 'unresolved_split_adjustment_jumps' : item.symbol === 'BTC-USD' ? 'crypto_excluded_from_equity_study' : item.error || item.status });
            continue;
        }
        if (item.symbol === 'SPY') continue;
        const file = path.join(DATA, 'raw', fileNameForSymbol(item.symbol));
        if (!fs.existsSync(file)) { excluded.push({ symbol: item.symbol, reason: 'raw_file_missing' }); continue; }
        const raw = readJson(file), actualChecksum = checksumRaw(raw);
        if (actualChecksum !== item.checksum) throw new Error(`Raw data checksum mismatch for ${item.symbol}`);
        const bars = cleanRows(raw.bars || []);
        if (bars.length < CONFIG.minBars) { excluded.push({ symbol: item.symbol, reason: 'fewer_than_252_valid_bars', validBars: bars.length }); continue; }
        rawBySymbol.set(item.symbol, { item, bars });
        sources.push({ symbol: item.symbol, checksum: actualChecksum });
    }
    const spyManifest = manifest.symbols.find((row) => row.symbol === 'SPY' && row.status === 'verified');
    if (!spyManifest) throw new Error('Verified SPY history is required as the US benchmark');
    const spyRaw = readJson(path.join(DATA, 'raw', fileNameForSymbol('SPY')));
    const spyChecksum = checksumRaw(spyRaw);
    if (spyChecksum !== spyManifest.checksum) throw new Error('SPY data checksum mismatch');
    const spyBars = cleanRows(spyRaw.bars || []);
    sources.push({ symbol: 'SPY', checksum: spyChecksum, role: 'benchmark' });
    const dataHash = sha256(JSON.stringify(sources.sort((a, b) => a.symbol.localeCompare(b.symbol))));
    return { manifest, spyBars, rawBySymbol, excludedSymbols: excluded, sourceChecksums: sources, dataHash };
}

function buildUniverse(data) {
    const items = [...data.rawBySymbol.values()], rows = [], featureSeries = new Map(), labels = { base: new Map(), double: new Map() };
    for (let s = 0; s < items.length; s++) {
        const { item, bars } = items[s], market = item.market || (item.symbol.endsWith('.BK') ? 'SET' : 'US');
        const benchmark = market === 'US' ? data.spyBars : null;
        const series = buildFeatureSeries({ symbol: item.symbol, market, bars, benchmarkBars: benchmark, spyBars: data.spyBars });
        const baseCost = market === 'SET' ? 0.0025 : 0.001;
        const baseLabels = buildTrainingLabels(bars, { costPerSide: baseCost, endDateExclusive: CONFIG.finalStart });
        const doubleLabels = buildTrainingLabels(bars, { costPerSide: baseCost * 2, endDateExclusive: CONFIG.finalStart });
        rows.push({ symbol: item.symbol, market, bars, series, trainingReturn: trainingReturn(bars, CONFIG.finalStart) });
        featureSeries.set(item.symbol, series);
        labels.base.set(item.symbol, baseLabels); labels.double.set(item.symbol, doubleLabels);
        if ((s + 1) % 25 === 0) process.stderr.write(`Built features and development labels for ${s + 1}/${items.length} symbols\n`);
    }
    for (const market of ['US', 'SET']) {
        const peers = rows.filter((row) => row.market === market && Number.isFinite(row.trainingReturn)).sort((a, b) => a.trainingReturn - b.trainingReturn || a.symbol.localeCompare(b.symbol));
        peers.forEach((row, index) => { row.trainingReturnQuintile = `q${Math.min(5, Math.floor(index / peers.length * 5) + 1)}`; });
    }
    const sessionSet = new Set();
    for (const row of rows) for (const date of row.series.dates) sessionSet.add(date);
    const sessions = [...sessionSet].sort(), sessionIndex = new Map(sessions.map((date, index) => [date, index]));
    const folds = buildExpandingFolds(sessions, { validationWindows: CONFIG.validationWindows, finalStart: CONFIG.finalStart, purgeSessions: CONFIG.purgeSessions });
    return { ...data, rows, featureSeries, labels, sessionDates: sessions, sessionIndex, foldPlan: folds };
}

function trainingReturn(bars, endDateExclusive) {
    const end = bars.findLast((bar) => bar.date < endDateExclusive), start = bars.find((bar) => bar.date >= '2010-01-01') || bars[0];
    if (!start || !end || !(Number(start.adjClose ?? start.close) > 0)) return null;
    return Number(end.adjClose ?? end.close) / Number(start.adjClose ?? start.close) - 1;
}

function getConditions(series, index) {
    return Object.fromEntries(Object.entries(series.conditions).map(([name, values]) => [name, values[index] === 255 ? null : Boolean(values[index])]));
}

function scoreFor(method, conditions, model = null) {
    if (method === 'equal') return scoreConditions(conditions, CONFIG.equalWeights);
    if (!model || CONFIG.conditions.some((name) => conditions[name] == null)) return null;
    return predictLogistic(conditions, model, CONFIG.conditions) * 100;
}

function labelRecord(series, label, index) {
    if (!label || label.valid[index] !== 1) return null;
    const origin = Number(series.adjustedBars[index].close), atr = Number(series.atr[index]);
    if (!(origin > 0) || !(atr > 0)) return null;
    return { labelEndDate: label.endDate[index], target: Number(label.target[index]), outcome: Number(label.outcome[index]), forwardReturn: Number(label.forwardReturn[index]), netReturn: Number(label.netReturn[index]), rMultiple: Number(label.netReturn[index]) * origin / atr, exitReason: label.exitReason[index] };
}

function eachDay(dataset, startIndex, endIndex, callback) {
    const dates = dataset.sessionDates, pointers = dataset.rows.map(({ series }) => lowerBound(series.dates, dates[startIndex]));
    for (let dayIndex = startIndex; dayIndex <= endIndex; dayIndex++) {
        const date = dates[dayIndex], members = [];
        for (let s = 0; s < dataset.rows.length; s++) {
            const series = dataset.rows[s].series;
            while (pointers[s] < series.dates.length && series.dates[pointers[s]] < date) pointers[s]++;
            if (series.dates[pointers[s]] === date) members.push({ symbolIndex: s, barIndex: pointers[s] });
        }
        callback(date, dayIndex, members);
    }
}

function lowerBound(values, target) {
    let low = 0, high = values.length;
    while (low < high) { const mid = (low + high) >> 1; if (values[mid] < target) low = mid + 1; else high = mid; }
    return low;
}

function featureNamesForTransform() {
    return FEATURE_MANIFEST.filter((row) => row.type === 'continuous').map((row) => row.name);
}

function analyzeFeatureRedundancy(dataset) {
    const firstFold = dataset.foldPlan.folds[0], sampled = [], continuous = featureNamesForTransform();
    eachDay(dataset, 0, firstFold.trainEnd, (date, index, members) => {
        const groups = new Map();
        for (const member of members) {
            const row = dataset.rows[member.symbolIndex], raw = featureRowAt(row.series, member.barIndex);
            if (!groups.has(raw.market)) groups.set(raw.market, []);
            groups.get(raw.market).push(raw);
        }
        for (const group of groups.values()) {
            const normalized = rankNormalizeCrossSection(group, continuous);
            for (const row of normalized) if (index % 5 === 0 && sampled.length < 12000) sampled.push(row.features);
        }
    });
    return pruneCorrelatedFeatures(sampled, continuous, { threshold: 0.9 });
}

function collectTrainingRows(dataset, labelName, costKey, fold, maxRows = CONFIG.maxFitRows) {
    const sample = [], validationStartDate = fold.validationStartDate, before = fold.trainEnd, step = CONFIG.fitStride;
    let eligible = 0;
    for (let s = 0; s < dataset.rows.length; s++) {
        const row = dataset.rows[s], series = row.series, label = dataset.labels[costKey].get(row.symbol)[labelName];
        for (let i = 0; i < series.dates.length; i++) {
            const dateIndex = dataset.sessionIndex.get(series.dates[i]);
            if (dateIndex > before) break;
            if (label.valid[i] !== 1) continue;
            const conditions = getConditions(series, i);
            if (CONFIG.conditions.some((name) => conditions[name] == null)) continue;
            eligible++;
            if ((i + s * 17) % step !== 0) continue;
            sample.push({ date: series.dates[i], labelEndDate: label.endDate[i], conditions, target: Number(label.target[i]) });
        }
    }
    const purged = purgeTrainingRows(sample, { validationStartDate, sessionDates: dataset.sessionDates, purgeSessions: CONFIG.purgeSessions });
    const thinned = purged.length > maxRows ? purged.filter((_, index) => index % Math.ceil(purged.length / maxRows) === 0).slice(0, maxRows) : purged;
    return { rows: thinned, eligibleRows: eligible, purgedSampleRows: purged.length, stride: step };
}

function makeVariants() {
    const out = [];
    for (const method of CONFIG.methods) for (const label of CONFIG.labels) for (const cost of Object.keys(CONFIG.costs)) out.push({ id: `${method}|${label}|${cost}`, method, label, cost });
    return out;
}

function createAccumulator() {
    return { count: 0, wins: 0, sumReturn: 0, sumR: 0, grossProfit: 0, grossLoss: 0, daily: new Map() };
}

function addObservation(accumulator, date, bucket, observation) {
    const target = accumulator.buckets[bucket - 1];
    target.count++; target.wins += observation.target === 1 ? 1 : 0;
    target.sumReturn += observation.netReturn; target.sumR += observation.rMultiple;
    if (observation.netReturn > 0) target.grossProfit += observation.netReturn;
    if (observation.netReturn < 0) target.grossLoss += Math.abs(observation.netReturn);
    if (!target.daily.has(date)) target.daily.set(date, { sum: 0, count: 0 });
    const day = target.daily.get(date); day.sum += observation.netReturn; day.count++;
    accumulator.classBalance.valid++;
    accumulator.classBalance.positive += observation.target === 1 ? 1 : 0;
    accumulator.classBalance.negative += observation.target === 0 ? 1 : 0;
}

function freshAccumulator() {
    return { buckets: Array.from({ length: 10 }, createAccumulator), classBalance: { valid: 0, positive: 0, negative: 0 }, spreadByDate: new Map() };
}

function finalizeBucket(bucket, { bootstrap = false, seed = 20261001 } = {}) {
    const daily = [...bucket.daily.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, row]) => row.sum / row.count);
    let equity = 1, peak = 1, drawdown = 0;
    for (const dailyReturn of daily) { equity *= Math.max(0, 1 + dailyReturn); peak = Math.max(peak, equity); drawdown = Math.max(drawdown, peak ? (peak - equity) / peak : 0); }
    const result = { trades: bucket.count, hitRate: bucket.count ? bucket.wins / bucket.count : null, meanR: bucket.count ? bucket.sumR / bucket.count : null, expectancyAfterCosts: bucket.count ? bucket.sumReturn / bucket.count : null, profitFactor: bucket.grossLoss ? bucket.grossProfit / bucket.grossLoss : bucket.grossProfit ? null : null, maxDrawdown: drawdown, activeDays: daily.length };
    if (bootstrap) result.ci95 = stationaryBootstrapCI(daily, { resamples: CONFIG.bootstrapResamples, blockLength: CONFIG.bootstrapBlockLength, seed });
    return result;
}

function monotonicBuckets(buckets) {
    const means = buckets.map((bucket) => bucket.expectancyAfterCosts);
    const valid = means.filter(Number.isFinite);
    return { means, monotonic: valid.length >= 2 && valid.every((value, index) => index === 0 || value >= valid[index - 1]), nonMonotonic: valid.length >= 2 && !valid.every((value, index) => index === 0 || value >= valid[index - 1]) };
}

function evaluateVariant(dataset, labelsByCost, variant, model, startIndex, endIndex, { trackClassBalance = false } = {}) {
    const accumulator = freshAccumulator();
    const labelBySymbol = labelsByCost[variant.cost], scoreRowsByDate = new Map();
    eachDay(dataset, startIndex, endIndex, (date, dayIndex, members) => {
        const scored = [];
        for (const member of members) {
            const row = dataset.rows[member.symbolIndex], conditions = getConditions(row.series, member.barIndex), score = scoreFor(variant.method, conditions, model);
            if (!Number.isFinite(score)) continue;
            scored.push({ symbol: row.symbol, market: row.market, date, score, symbolIndex: member.symbolIndex, barIndex: member.barIndex, conditions });
        }
        const deciles = assignDeciles(scored);
        for (const entry of deciles) {
            if (entry.bucket == null) continue;
            const row = dataset.rows[entry.symbolIndex], labelSeries = labelBySymbol.get(row.symbol)[variant.label], observation = labelRecord(row.series, labelSeries, entry.barIndex);
            if (!observation) continue;
            addObservation(accumulator, date, entry.bucket, observation);
            if (trackClassBalance) continue;
        }
        const currentByMarket = new Map();
        for (const entry of deciles) {
            const row = dataset.rows[entry.symbolIndex], labelSeries = labelBySymbol.get(row.symbol)[variant.label], observation = labelRecord(row.series, labelSeries, entry.barIndex);
            if (!observation || entry.bucket == null) continue;
            if (!currentByMarket.has(row.market)) currentByMarket.set(row.market, Array.from({ length: 10 }, () => ({ sum: 0, count: 0 })));
            const current = currentByMarket.get(row.market);
            current[entry.bucket - 1].sum += observation.netReturn; current[entry.bucket - 1].count++;
        }
        const dailySpreads = [];
        for (const current of currentByMarket.values()) if (current[0].count && current[9].count) dailySpreads.push(current[9].sum / current[9].count - current[0].sum / current[0].count);
        if (dailySpreads.length) accumulator.spreadByDate.set(date, mean(dailySpreads));
            if (trackClassBalance) scoreRowsByDate.set(date, currentByMarket);
    });
    const buckets = accumulator.buckets.map((bucket, index) => finalizeBucket(bucket));
    const mono = monotonicBuckets(buckets), spread = [...accumulator.spreadByDate.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, value]) => value), inference = hacMeanTest(spread, { maxLag: 20 });
    return { buckets, rawBuckets: accumulator.buckets, monotonic: mono.monotonic, nonMonotonic: mono.nonMonotonic, spreadExpectancy: spread.length ? mean(spread) : null, inference, spreadByDate: accumulator.spreadByDate, classBalance: accumulator.classBalance, sampledDailyRows: scoreRowsByDate.size };
}

function mean(values) { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null; }

function fitVariantForFold(dataset, variant, fold) {
    if (variant.method !== 'logistic') return { model: null, training: null };
    const sample = collectTrainingRows(dataset, variant.label, variant.cost, fold);
    const model = fitLogisticWeights(sample.rows, { featureNames: CONFIG.conditions, l2: 1, iterations: 80, learningRate: 0.2 });
    return { model, training: { eligibleRows: sample.eligibleRows, purgedSampleRows: sample.purgedSampleRows, fitRows: model.observations, deterministicStride: sample.stride, coefficientsRounded: roundedWeights(model) } };
}

function roundedWeights(model) {
    if (!model) return null;
    return { intercept: Number(model.intercept.toFixed(3)), weights: Object.fromEntries(Object.entries(model.weights).map(([name, value]) => [name, Number(value.toFixed(3))])) };
}

function trainingClassBalance(dataset) {
    const output = {};
    for (const labelName of CONFIG.labels) {
        output[labelName] = {};
        for (const costKey of Object.keys(CONFIG.costs)) {
            let positive = 0, negative = 0, count = 0;
            for (const row of dataset.rows) {
                const label = dataset.labels[costKey].get(row.symbol)[labelName];
                for (let i = 0; i < row.series.dates.length; i++) {
                    const session = dataset.sessionIndex.get(row.series.dates[i]);
                    const inValidation = dataset.foldPlan.folds.some((fold) => session >= fold.validationStart && session <= fold.validationEnd);
                    if (!inValidation || session >= dataset.foldPlan.final.startIndex - CONFIG.purgeSessions || label.valid[i] !== 1) continue;
                    positive += Number(label.target[i] === 1); negative += Number(label.target[i] === 0); count++;
                }
            }
            output[labelName][costKey] = { observations: count, positive, negative, positiveRate: count ? positive / count : null };
        }
    }
    return output;
}

function buildDevResults(dataset) {
    const variants = makeVariants(), trialRows = new Map(variants.map((variant) => [variant.id, { variant, folds: [], aggregate: freshAccumulator(), models: [], monotonicFolds: 0 }]));
    for (const fold of dataset.foldPlan.folds) {
        process.stderr.write(`Validating ${fold.id} ${fold.validationStartDate} to ${fold.validationEndDate}\n`);
        for (const variant of variants) {
            const fit = fitVariantForFold(dataset, variant, fold);
            const evaluatedEnd = Math.min(fold.validationEnd, dataset.foldPlan.final.startIndex - CONFIG.purgeSessions - 1);
            const evaluation = evaluateVariant(dataset, dataset.labels, variant, fit.model, fold.validationStart, evaluatedEnd);
            const trial = trialRows.get(variant.id);
            trial.folds.push({ fold: fold.id, trainStart: fold.trainStartDate, trainEnd: fold.trainEndDate, validationStart: fold.validationStartDate, validationWindowEnd: fold.validationEndDate, evaluatedThrough: dataset.sessionDates[evaluatedEnd], training: fit.training, buckets: evaluation.buckets, spreadExpectancy: evaluation.spreadExpectancy, hac: evaluation.inference, monotonic: evaluation.monotonic, classBalance: evaluation.classBalance });
            trial.monotonicFolds += Number(evaluation.monotonic);
            mergeAccumulator(trial.aggregate, evaluation);
            if (fit.model) trial.models.push({ fold: fold.id, coefficients: roundedWeights(fit.model), training: fit.training });
        }
    }
    const trials = variants.map((variant) => {
        const state = trialRows.get(variant.id), buckets = state.aggregate.buckets.map((bucket) => finalizeBucket(bucket));
        const dailySpread = [...state.aggregate.spreadByDate.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, value]) => value);
        const inference = hacMeanTest(dailySpread, { maxLag: 20 }), monotonic = monotonicBuckets(buckets);
        return { id: variant.id, ...variant, folds: state.folds, buckets, monotonic: monotonic.monotonic, nonMonotonic: monotonic.nonMonotonic, monotonicFolds: state.monotonicFolds, spreadExpectancy: dailySpread.length ? mean(dailySpread) : null, hac: inference, models: state.models, classBalance: state.aggregate.classBalance };
    });
    const corrected = benjaminiHochberg(trials.map((trial) => ({ id: trial.id, p: trial.hac.p, spreadExpectancy: trial.spreadExpectancy })));
    const qById = new Map(corrected.map((row) => [row.id, row]));
    for (const trial of trials) Object.assign(trial, { rawP: trial.hac.p, adjustedQ: qById.get(trial.id).q, supportedAfterBH: qById.get(trial.id).supported });
    const best = [...trials].sort((a, b) => a.rawP - b.rawP)[0];
    best.bootstrap95 = stationaryBootstrapCI([...trialRows.get(best.id).aggregate.spreadByDate.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, value]) => value), { resamples: CONFIG.bootstrapResamples, blockLength: CONFIG.bootstrapBlockLength, seed: 20261001 });
    const selected = selectPrimaryCandidate(trials.map((trial) => ({ id: trial.id, adjustedP: trial.adjustedQ, monotonicFolds: trial.monotonicFolds, validationExpectancy: trial.spreadExpectancy })), { alpha: CONFIG.alpha, minimumMonotonicFolds: 3 });
    const descriptiveVariant = variants.find((row) => row.method === 'equal' && row.label === 'forward_20' && row.cost === 'base');
    const primary = selected.id === 'descriptive_only' ? { id: descriptiveVariant.id, supported: false, verdict: 'not_supported', reason: 'No variant passed BH-adjusted alpha and the predeclared monotonic-fold rule.' } : { id: selected.id, supported: true, verdict: 'supported', reason: 'Passed BH-adjusted alpha and monotonic improvement in at least half the development folds.' };
    return { variants: trials, trialCount: variants.length, multipleTesting: { method: 'Benjamini-Hochberg across the 20 predeclared score/model/label/cost variants', alpha: CONFIG.alpha, hypothesis: 'daily decile-10 minus decile-1 net-return spread; HAC standard error with 20-session lag', corrected: corrected.map((row) => ({ id: row.id, rawP: row.p, q: row.q, supported: row.supported })), bestDevelopment: { id: best.id, rawP: best.rawP, adjustedQ: best.adjustedQ, spreadExpectancy: best.spreadExpectancy, bootstrap95: best.bootstrap95, resamples: CONFIG.bootstrapResamples, blockLength: CONFIG.bootstrapBlockLength } }, selection: { selectedVariant: primary.id, supported: primary.supported, verdict: primary.verdict, reason: primary.reason, finalEvaluationVariant: primary.id }, classBalance: trainingClassBalance(dataset) };
}

function mergeAccumulator(target, evaluation) {
    for (let i = 0; i < 10; i++) {
        const source = evaluation.rawBuckets[i], bucket = target.buckets[i];
        bucket.count += source.count; bucket.wins += source.wins; bucket.sumReturn += source.sumReturn; bucket.sumR += source.sumR;
        bucket.grossProfit += source.grossProfit; bucket.grossLoss += source.grossLoss;
        for (const [date, day] of source.daily) {
            if (!bucket.daily.has(date)) bucket.daily.set(date, { sum: 0, count: 0 });
            const targetDay = bucket.daily.get(date); targetDay.sum += day.sum; targetDay.count += day.count;
        }
    }
    // Rebuild date-level spread with one observation per chronological validation date.
    if (evaluation.spreadByDate) for (const [date, value] of evaluation.spreadByDate) target.spreadByDate.set(date, value);
    target.classBalance.valid += evaluation.classBalance.valid;
    target.classBalance.positive += evaluation.classBalance.positive;
    target.classBalance.negative += evaluation.classBalance.negative;
}

function finalTrainingModel(dataset, variant) {
    if (variant.method !== 'logistic') return null;
    const finalIndex = dataset.foldPlan.final.startIndex, fold = { validationStartDate: dataset.sessionDates[finalIndex], trainEnd: finalIndex - CONFIG.purgeSessions - 1 };
    const sample = collectTrainingRows(dataset, variant.label, variant.cost, fold, 20000);
    return fitLogisticWeights(sample.rows, { featureNames: CONFIG.conditions, l2: 1, iterations: 100, learningRate: 0.2 });
}

function makeFreezeRecord(dataset, variant, model, featureAnalysis, scoreSupported) {
    const codeFiles = ['services/ta/features.js', 'services/ta/trainingLabels.js', 'services/ta/training.js', 'services/ta/portfolio.js', 'scripts/ta-data/train.js', 'scripts/ta-data/render-training-report.js'];
    const codeHash = sha256(codeFiles.map((file) => `${file}\0${fs.readFileSync(path.join(ROOT, file))}`).join('\n'));
    const holdoutIntegrity = { mode: 'exploratory_repeated_debug_evaluation', singleShot: false, priorSuccessfulDebugRuns: 5, thisRunIndex: 6 };
    const modelConfig = { config: CONFIG, primaryVariant: variant, model, roundedModel: roundedWeights(model), scoreSupported, holdoutIntegrity, retainedFeatures: featureAnalysis.kept, droppedFeatures: featureAnalysis.dropped };
    const configHash = sha256(JSON.stringify(modelConfig));
    const gitHead = (() => { try { return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; } })();
    return { createdBeforeFinalEvaluation: true, gitHead, freezeMethod: gitHead ? 'git_commit_plus_content_hash' : 'content_hash_no_git_HEAD_available', codeHash, configHash, dataHash: dataset.dataHash, freezeId: sha256(JSON.stringify({ codeHash, configHash, dataHash: dataset.dataHash })), finalStartDate: dataset.foldPlan.final.startDate, finalEndDate: dataset.foldPlan.final.endDate, selectedVariant: variant.id, scoreSupported, holdoutIntegrity, model, roundedModel: roundedWeights(model), retainedFeatures: featureAnalysis.kept, droppedFeatures: featureAnalysis.dropped, trialCount: makeVariants().length, command: 'node scripts/ta-data/train.js' };
}

function currentFreezeHashes(dataset, freeze, model, featureAnalysis) {
    const modelConfig = { config: CONFIG, primaryVariant: makeVariants().find((row) => row.id === freeze.selectedVariant), model, roundedModel: roundedWeights(model), scoreSupported: freeze.scoreSupported === true, holdoutIntegrity: freeze.holdoutIntegrity, retainedFeatures: featureAnalysis.kept, droppedFeatures: featureAnalysis.dropped };
    const codeFiles = ['services/ta/features.js', 'services/ta/trainingLabels.js', 'services/ta/training.js', 'services/ta/portfolio.js', 'scripts/ta-data/train.js', 'scripts/ta-data/render-training-report.js'];
    const codeHash = sha256(codeFiles.map((file) => `${file}\0${fs.readFileSync(path.join(ROOT, file))}`).join('\n'));
    return { codeHash, configHash: sha256(JSON.stringify(modelConfig)), dataHash: dataset.dataHash };
}

function writeFeatureManifest(featureAnalysis) {
    const numericDropped = new Map(featureAnalysis.dropped.map((row) => [row.name, row]));
    const manifest = { schemaVersion: 1, transform: { continuous: 'per-date, within-market 1st/99th percentile winsorization then rank normalization to [-1,1]', binaryAndOrdinal: 'kept untransformed', fittedOnlyOn: 'first development fold training window; no final-test rows' }, retainedFeatures: featureAnalysis.kept, droppedFeatures: featureAnalysis.dropped, features: FEATURE_MANIFEST.map((feature) => ({ ...feature, transform: numericDropped.has(feature.name) ? 'dropped_for_redundancy' : feature.type === 'continuous' ? 'winsorized_rank_normalized_per_market_date' : 'untransformed', dropEvidence: numericDropped.get(feature.name) || null })) };
    fs.writeFileSync(FEATURE_MANIFEST_FILE, JSON.stringify(manifest, null, 2));
    return manifest;
}

function generateDayRows(dataset, startIndex, endIndex, scoreBuilder, labelSeries, labelName) {
    const rows = [];
    eachDay(dataset, startIndex, endIndex, (date, dateIndex, members) => {
        for (const member of members) {
            const symbol = dataset.rows[member.symbolIndex], score = scoreBuilder(symbol, member.barIndex);
            const label = labelRecord(symbol.series, labelSeries.get(symbol.symbol)[labelName], member.barIndex);
            if (!Number.isFinite(score) || !label) continue;
            rows.push({ date, dateIndex, symbol: symbol.symbol, market: symbol.market, score, label, atr: symbol.series.atr[member.barIndex], trainingReturnQuintile: symbol.trainingReturnQuintile || 'unavailable', series: symbol.series, barIndex: member.barIndex });
        }
    });
    return rows;
}

function aggregateRows(rows, withConfidence = false) {
    const buckets = Array.from({ length: 10 }, () => ({ count: 0, wins: 0, sumReturn: 0, sumR: 0, gp: 0, gl: 0, daily: new Map() }));
    for (const row of rows) {
        const b = buckets[row.bucket - 1], ret = row.label.netReturn;
        b.count++; b.wins += Number(row.label.target === 1); b.sumReturn += ret; b.sumR += row.label.rMultiple;
        if (ret > 0) b.gp += ret; if (ret < 0) b.gl += Math.abs(ret);
        if (!b.daily.has(row.date)) b.daily.set(row.date, { sum: 0, count: 0 });
        const d = b.daily.get(row.date); d.sum += ret; d.count++;
    }
    return buckets.map((bucket, i) => {
        const daily = [...bucket.daily.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, row]) => row.sum / row.count);
        let equity = 1, peak = 1, maxDrawdown = 0;
        for (const value of daily) { equity *= Math.max(0, 1 + value); peak = Math.max(peak, equity); maxDrawdown = Math.max(maxDrawdown, peak ? (peak - equity) / peak : 0); }
        const result = { bucket: i + 1, trades: bucket.count, hitRate: bucket.count ? bucket.wins / bucket.count : null, meanR: bucket.count ? bucket.sumR / bucket.count : null, expectancyAfterCosts: bucket.count ? bucket.sumReturn / bucket.count : null, profitFactor: bucket.gl ? bucket.gp / bucket.gl : bucket.gp ? null : null, maxDrawdown, activeDays: daily.length };
        if (withConfidence) result.ci95 = stationaryBootstrapCI(daily, { resamples: CONFIG.bootstrapResamples, blockLength: CONFIG.bootstrapBlockLength, seed: 20261001 + i });
        return result;
    });
}

function seededRandom(seed) { let state = seed >>> 0; return () => { state = (1664525 * state + 1013904223) >>> 0; return state / 4294967296; }; }

function finalEvaluation(dataset, variant, model, freeze) {
    const current = currentFreezeHashes(dataset, freeze, model, { kept: freeze.retainedFeatures, dropped: freeze.droppedFeatures });
    const verified = verifyFreezeRecord(freeze, current);
    if (!verified.ok) throw new Error(`Final test blocked: freeze hashes changed (${verified.mismatches.join(', ')})`);
    const labelsBySymbol = new Map();
    for (const row of dataset.rows) {
        const sideCost = (row.market === 'SET' ? 0.0025 : 0.001) * CONFIG.costs[variant.cost].multiplier;
        labelsBySymbol.set(row.symbol, buildTrainingLabels(row.bars, { costPerSide: sideCost }));
    }
    const scoreBuilder = (row, index) => scoreFor(variant.method, getConditions(row.series, index), model);
    const scoredRows = generateDayRows(dataset, dataset.foldPlan.final.startIndex, dataset.foldPlan.final.endIndex, scoreBuilder, labelsBySymbol, variant.label);
    const labeledScores = assignDeciles(scoredRows.map((row) => ({ ...row, market: row.market })));
    const buckets = aggregateRows(labeledScores, true);
    const monotonic = monotonicBuckets(buckets);
    const top = labeledScores.filter((row) => row.bucket === 10), bottom = labeledScores.filter((row) => row.bucket === 1);
    const selectedDaily = dailySpreadFromBuckets(top, bottom);
    const randomRows = randomEntryRows(scoredRows, top, dataset.dataHash);
    const randomBucketMetrics = aggregateRows(randomRows.map((row) => ({ ...row, bucket: 10 })), true);
    const phase1Rows = phaseOneRelativeStrengthRows(dataset, labelsBySymbol, variant.label, variant.cost);
    const phase1Metrics = aggregateRows(phase1Rows.map((row) => ({ ...row, bucket: 10 })), true)[9];
    const allRows = scoredRows.map((row) => ({ ...row, bucket: 10 }));
    const overallBuyHold = aggregateRows(allRows)[9];
    const regimes = finalRegimeTable(top);
    const yearStats = finalYearTable(top);
    const portfolioRows = portfolioCandidateRows(dataset, dataset.foldPlan.final, scoreBuilder);
    const portfolio = simulateLongPortfolio(portfolioRows, { ...CONFIG.portfolio, costPerSide: { US: 0.001, SET: 0.0025 } });
    const randomScoreMap = randomPortfolioScores(portfolioRows, dataset.dataHash);
    const randomPortfolio = simulateLongPortfolio(randomScoreMap, { ...CONFIG.portfolio, costPerSide: { US: 0.001, SET: 0.0025 } });
    const phase1PortfolioRowsData = phase1PortfolioRows(dataset, dataset.foldPlan.final, labelsBySymbol);
    const phase1Portfolio = simulateLongPortfolio(phase1PortfolioRowsData, { ...CONFIG.portfolio, topFraction: 1, costPerSide: { US: 0.001, SET: 0.0025 } });
    const portfolioDouble = simulateLongPortfolio(portfolioRows, { ...CONFIG.portfolio, costPerSide: { US: 0.002, SET: 0.005 } });
    const randomPortfolioDouble = simulateLongPortfolio(randomScoreMap, { ...CONFIG.portfolio, costPerSide: { US: 0.002, SET: 0.005 } });
    const phase1PortfolioDouble = simulateLongPortfolio(phase1PortfolioRowsData, { ...CONFIG.portfolio, topFraction: 1, costPerSide: { US: 0.002, SET: 0.005 } });
    const spyBars = dataset.spyBars.filter((bar) => bar.date >= dataset.foldPlan.final.startDate && bar.date <= dataset.foldPlan.final.endDate);
    const spyBenchmark = buyAndHoldBenchmark(spyBars, { costPerSide: 0.001 });
    return {
        status: 'exploratory_repeated_holdout_evaluation', evaluatedAfterFreeze: true, singleShot: false, priorSuccessfulDebugRuns: freeze.holdoutIntegrity.priorSuccessfulDebugRuns, knownEvaluationCount: freeze.holdoutIntegrity.thisRunIndex, reliabilityNote: 'Holdout metrics are exploratory because five earlier successful debug runs evaluated this same final period.', freezeId: freeze.freezeId, startDate: dataset.foldPlan.final.startDate, endDate: dataset.foldPlan.final.endDate,
        variant: variant.id, supported: freeze.scoreSupported === true, bucketStats: buckets, monotonic: monotonic.monotonic, nonMonotonic: monotonic.nonMonotonic,
        decileSpread: { topExpectancy: buckets[9].expectancyAfterCosts, bottomExpectancy: buckets[0].expectancyAfterCosts, difference: buckets[9].expectancyAfterCosts != null && buckets[0].expectancyAfterCosts != null ? buckets[9].expectancyAfterCosts - buckets[0].expectancyAfterCosts : null, bootstrap95: stationaryBootstrapCI(selectedDaily, { resamples: CONFIG.bootstrapResamples, blockLength: CONFIG.bootstrapBlockLength, seed: 20261002 }) },
        comparisons: { matchedRandomEntry: randomBucketMetrics[9], phase1RelativeStrength63: phase1Metrics, passiveBuyAndHoldSameSignalRows: overallBuyHold },
        regimes, byYear: yearStats,
        portfolio: { score: portfolio.metrics, matchedRandomEntry: randomPortfolio.metrics, phase1RelativeStrength63: phase1Portfolio.metrics, spyBuyAndHold: spyBenchmark.metrics, doubleCosts: { score: portfolioDouble.metrics, matchedRandomEntry: randomPortfolioDouble.metrics, phase1RelativeStrength63: phase1PortfolioDouble.metrics }, setBenchmark: { status: 'unavailable', reason: '^SET returned unusable OHLC; ^SET50 unavailable; no verified SET ETF series exists in the frozen manifest' } },
        classBalance: finalClassBalance(dataset.rows, labelsBySymbol, variant.label, dataset.foldPlan.final),
        scoredObservations: scoredRows.length, topBucketObservations: top.length, bottomBucketObservations: bottom.length
    };
}

function dailySpreadFromBuckets(top, bottom) {
    const t = byDateReturn(top), b = byDateReturn(bottom), dates = [...t.keys()].filter((date) => b.has(date)).sort();
    return dates.map((date) => t.get(date) - b.get(date));
}

function byDateReturn(rows) {
    const map = new Map();
    for (const row of rows) { if (!map.has(row.date)) map.set(row.date, []); map.get(row.date).push(row.label.netReturn); }
    for (const [date, values] of map) map.set(date, mean(values));
    return map;
}

function randomEntryRows(scoredRows, topRows, seed) {
    const selectedByDate = new Map();
    for (const row of topRows) { const key = `${row.date}|${row.market}`; selectedByDate.set(key, (selectedByDate.get(key) || 0) + 1); }
    const groups = new Map();
    for (const row of scoredRows) { const key = `${row.date}|${row.market}`; if (!groups.has(key)) groups.set(key, []); groups.get(key).push(row); }
    const random = seededRandom(parseInt(seed.slice(0, 8), 16));
    const picks = [];
    for (const [key, candidates] of groups) {
        const count = selectedByDate.get(key) || 0, pool = [...candidates];
        for (let i = 0; i < Math.min(count, pool.length); i++) { const index = i + Math.floor(random() * (pool.length - i)); [pool[i], pool[index]] = [pool[index], pool[i]]; picks.push({ ...pool[i], score: 100 }); }
    }
    return picks;
}

function phaseOneRelativeStrengthRows(dataset, labelsBySymbol, labelName, costKey) {
    const rows = [];
    for (const row of dataset.rows) {
        if (row.market !== 'US') continue;
        const label = labelsBySymbol.get(row.symbol)[labelName], values = row.series.features.rs63;
        for (let i = 1; i < row.series.dates.length; i++) {
            if (row.series.dates[i] < dataset.foldPlan.final.startDate || row.series.dates[i] > dataset.foldPlan.final.endDate || label.valid[i] !== 1) continue;
            if (values[i - 1] <= 0 && values[i] > 0) {
                const observation = labelRecord(row.series, label, i);
                if (observation) rows.push({ date: row.series.dates[i], symbol: row.symbol, market: row.market, score: 100, label: observation });
            }
        }
    }
    return rows;
}

function finalRegimeTable(rows) {
    const groups = new Map();
    const add = (dimension, bucket, row) => {
        const key = `${dimension}|${bucket}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(row);
    };
    for (const row of rows) {
        const feature = row.series.features;
        const marketRegime = Number.isFinite(feature.spy_above_ema200[row.barIndex]) ? feature.spy_above_ema200[row.barIndex] ? 'bull' : 'bear' : 'unavailable';
        const adx = feature.adx14[row.barIndex], vol = feature.atr_percentile252[row.barIndex];
        add('market_regime', marketRegime, row); add('market', row.market, row);
        add('trend', Number.isFinite(adx) ? adx >= 25 ? 'trending' : 'ranging' : 'unavailable', row);
        add('volatility', Number.isFinite(vol) ? vol >= 2 / 3 ? 'high' : 'low' : 'unavailable', row);
        add('year', row.date.slice(0, 4), row);
        add('training_return_quintile', row.trainingReturnQuintile || 'unavailable', row);
    }
    return Object.fromEntries([...groups.entries()].map(([key, values]) => [key, aggregateRows(values.map((row) => ({ ...row, bucket: 10 })))[9]]));
}

function finalYearTable(rows) {
    const map = new Map();
    for (const row of rows) { if (!map.has(row.date.slice(0, 4))) map.set(row.date.slice(0, 4), []); map.get(row.date.slice(0, 4)).push(row); }
    return Object.fromEntries([...map.entries()].map(([year, values]) => [year, aggregateRows(values.map((row) => ({ ...row, bucket: 10 })))[9]]));
}

function portfolioCandidateRows(dataset, range, scoreBuilder) {
    const rows = [];
    eachDay(dataset, range.startIndex, range.endIndex, (date, index, members) => {
        for (const member of members) {
            const item = dataset.rows[member.symbolIndex], i = member.barIndex, series = item.series, bar = series.adjustedBars[i];
            const score = scoreBuilder(item, i);
            if (!Number.isFinite(score)) continue;
            rows.push({ date, symbol: item.symbol, market: item.market, score, open: bar.open, high: bar.high, low: bar.low, close: bar.close, atr: series.atr[i] });
        }
    });
    return rows;
}

function randomPortfolioScores(rows, seed) {
    const byDate = new Map();
    for (const row of rows) { if (!byDate.has(row.date)) byDate.set(row.date, []); byDate.get(row.date).push(row); }
    const random = seededRandom(parseInt(seed.slice(8, 16), 16));
    const out = [];
    for (const day of byDate.values()) {
        day.forEach((row) => out.push({ ...row, score: random() }));
    }
    return out;
}

function phase1PortfolioRows(dataset, range, labelsBySymbol) {
    return portfolioCandidateRows(dataset, range, (item, i) => {
        const values = item.series.features.rs63;
        if (i < 1 || !Number.isFinite(values[i - 1]) || !Number.isFinite(values[i])) return null;
        return values[i - 1] <= 0 && values[i] > 0 ? 100 : null;
    });
}

function finalClassBalance(rows, labelsBySymbol, labelName, range) {
    let positive = 0, negative = 0, valid = 0;
    for (const row of rows) {
        const label = labelsBySymbol.get(row.symbol)[labelName];
        for (let i = 0; i < label.valid.length; i++) {
            if (label.valid[i] !== 1 || row.series.dates[i] < range.startDate || row.series.dates[i] > range.endDate) continue;
            positive += Number(label.target[i] === 1); negative += Number(label.target[i] === 0); valid++;
        }
    }
    return { observations: valid, positive, negative, positiveRate: valid ? positive / valid : null, scoredWindow: { start: range.startDate, end: range.endDate } };
}

function run() {
    const loaded = loadResearchData();
    const dataset = buildUniverse(loaded);
    process.stderr.write(`Loaded ${dataset.rows.length} symbols and ${dataset.sessionDates.length} unique sessions.\n`);
    const featureAnalysis = analyzeFeatureRedundancy(dataset), featureManifest = writeFeatureManifest(featureAnalysis);
    const dev = buildDevResults(dataset);
    const chosen = makeVariants().find((variant) => variant.id === dev.selection.selectedVariant);
    const selectedModel = finalTrainingModel(dataset, chosen);
    const freeze = makeFreezeRecord(dataset, chosen, selectedModel, featureAnalysis, dev.selection.supported);
    fs.writeFileSync(FREEZE_FILE, JSON.stringify(freeze, null, 2));
    const interim = { schemaVersion: 1, generatedAt: new Date().toISOString(), command: 'node scripts/ta-data/train.js', runtime: process.version, data: { source: dataset.manifest.source, hash: dataset.dataHash, symbols: dataset.rows.length, bars: dataset.rows.reduce((sum, row) => sum + row.bars.length, 0), firstDate: dataset.sessionDates[0], lastDate: dataset.sessionDates.at(-1), excludedSymbols: dataset.excludedSymbols }, freeze, featureManifest: { path: 'data/ta/feature-manifest.json', retainedCount: featureManifest.retainedFeatures.length, dropped: featureManifest.droppedFeatures }, trialCount: dev.trialCount, dev, selection: dev.selection, finalTest: { status: 'pending_after_freeze', startDate: freeze.finalStartDate, endDate: freeze.finalEndDate } };
    fs.writeFileSync(OUTPUT, JSON.stringify(interim, null, 2));
    require('./render-training-report').render(interim);
    const finalTest = finalEvaluation(dataset, chosen, selectedModel, freeze);
    const result = { ...interim, finalTest, benchmarks: { setIndex: { status: 'unavailable', reason: '^SET and ^SET50 did not provide usable series; frozen data manifest contains no verified Thai ETF proxy' }, pointInTimeMarketCap: { status: 'unavailable', reason: 'no point-in-time market-cap history in the frozen dataset' }, delistedSymbols: { status: 'unavailable', reason: 'source universe contains current listings; no delisted security history was fetched' }, robustness: { definition: 'final results stratified by bottom quintile of each symbol’s cumulative adjusted return through the final-test start', limitation: 'does not remove survivorship bias because delisted names are unavailable' } }, mlBenchmark: { status: 'not_run', reason: 'gradient boosting is optional; no dependency/model artifact was added or shipped' }, apiContract: { path: '/api/technical', proposedOnly: true, score: dev.selection.supported ? '0-100' : null, bucket: dev.selection.supported ? '1-10' : null, conditionFields: ['id', 'th', 'state', 'value', 'available'], historicalStats: ['sampleSize', 'hitRate', 'meanR', 'expectancyAfterCosts', 'profitFactor', 'maxDrawdown', 'ci95'], regimeNote: true, caveat: 'ผลย้อนหลัง ไม่รับประกันอนาคต', actionLanguage: 'descriptive_only' } };
    fs.writeFileSync(OUTPUT, JSON.stringify(result, null, 2));
    require('./render-training-report').render(result);
    process.stdout.write(JSON.stringify({ symbols: result.data.symbols, bars: result.data.bars, trials: result.trialCount, selection: result.selection, final: { status: result.finalTest.status, variant: result.finalTest.variant, scoredObservations: result.finalTest.scoredObservations, decileSpread: result.finalTest.decileSpread }, output: 'data/ta/training-results.json', report: 'docs/ta-training.md' }, null, 2) + '\n');
    return result;
}

if (require.main === module) run();
module.exports = { CONFIG, buildDevResults, buildUniverse, cleanRows, loadResearchData, run };
