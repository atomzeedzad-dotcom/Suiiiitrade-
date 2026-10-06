'use strict';

// Local, exploratory US-listed equity direction study. It intentionally does not
// persist fitted weights or modify any existing freeze, report, or app artifact.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { checksumRaw, fileNameForSymbol } = require('./lib');
const { buildFeatureSeries, featureRowAt } = require('../../services/ta/features');
const { fitLogisticWeights, predictLogistic } = require('../../services/ta/training');
const { buildThreeStateTarget, combineMulticlassMetrics, correctClassWeightedProbabilities, fitSoftmax, multiclassMetrics, predictSoftmax, stationaryBlockBootstrapCI } = require('./three-state-model');

const ROOT = path.resolve(__dirname, '../..');
const DATA = path.join(ROOT, 'data/ta');
const OUTPUT_DIR = path.join(DATA, 'us-model-exploratory');
const CUTOFF = '2023-12-31';
const INCLUDE_SPY_REGIME = process.argv.includes('--include-spy-regime');
const INCLUDE_ROC5 = process.argv.includes('--include-roc5');
const CLASS_WEIGHTED_THREE_STATE = process.argv.includes('--three-state-class-weighted');
const THREE_STATE = process.argv.includes('--three-state') || CLASS_WEIGHTED_THREE_STATE;
const ROLLING_5Y = process.argv.includes('--rolling-5y');
const iterationsArg = process.argv.find((arg) => arg.startsWith('--iterations='));
const fitRowsArg = process.argv.find((arg) => arg.startsWith('--fit-rows='));
if (CLASS_WEIGHTED_THREE_STATE && process.argv.includes('--three-state')) throw new Error('Choose either --three-state or --three-state-class-weighted');
const FIT_ITERATIONS = iterationsArg ? Number(iterationsArg.slice('--iterations='.length)) : 60;
if (!Number.isInteger(FIT_ITERATIONS) || FIT_ITERATIONS < 10 || FIT_ITERATIONS > 2000) throw new RangeError('--iterations must be an integer from 10 to 2000');
const MAX_FIT_ROWS = fitRowsArg ? Number(fitRowsArg.slice('--fit-rows='.length)) : 6000;
if (!Number.isInteger(MAX_FIT_ROWS) || MAX_FIT_ROWS < 1000 || MAX_FIT_ROWS > 100000) throw new RangeError('--fit-rows must be an integer from 1000 to 100000');
const COMBINED_ROLLING_5Y_20K = ROLLING_5Y && MAX_FIT_ROWS === 20000;
if ([INCLUDE_SPY_REGIME, INCLUDE_ROC5, THREE_STATE, ROLLING_5Y, Boolean(iterationsArg), Boolean(fitRowsArg)].filter(Boolean).length > 1 && !COMBINED_ROLLING_5Y_20K) throw new Error('Run one experimental change at a time');
const HAS_EXPERIMENT = INCLUDE_SPY_REGIME || INCLUDE_ROC5 || THREE_STATE || ROLLING_5Y || FIT_ITERATIONS !== 60 || MAX_FIT_ROWS !== 6000;
const OUTPUT_NAME = INCLUDE_SPY_REGIME ? 'regime-feature-report.json'
    : INCLUDE_ROC5 ? 'roc5-feature-report.json'
    : CLASS_WEIGHTED_THREE_STATE ? 'three-state-class-weighted-report.json'
    : THREE_STATE ? 'three-state-report.json'
    : COMBINED_ROLLING_5Y_20K ? 'rolling-5y-fit-rows-20000-report.json'
    : ROLLING_5Y ? 'rolling-5y-report.json'
    : MAX_FIT_ROWS !== 6000 ? `fit-rows-${MAX_FIT_ROWS}-report.json`
    : FIT_ITERATIONS !== 60 ? `fit-iterations-${FIT_ITERATIONS}-report.json`
        : 'training-report.json';
const OUTPUT_FILE = path.join(OUTPUT_DIR, OUTPUT_NAME);
const WINDOWS = [[2012, 2013], [2014, 2015], [2016, 2017], [2018, 2019], [2020, 2021], [2022, 2023]];
const HORIZONS = [5, 20, 60, 126];
const PURGE_SESSIONS = Math.max(...HORIZONS);
const BASE_FEATURE_NAMES = [
    'ema20_slope20', 'ema50_slope20', 'ema200_slope20',
    'close_ema20_atr', 'close_ema50_atr', 'close_ema200_atr',
    'adx14', 'rsi14', 'macd_hist_atr', 'roc21', 'roc63', 'roc126',
    'atr14_pct', 'bb_width20', 'atr_percentile252', 'volume_ratio20',
    'cmf20', 'distance_high20_atr', 'distance_low20_atr',
    'distance_high252_atr', 'distance_low252_atr', 'rs21', 'rs63', 'rs126'
];
// The existing causal feature builder already computes this same-date SPY regime.
// Keep the baseline unchanged; the opt-in experiment adds only this one feature.
const FEATURE_NAMES = INCLUDE_SPY_REGIME ? [...BASE_FEATURE_NAMES, 'spy_above_ema200']
    : INCLUDE_ROC5 ? [...BASE_FEATURE_NAMES, 'roc5'] : BASE_FEATURE_NAMES;

