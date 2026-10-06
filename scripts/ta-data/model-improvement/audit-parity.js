'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { buildFeatureSeries } = require('../../../services/ta/features');
const indicators = require('../../../services/ta/indicators');
const { findConfirmedPivots } = require('../../../services/ta/patterns');
const { buildShortTermSetups } = require('../../../services/ta/shortTermSetups');
const { buildShortTermSetupFeatures } = require('../../../services/ta/shortTermSetupFeatures');
const { CONTEXT_FEATURES, FEATURE_VERSION, FEATURES, STRUCTURE_FEATURES, buildCompleted15mContext, confirmedTechnicalStructure } = require('../train-short-term');
const {
    chooseSourceFile, makeSessionMap, newYorkDateAndMinute, readSymbolBars, resolveInsideRoot, validatePrivateLocalRights
} = require('./build-events');

const BAR_INTERVAL_MS = 5 * 60 * 1000;
const EVENT_MANIFEST_PATH = 'data/ta/model-improvement/events-v1/manifest.json';
const DEFAULT_OUTPUT_PATH = 'data/ta/model-improvement/parity-report.json';
const STORED_TO_SHARED_FIELDS = Object.freeze([
    ['sideLong', 'side_long'], ['sideShort', 'side_short'],
    ['setupBreakoutRetest', 'setup_breakout_retest'], ['setupTrendPullback', 'setup_trend_pullback'],
    ['setupLevelRejection', 'setup_level_rejection'], ['riskAtr', 'risk_atr'],
    ['rewardRisk', 'reward_risk'], ['minutesFromOpen', 'minutes_since_rth_open']
]);

function sha256(value) {
    return crypto.createHash('sha256').update(value).digest('hex');
}

function readJsonInside(root, relativePath) {
    return JSON.parse(fs.readFileSync(resolveInsideRoot(root, relativePath), 'utf8'));
}

function parseVerifiedJson(bytes, expectedSha256) {
    if (!/^[a-f0-9]{64}$/i.test(expectedSha256 || '') || sha256(bytes) !== expectedSha256.toLowerCase()) {
        throw new Error('Referenced frozen manifest SHA-256 mismatch');
    }
    return JSON.parse(bytes.toString('utf8'));
}

function readVerifiedJson(root, relativePath, expectedSha256) {
    return parseVerifiedJson(fs.readFileSync(resolveInsideRoot(root, relativePath)), expectedSha256);
}

function verifyFrozenSetupMetadata(root, source) {
    const spec = readJsonInside(root, source.setupSpecPath);
    const codeHash = sha256(fs.readFileSync(resolveInsideRoot(root, spec.implementation?.path)));
    if (codeHash !== source.setupCodeSha256 || codeHash !== spec.implementation?.sha256 || codeHash !== spec.hashes?.codeSha256) {
        throw new Error('Frozen setup code SHA-256 mismatch');
    }
    const protocolPayload = JSON.parse(JSON.stringify(spec));
    const expectedProtocolHash = protocolPayload.hashes?.protocolSha256;
    delete protocolPayload.hashes.protocolSha256;
    const protocolHash = sha256(Buffer.from(JSON.stringify(protocolPayload), 'utf8'));
    if (protocolHash !== source.setupProtocolSha256 || protocolHash !== expectedProtocolHash) {
        throw new Error('Frozen setup protocol SHA-256 mismatch');
    }
}

function resolveEventShardPath(root, manifestRelativePath) {
    const eventRoot = resolveInsideRoot(root, path.dirname(EVENT_MANIFEST_PATH));
    const filePath = resolveInsideRoot(root, path.join(path.dirname(EVENT_MANIFEST_PATH), manifestRelativePath));
    const relative = path.relative(eventRoot, filePath);
    if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
        throw new Error('Event shard path must stay inside the event dataset directory');
    }
    const segments = relative.split(path.sep);
    let current = eventRoot;
    for (const segment of segments) {
        current = path.join(current, segment);
        try {
            if (fs.lstatSync(current).isSymbolicLink()) throw new Error('Event shard path cannot contain a symlink');
        } catch (error) {
            if (error.code === 'ENOENT') break;
            throw error;
        }
    }
    if (fs.existsSync(filePath)) {
        const realRoot = fs.realpathSync(eventRoot), realFile = fs.realpathSync(filePath);
        const normalize = (value) => process.platform === 'win32' ? path.resolve(value).toLowerCase() : path.resolve(value);
        if (normalize(filePath) !== normalize(realFile)) throw new Error('Event shard path cannot resolve through a symlink');
        const realRelative = path.relative(realRoot, realFile);
        if (!realRelative || realRelative === '..' || realRelative.startsWith('..' + path.sep) || path.isAbsolute(realRelative)) {
            throw new Error('Event shard path resolves outside the event dataset directory');
        }
    }
    return filePath;
}

