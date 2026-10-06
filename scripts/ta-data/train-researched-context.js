'use strict';

const fs = require('node:fs');
const path = require('node:path');
const study = require('../../data/ta/us-model-exploratory/train-expanded-experiment');
const { fitTwoStageFold } = require('../../data/ta/us-model-exploratory/train-expanded-two-stage');
const { buildWalkForwardFolds } = require('./train-short-term');
const { sessionDateKey } = require('../../services/ta/timeframes');

const INPUT_REPORT_PATH = path.join(study.REPORT_ROOT, 'expanded-two-stage-sip-2026-10-04T22-47-35-744Z.json');
const PREVIOUS_CONTEXT_REPORT_PATH = path.join(study.REPORT_ROOT, 'market-context-report.json');
const OUTPUT_REPORT_PATH = path.join(study.REPORT_ROOT, 'researched-context-report.json');
const BAR_MS = 5 * 60 * 1000;
const ASSET_CONTEXT_SYMBOLS = Object.freeze(['GLD', 'SLV', 'USO']);
const RESEARCH_CONTEXT_FEATURES = Object.freeze([
    'spyReturn15m', 'spyReturn60m', 'spyRealizedVol60m', 'spyPrior20dReturn', 'spyPrior20dRealizedVol',
    'symbolRelativeReturn15m', 'spyReturn15mAvailable', 'spyReturn60mAvailable', 'spyPriorDailyContextAvailable',
    'sampleBreadthUp15m', 'sampleBreadthDown15m', 'sampleBreadthMedian15m', 'sampleBreadthDispersion15m',
    'sampleBreadthAboveEma20', 'sampleBreadthNScaled', 'sampleBreadthAvailable',
    'gldReturn15m', 'gldReturn60m', 'gld15mAvailable', 'gld60mAvailable',
    'slvReturn15m', 'slvReturn60m', 'slv15mAvailable', 'slv60mAvailable',
    'usoReturn15m', 'usoReturn60m', 'uso15mAvailable', 'uso60mAvailable'
]);

function buildSpyMarketContext(bars, dailyRegimeByDate = new Map()) {
    if (!Array.isArray(bars) || !(dailyRegimeByDate instanceof Map)) throw new TypeError('SPY bars and daily regime map are required');
    const contextBySignalClose = new Map();
    let segmentStart = 0, previousTimestamp = null, previousSessionDate = null;
    const closes = bars.map((bar) => Number(bar.close));
    for (let index = 0; index < bars.length; index++) {
        const bar = bars[index], timestampMs = Date.parse(bar.timestamp);
        if (!Number.isFinite(timestampMs) || !Number.isFinite(closes[index]) || closes[index] <= 0) continue;
        const sessionDate = sessionDateKey(Math.floor(timestampMs / 1000), 'America/New_York');
        if (sessionDate !== previousSessionDate || timestampMs - previousTimestamp !== BAR_MS) segmentStart = index;
        const returnAtLag = (lag) => index - lag >= segmentStart && closes[index - lag] > 0
            ? closes[index] / closes[index - lag] - 1 : null;
        const return15m = returnAtLag(3);
        const return60m = returnAtLag(12);
        let realizedVol60m = null;
        if (index - 12 >= segmentStart) {
            const returns = [];
            for (let cursor = index - 11; cursor <= index; cursor++) {
                if (closes[cursor - 1] <= 0) { returns.length = 0; break; }
                returns.push(Math.log(closes[cursor] / closes[cursor - 1]));
            }
            if (returns.length === 12) {
                const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length;
                realizedVol60m = Math.sqrt(returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / returns.length);
            }
        }
        const daily = dailyRegimeByDate.get(sessionDate);
        contextBySignalClose.set(timestampMs + BAR_MS, {
            sessionDate,
            return15m,
            return60m,
            realizedVol60m,
            prior20dReturn: daily?.return20 ?? null,
            prior20dRealizedVol: daily?.realizedVol20 ?? null
        });
        previousTimestamp = timestampMs;
        previousSessionDate = sessionDate;
    }
    return contextBySignalClose;
}

