'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const DEVELOPMENT_CUTOFF = '2026-05-12T00:00:00.000Z';
const HOLDOUT_START = '2026-05-12';
const HOLDOUT_END_EXCLUSIVE = '2026-10-03';
const EXPECTED_EQUITIES = 70;
const SOURCE_PATHS = Object.freeze({
    baseManifest: 'data/ta/incoming/alpaca-sip-multiasset/2026-10-04T14-27-58-250Z/manifest.json',
    expandedManifest: 'data/ta/incoming/alpaca-sip-expanded/2026-10-04/manifest.json',
    priorDevelopment: 'data/ta/us-model-exploratory/expanded-two-stage-sip-2026-10-04T22-47-35-744Z.json',
    priorHoldout: 'data/ta/us-model-exploratory/expanded-final-holdout-sip-2026-10-04T23-22-04-519Z.json',
    priorContext: 'data/ta/us-model-exploratory/researched-context-report.json',
    breakoutReport: 'data/ta/us-model-exploratory/expert-breakout-report.json',
    pullbackReport: 'data/ta/us-model-exploratory/expert-pullback-report-one-position-v1.json',
    quoteManifest: 'data/ta/incoming/alpaca-sip-quotes/2026-10-05T03-21-32-396Z/manifest.json',
    corporateActionManifest: 'data/ta/incoming/alpaca-corporate-actions/2026-10-05/manifest-v2.json'
});

const MODEL_CODE_PATHS = Object.freeze([
    'scripts/ta-data/train-short-term.js',
    'scripts/ta-data/train-researched-context.js',
    'scripts/ta-data/three-state-model.js',
    'scripts/ta-data/ml/core.js',
    'services/ta/shortTermForecastLabels.js',
    'services/ta/shortTermForecastDataset.js',
    'services/ta/features.js',
    'services/ta/indicators.js',
    'services/ta/structure.js',
    'services/ta/patterns.js',
    'services/ta/timeframes.js',
    'data/ta/us-model-exploratory/train-expanded-experiment.js',
    'data/ta/us-model-exploratory/train-expanded-two-stage.js'
]);

const CANDIDATES = Object.freeze([
    { id: 'C01', model: 'logistic', featurePack: 'F0', horizonMinutes: 15, history: 'expanding' },
    { id: 'C02', model: 'logistic', featurePack: 'F1', horizonMinutes: 15, history: 'expanding' },
    { id: 'C03', model: 'logistic', featurePack: 'F2', horizonMinutes: 15, history: 'expanding' },
    { id: 'C04', model: 'logistic', featurePack: 'F3', horizonMinutes: 15, history: 'expanding' },
    { id: 'C05', model: 'small_gbm', featurePack: 'F0', horizonMinutes: 15, history: 'expanding' },
    { id: 'C06', model: 'small_gbm', featurePack: 'F1', horizonMinutes: 15, history: 'expanding' },
    { id: 'C07', model: 'small_gbm', featurePack: 'F2', horizonMinutes: 15, history: 'expanding' },
    { id: 'C08', model: 'small_gbm', featurePack: 'F3', horizonMinutes: 15, history: 'expanding' },
    { id: 'C09', model: 'logistic', featurePack: 'inner_selected', horizonMinutes: 30, history: 'expanding' },
    { id: 'C10', model: 'small_gbm', featurePack: 'inner_selected', horizonMinutes: 30, history: 'expanding' },
    { id: 'C11', model: 'logistic', featurePack: 'F3', horizonMinutes: 15, history: 'rolling_2y' },
    { id: 'C12', model: 'small_gbm', featurePack: 'F3', horizonMinutes: 15, history: 'rolling_5y' }
]);

function readJson(root, relativePath) {
    const fullPath = resolveInsideRoot(root, relativePath);
    return JSON.parse(fs.readFileSync(fullPath, 'utf8'));
}

function resolveInsideRoot(root, relativePath) {
    if (typeof relativePath !== 'string' || !relativePath.trim()) throw new TypeError('Source path is required');
    const absoluteRoot = path.resolve(root);
    const fullPath = path.resolve(absoluteRoot, relativePath);
    const relative = path.relative(absoluteRoot, fullPath);
    if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
        throw new Error('Source path must name a file inside the project root: ' + relativePath);
    }
    if (/(^|[\/])\.env(?:\.|$)/i.test(relative) || /(?:^|[\/])secrets?(?:[\/]|$)/i.test(relative)) {
        throw new Error('Credential or secret files cannot be included in a source snapshot');
    }
    return fullPath;
}