function splitBoundsAt(bars, signalIndex) {
    let start = 0, end = bars.length - 1;
    for (let index = 1; index <= signalIndex; index++) {
        const previousTime = Date.parse(bars[index - 1].timestamp), currentTime = Date.parse(bars[index].timestamp);
        const previousDate = newYorkDateAndMinute(previousTime).date, currentDate = newYorkDateAndMinute(currentTime).date;
        if (previousDate === currentDate && currentTime - previousTime !== BAR_INTERVAL_MS) start = index;
    }
    for (let index = signalIndex + 1; index < bars.length; index++) {
        const previousTime = Date.parse(bars[index - 1].timestamp), currentTime = Date.parse(bars[index].timestamp);
        const previousDate = newYorkDateAndMinute(previousTime).date, currentDate = newYorkDateAndMinute(currentTime).date;
        if (previousDate === currentDate && currentTime - previousTime !== BAR_INTERVAL_MS) { end = index - 1; break; }
    }
    return { start, end };
}

function technicalFeaturesAt(symbol, bars, index) {
    const featuresByBar = buildFeatureSeries({ symbol, market: 'US', bars });
    const atr = indicators.atr(bars, 14), pivots = findConfirmedPivots(bars, 5);
    const contextBars = buildCompleted15mContext(bars);
    const signalCloseMs = Date.parse(bars[index].timestamp) + BAR_INTERVAL_MS;
    let contextBar = null;
    for (const item of contextBars) {
        if (item.timestampMs > signalCloseMs) break;
        contextBar = item;
    }
    if (contextBar && signalCloseMs - contextBar.timestampMs > 30 * 60 * 1000) contextBar = null;
    const structure = confirmedTechnicalStructure(bars, atr, pivots, index);
    const raw = Object.fromEntries(FEATURES.map((name) => {
        if (name === 'roc3') {
            const prior = index >= 3 ? bars[index - 3].close : null;
            return [name, prior > 0 ? bars[index].close / prior - 1 : null];
        }
        if (CONTEXT_FEATURES.includes(name)) return [name, contextBar?.features?.[name] ?? null];
        if (STRUCTURE_FEATURES.includes(name)) return [name, structure[name] ?? 0];
        const value = featuresByBar.features[name]?.[index];
        return [name, Number.isFinite(value) ? Number(value) : null];
    }));
    return raw;
}

function latestShardBySymbol(eventManifest, symbolLimit) {
    const known = new Set(eventManifest.source.symbols.map((item) => item.symbol).sort().slice(0, symbolLimit));
    const latest = new Map();
    for (const shard of eventManifest.eventShards) {
        const match = /^symbol=([A-Z][A-Z0-9.-]{0,14})\/session=\d{4}-\d{2}-\d{2}\.jsonl$/.exec(shard.path || '');
        if (match && known.has(match[1])) latest.set(match[1], shard);
    }
    if (latest.size !== known.size) throw new Error('The stored event dataset lacks a shard for one or more selected symbols');
    return [...latest.entries()].sort(([a], [b]) => a.localeCompare(b));
}

function readShard(root, manifestEntry) {
    const filePath = resolveEventShardPath(root, manifestEntry.path);
    const bytes = fs.readFileSync(filePath);
    const actualHash = sha256(bytes);
    if (actualHash !== manifestEntry.sha256) throw new Error(`Stored event shard hash mismatch: ${manifestEntry.path}`);
    return bytes.toString('utf8').split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
}

function closeEnough(a, b) {
    return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= Math.max(1e-8, Number.EPSILON * Math.max(1, Math.abs(a), Math.abs(b)) * 16);
}