function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
function sha256(value) { return crypto.createHash('sha256').update(value).digest('hex'); }

function cleanBars(rawBars) {
    const out = [], seen = new Set();
    for (const bar of rawBars || []) {
        const date = String(bar?.date || '');
        const pricesValid = ['open', 'high', 'low', 'close'].every((key) => Number.isFinite(Number(bar[key])) && Number(bar[key]) > 0);
        const rangeValid = pricesValid && Number(bar.high) >= Number(bar.low)
            && Number(bar.open) >= Number(bar.low) && Number(bar.open) <= Number(bar.high)
            && Number(bar.close) >= Number(bar.low) && Number(bar.close) <= Number(bar.high);
        if (!rangeValid || !/^\d{4}-\d{2}-\d{2}$/.test(date) || seen.has(date)) continue;
        seen.add(date);
        out.push({
            date, open: Number(bar.open), high: Number(bar.high), low: Number(bar.low), close: Number(bar.close),
            adjClose: Number.isFinite(Number(bar.adjClose)) && Number(bar.adjClose) > 0 ? Number(bar.adjClose) : null,
            volume: Number.isFinite(Number(bar.volume)) ? Number(bar.volume) : null
        });
    }
    return out.sort((a, b) => a.date.localeCompare(b.date));
}

function loadBars(manifestRow) {
    const file = path.join(DATA, 'raw', fileNameForSymbol(manifestRow.symbol));
    if (!fs.existsSync(file)) throw new Error(`Missing local source file for ${manifestRow.symbol}`);
    const raw = readJson(file);
    const hash = checksumRaw(raw);
    if (hash !== manifestRow.checksum) throw new Error(`Source checksum mismatch for ${manifestRow.symbol}`);
    const sourceBars = Array.isArray(raw.bars) ? raw.bars : [];
    // The opt-in experiment sends only pre-2024 rows to feature and label builders.
    // The full-file checksum above verifies source integrity; it is not a model input.
    const trainingBars = HAS_EXPERIMENT ? sourceBars.filter((bar) => String(bar?.date || '').slice(0, 10) <= CUTOFF) : sourceBars;
    return { bars: cleanBars(trainingBars), hash, trainingHash: sha256(JSON.stringify(trainingBars)) };
}

function trailingReturn(bars, index, period) {
    if (index < period) return NaN;
    const current = Number(bars[index]?.adjClose ?? bars[index]?.close);
    const previous = Number(bars[index - period]?.adjClose ?? bars[index - period]?.close);
    return current > 0 && previous > 0 ? current / previous - 1 : NaN;
}

function makeSamples(items, benchmarkBars) {
    const samples = [];
    const sourceHashes = [];
    let symbolsWithRows = 0;
    for (const item of items) {
        const loaded = loadBars(item);
        sourceHashes.push({ symbol: item.symbol, checksum: loaded.hash, trainingChecksum: loaded.trainingHash, bars: loaded.bars.length });
        if (loaded.bars.length < 252) continue;
        const series = buildFeatureSeries({ symbol: item.symbol, market: 'US', bars: loaded.bars, benchmarkBars, spyBars: benchmarkBars });
        const indexByDate = new Map(loaded.bars.map((bar, index) => [bar.date, index]));
        let symbolRows = 0;
        for (let index = 0; index < loaded.bars.length; index++) {
            const bar = loaded.bars[index];
            if (bar.date > CUTOFF) break;
            const featureRow = featureRowAt(series, index).features;
            const x = FEATURE_NAMES.map((name) => name === 'roc5' ? trailingReturn(loaded.bars, index, 5) : featureRow[name]);
            if (!x.every(Number.isFinite)) continue;
            const targets = {};
            const stateTargets = {};
            const labelEndDates = {};
            for (const horizon of HORIZONS) {
                const endIndex = index + horizon;
                const endBar = loaded.bars[endIndex];
                const startPrice = Number(bar.adjClose ?? bar.close);
                const endPrice = Number(endBar?.adjClose ?? endBar?.close);
                if (!endBar || endBar.date > CUTOFF || !(startPrice > 0) || !(endPrice > 0)) continue;
                const change = endPrice / startPrice - 1;
                if (!Number.isFinite(change)) continue;
                if (THREE_STATE) stateTargets[horizon] = buildThreeStateTarget(change, featureRow.atr14_pct, horizon);
                if (change !== 0) targets[horizon] = change > 0 ? 1 : 0;
                labelEndDates[horizon] = endBar.date;
            }
            if (!Object.keys(targets).length && !Object.keys(stateTargets).length) continue;
            samples.push({ symbol: item.symbol, date: bar.date, x, targets, stateTargets, labelEndDates });
            symbolRows++;
        }
        if (symbolRows) symbolsWithRows++;
        if (symbolsWithRows % 25 === 0) process.stderr.write(`Prepared features: ${symbolsWithRows}/${items.length} US-listed equity candidates\n`);
    }
    samples.sort((a, b) => a.date.localeCompare(b.date) || a.symbol.localeCompare(b.symbol));
    const dates = [...new Set(samples.map((row) => row.date))];
    return { samples, sourceHashes, symbolsWithRows, dates, sessionIndex: new Map(dates.map((date, index) => [date, index])) };
}