function sha256File(filePath) {
    const hash = crypto.createHash('sha256');
    hash.update(fs.readFileSync(filePath));
    return hash.digest('hex');
}

function createSourceSnapshot(root, sources) {
    if (!Array.isArray(sources)) throw new TypeError('Sources must be an array');
    const ids = new Set();
    const files = sources.map((source) => {
        if (!source || typeof source.id !== 'string' || !source.id.trim()) throw new TypeError('Every source needs an id');
        if (ids.has(source.id)) throw new Error('Duplicate source id: ' + source.id);
        ids.add(source.id);
        const fullPath = resolveInsideRoot(root, source.path);
        if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) throw new Error('Missing source file: ' + source.path);
        const actualSha256 = sha256File(fullPath);
        const expectedSha256 = source.expectedSha256 || null;
        if (expectedSha256 && !/^[a-f0-9]{64}$/i.test(expectedSha256)) throw new TypeError('Invalid manifest SHA-256 for ' + source.id);
        const manifestHashMatches = expectedSha256 ? actualSha256.toLowerCase() === expectedSha256.toLowerCase() : null;
        if (manifestHashMatches === false) throw new Error('Source hash mismatch for ' + source.id + ': ' + source.path);
        return {
            id: source.id,
            path: source.path.split(path.sep).join('/'),
            bytes: fs.statSync(fullPath).size,
            sha256: actualSha256,
            manifestSha256: expectedSha256,
            manifestHashMatches
        };
    }).sort((a, b) => a.path.localeCompare(b.path) || a.id.localeCompare(b.id));
    return {
        schemaVersion: 'short-term-model-source-snapshot-v1',
        algorithm: 'SHA-256',
        fileCount: files.length,
        totalBytes: files.reduce((total, file) => total + file.bytes, 0),
        files
    };
}

function buildProtocol(input) {
    if (!input || typeof input !== 'object') throw new TypeError('Protocol input is required');
    const candidates = input.candidates ?? input.training?.candidates;
    const candidateLimit = input.candidateLimit ?? input.training?.candidateLimit;
    if (!Array.isArray(candidates) || !candidates.length || candidates.length > candidateLimit) {
        throw new RangeError('Candidate count must be positive and within the frozen candidate limit');
    }
    const candidateIds = candidates.map((candidate) => typeof candidate === 'string' ? candidate : candidate?.id);
    if (candidateIds.some((id) => typeof id !== 'string' || !id) || new Set(candidateIds).size !== candidateIds.length) {
        throw new Error('Candidate ids must be present and unique');
    }
    const dataCutoffExclusive = input.dataCutoffExclusive ?? input.source?.developmentCutoffExclusive;
    const cutoffMs = Date.parse(dataCutoffExclusive || '');
    const holdoutStartMs = Date.parse((input.historicalHoldout?.start || '') + 'T00:00:00.000Z');
    if (!Number.isFinite(cutoffMs) || !Number.isFinite(holdoutStartMs) || cutoffMs > holdoutStartMs) {
        throw new Error('Development data cutoff overlaps the known historical holdout');
    }
    if (!input.historicalHoldout?.previouslyEvaluated) {
        throw new Error('Previously evaluated historical holdout must be recorded as seen');
    }
    return {
        ...input,
        dataCutoffExclusive,
        candidates,
        candidateLimit,
        candidateCount: candidates.length,
        candidateIds,
        frozen: true
    };
}

function buildTrialLedger(priorTrials) {
    if (!Array.isArray(priorTrials)) throw new TypeError('Prior trials must be an array');
    const ids = new Set();
    return priorTrials.map((trial) => {
        if (!trial || !trial.id || ids.has(trial.id)) throw new Error('Prior trial ids must be present and unique');
        ids.add(trial.id);
        return {
            ...trial,
            holdoutStatus: trial.evaluatedStart && trial.evaluatedEndExclusive
                ? 'seen_by_prior_evaluation'
                : 'development_only',
            weightsRetained: false,
            appForecastApproved: false
        };
    });
}