function verifyStoredEventIdentity(row, event) {
    if (event.type !== row.setupId || event.side !== row.side || event.signalIndex !== row.signalBarIndex
        || event.anchorIndex !== row.anchorIndex || (event.breakoutIndex ?? null) !== (row.breakoutIndex ?? null)) {
        throw new Error('Regenerated event identity differs from stored setup fields');
    }
    const comparable = {
        anchorPrice: event.anchorPrice ?? event.level,
        invalidationLevel: event.invalidationLevel,
        plannedEntry: event.plannedEntry, stop: event.stop, target: event.target, initialRisk: event.initialRisk
    };
    for (const [name, value] of Object.entries(comparable)) {
        if (!closeEnough(value, row[name])) throw new Error(`Stored event ${name} differs from the causal T21 setup builder`);
    }
    return true;
}

function reconstructSetupEvent(row, bars) {
    const prefix = bars.slice(0, row.signalBarIndex + 1);
    const generated = buildShortTermSetups({ interval: '5m', bars: prefix, closedBarCount: prefix.length });
    const event = generated.events.find((candidate) => candidate.signalIndex === row.signalBarIndex
        && candidate.type === row.setupId && candidate.side === row.side && candidate.anchorIndex === row.anchorIndex
        && (candidate.breakoutIndex ?? null) === (row.breakoutIndex ?? null)
        && closeEnough(candidate.anchorPrice ?? candidate.level, row.anchorPrice)
        && closeEnough(candidate.invalidationLevel, row.invalidationLevel));
    if (!event) throw new Error(`Stored event does not reproduce from the causal T21 setup builder for ${row.symbol}`);
    verifyStoredEventIdentity(row, event);
    return { ...event, symbol: row.symbol };
}

function latestContextTimestamp(bars, signalIndex) {
    const signalCloseMs = Date.parse(bars[signalIndex].timestamp) + BAR_INTERVAL_MS;
    const contexts = buildCompleted15mContext(bars.slice(0, signalIndex + 1));
    let latest = null;
    for (const item of contexts) {
        if (item.timestampMs > signalCloseMs) break;
        latest = item;
    }
    return latest && signalCloseMs - latest.timestampMs <= 30 * BAR_INTERVAL_MS
        ? new Date(latest.timestampMs).toISOString() : null;
}

function inputForRoute({ root, row, bars, technicalFeatures, sourceManifest, calendarSessions, runtimeShape }) {
    const signalBar = bars[row.signalBarIndex], session = calendarSessions.get(row.sessionDate);
    if (!signalBar || !session) throw new Error(`Stored event references a missing bar or calendar session for ${row.symbol}`);
    const signalCutoff = Date.parse(signalBar.timestamp) + BAR_INTERVAL_MS;
    if (new Date(signalCutoff).toISOString() !== row.signalAt || signalBar.sessionDate !== row.sessionDate) {
        throw new Error(`Stored event signal cutoff does not align with its source bar for ${row.symbol}`);
    }
    const event = reconstructSetupEvent(row, bars);
    const closedBarCount = row.signalBarIndex + 1;
    const firstLookbackIndex = row.signalBarIndex - 199;
    const sessionBoundsByDate = Object.fromEntries([...new Set(bars.slice(firstLookbackIndex, row.signalBarIndex + 1).map((bar) => bar.sessionDate))]
        .map((date) => {
            const sessionForDate = calendarSessions.get(date);
            if (!sessionForDate) throw new Error(`No frozen calendar session for ${row.symbol} lookback date ${date}`);
            return [date, { openMinute: sessionForDate.openMinute, closeMinute: sessionForDate.closeMinute }];
        }));
    const technicalBars = runtimeShape ? bars.slice(splitBoundsAt(bars, row.signalBarIndex).start, splitBoundsAt(bars, row.signalBarIndex).end + 1) : bars.slice(0, closedBarCount);
    const technicalIndex = runtimeShape ? row.signalBarIndex - splitBoundsAt(bars, row.signalBarIndex).start : technicalBars.length - 1;
    return {
        symbol: row.symbol,
        expectedFeed: sourceManifest.feed,
        interval: '5m',
        bars: runtimeShape ? bars : bars.slice(0, closedBarCount),
        closedBarCount,
        event,
        technicalFeatures,
        technicalFeatureProvenance: {
            symbol: row.symbol, provider: 'Alpaca', feed: sourceManifest.feed, adjustment: sourceManifest.adjustment,
            interval: '5m', asOf: row.signalAt, context15AsOf: latestContextTimestamp(technicalBars, technicalIndex),
            featureVersion: FEATURE_VERSION
        },
        marketContextFeatures: null,
        sourceContext: {
            symbol: row.symbol,
            provider: sourceManifest.provider,
            feed: sourceManifest.feed,
            adjustment: sourceManifest.adjustment,
            interval: '5m',
            sessionDate: row.sessionDate,
            sessionOpenMinute: session.openMinute,
            sessionCloseMinute: session.closeMinute,
            sessionBoundsByDate,
            asOf: row.signalAt
        }
    };
}