function featuresForRow(row, contextBySignalClose) {
    if (!row || !(contextBySignalClose instanceof Map)) throw new TypeError('A forecast row and SPY context map are required');
    const context = contextBySignalClose.get(Date.parse(row.signalTimestamp));
    const return15mAvailable = Number.isFinite(context?.return15m);
    const return60mAvailable = Number.isFinite(context?.return60m) && Number.isFinite(context?.realizedVol60m);
    const priorDailyContextAvailable = Number.isFinite(context?.prior20dReturn) && Number.isFinite(context?.prior20dRealizedVol);
    const symbolReturn15m = Number(row.rawFeatures?.roc3);
    return {
        spyReturn15m: return15mAvailable ? context.return15m : 0,
        spyReturn60m: return60mAvailable ? context.return60m : 0,
        spyRealizedVol60m: return60mAvailable ? context.realizedVol60m : 0,
        spyPrior20dReturn: priorDailyContextAvailable ? context.prior20dReturn : 0,
        spyPrior20dRealizedVol: priorDailyContextAvailable ? context.prior20dRealizedVol : 0,
        symbolRelativeReturn15m: return15mAvailable && Number.isFinite(symbolReturn15m) ? symbolReturn15m - context.return15m : 0,
        spyReturn15mAvailable: Number(return15mAvailable),
        spyReturn60mAvailable: Number(return60mAvailable),
        spyPriorDailyContextAvailable: Number(priorDailyContextAvailable)
    };
}

function buildSampleBreadth(rows) {
    const grouped = new Map();
    for (const row of rows) {
        const timestamp = Date.parse(row.signalTimestamp);
        const feature = row.rawFeatures || {};
        const roc = Number(feature.roc3), emaDistance = Number(feature.close_ema20_atr);
        if (!Number.isFinite(timestamp) || !Number.isFinite(roc) || !Number.isFinite(emaDistance)) continue;
        if (!grouped.has(timestamp)) grouped.set(timestamp, []);
        grouped.get(timestamp).push({ roc, emaDistance });
    }
    const breadth = new Map();
    for (const [timestamp, observations] of grouped) {
        const values = observations.map((item) => item.roc).sort((a, b) => a - b);
        const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
        const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
        const mid = Math.floor(values.length / 2);
        const median = values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
        breadth.set(timestamp, {
            up: values.filter((value) => value > 0).length / values.length,
            down: values.filter((value) => value < 0).length / values.length,
            median,
            dispersion: Math.sqrt(variance),
            aboveEma20: observations.filter((item) => item.emaDistance > 0).length / observations.length,
            nScaled: Math.min(1, observations.length / 70),
            available: observations.length >= 35
        });
    }
    return breadth;
}

function assetFeaturesForRow(row, assetContextBySymbol) {
    const output = {};
    for (const symbol of ASSET_CONTEXT_SYMBOLS) {
        const key = symbol.toLowerCase();
        const context = assetContextBySymbol.get(symbol)?.get(Date.parse(row.signalTimestamp));
        const return15m = Number.isFinite(context?.return15m);
        const return60m = Number.isFinite(context?.return60m);
        output[key + 'Return15m'] = return15m ? context.return15m : 0;
        output[key + 'Return60m'] = return60m ? context.return60m : 0;
        output[key + '15mAvailable'] = Number(return15m);
        output[key + '60mAvailable'] = Number(return60m);
    }
    return output;
}