function collectProjectSources(root) {
    const sources = [];
    const add = (id, relativePath, expectedSha256 = null) => sources.push({ id, path: relativePath, expectedSha256 });
    const files = new Set();
    const addUnique = (id, relativePath, expectedSha256 = null) => {
        if (files.has(relativePath)) return;
        files.add(relativePath);
        add(id, relativePath, expectedSha256);
    };
    for (const [id, relativePath] of Object.entries(SOURCE_PATHS)) addUnique(id, relativePath);
    for (const relativePath of MODEL_CODE_PATHS) addUnique('code:' + relativePath, relativePath);

    const base = readJson(root, SOURCE_PATHS.baseManifest);
    const expanded = readJson(root, SOURCE_PATHS.expandedManifest);
    if (base.provider !== 'Alpaca' || expanded.provider !== 'Alpaca' || base.feed !== 'sip' || expanded.feed !== 'sip'
        || base.timeframe !== '5Min' || expanded.timeframe !== '5Min' || base.adjustment !== 'split' || expanded.adjustment !== 'split') {
        throw new Error('Frozen input manifests do not share the expected Alpaca SIP 5-minute split-adjusted protocol');
    }
    const equityUniverse = expanded.universe?.equities;
    if (!Array.isArray(equityUniverse) || equityUniverse.length !== EXPECTED_EQUITIES || new Set(equityUniverse).size !== EXPECTED_EQUITIES) {
        throw new Error('Expanded manifest must declare exactly 70 unique equities');
    }
    const listedEquities = [...base.symbols.filter((item) => item.group === 'us-listed-equity'),
        ...expanded.symbols.filter((item) => item.group === 'us-listed-equity')];
    if (new Set(listedEquities.map((item) => item.symbol)).size !== EXPECTED_EQUITIES
        || equityUniverse.some((symbol) => !listedEquities.some((item) => item.symbol === symbol))) {
        throw new Error('Combined source manifests do not cover the declared 70-equity universe exactly');
    }

    addUnique('base:calendar', 'data/ta/incoming/alpaca-sip-multiasset/2026-10-04T14-27-58-250Z/calendar.json');
    addUnique('base:dataset-qc', 'data/ta/incoming/alpaca-sip-multiasset/2026-10-04T14-27-58-250Z/dataset-qc.json');
    addUnique('expanded:dataset-qc', 'data/ta/incoming/alpaca-sip-expanded/2026-10-04/dataset-qc.json');
    const basePerYear = new Map((base.stats?.perYear || []).map((item) => ['bars-' + item.year + '.jsonl', item.sha256]));
    for (const relativePath of base.files) {
        addUnique('base:' + relativePath, 'data/ta/incoming/alpaca-sip-multiasset/2026-10-04T14-27-58-250Z/' + relativePath,
            basePerYear.get(relativePath) || null);
    }
    const baseSymbols = new Set(base.symbols.map((item) => item.symbol));
    for (const item of base.symbols) {
        const relativePath = 'data/ta/incoming/alpaca-sip-expanded/2026-10-04/symbols-development/' + item.symbol + '.jsonl';
        addUnique('development-partition:' + item.symbol, relativePath);
    }
    for (const item of expanded.symbols) {
        const relativePath = 'data/ta/incoming/alpaca-sip-expanded/2026-10-04/symbols/' + item.file;
        addUnique('expanded:' + item.symbol, relativePath, item.sha256);
    }
    if (![...baseSymbols].every((symbol) => fs.existsSync(resolveInsideRoot(root,
        'data/ta/incoming/alpaca-sip-expanded/2026-10-04/symbols-development/' + symbol + '.jsonl')))) {
        throw new Error('A derived pre-holdout development partition is missing');
    }

    const quoteManifest = readJson(root, SOURCE_PATHS.quoteManifest);
    if (quoteManifest.rights?.rawDataSharedExternally !== false || quoteManifest.rights?.appForecastApproved !== false) {
        throw new Error('Quote sample rights or app scope changed; review before freezing');
    }
    addUnique('quotes:sample', 'data/ta/incoming/alpaca-sip-quotes/2026-10-05T03-21-32-396Z/quotes.jsonl', quoteManifest.output?.sha256);
    const actionManifest = readJson(root, SOURCE_PATHS.corporateActionManifest);
    addUnique('corporate-actions:audit', 'data/ta/incoming/alpaca-corporate-actions/2026-10-05/' + actionManifest.dataFile,
        actionManifest.dataSha256);
    return { sources, equityCount: equityUniverse.length, base, expanded, quoteManifest, actionManifest };
}