function roundStored(value) {
    return Number.isFinite(value) ? Number(value.toFixed(8)) : null;
}

function verifyVectorParity(left, right) {
    if (JSON.stringify(left.featureNames) !== JSON.stringify(right.featureNames)) return { errors: 1, maxAbsoluteError: null };
    if (left.featureVector.length !== right.featureVector.length || left.availabilityVector.length !== right.availabilityVector.length) {
        return { errors: 1, maxAbsoluteError: null };
    }
    let errors = 0, maxAbsoluteError = 0;
    for (let index = 0; index < left.featureVector.length; index++) {
        if (left.availabilityVector[index] !== right.availabilityVector[index]) { errors++; continue; }
        const a = left.featureVector[index], b = right.featureVector[index];
        if (a == null || b == null) {
            if (a !== b) errors++;
            continue;
        }
        const delta = Math.abs(a - b);
        maxAbsoluteError = Math.max(maxAbsoluteError, delta);
        if (delta > 1e-9) errors++;
    }
    return { errors, maxAbsoluteError };
}

function verifyStoredSetupFields(row, output) {
    const mismatches = [];
    for (const [storedName, sharedName] of STORED_TO_SHARED_FIELDS) {
        const expected = roundStored(row.features?.[storedName]);
        const actual = roundStored(output.features?.[sharedName]);
        if (expected == null || actual == null || Math.abs(expected - actual) > 1e-9) mismatches.push(storedName);
    }
    return mismatches;
}

function chooseSampleRow(rows, bars, calendarSessions) {
    for (const row of rows) {
        if (!Number.isInteger(row.signalBarIndex) || row.signalBarIndex < 199 || row.signalBarIndex >= bars.length
            || row.featureVersion !== 'setup-context-v1' || row.featureCutoffAt !== row.signalAt) continue;
        const bounds = splitBoundsAt(bars, row.signalBarIndex);
        if (row.signalBarIndex - bounds.start + 1 < 200 || !calendarSessions.has(row.sessionDate)) continue;
        return row;
    }
    return null;
}