function metrics(rows, probabilities) {
    if (!rows.length) return { observations: 0, positiveRate: null, accuracy: null, balancedAccuracy: null, brier: null, logLoss: null };
    let tp = 0, tn = 0, fp = 0, fn = 0, brier = 0, logLoss = 0, positive = 0;
    let probabilitySum = 0, probabilitySquaredSum = 0, predictedUp = 0;
    const ranked = [];
    for (let index = 0; index < rows.length; index++) {
        const actual = rows[index].target, probability = Math.max(1e-8, Math.min(1 - 1e-8, probabilities[index]));
        const predicted = probability >= 0.5 ? 1 : 0;
        probabilitySum += probability;
        probabilitySquaredSum += probability * probability;
        if (predicted) predictedUp++;
        ranked.push({ actual, probability });
        if (actual) positive++;
        if (actual && predicted) tp++;
        else if (!actual && !predicted) tn++;
        else if (!actual) fp++;
        else fn++;
        brier += (probability - actual) ** 2;
        logLoss -= actual ? Math.log(probability) : Math.log(1 - probability);
    }
    const negative = rows.length - positive;
    ranked.sort((a, b) => a.probability - b.probability);
    let rankSumPositive = 0;
    for (let index = 0; index < ranked.length;) {
        let end = index + 1;
        while (end < ranked.length && ranked[end].probability === ranked[index].probability) end++;
        const averageRank = ((index + 1) + end) / 2;
        for (let tieIndex = index; tieIndex < end; tieIndex++) if (ranked[tieIndex].actual === 1) rankSumPositive += averageRank;
        index = end;
    }
    const meanProbability = probabilitySum / rows.length;
    return {
        observations: rows.length,
        positiveRate: positive / rows.length,
        accuracy: (tp + tn) / rows.length,
        balancedAccuracy: ((positive ? tp / positive : 0) + (negative ? tn / negative : 0)) / 2,
        brier: brier / rows.length,
        logLoss: logLoss / rows.length,
        rocAuc: positive && negative ? (rankSumPositive - positive * (positive + 1) / 2) / (positive * negative) : null,
        predictedUpRate: predictedUp / rows.length,
        meanProbability,
        probabilityStd: Math.sqrt(Math.max(0, probabilitySquaredSum / rows.length - meanProbability ** 2))
    };
}

function priorMetrics(rows, prior) {
    return metrics(rows, rows.map(() => prior));
}

function thinRows(rows) {
    if (rows.length <= MAX_FIT_ROWS) return rows;
    const output = [];
    for (let index = 0; index < MAX_FIT_ROWS; index++) {
        output.push(rows[Math.floor(index * (rows.length - 1) / (MAX_FIT_ROWS - 1))]);
    }
    return output;
}

function standardize(trainRows, validationRows) {
    const mean = FEATURE_NAMES.map((_, column) => trainRows.reduce((sum, row) => sum + row.x[column], 0) / trainRows.length);
    const deviation = FEATURE_NAMES.map((_, column) => {
        const variance = trainRows.reduce((sum, row) => sum + (row.x[column] - mean[column]) ** 2, 0) / trainRows.length;
        return Math.sqrt(variance) || 1;
    });
    const convert = (row) => ({
        ...row,
        conditions: Object.fromEntries(FEATURE_NAMES.map((name, column) => [name, Math.max(-5, Math.min(5, (row.x[column] - mean[column]) / deviation[column]))]))
    });
    return { train: trainRows.map(convert), validation: validationRows.map(convert) };
}