function collectPriorTrials(root) {
    const priorHoldout = readJson(root, SOURCE_PATHS.priorHoldout);
    const priorDevelopment = readJson(root, SOURCE_PATHS.priorDevelopment);
    const priorContext = readJson(root, SOURCE_PATHS.priorContext);
    const breakout = readJson(root, SOURCE_PATHS.breakoutReport);
    const pullback = readJson(root, SOURCE_PATHS.pullbackReport);
    const holdoutStart = priorHoldout.protocol?.evaluationData?.match(/Signals from (\d{4}-\d{2}-\d{2})/i)?.[1];
    if (holdoutStart !== HOLDOUT_START) throw new Error('Prior holdout start date does not match the existing evaluation report');
    if (priorHoldout.protocol?.executionCostsIncluded === true) throw new Error('Unexpected holdout cost protocol');
    return buildTrialLedger([
        { id: 'prior-two-stage-historical-holdout', report: SOURCE_PATHS.priorHoldout, objective: priorHoldout.objective,
            evaluatedStart: HOLDOUT_START, evaluatedEndExclusive: HOLDOUT_END_EXCLUSIVE, usedForFit: false,
            usedForSelection: false, note: 'Baseline labels on this historical interval were already observed.' },
        { id: 'prior-expanded-two-stage-development', report: SOURCE_PATHS.priorDevelopment, objective: priorDevelopment.protocol?.target,
            validationStart: priorDevelopment.protocol?.validation, usedForFit: true, usedForSelection: true },
        { id: 'prior-researched-market-context-development', report: SOURCE_PATHS.priorContext, objective: priorContext.protocol?.target,
            validationStart: priorContext.protocol?.validation, usedForFit: true, usedForSelection: true },
        { id: 'prior-breakout-setup-development', report: SOURCE_PATHS.breakoutReport, objective: breakout.protocol?.setup,
            validationStart: breakout.protocol?.validation, usedForFit: true, usedForSelection: true },
        { id: 'prior-pullback-setup-development', report: SOURCE_PATHS.pullbackReport, objective: pullback.protocol?.setup,
            validationStart: pullback.protocol?.validation, usedForFit: true, usedForSelection: true }
    ]);
}