async function auditStoredParity({ root = path.resolve(__dirname, '../../..'), symbols = 5, outputPath = DEFAULT_OUTPUT_PATH } = {}) {
    if (!Number.isInteger(symbols) || symbols < 1 || symbols > 10) throw new RangeError('--symbols must be an integer between 1 and 10 for a bounded local audit');
    const eventManifest = readJsonInside(root, EVENT_MANIFEST_PATH);
    const rights = validatePrivateLocalRights(eventManifest);
    if (!rights.eligible || eventManifest.status !== 'private_local_research_labels_not_release_approved') {
        throw new Error(`Stored-event audit blocked by local rights gate: ${rights.reasons.join(', ')}`);
    }
    const sourceManifest = readVerifiedJson(root, eventManifest.source.manifestPath, eventManifest.source.manifestSha256);
    const sourceSnapshot = readVerifiedJson(root, eventManifest.source.sourceSnapshotPath, eventManifest.source.sourceSnapshotSha256);
    const protocol = readVerifiedJson(root, eventManifest.source.protocolPath, eventManifest.source.protocolSha256);
    const calendar = readVerifiedJson(root, eventManifest.source.calendarPath, eventManifest.source.calendarSha256);
    verifyFrozenSetupMetadata(root, eventManifest.source);
    if (sourceManifest.provider !== eventManifest.source.provider || sourceManifest.feed !== eventManifest.source.feed
        || sourceManifest.adjustment !== eventManifest.source.adjustment || sourceManifest.timeframe !== eventManifest.source.interval) {
        throw new Error('Frozen source manifest metadata differs from the event manifest');
    }
    const calendarSessions = makeSessionMap(calendar);
    const cutoffMs = Date.parse(protocol.source?.developmentCutoffExclusive || '');
    if (!Number.isSafeInteger(cutoffMs)) throw new Error('The frozen development cutoff is missing or invalid');
    const samples = [];
    let vectorErrors = 0, storedFieldMismatches = 0, totalFeatureValues = 0, maxAbsoluteError = 0;
    for (const [symbol, shard] of latestShardBySymbol(eventManifest, symbols)) {
        const shardRows = readShard(root, shard);
        const source = chooseSourceFile(root, symbol, sourceManifest, sourceSnapshot);
        const loaded = await readSymbolBars(root, source, symbol, cutoffMs, calendarSessions);
        const sourceEntry = eventManifest.source.symbols.find((item) => item.symbol === symbol);
        if (!sourceEntry || sourceEntry.sha256 !== loaded.actualHash) throw new Error(`Source hash differs from the event dataset manifest for ${symbol}`);
        const row = chooseSampleRow(shardRows, loaded.bars, calendarSessions);
        if (!row || row.sourceHash !== loaded.actualHash) throw new Error(`No causal event sample with matching source hash was found for ${symbol}`);
        const bounds = splitBoundsAt(loaded.bars, row.signalBarIndex);
        const prefixSegment = loaded.bars.slice(bounds.start, row.signalBarIndex + 1);
        const runtimeSegment = loaded.bars.slice(bounds.start, bounds.end + 1);
        const prefixTechnical = technicalFeaturesAt(symbol, prefixSegment, prefixSegment.length - 1);
        const runtimeTechnical = technicalFeaturesAt(symbol, runtimeSegment, row.signalBarIndex - bounds.start);
        const offlineOutput = buildShortTermSetupFeatures(inputForRoute({
            root, row, bars: loaded.bars, technicalFeatures: prefixTechnical, sourceManifest,
            calendarSessions, runtimeShape: false
        }));
        const runtimeOutput = buildShortTermSetupFeatures(inputForRoute({
            root, row, bars: loaded.bars, technicalFeatures: runtimeTechnical, sourceManifest,
            calendarSessions, runtimeShape: true
        }));
        if (offlineOutput.status !== 'features_ready' || runtimeOutput.status !== 'features_ready') {
            throw new Error(`Feature replay blocked for ${symbol}: ${offlineOutput.reasonCode}/${runtimeOutput.reasonCode}`);
        }
        const parity = verifyVectorParity(offlineOutput, runtimeOutput);
        vectorErrors += parity.errors;
        totalFeatureValues += offlineOutput.featureVector.length;
        maxAbsoluteError = Math.max(maxAbsoluteError, parity.maxAbsoluteError || 0);
        const fieldMismatches = verifyStoredSetupFields(row, offlineOutput);
        storedFieldMismatches += fieldMismatches.length;
        const prefixBytes = JSON.stringify(loaded.bars.slice(0, row.signalBarIndex + 1));
        samples.push({
            symbol, eventId: row.eventId, sessionDate: row.sessionDate, signalAt: row.signalAt,
            eventShardPath: shard.path, eventShardSha256: shard.sha256, sourceSha256: loaded.actualHash,
            closedPrefixSha256: sha256(prefixBytes), featureVectorSha256: sha256(JSON.stringify(offlineOutput.featureVector)),
            featureCount: offlineOutput.featureVector.length, offlineRuntimeValueErrors: parity.errors,
            storedSetupFieldMismatches: fieldMismatches.length, sourceBarIndex: row.signalBarIndex,
            patternAvailability: offlineOutput.limitations
        });
    }
    const report = {
        reportVersion: 'us-short-term-feature-parity-v1',
        status: vectorErrors === 0 && storedFieldMismatches === 0 ? 'passed_bounded_audit' : 'failed',
        generatedAt: new Date().toISOString(),
        scope: {
            symbolsRequested: symbols, symbolsAudited: samples.length,
            eventRowsAudited: samples.length, featureValuesCompared: totalFeatureValues,
            eventDatasetSchemaVersion: eventManifest.schemaVersion,
            storedFeatureVersion: eventManifest.labelProtocol?.featureVersion || 'unknown',
            sharedFeatureSchemaVersion: 'short-term-setup-pattern-v1',
            sampledLatestNonEmptyShard: true, fullDatasetAudited: false,
            eventRowsWereRewritten: false,
            marketContextSourceRowsPersisted: false,
            rights: { use: eventManifest.rights.use, externalSharing: false, modelWeightsRetained: false, appForecastApproved: false }
        },
        checks: {
            frozenInputIntegrity: {
                result: 'passed',
                verified: ['source_manifest_sha256', 'source_snapshot_sha256', 'protocol_sha256', 'calendar_sha256',
                    'setup_code_sha256', 'setup_protocol_sha256', 'event_shard_sha256', 'bar_source_sha256']
            },
            offlineRuntimeFeatureOrderAndValues: { errors: vectorErrors, tolerance: 1e-9, maxAbsoluteError },
            storedSetupFeatureParity: { errors: storedFieldMismatches, fieldsPerEvent: STORED_TO_SHARED_FIELDS.length, tolerance: 1e-9 },
            futureDataCutoff: { result: 'passed_for_audited_signal_prefixes', auditedPrefixes: samples.length },
            staleFeedAndSessionBoundaries: { result: 'covered_by_unit_tests', daylightSaving: true, sameSessionGaps: true, exchangeSessionClose: true },
            trainedProbability: { computed: false }
        },
        limitations: [
            'This is a deterministic bounded sample from the latest non-empty stored shard for each selected symbol, not a full 4.6-million-row audit.',
            'T22 stored shards still use setup-context-v1 and do not persist F0-F3; parity replays signal-time source bars and computes the shared v1 feature pack locally.',
            'The existing 28-feature SPY/selected-70/GLD/SLV/USO context pack is absent from T22 event rows, so this audit keeps that pack unavailable and does not claim context-value coverage.',
            'The audit records hashes and aggregate errors only; it does not retain raw rows, model weights, or probabilities.'
        ],
        samples
    };
    const fullOutputPath = resolveInsideRoot(root, outputPath);
    fs.mkdirSync(path.dirname(fullOutputPath), { recursive: true });
    fs.writeFileSync(fullOutputPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    return report;
}

async function main(argv = process.argv.slice(2)) {
    let symbols = 5, outputPath = DEFAULT_OUTPUT_PATH;
    for (let index = 0; index < argv.length; index++) {
        if (argv[index] === '--help' || argv[index] === '-h') {
            process.stdout.write('Usage: node scripts/ta-data/model-improvement/audit-parity.js [--symbols 1..10] [--out project-relative-path]\n');
            return;
        }
        if (argv[index] === '--symbols') {
            symbols = Number(argv[++index]);
            continue;
        }
        if (argv[index] === '--out') {
            outputPath = argv[++index];
            continue;
        }
        throw new Error(`Unknown argument: ${argv[index]}`);
    }
    const report = await auditStoredParity({ symbols, outputPath });
    process.stdout.write(`${JSON.stringify({ status: report.status, symbolsAudited: report.scope.symbolsAudited,
        featureValuesCompared: report.scope.featureValuesCompared,
        offlineRuntimeErrors: report.checks.offlineRuntimeFeatureOrderAndValues.errors,
        storedSetupFeatureErrors: report.checks.storedSetupFeatureParity.errors,
        reportPath: outputPath }, null, 2)}\n`);
    if (report.status !== 'passed_bounded_audit') process.exitCode = 1;
}

if (require.main === module) main().catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
});

module.exports = { STORED_TO_SHARED_FIELDS, auditStoredParity, parseVerifiedJson, resolveEventShardPath, splitBoundsAt,
    technicalFeaturesAt, verifyStoredEventIdentity, verifyStoredSetupFields, verifyVectorParity };