function runThreeStateExperiment({ dataset, manifest, benchmark, verifiedUs, equities }) {
    const foldResults = [];
    const aggregate = new Map(HORIZONS.map((horizon) => [horizon, { foldMetrics: [], dateSkillFolds: [] }]));
    const classOrder = ['down', 'sideways', 'up'];

    for (const [firstYear, lastYear] of WINDOWS) {
        const validationStartDate = `${firstYear}-01-01`;
        const validationEndDate = `${lastYear}-12-31`;
        const validationStartIndex = dataset.sessionIndex.get(dataset.dates.find((date) => date >= validationStartDate));
        if (validationStartIndex == null) continue;
        const trainCutoffIndex = validationStartIndex - PURGE_SESSIONS - 1;
        const trainCutoffDate = dataset.dates[trainCutoffIndex];
        if (!trainCutoffDate) continue;
        for (const horizon of HORIZONS) {
            const trainRows = dataset.samples.filter((row) => row.date <= trainCutoffDate
                && row.stateTargets[horizon] != null && row.labelEndDates[horizon] < validationStartDate)
                .map((row) => ({ ...row, target: row.stateTargets[horizon] }));
            const validationRows = dataset.samples.filter((row) => row.date >= validationStartDate
                && row.date <= validationEndDate && row.stateTargets[horizon] != null
                && row.labelEndDates[horizon] <= validationEndDate)
                .map((row) => ({ ...row, target: row.stateTargets[horizon] }));
            if (trainRows.length < 100 || validationRows.length < 100) {
                foldResults.push({ window: `${firstYear}-${lastYear}`, horizonSessions: horizon, trainObservations: trainRows.length, validationObservations: validationRows.length, status: 'insufficient_rows' });
                continue;
            }

            const fittedRows = thinRows(trainRows);
            const normalized = standardize(fittedRows, validationRows);
            const classCounts = new Array(3).fill(0);
            for (const row of fittedRows) classCounts[row.target]++;
            const classPrior = classCounts.map((count) => count / fittedRows.length);
            const rawClassWeights = CLASS_WEIGHTED_THREE_STATE
                ? classPrior.map((rate) => 1 / Math.sqrt(Math.max(rate, 1 / fittedRows.length))) : null;
            const weightMean = CLASS_WEIGHTED_THREE_STATE ? rawClassWeights.reduce((sum, weight) => sum + weight, 0) / 3 : 1;
            const classWeights = CLASS_WEIGHTED_THREE_STATE ? rawClassWeights.map((weight) => weight / weightMean) : [1, 1, 1];
            const model = fitSoftmax(normalized.train.map((row) => ({ x: FEATURE_NAMES.map((name) => row.conditions[name]), target: row.target })), {
                classCount: 3, classWeights, l2: 1, iterations: FIT_ITERATIONS, learningRate: 0.12
            });
            const rawProbabilities = normalized.validation.map((row) => predictSoftmax(FEATURE_NAMES.map((name) => row.conditions[name]), model));
            const modelProbabilities = CLASS_WEIGHTED_THREE_STATE
                ? rawProbabilities.map((probabilities) => correctClassWeightedProbabilities(probabilities, classWeights))
                : rawProbabilities;
            const classWeightedDecisionMetrics = CLASS_WEIGHTED_THREE_STATE
                ? multiclassMetrics(normalized.validation, rawProbabilities.map((probabilities) => [0, 1, 2].map((value) => Number(value === probabilities.indexOf(Math.max(...probabilities))))))
                : null;
            const modelMetrics = multiclassMetrics(normalized.validation, modelProbabilities);
            const priorProbabilities = normalized.validation.map(() => classPrior);
            const baselineMetrics = multiclassMetrics(normalized.validation, priorProbabilities);

            const momentumFeatureForHorizon = horizon <= 20 ? 'roc21' : horizon <= 60 ? 'roc63' : 'roc126';
            const momentumIndex = FEATURE_NAMES.indexOf(momentumFeatureForHorizon);
            const momentumPredictions = normalized.validation.map((row) => {
                const neutralBand = row.x[FEATURE_NAMES.indexOf('atr14_pct')] * Math.sqrt(horizon) * 0.5;
                const returnValue = row.x[momentumIndex];
                return returnValue > neutralBand ? 2 : returnValue < -neutralBand ? 0 : 1;
            });
            const momentumMetrics = multiclassMetrics(normalized.validation, momentumPredictions.map((prediction) => [0, 1, 2].map((value) => Number(value === prediction))));
            const dateScores = new Map();
            for (let index = 0; index < normalized.validation.length; index++) {
                const row = normalized.validation[index], target = row.target;
                const priorScore = classPrior.reduce((sum, value, classIndex) => sum + (value - Number(classIndex === target)) ** 2, 0) / 3;
                const modelScore = modelProbabilities[index].reduce((sum, value, classIndex) => sum + (value - Number(classIndex === target)) ** 2, 0) / 3;
                const brierSkill = priorScore - modelScore;
                const logLossSkill = -Math.log(Math.max(1e-8, classPrior[target])) + Math.log(Math.max(1e-8, modelProbabilities[index][target]));
                if (!dateScores.has(row.date)) dateScores.set(row.date, { brier: 0, logLoss: 0, count: 0 });
                const daily = dateScores.get(row.date);
                daily.brier += brierSkill;
                daily.logLoss += logLossSkill;
                daily.count++;
            }
            const dailyScores = [...dateScores.values()];
            const horizonAggregate = aggregate.get(horizon);
            horizonAggregate.foldMetrics.push({ model: modelMetrics, prior: baselineMetrics, momentum: momentumMetrics, classWeightedDecision: classWeightedDecisionMetrics });
            horizonAggregate.dateSkillFolds.push({
                brier: dailyScores.map((score) => score.brier / score.count),
                logLoss: dailyScores.map((score) => score.logLoss / score.count)
            });
            foldResults.push({
                window: `${firstYear}-${lastYear}`, horizonSessions: horizon,
                trainStartDate: fittedRows[0]?.date || null, trainEndDate: trainCutoffDate,
                validationStartDate, validationEndDate: validationRows.at(-1)?.date || null,
                trainEligibleRows: trainRows.length, trainFitRows: fittedRows.length,
                trainingClassRates: classPrior, validationObservations: validationRows.length,
                model: modelMetrics, classPriorBaseline: baselineMetrics,
                ...(CLASS_WEIGHTED_THREE_STATE ? { classWeightedDecision: { accuracy: classWeightedDecisionMetrics.accuracy, balancedAccuracy: classWeightedDecisionMetrics.balancedAccuracy, macroF1: classWeightedDecisionMetrics.macroF1 } } : {}),
                momentumStateBaseline: { feature: momentumFeatureForHorizon, accuracy: momentumMetrics.accuracy, balancedAccuracy: momentumMetrics.balancedAccuracy, macroF1: momentumMetrics.macroF1 },
                improvement: { brierVsPrior: baselineMetrics.brier - modelMetrics.brier, logLossVsPrior: baselineMetrics.logLoss - modelMetrics.logLoss },
                validationDateClusters: dailyScores.length
            });
        }
        process.stderr.write(`Completed three-state validation window ${firstYear}-${lastYear}\n`);
    }

    const aggregateMetrics = HORIZONS.map((horizon) => {
        const current = aggregate.get(horizon);
        const foldDateScores = current.dateSkillFolds;
        const brierCI = stationaryBlockBootstrapCI(foldDateScores.map((fold) => fold.brier), { resamples: 1000, blockLength: horizon, seed: 20261004 + horizon });
        const logLossCI = stationaryBlockBootstrapCI(foldDateScores.map((fold) => fold.logLoss), { resamples: 1000, blockLength: horizon, seed: 20262004 + horizon });
        const modelMetrics = combineMulticlassMetrics(current.foldMetrics.map((metrics) => metrics.model));
        const baselineMetrics = combineMulticlassMetrics(current.foldMetrics.map((metrics) => metrics.prior));
        const momentumMetrics = combineMulticlassMetrics(current.foldMetrics.map((metrics) => metrics.momentum));
        const classWeightedDecisionMetrics = CLASS_WEIGHTED_THREE_STATE
            ? combineMulticlassMetrics(current.foldMetrics.map((metrics) => metrics.classWeightedDecision)) : null;
        const brierFoldWins = foldResults.filter((fold) => fold.horizonSessions === horizon && fold.improvement?.brierVsPrior > 0).length;
        const logLossFoldWins = foldResults.filter((fold) => fold.horizonSessions === horizon && fold.improvement?.logLossVsPrior > 0).length;
        return {
            horizonSessions: horizon, model: modelMetrics, classPriorBaseline: baselineMetrics,
            momentumStateBaseline: { accuracy: momentumMetrics.accuracy, balancedAccuracy: momentumMetrics.balancedAccuracy, macroF1: momentumMetrics.macroF1 },
            ...(CLASS_WEIGHTED_THREE_STATE ? { classWeightedDecision: { accuracy: classWeightedDecisionMetrics.accuracy, balancedAccuracy: classWeightedDecisionMetrics.balancedAccuracy, macroF1: classWeightedDecisionMetrics.macroF1 } } : {}),
            foldsBeatingClassPrior: { brier: brierFoldWins, logLoss: logLossFoldWins, total: WINDOWS.length },
            dateBlockBootstrapSkill: { brier: brierCI, logLoss: logLossCI }
        };
    });

    const report = {
        schemaVersion: 1,
        generatedAt: new Date().toISOString(),
        codeHashes: {
            trainer: sha256(fs.readFileSync(__filename)),
            threeStateModel: sha256(fs.readFileSync(path.join(__dirname, 'three-state-model.js'))),
            featureBuilder: sha256(fs.readFileSync(path.join(ROOT, 'services/ta/features.js')))
        },
        study: 'Local exploratory US-listed daily three-state direction classification',
        status: 'exploratory_only_not_supported', scoreSupported: false, appForecastReady: false, modelWeightsRetained: false,
        experiment: {
            id: CLASS_WEIGHTED_THREE_STATE ? 'three_state_inverse_sqrt_class_weighting' : 'three_state_atr_scaled_target',
            hypothesis: CLASS_WEIGHTED_THREE_STATE
                ? 'Mild inverse-square-root class weighting may improve minority-state discrimination while prior-corrected probabilities remain comparable.'
                : 'An explicit sideways class may reduce noisy sign labels and make daily trend direction a better-defined target.',
            changedSettingsOnly: CLASS_WEIGHTED_THREE_STATE
                ? ['inverseSquareRootTrainingClassWeights', 'priorCorrectedProbabilities']
                : ['threeStateTarget', 'multinomialLogisticObjective'],
            baselineReport: CLASS_WEIGHTED_THREE_STATE ? 'three-state-report.json' : 'training-report.json',
            featureAndLabelCutoff: CUTOFF,
            postCutoffPricesPassedToFeatureBuilder: false
        },
        source: {
            provider: manifest.source, localUseNote: manifest.license_note,
            dataHash: sha256(JSON.stringify(dataset.sourceHashes)),
            benchmark: { symbol: 'SPY', checksum: benchmark.hash },
            universe: 'Verified US rows excluding SPY benchmark and manifest-declared ETF/sector-ETF entries; ADR status not independently resolved.',
            verifiedUsRows: verifiedUs.length, trainingEquitySymbolsWithRows: dataset.symbolsWithRows,
            etfRowsExcluded: verifiedUs.length - equities.length - 1, sourceFiles: dataset.sourceHashes
        },
        labels: {
            type: 'three-state adjusted closing return direction', classOrder,
            classMapping: { down: 0, sideways: 1, up: 2 }, horizonsSessions: HORIZONS,
            neutralBand: '0.5 * ATR14 / adjusted close at signal date * sqrt(horizon sessions)',
            thresholdMultiplier: 0.5,
            thresholdSelection: 'fixed for this candidate after an earlier class-distribution diagnostic on this same pre-2024 corpus; not tuned separately within folds; results are exploratory and not independent target-selection evidence',
            transactionCostsIncluded: false
        },
        features: FEATURE_NAMES,
        training: {
            folds: WINDOWS.map(([start, end]) => `${start}-${end}`), window: 'expanding',
            maximumHorizonPurgeSessions: PURGE_SESSIONS, maximumFitRowsPerFold: MAX_FIT_ROWS,
            standardization: 'fit within each training fold; validation uses training mean and standard deviation',
            model: {
                type: 'multinomial logistic regression', l2: 1, iterations: FIT_ITERATIONS, learningRate: 0.12,
                classWeights: CLASS_WEIGHTED_THREE_STATE ? 'inverse square-root empirical training-fold class rates, normalized to mean one' : 'none',
                probabilityCorrection: CLASS_WEIGHTED_THREE_STATE ? 'divide fitted weighted posterior by its class weight, then renormalize' : 'not applicable'
            },
            classPriorBaseline: 'empirical training-fold class rates',
            momentumBaseline: 'causal trailing return mapped to the same fixed ATR-scaled three-state band',
            uncertainty: 'circular moving-block bootstrap of date-mean paired loss skill, independently within each chronological fold; 1,000 resamples; block length equals the forward label horizon'
        },
        dataLimitations: [
            'Only daily bars are available in this local corpus; no intraday training was performed.',
            'Historical universe is a current selected symbol list, not point-in-time listings; delisted stocks are absent and survivor-selection bias remains.',
            'ADR/common-share status is not independently resolved for every ticker.',
            'Validation ends in 2023 because 2024 onward was previously inspected; these folds are development evidence, not an untouched final holdout.',
            'The volatility-scaled label ignores transaction costs and is a target-definition experiment, not a trade-return result.',
            'This run is local and exploratory. It does not resolve Yahoo rights for retaining weights or showing predictions in Portfolio Pro.'
        ],
        finalHoldout2024OnwardRead: false,
        folds: foldResults,
        aggregateDevelopmentValidation: aggregateMetrics,
        promotionGatesPassed: false,
        weightsSaved: false
    };
    fs.mkdirSync(OUTPUT_DIR, { recursive: true });
    fs.writeFileSync(OUTPUT_FILE, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    process.stdout.write(`Wrote ${path.relative(ROOT, OUTPUT_FILE)}\n`);
    process.stdout.write(`Symbols with usable rows: ${dataset.symbolsWithRows}/${equities.length}; source rows: ${dataset.samples.length}\n`);
    process.stdout.write(`${JSON.stringify(aggregateMetrics, null, 2)}\n`);
}

function main() {
    const manifest = readJson(path.join(DATA, 'manifest.json'));
    const verifiedUs = manifest.symbols.filter((row) => row.market === 'US' && row.status === 'verified');
    const benchmarkRow = verifiedUs.find((row) => row.symbol === 'SPY');
    if (!benchmarkRow) throw new Error('Verified SPY benchmark history is required');
        const benchmark = loadBars(benchmarkRow);
    const benchmarkBars = benchmark.bars;
    const equities = verifiedUs.filter((row) => row.symbol !== 'SPY'
        && !row.universe_basis?.some((basis) => basis === 'prompt-etf' || basis === 'sector-spdr'));
    const dataset = makeSamples(equities, benchmarkBars);
    if (THREE_STATE) {
        runThreeStateExperiment({ dataset, manifest, benchmark, verifiedUs, equities });
        return;
    }
    const foldResults = [];
    const aggregatePredictions = new Map(HORIZONS.map((horizon) => [horizon, []]));
    const aggregatePriors = new Map(HORIZONS.map((horizon) => [horizon, []]));
    const aggregateTrend = new Map(HORIZONS.map((horizon) => [horizon, []]));
    const maxDate = dataset.dates.at(-1);

    for (const [firstYear, lastYear] of WINDOWS) {
        const validationStartDate = `${firstYear}-01-01`;
        const validationEndDate = `${lastYear}-12-31`;
        const validationStartIndex = dataset.sessionIndex.get(dataset.dates.find((date) => date >= validationStartDate));
        if (validationStartIndex == null) continue;
        const trainCutoffIndex = validationStartIndex - PURGE_SESSIONS - 1;
        const trainCutoffDate = dataset.dates[trainCutoffIndex];
        if (!trainCutoffDate) continue;
        const trainStartDate = ROLLING_5Y ? `${firstYear - 5}-01-01` : null;

        for (const horizon of HORIZONS) {
            const trainRows = dataset.samples.filter((row) => (!trainStartDate || row.date >= trainStartDate) && row.date <= trainCutoffDate
                && row.targets[horizon] != null && row.labelEndDates[horizon] < validationStartDate)
                .map((row) => ({ ...row, target: row.targets[horizon] }));
            const validationRows = dataset.samples.filter((row) => row.date >= validationStartDate
                && row.date <= validationEndDate && row.targets[horizon] != null
                && row.labelEndDates[horizon] <= validationEndDate)
                .map((row) => ({ ...row, target: row.targets[horizon] }));
            if (trainRows.length < 100 || validationRows.length < 100) {
                foldResults.push({ window: `${firstYear}-${lastYear}`, horizonSessions: horizon, trainObservations: trainRows.length, validationObservations: validationRows.length, status: 'insufficient_rows' });
                continue;
            }
            const fittedRows = thinRows(trainRows);
            const normalized = standardize(fittedRows, validationRows);
            const model = fitLogisticWeights(normalized.train.map((row) => ({ conditions: row.conditions, target: row.target })), {
                featureNames: FEATURE_NAMES, l2: 1, iterations: FIT_ITERATIONS, learningRate: 0.12
            });
            const probabilities = normalized.validation.map((row) => predictLogistic(row.conditions, model, FEATURE_NAMES));
            const modelMetrics = metrics(normalized.validation, probabilities);
            const prior = fittedRows.reduce((sum, row) => sum + row.target, 0) / fittedRows.length;
            const baselineMetrics = priorMetrics(normalized.validation, prior);
            const momentumFeature = horizon <= 20 ? 'roc21' : horizon <= 60 ? 'roc63' : 'roc126';
            const momentumIndex = FEATURE_NAMES.indexOf(momentumFeature);
            let trendCorrect = 0;
            for (const row of validationRows) if ((row.x[momentumIndex] >= 0 ? 1 : 0) === row.target) trendCorrect++;
            const trendAccuracy = trendCorrect / normalized.validation.length;
            foldResults.push({
                window: `${firstYear}-${lastYear}`, horizonSessions: horizon,
                trainStartDate: trainRows[0]?.date || null, trainEndDate: trainCutoffDate,
                validationStartDate, validationEndDate: validationRows.at(-1)?.date || null,
                trainEligibleRows: trainRows.length, trainFitRows: fittedRows.length, trainingPrior: prior,
                validationObservations: validationRows.length,
                model: modelMetrics, classPriorBaseline: baselineMetrics,
                momentumSignBaseline: { feature: momentumFeature, accuracy: trendAccuracy },
                improvement: { brierVsPrior: baselineMetrics.brier - modelMetrics.brier, logLossVsPrior: baselineMetrics.logLoss - modelMetrics.logLoss }
            });
            aggregatePriors.get(horizon).push(...normalized.validation.map((row) => prior));
            aggregateTrend.get(horizon).push({ correct: trendCorrect, count: normalized.validation.length });
            aggregatePredictions.get(horizon).push(...normalized.validation.map((row, index) => ({ target: row.target, probability: probabilities[index] })));
        }
        process.stderr.write(`Completed expanding validation window ${firstYear}-${lastYear}\n`);
    }

    const aggregateMetrics = HORIZONS.map((horizon) => {
        const predictions = aggregatePredictions.get(horizon);
        const rows = predictions.map(({ target }) => ({ target }));
        const probabilities = predictions.map(({ probability }) => probability);
        const priorProbabilities = aggregatePriors.get(horizon);
        const priorRows = rows.slice(0, priorProbabilities.length);
        const trend = aggregateTrend.get(horizon);
        return {
            horizonSessions: horizon,
            model: metrics(rows, probabilities),
            classPriorBaseline: metrics(priorRows, priorProbabilities),
            momentumSignBaseline: { accuracy: trend.reduce((sum, row) => sum + row.correct, 0) / (trend.reduce((sum, row) => sum + row.count, 0) || 1), observations: trend.reduce((sum, row) => sum + row.count, 0) }
        };
    });

    const report = {
        schemaVersion: 1,
        generatedAt: new Date().toISOString(),
        study: 'Local exploratory US-listed daily direction classification',
        status: 'exploratory_only_not_supported',
        scoreSupported: false,
        appForecastReady: false,
        modelWeightsRetained: false,
        experiment: INCLUDE_SPY_REGIME ? {
            id: 'add_spy_above_ema200',
            hypothesis: 'A same-date broad-market trend regime may add directional context beyond stock-level technical and relative-strength features.',
            changedFeaturesOnly: ['spy_above_ema200'],
            baselineReport: 'training-report.json',
            featureAndLabelCutoff: CUTOFF,
            postCutoffPricesPassedToFeatureBuilder: false
        } : INCLUDE_ROC5 ? {
            id: 'add_roc5_short_term_reversal',
            hypothesis: 'A direct five-session stock return may add short-term reversal or continuation information absent from the current 21-session minimum momentum feature.',
            changedFeaturesOnly: ['roc5'],
            baselineReport: 'training-report.json',
            featureAndLabelCutoff: CUTOFF,
            postCutoffPricesPassedToFeatureBuilder: false
        } : COMBINED_ROLLING_5Y_20K ? {
            id: 'rolling_five_year_fit_rows_20000',
            hypothesis: 'Check whether the small five-year-window gains persist with a broader cross-section per training fold.',
            changedSettingsOnly: ['trainingWindow', 'maximumFitRowsPerFold'],
            baselineReport: 'training-report.json',
            featureAndLabelCutoff: CUTOFF,
            postCutoffPricesPassedToFeatureBuilder: false
        } : ROLLING_5Y ? {
            id: 'rolling_five_year_training_window',
            hypothesis: 'Recent five-year data may better match changing direction base rates than an expanding window spanning older market regimes.',
            changedSettingsOnly: ['trainingWindow'],
            baselineReport: 'training-report.json',
            featureAndLabelCutoff: CUTOFF,
            postCutoffPricesPassedToFeatureBuilder: false
        } : MAX_FIT_ROWS !== 6000 ? {
            id: `fit_rows_${MAX_FIT_ROWS}`,
            hypothesis: 'The 6,000-row cap may provide too few cross-sectional examples per training window.',
            changedSettingsOnly: ['maximumFitRowsPerFold'],
            baselineReport: 'training-report.json',
            featureAndLabelCutoff: CUTOFF,
            postCutoffPricesPassedToFeatureBuilder: false
        } : FIT_ITERATIONS !== 60 ? {
            id: `fit_iterations_${FIT_ITERATIONS}`,
            hypothesis: 'The fixed 60-step batch fit may stop before coefficient estimates stabilize.',
            changedSettingsOnly: ['iterations'],
            baselineReport: 'training-report.json',
            featureAndLabelCutoff: CUTOFF,
            postCutoffPricesPassedToFeatureBuilder: false
        } : null,
        source: {
            provider: manifest.source,
            localUseNote: manifest.license_note,
            dataHash: sha256(JSON.stringify(dataset.sourceHashes)),
            benchmark: { symbol: 'SPY', checksum: benchmark.hash },
            universe: 'Verified US rows excluding SPY benchmark and manifest-declared ETF/sector-ETF entries; ADR status not independently resolved.',
            verifiedUsRows: verifiedUs.length,
            trainingEquitySymbolsWithRows: dataset.symbolsWithRows,
            etfRowsExcluded: verifiedUs.length - equities.length - 1,
            sourceFiles: dataset.sourceHashes
        },
        labels: { type: 'binary direction by adjusted closing price sign', horizonsSessions: HORIZONS, exactZeroReturnsSkipped: true },
        features: FEATURE_NAMES,
        training: { folds: WINDOWS.map(([start, end]) => `${start}-${end}`), window: ROLLING_5Y ? 'five calendar years before each validation window (expanding if history starts later)' : 'expanding', maximumHorizonPurgeSessions: PURGE_SESSIONS, maximumFitRowsPerFold: MAX_FIT_ROWS, standardization: 'fit within each training fold; validation uses training mean and standard deviation', logistic: { l2: 1, iterations: FIT_ITERATIONS, learningRate: 0.12 } },
        dataLimitations: [
            'Only daily bars are available in this local corpus; no intraday training was performed.',
            'Historical universe is a current selected symbol list, not point-in-time listings; delisted stocks are absent and survivor-selection bias remains.',
            'ADR/common-share status is not independently resolved for every ticker.',
            'Validation ends in 2023 because 2024 onward was previously inspected; these folds are development evidence, not an untouched final holdout.',
            'This run is local and exploratory. It does not resolve Yahoo rights for retaining weights or showing predictions in Portfolio Pro.'
        ],
        finalHoldout2024OnwardRead: false,
        folds: foldResults,
        aggregateDevelopmentValidation: aggregateMetrics,
        promotionGatesPassed: false,
        weightsSaved: false
    };
    fs.mkdirSync(OUTPUT_DIR, { recursive: true });
    fs.writeFileSync(OUTPUT_FILE, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    process.stdout.write(`Wrote ${path.relative(ROOT, OUTPUT_FILE)}\n`);
    process.stdout.write(`Symbols with usable rows: ${dataset.symbolsWithRows}/${equities.length}; source rows: ${dataset.samples.length}\n`);
    process.stdout.write(`${JSON.stringify(aggregateMetrics, null, 2)}\n`);
}

main();