function makeProjectProtocol(createdAt, projectInputs) {
    const rightsBasis = projectInputs.expanded.rights?.basis;
    if (typeof rightsBasis !== 'string' || !/user-reported/i.test(rightsBasis)) {
        throw new Error('Data rights basis is absent from the local source manifest');
    }
    return buildProtocol({
        schemaVersion: 'private-us-setup-net-outcome-protocol-v1',
        protocolVersion: 'us-setup-net-outcome-pilot-v1',
        createdAt,
        status: 'frozen_for_pilot_before_new_candidate_training',
        dataRights: {
            basis: rightsBasis,
            scope: 'Private local U.S. common-stock research; raw provider data and supporting correspondence are not sent externally.',
            modelWeightsRetained: false,
            appForecastApproved: false
        },
        cohort: {
            equityCount: EXPECTED_EQUITIES,
            universePointInTimeComplete: false,
            delistedComplete: false,
            symbols: [...projectInputs.expanded.universe.equities].sort(),
            note: 'Fixed selected cohort; results do not generalize automatically to all or delisted U.S. equities.'
        },
        source: {
            provider: 'Alpaca', feed: 'sip', interval: '5Min', adjustment: 'split', session: 'RTH America/New_York',
            requestedFrom: projectInputs.expanded.coverage?.requestedFrom,
            actualInputSourceFiles: projectInputs.expanded.symbols.length + projectInputs.base.symbols.length,
            developmentCutoffExclusive: DEVELOPMENT_CUTOFF,
            rawFileHashesVerifiedAgainstManifests: true,
            derivedOldSymbolPartitions: 'symbols-development; generated from base annual JSONL inputs and truncated at the development cutoff by the frozen cohort builder.'
        },
        target: {
            inputIntervalMinutes: 5,
            horizonMinutes: [15, 30],
            primary: 'net_R_positive',
            secondary: 'target_before_stop',
            setupFamilies: ['breakout_retest', 'trend_pullback', 'level_rejection'],
            setupRules: {
                breakout_retest: {
                    reference: 'previous 20 completed 5-minute bars high/low',
                    breakoutCloseBufferAtr: 0.1,
                    retestWindowBars: 6,
                    retestDistanceAtr: 0.25,
                    confirmation: 'close back beyond broken level in breakout direction'
                },
                trend_pullback: {
                    trend: 'EMA20 above/below EMA50 with EMA20 slope over 3 bars in same direction',
                    touchWindowBars: 3,
                    ema20TouchDistanceAtr: 0.25,
                    confirmation: 'close beyond prior bar high/low in trend direction'
                },
                level_rejection: {
                    level: 'latest confirmed wing-5 pivot within preceding 50 bars',
                    touchDistanceAtr: 0.25,
                    candleRule: 'rejection wick at least body size and close back away from level',
                    zeroBody: 'use verified tick size or reject the event'
                },
                tradePlan: {
                    stopBufferAtr: 0.1,
                    plannedEntry: 'signal bar close',
                    targetInitialRiskMultiple: 1.5,
                    exit: 'first stop/target/timeout; stop-first if both touched; flatten before session close'
                }
            },
            outcomeEntry: 'next_5m_bar_open_proxy; this is not a guaranteed fill',
            plannedEntryAndRiskKnownAtSignal: true,
            noFillOutcome: 'net_R=0; keep the signal and count it in opportunity probabilities, report separately from executed-trade win rate',
            ambiguousOHLCOrder: 'stop_first',
            positionPolicy: 'one open position per symbol per horizon, enforced separately by each evaluated policy',
            setupParameterStatus: 'predeclared pilot hypotheses; values are operational definitions, not universal technical-analysis standards or evidence of profitability.'
        },
        execution: {
            roundTripCostScenariosBps: [0, 5, 10],
            primaryAssumedRoundTripCostBps: 5,
            quoteSampleRows: projectInputs.quoteManifest.output?.rowCount,
            quoteSampleSymbols: projectInputs.quoteManifest.output?.symbols,
            quoteSampleUse: 'Descriptive spread calibration only; no fill or queue simulator; sample cannot represent all instruments or dates.',
            shortSide: 'Research-only until point-in-time borrow availability, fees, and executable fills are available.'
        },
        splits: {
            outerWindows: 6,
            outerUse: 'Historical diagnostics only; previous baselines have already exposed portions of prior periods.',
            innerSessionFractions: { fit: 0.6, tune: 0.2, calibration: 0.1, policy: 0.1 },
            sharedDateBoundariesAcrossSymbols: true,
            purgeRule: 'labelEndAt must be strictly earlier than the next split start',
            keepLatestProspectivePeriodForShadow: true
        },
        training: {
            candidates: CANDIDATES,
            candidateLimit: 12,
            featurePacks: {
                F0: 'existing 40 technical/context/structure features plus signal-time plan side, risk ATR, reward/risk, and time-of-day',
                F1: 'F0 plus setup id, confirmation age, invalidation distance, breakout/retest strength, and prior-session same-clock-slot relative volume',
                F2: 'F1 plus causal confirmed double top/bottom, compression/triangle, flag/pullback, rectangle/breakout/retest geometry and failed states',
                F3: 'F2 plus the existing 28 SPY, selected-sample breadth, and GLD/SLV/USO proxy context features'
            },
            learnerConfigurations: {
                logistic: { l2: 0.01, learningRate: 0.05, maxIterations: 500, relativeLossChange: 0.000001, patience: 10 },
                smallGbm: { learningRate: 0.08, maxRounds: 64, maxThresholds: 12, minLeafFraction: 0.005, earlyStoppingPatience: 8 },
                benchmarkRows: 200000,
                costLimitations: 'Observed quote sample is sparse; primary training/evaluation uses declared 5 bps scenarios, not per-event fill simulation.'
            },
            labelCostsDuringProbabilityFit: '5 bps primary; report 0/5/10 bps outcomes and do not use zero-cost direction labels as net-EV model targets',
            thresholdsSelectedFrom: 'policy split only',
            noCandidatePassPolicy: 'return no trade and report no model promotion'
        },
        metrics: {
            primary: ['session-level net expectancy after cost', 'coverage', 'number of executed trades', 'paired session return CI'],
            secondary: ['Brier', 'log loss', 'AUC', 'precision by calibrated probability bin', 'balanced accuracy'],
            bootstrap: { unit: 'session across all symbols', blockSessions: 20, resamples: 2000, seed: 20261005 },
            promotionGates: {
                minClosedExecutedTrades: 500,
                minSessions: 60,
                foldsWithPositiveNetEV: 4,
                positiveNetEVLower95CiAtBps: [5, 10],
                pairedPortfolioImprovementLower95CiVsRuleOnly: 'positive',
                noMaterialNegativeRegime: true
            }
        },
        historicalHoldout: {
            start: HOLDOUT_START,
            endExclusive: HOLDOUT_END_EXCLUSIVE,
            previouslyEvaluated: true,
            priorEvaluation: SOURCE_PATHS.priorHoldout,
            useForNewFitting: false,
            useForNewCalibration: false,
            useForNewThresholdSelection: false,
            status: 'seen_by_prior_baseline; not globally untouched'
        }
    });
}