function appendContextFeatures(rows, contextBySignalClose, breadthBySignalClose, assetContextBySymbol) {
    const originalWidth = rows[0]?.x?.length || 0;
    if (!originalWidth || rows.some((row) => !Array.isArray(row.x) || row.x.length !== originalWidth)) {
        throw new Error('Market-context augmentation requires equal-width feature rows');
    }
    for (const row of rows) {
        const time = Date.parse(row.signalTimestamp);
        const market = featuresForRow(row, contextBySignalClose);
        const breadth = breadthBySignalClose.get(time);
        const asset = assetFeaturesForRow(row, assetContextBySymbol);
        const sampleBreadth = {
            sampleBreadthUp15m: breadth?.available ? breadth.up : 0,
            sampleBreadthDown15m: breadth?.available ? breadth.down : 0,
            sampleBreadthMedian15m: breadth?.available ? breadth.median : 0,
            sampleBreadthDispersion15m: breadth?.available ? breadth.dispersion : 0,
            sampleBreadthAboveEma20: breadth?.available ? breadth.aboveEma20 : 0,
            sampleBreadthNScaled: breadth?.nScaled ?? 0,
            sampleBreadthAvailable: Number(Boolean(breadth?.available))
        };
        row.x.push(...RESEARCH_CONTEXT_FEATURES.map((name) => ({ ...market, ...sampleBreadth, ...asset })[name]));
    }
    return () => {
        for (const row of rows) row.x.length = originalWidth;
    };
}

function actionMetrics(result) {
    const metrics = result.classBalancedActionPolicy;
    return {
        observations: metrics.observations,
        accuracy: metrics.accuracy,
        balancedAccuracy: metrics.balancedAccuracy,
        macroF1: metrics.macroF1,
        recalls: metrics.recalls,
        confusionMatrix: metrics.confusionMatrix
    };
}

function aggregateActionMetrics(metricsList) {
    const confusion = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    let observations = 0;
    for (const metrics of metricsList) {
        if (!metrics) continue;
        observations += metrics.observations;
        for (let actual = 0; actual < 3; actual++) for (let predicted = 0; predicted < 3; predicted++) {
            confusion[actual][predicted] += metrics.confusionMatrix[actual][predicted];
        }
    }
    const totals = confusion.map((row) => row.reduce((sum, value) => sum + value, 0));
    const correct = confusion.reduce((sum, row, index) => sum + row[index], 0);
    const recalls = confusion.map((row, index) => totals[index] ? row[index] / totals[index] : null);
    return {
        observations,
        accuracy: observations ? correct / observations : null,
        balancedAccuracy: recalls.every(Number.isFinite) ? recalls.reduce((sum, value) => sum + value, 0) / 3 : null,
        recalls,
        confusionMatrix: confusion
    };
}

function aggregateProbabilityMetrics(list) {
    const valid = list.filter((item) => item && Number.isFinite(item.brier) && Number.isFinite(item.logLoss));
    const observations = valid.reduce((sum, item) => sum + item.observations, 0);
    const weighted = (key) => observations ? valid.reduce((sum, item) => sum + item[key] * item.observations, 0) / observations : null;
    const brier = weighted('brier'), classPriorBrier = weighted('classPriorBrier');
    return { observations, brier, logLoss: weighted('logLoss'), classPriorBrier,
        brierSkill: Number.isFinite(brier) && Number.isFinite(classPriorBrier) ? classPriorBrier - brier : null };
}

function verifyReference(manifest, report) {
    if (report.schemaVersion !== 'private-expanded-two-stage-multiasset-short-term-exploratory-v2'
        || report.source?.feed !== manifest.feed || report.source?.timeframe !== manifest.timeframe
        || report.source?.adjustment !== manifest.adjustment
        || report.source?.developmentBarsCutoffExclusive !== study.CUTOFF_UTC
        || !report.protocol?.validation?.toLowerCase().includes('six expanding chronological windows')) {
        throw new Error('Frozen development reference does not match the new experiment protocol');
    }
    const hashes = new Map(report.source.expandedSymbols.map((item) => [item.symbol, item.sha256]));
    for (const item of manifest.symbols) if (hashes.get(item.symbol) !== item.sha256) {
        throw new Error('Frozen source hash mismatch for ' + item.symbol);
    }
    return report.instruments?.equities?.validation?.folds || [];
}

async function main() {
    if (fs.existsSync(OUTPUT_REPORT_PATH)) throw new Error('Refusing to overwrite existing market-context report');
    const manifest = JSON.parse(fs.readFileSync(path.join(study.DATA_ROOT, 'manifest.json'), 'utf8'));
    const previous = JSON.parse(fs.readFileSync(INPUT_REPORT_PATH, 'utf8'));
    const referenceFolds = verifyReference(manifest, previous);
    const corporateActionManifestPath = path.resolve('data/ta/incoming/alpaca-corporate-actions/2026-10-05/manifest-v2.json');
    const corporateActionManifest = fs.existsSync(corporateActionManifestPath)
        ? JSON.parse(fs.readFileSync(corporateActionManifestPath, 'utf8')) : null;
    const previousContext = JSON.parse(fs.readFileSync(PREVIOUS_CONTEXT_REPORT_PATH, 'utf8'));
    if (previousContext.source?.developmentCutoffExclusive !== study.CUTOFF_UTC
        || previousContext.results?.folds?.length !== referenceFolds.length) {
        throw new Error('Previous SPY-context results do not match the frozen development folds');
    }
    await study.partitionExistingBars();
    const spyFile = path.join(study.DATA_ROOT, 'symbols', 'SPY.jsonl');
    const spyBars = await study.readSymbolBars('SPY', spyFile);
    const dailyRegimes = study.makeSpyRegimes(spyBars);
    const spyContext = buildSpyMarketContext(spyBars, dailyRegimes);
    const allManifestSymbols = [...study.oldManifest.symbols, ...manifest.symbols];
    const availableSymbols = new Set(allManifestSymbols.map((item) => item.symbol));
    const selectedAssetSymbols = ASSET_CONTEXT_SYMBOLS.filter((symbol) => availableSymbols.has(symbol));
    if (selectedAssetSymbols.length !== ASSET_CONTEXT_SYMBOLS.length) throw new Error('Required GLD/SLV/USO ETF proxy data is missing');
    const oldSymbolSet = new Set(study.oldManifest.symbols.map((item) => item.symbol));
    const assetContextBySymbol = new Map();
    for (const symbol of selectedAssetSymbols) {
        const filePath = oldSymbolSet.has(symbol)
            ? path.join(study.DATA_ROOT, 'symbols-development', symbol + '.jsonl')
            : path.join(study.DATA_ROOT, 'symbols', symbol + '.jsonl');
        const bars = await study.readSymbolBars(symbol, filePath);
        assetContextBySymbol.set(symbol, buildSpyMarketContext(bars, new Map()));
        process.stdout.write('Loaded ' + symbol + ' proxy context: ' + bars.length + ' bars\n');
        bars.length = 0;
    }
    const symbols = manifest.universe.equities;
    if (!Array.isArray(symbols) || symbols.length !== 70) throw new Error('Expected the frozen 70-symbol U.S. equity universe');
    const rows = await study.buildCohortRows('SPY market-context equities', symbols, manifest);
    const split = buildWalkForwardFolds(rows, { validationWindows: 6, devFraction: 0.95, purgeMinutes: 15 });
    if (split.reasonCode || split.folds.length !== referenceFolds.length) throw new Error('Frozen development folds are unavailable');

    const breadthContext = buildSampleBreadth(rows);
    const previousFoldById = new Map(previousContext.results.folds.map((fold) => [fold.id, fold]));
    const folds = [];
    for (const fold of split.folds) {
        const reference = referenceFolds.find((candidate) => candidate.id === fold.id);
        if (!reference || reference.validationStartDate !== fold.validationStartDate
            || reference.validationEndDateExclusive !== fold.validationEndDateExclusive
            || reference.validationRows !== fold.validation.length) throw new Error('Fold mismatch at ' + fold.id);
        const previousFold = previousFoldById.get(fold.id);
        if (!previousFold || previousFold.validationStartDate !== fold.validationStartDate
            || previousFold.validationEndDateExclusive !== fold.validationEndDateExclusive
            || previousFold.validationRows !== fold.validation.length) throw new Error('Prior SPY-context fold mismatch at ' + fold.id);
        process.stdout.write(fold.id + ': fitting combined SPY + selected-sample breadth + commodity-ETF-context model on '
            + fold.train.length + ' train / ' + fold.validation.length + ' validation rows\n');
        const allRows = [...fold.train, ...fold.validation];
        const restoreFeatures = appendContextFeatures(allRows, spyContext, breadthContext, assetContextBySymbol);
        let contextResult;
        try {
            contextResult = fitTwoStageFold(fold, dailyRegimes);
        } finally {
            restoreFeatures();
            allRows.length = 0;
        }
        const regimeAction = (result, dimension, key) => result.classBalancedActionPolicyByMarketRegime?.[dimension]?.[key] || null;
        const baseline = previousFold.globalModel;
        const spyCandidate = previousFold.spyMarketContextModel;
        folds.push({
            id: fold.id,
            validationStartDate: fold.validationStartDate,
            validationEndDateExclusive: fold.validationEndDateExclusive,
            trainingRows: fold.train.length,
            validationRows: fold.validation.length,
            baseline: {
                action: baseline.action,
                probability: baseline.probability,
                conditionalDirectionAuc: baseline.conditionalDirectionAuc,
                highVolatilityAction: baseline.highVolatilityAction,
                bearAction: baseline.bearAction,
                rangeAction: baseline.rangeAction,
                bullAction: baseline.bullAction
            },
            spyMarketContext: {
                action: spyCandidate.action,
                probability: spyCandidate.probability,
                conditionalDirectionAuc: spyCandidate.conditionalDirectionAuc,
                highVolatilityAction: spyCandidate.highVolatilityAction,
                bearAction: spyCandidate.bearAction,
                rangeAction: spyCandidate.rangeAction,
                bullAction: spyCandidate.bullAction
            },
            researchedContextModel: {
                action: actionMetrics(contextResult),
                probability: { observations: contextResult.combinedModel.observations, brier: contextResult.combinedModel.brier,
                    logLoss: contextResult.combinedModel.logLoss, classPriorBrier: contextResult.classPrior.brier,
                    brierSkill: contextResult.classPrior.brier - contextResult.combinedModel.brier },
                conditionalDirectionAuc: contextResult.conditionalDirectionModel.rocAuc,
                highVolatilityAction: regimeAction(contextResult, 'volatility', 'high'),
                bearAction: regimeAction(contextResult, 'trend', 'bear'),
                rangeAction: regimeAction(contextResult, 'trend', 'range'),
                bullAction: regimeAction(contextResult, 'trend', 'bull')
            }
        });
        if (global.gc) global.gc();
    }
    spyBars.length = 0;
    rows.length = 0;
    const summarizeDimension = (field) => ({
        globalModel: aggregateActionMetrics(folds.map((fold) => fold.globalModel[field])),
        spyMarketContextModel: aggregateActionMetrics(folds.map((fold) => fold.spyMarketContextModel[field]))
    });
    const report = {
        schemaVersion: 'private-us-equity-researched-context-development-v1',
        createdAt: new Date().toISOString(),
        status: 'development_only',
        source: { provider: manifest.provider, feed: manifest.feed, timeframe: manifest.timeframe,
            adjustment: manifest.adjustment, requestedFrom: manifest.coverage.requestedFrom,
            developmentCutoffExclusive: study.CUTOFF_UTC,
            spySha256: manifest.symbols.find((item) => item.symbol === 'SPY')?.sha256 || null,
            expandedEquitySymbolHashes: manifest.symbols.filter((item) => item.group === 'us-listed-equity')
                .map(({ symbol, sha256 }) => ({ symbol, sha256 })),
            referenceReport: path.basename(INPUT_REPORT_PATH),
            rightsBasis: 'User confirmed rights for local training in this conversation; support documents were not shared with AI.',
            contextSymbolHashes: selectedAssetSymbols.map((symbol) => ({ symbol,
                sha256: allManifestSymbols.find((item) => item.symbol === symbol)?.sha256 || null })),
            contextBarsEndBefore: study.CUTOFF_UTC,
            corporateActionAudit: corporateActionManifest ? {
                provider: corporateActionManifest.provider,
                startDate: corporateActionManifest.startDate,
                endDate: corporateActionManifest.endDate,
                returnedRows: corporateActionManifest.returnedRows,
                symbolsWithActions: corporateActionManifest.summary.symbolsWithActions,
                byType: corporateActionManifest.summary.byType,
                dataSha256: corporateActionManifest.dataSha256,
                usedAsModelFeature: false,
                exclusionReason: 'The endpoint supplies process/ex dates but not the historical timestamp at which each action became known; using current action records as forecast inputs would risk look-ahead.'
            } : null },
        protocol: { target: '15-minute US equity down/sideways/up outcome using the frozen label and 5-minute causal feature set',
            addedFeatures: RESEARCH_CONTEXT_FEATURES,
            benchmark: 'Compare the prior frozen baseline and SPY-context model against SPY 15m/60m returns and volatility, breadth of the selected 70-stock sample, and GLD/SLV/USO 15m/60m ETF proxy returns, all known at signal-bar close.',
            missingHistory: 'Zero-fill unavailable lookbacks and add explicit availability flags; breadth features are present only when at least 35 selected sample equities have same-timestamp rows. No future or cross-session bar is carried into intraday rolling features.',
            scopeLimits: 'Cross-sectional breadth is only for the selected fixed 70-name sample, not a full-market point-in-time breadth series. GLD/SLV/USO are ETF proxies, not spot/futures prices. The 2020+ Alpaca corporate-action records are coverage-audit metadata only because historical announcement-known timestamps are unavailable. No verified historical macro/earnings event archive or point-in-time/delisted-complete universe is present, so neither is modeled.',
            validation: 'Six expanding chronological development folds; common dates and labels; 15-minute purge; final holdout from 2026-05-12 is excluded.',
            candidateComparison: 'Compare the frozen base and SPY-context results from the prior report to a fresh identical two-stage fit with all researched context features; compare per-fold overall and market-regime metrics.',
            weightsRetained: false, rawRowsRetained: false, appForecastReady: false },
        results: { trainingRowsAcrossFolds: split.folds.reduce((sum, fold) => sum + fold.train.length, 0),
            validationFolds: folds.length,
            aggregate: { allRows: aggregateThreeWay(folds, 'action'), highVolatility: aggregateThreeWay(folds, 'highVolatilityAction'),
                bear: aggregateThreeWay(folds, 'bearAction'), range: aggregateThreeWay(folds, 'rangeAction'), bull: aggregateThreeWay(folds, 'bullAction'),
                probability: { baseline: aggregateProbabilityMetrics(folds.map((fold) => fold.baseline.probability)),
                    spyMarketContext: aggregateProbabilityMetrics(folds.map((fold) => fold.spyMarketContext.probability)),
                    researchedContextModel: aggregateProbabilityMetrics(folds.map((fold) => fold.researchedContextModel.probability)) } },
            folds },
        interpretation: 'Exploratory development comparison only. No model weights are retained or eligible for app forecasts; a later untouched holdout must confirm any apparent gain.'
    };
    await fs.promises.writeFile(OUTPUT_REPORT_PATH, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
    process.stdout.write(JSON.stringify({ status: report.status, reportPath: OUTPUT_REPORT_PATH,
        validationFolds: report.results.validationFolds,
        baseBalancedAccuracy: report.results.aggregate.allRows.baseline.balancedAccuracy,
        spyContextBalancedAccuracy: report.results.aggregate.allRows.spyMarketContext.balancedAccuracy,
        researchedContextBalancedAccuracy: report.results.aggregate.allRows.researchedContextModel.balancedAccuracy,
        baseHighVolBalancedAccuracy: report.results.aggregate.highVolatility.baseline.balancedAccuracy,
        researchedContextHighVolBalancedAccuracy: report.results.aggregate.highVolatility.researchedContextModel.balancedAccuracy,
        finalHoldoutPreservedFrom: study.HOLDOUT_START, weightsRetained: false }, null, 2) + '\n');
}

function aggregateThreeWay(folds, field) {
    const output = {};
    for (const model of ['baseline', 'spyMarketContext', 'researchedContextModel']) {
        output[model] = aggregateActionMetrics(folds.map((fold) => fold[model][field]));
    }
    return output;
}

if (require.main === module) main().catch((error) => {
    process.stderr.write(error.stack || error.message || String(error));
    process.exitCode = 1;
});

module.exports = { buildSampleBreadth, buildSpyMarketContext, featuresForRow };