function buildProjectFreeze({ root = path.resolve(__dirname, '../../..'), createdAt = new Date().toISOString() } = {}) {
    const projectInputs = collectProjectSources(root);
    const sourceSnapshot = createSourceSnapshot(root, projectInputs.sources);
    const protocol = makeProjectProtocol(createdAt, projectInputs);
    const priorTrials = collectPriorTrials(root);
    return { protocol, sourceSnapshot, priorTrials, projectInputs };
}

function writeFreezeArtifacts(root, freeze) {
    const outputDirectory = 'data/ta/model-improvement';
    const outputPath = resolveInsideRoot(root, outputDirectory);
    fs.mkdirSync(outputPath, { recursive: true });
    const targets = [
        ['protocol-v1.json', freeze.protocol],
        ['source-snapshot.json', freeze.sourceSnapshot]
    ];
    for (const [name] of targets) {
        const filePath = path.join(outputPath, name);
        if (fs.existsSync(filePath)) throw new Error('Refusing to overwrite frozen artifact: ' + filePath);
    }
    for (const [name, value] of targets) {
        fs.writeFileSync(path.join(outputPath, name), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
    }
    const ledgerPath = path.join(outputPath, 'trial-ledger.jsonl');
    const lines = freeze.priorTrials.map((trial) => JSON.stringify(trial)).join('\n') + '\n';
    fs.writeFileSync(ledgerPath, lines, { flag: 'wx' });
    return { protocol: path.relative(root, path.join(outputPath, targets[0][0])).split(path.sep).join('/'),
        snapshot: path.relative(root, path.join(outputPath, targets[1][0])).split(path.sep).join('/'),
        trialLedger: path.relative(root, ledgerPath).split(path.sep).join('/') };
}

function main(argv = process.argv.slice(2)) {
    const rootIndex = argv.indexOf('--root');
    const root = rootIndex >= 0 ? path.resolve(argv[rootIndex + 1] || '') : path.resolve(__dirname, '../../..');
    const dryRun = argv.includes('--dry-run');
    const freeze = buildProjectFreeze({ root });
    const outputs = dryRun ? null : writeFreezeArtifacts(root, freeze);
    process.stdout.write(JSON.stringify({
        status: dryRun ? 'inputs_verified_dry_run' : 'protocol_frozen',
        protocolVersion: freeze.protocol.protocolVersion,
        candidateCount: freeze.protocol.candidateCount,
        equityCount: freeze.protocol.cohort.equityCount,
        sourceFileCount: freeze.sourceSnapshot.fileCount,
        sourceBytes: freeze.sourceSnapshot.totalBytes,
        sourceHashesMatchingManifests: freeze.sourceSnapshot.files.filter((file) => file.manifestHashMatches === true).length,
        priorTrialsRecorded: freeze.priorTrials.length,
        historicalHoldoutAlreadyEvaluated: freeze.protocol.historicalHoldout.previouslyEvaluated,
        appForecastApproved: freeze.protocol.dataRights.appForecastApproved,
        outputs
    }, null, 2) + '\n');
}

if (require.main === module) {
    try {
        main();
    } catch (error) {
        process.stderr.write((error.stack || error.message || String(error)) + '\n');
        process.exitCode = 1;
    }
}

module.exports = { buildProtocol, buildProjectFreeze, buildTrialLedger, createSourceSnapshot, sha256File };
