'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');

const { buildShortTermSetups } = require('../../../services/ta/shortTermSetups');
const { HORIZON_BARS, labelSetupOutcome } = require('../../../services/ta/setupOutcomeLabels');
const swing = require('../../../services/swingTrade');

const DEFAULT_PATHS = Object.freeze({
    manifest: 'data/ta/incoming/alpaca-sip-expanded/2026-10-04/manifest.json',
    sourceSnapshot: 'data/ta/model-improvement/source-snapshot.json',
    protocol: 'data/ta/model-improvement/protocol-v1.json',
    setupSpec: 'data/ta/model-improvement/setup-spec-v1.json',
    calendar: 'data/ta/incoming/alpaca-sip-multiasset/2026-10-04T14-27-58-250Z/calendar.json',
    output: 'data/ta/model-improvement/events-v1'
});
const SETUP_PRIORITY = Object.freeze({ breakout_retest: 0, trend_pullback: 1, level_rejection: 2 });
const NY_CLOCK = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});
const SHA256_RE = /^[a-f0-9]{64}$/i;

function resolveInsideRoot(root, relativePath) {
    if (typeof relativePath !== 'string' || !relativePath.trim()) throw new TypeError('A project-relative path is required');
    const absoluteRoot = path.resolve(root), fullPath = path.resolve(absoluteRoot, relativePath);
    const relative = path.relative(absoluteRoot, fullPath);
    if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
        throw new Error('Path must stay inside the project root: ' + relativePath);
    }
    return fullPath;
}

function assertSafeProjectPath(projectRoot, targetPath) {
    const absoluteRoot = path.resolve(projectRoot);
    const absoluteTarget = path.resolve(targetPath);
    const relative = path.relative(absoluteRoot, absoluteTarget);
    if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
        throw new Error('Output path must be a child of the project directory');
    }

    const realRoot = fs.realpathSync(absoluteRoot);
    const segments = relative.split(path.sep);
    let current = absoluteRoot;
    let missing = false;
    let leafInfo = null;
    for (let index = 0; index < segments.length; index++) {
        current = path.join(current, segments[index]);
        if (missing) continue;
        let info;
        try { info = fs.lstatSync(current); }
        catch (error) {
            if (error.code !== 'ENOENT') throw error;
            missing = true;
            continue;
        }
        if (info.isSymbolicLink()) throw new Error(`Output path contains a symlink or junction: ${current}`);
        if (index < segments.length - 1 && !info.isDirectory()) {
            throw new Error(`Output path parent is not a directory: ${current}`);
        }

        const realCurrent = fs.realpathSync(current);
        const expectedCurrent = path.resolve(realRoot, ...segments.slice(0, index + 1));
        const normalize = (value) => process.platform === 'win32' ? path.resolve(value).toLowerCase() : path.resolve(value);
        if (normalize(realCurrent) !== normalize(expectedCurrent)) {
            throw new Error(`Output path component resolves outside its intended location: ${current}`);
        }
        if (index === segments.length - 1) leafInfo = info;
    }
    return leafInfo;
}

function assertSafeStagingDirectory(projectRoot, stagingPath) {
    const info = assertSafeProjectPath(projectRoot, stagingPath);
    if (!info || !info.isDirectory()) throw new Error('Resume staging root is not a real directory');
    return fs.realpathSync(stagingPath);
}

function sha256File(filePath) {
    const hash = crypto.createHash('sha256');
    hash.update(fs.readFileSync(filePath));
    return hash.digest('hex');
}

function readJson(root, relativePath) {
    return JSON.parse(fs.readFileSync(resolveInsideRoot(root, relativePath), 'utf8'));
}

function collectExistingShards(stagingPath) {
    const existing = new Set();
    for (const symbolEntry of fs.readdirSync(stagingPath, { withFileTypes: true })) {
        if (symbolEntry.name === 'manifest.json' || symbolEntry.name === 'manifest.json.tmp') {
            if (!symbolEntry.isFile() || symbolEntry.isSymbolicLink()) {
                throw new Error(`Resume staging contains an unexpected manifest entry: ${symbolEntry.name}`);
            }
            continue;
        }
        if (!symbolEntry.isDirectory() || symbolEntry.isSymbolicLink() || !/^symbol=[A-Z][A-Z0-9.-]{0,14}$/.test(symbolEntry.name)) {
            throw new Error(`Resume staging contains an unexpected entry: ${symbolEntry.name}`);
        }
        const symbolPath = path.join(stagingPath, symbolEntry.name);
        for (const sessionEntry of fs.readdirSync(symbolPath, { withFileTypes: true })) {
            if (!sessionEntry.isFile() || sessionEntry.isSymbolicLink() || !/^session=\d{4}-\d{2}-\d{2}\.jsonl$/.test(sessionEntry.name)) {
                throw new Error(`Resume staging contains an unexpected shard entry: ${symbolEntry.name}/${sessionEntry.name}`);
            }
            existing.add(`${symbolEntry.name}/${sessionEntry.name}`);
        }
    }
    return existing;
}

function manifestsMatchForResume(existing, expected) {
    const normalize = (manifest) => {
        const value = JSON.parse(JSON.stringify(manifest));
        delete value.createdAt;
        delete value.resumedShardCount;
        return value;
    };
    return JSON.stringify(normalize(existing)) === JSON.stringify(normalize(expected));
}

function publishOutputManifest(stagingPath, expectedManifest) {
    const manifestPath = path.join(stagingPath, 'manifest.json');
    const tempPath = `${manifestPath}.tmp`;
    let publishedManifest = expectedManifest;

    if (fs.existsSync(manifestPath)) {
        const info = fs.lstatSync(manifestPath);
        if (!info.isFile() || info.isSymbolicLink()) throw new Error('Staged event manifest is not a regular file');
        let existingManifest;
        try { existingManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); }
        catch { throw new Error('Staged event manifest is unreadable; refusing to replace it'); }
        if (!manifestsMatchForResume(existingManifest, expectedManifest)) {
            throw new Error('Staged event manifest differs from regenerated content');
        }
        publishedManifest = existingManifest;
        if (fs.existsSync(tempPath)) {
            const tempInfo = fs.lstatSync(tempPath);
            if (!tempInfo.isFile() || tempInfo.isSymbolicLink()) throw new Error('Staged temporary manifest is not a regular file');
            fs.unlinkSync(tempPath);
        }
        return publishedManifest;
    }

    if (fs.existsSync(tempPath)) {
        const tempInfo = fs.lstatSync(tempPath);
        if (!tempInfo.isFile() || tempInfo.isSymbolicLink()) throw new Error('Staged temporary manifest is not a regular file');
        // All existing shards have been regenerated and hash-verified before this point.
        fs.unlinkSync(tempPath);
    }
    fs.writeFileSync(tempPath, `${JSON.stringify(expectedManifest, null, 2)}\n`, { flag: 'wx' });
    fs.renameSync(tempPath, manifestPath);
    return publishedManifest;
}

function writeOrVerifyShard(stagingPath, relativePath, contents, { resume = false, existingShards = new Set() } = {}) {
    if (!/^symbol=[A-Z][A-Z0-9.-]{0,14}\/session=\d{4}-\d{2}-\d{2}\.jsonl$/.test(relativePath)) {
        throw new Error('Event shard path is outside the frozen symbol/session layout');
    }
    const fullPath = path.join(stagingPath, ...relativePath.split('/'));
    const expectedHash = crypto.createHash('sha256').update(contents, 'utf8').digest('hex');
    if (fs.existsSync(fullPath)) {
        if (!resume || !existingShards.has(relativePath)) throw new Error(`Event shard already exists outside verified resume state: ${relativePath}`);
        if (sha256File(fullPath) !== expectedHash) throw new Error(`Existing event shard differs from regenerated content: ${relativePath}`);
        existingShards.delete(relativePath);
        return false;
    }
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, contents, { flag: 'wx' });
    return true;
}

function validatePrivateLocalRights(manifest) {
    const reasons = [];
    const rights = manifest?.rights;
    if (typeof rights?.basis !== 'string' || !/user-reported Alpaca Support permission for local model training/i.test(rights.basis)) {
        reasons.push('local_training_permission_unverified');
    }
    if (rights?.use !== 'Private exploratory training and validation on this computer only.') reasons.push('private_local_scope_unverified');
    if (rights?.externalSharing !== false) reasons.push('external_sharing_not_permitted');
    if (rights?.modelWeightsRetained !== false) reasons.push('model_weight_retention_not_permitted');
    if (rights?.appForecastApproved !== false) reasons.push('app_output_not_permitted');
    return { eligible: reasons.length === 0, reasons };
}

function verifyFrozenSetupSpec(root, specPath) {
    const spec = readJson(root, specPath);
    const codePath = resolveInsideRoot(root, spec.implementation?.path);
    const codeHash = sha256File(codePath);
    if (codeHash !== spec.implementation?.sha256 || codeHash !== spec.hashes?.codeSha256) {
        throw new Error('Frozen setup code hash does not match the setup spec');
    }
    const protocolPayload = JSON.parse(JSON.stringify(spec));
    const expectedProtocolHash = protocolPayload.hashes?.protocolSha256;
    delete protocolPayload.hashes.protocolSha256;
    const protocolHash = crypto.createHash('sha256').update(Buffer.from(JSON.stringify(protocolPayload), 'utf8')).digest('hex');
    if (!expectedProtocolHash || protocolHash !== expectedProtocolHash) throw new Error('Frozen setup protocol hash does not match the setup spec');
    return { spec, codeHash, protocolHash };
}

function minuteOfDay(value, label) {
    if (typeof value !== 'string' || !/^\d{2}:\d{2}$/.test(value)) throw new Error(`Invalid ${label} clock in exchange calendar`);
    const hour = Number(value.slice(0, 2)), minute = Number(value.slice(3));
    if (hour > 23 || minute > 59) throw new Error(`Invalid ${label} clock in exchange calendar`);
    return hour * 60 + minute;
}

function makeSessionMap(calendar) {
    if (!Array.isArray(calendar) || !calendar.length) throw new Error('Exchange calendar must be a non-empty session array');
    const result = new Map();
    for (const session of calendar) {
        const openMinute = minuteOfDay(session?.open, 'open'), closeMinute = minuteOfDay(session?.close, 'close');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(session?.date || '') || result.has(session.date)
            || closeMinute <= openMinute || (closeMinute - openMinute) % 5 !== 0) {
            throw new Error('Exchange calendar has an invalid or duplicate session');
        }
        result.set(session.date, { openMinute, closeMinute });
    }
    return result;
}

function newYorkDateAndMinute(epoch) {
    const parts = Object.fromEntries(NY_CLOCK.formatToParts(new Date(epoch)).map((part) => [part.type, part.value]));
    return {
        date: `${parts.year}-${parts.month}-${parts.day}`,
        minute: Number(parts.hour) * 60 + Number(parts.minute)
    };
}

function stableEventId(parts) {
    return crypto.createHash('sha256').update(parts.join('\0'), 'utf8').digest('hex');
}

function tradePlanRejection(event) {
    if (!event || !['long', 'short'].includes(event.side)) return 'invalid_side';
    for (const key of ['plannedEntry', 'stop', 'target', 'initialRisk']) {
        if (!Number.isFinite(event[key])) return `invalid_${key}`;
        if (event[key] <= 0) return key === 'target' ? 'nonpositive_target' : `nonpositive_${key}`;
    }
    const expectedRisk = Math.abs(event.plannedEntry - event.stop);
    const tolerance = Number.EPSILON * Math.max(1, Math.abs(event.plannedEntry), Math.abs(event.stop)) * 8;
    if (expectedRisk <= 0 || Math.abs(expectedRisk - event.initialRisk) > tolerance) return 'inconsistent_initial_risk';
    if (event.side === 'long' ? !(event.stop < event.plannedEntry && event.target > event.plannedEntry)
        : !(event.target < event.plannedEntry && event.stop > event.plannedEntry)) return 'invalid_trade_plan_direction';
    return null;
}

function buildEventRowsForSymbol({ symbol, bars, sourceHash, sessionByDate, sessionLastIndexByDate = new Map() } = {}) {
    if (typeof symbol !== 'string' || !/^[A-Z][A-Z0-9.-]{0,14}$/.test(symbol)) throw new TypeError('A valid US symbol is required');
    if (!SHA256_RE.test(sourceHash || '')) throw new TypeError('sourceHash must be a SHA-256 digest');
    if (!Array.isArray(bars) || !bars.length) throw new TypeError('A non-empty symbol bar series is required');
    const setupInput = bars.map((bar) => ({ ...bar, interval: '5m', complete: true }));
    const setups = buildShortTermSetups({ interval: '5m', bars: setupInput, closedBarCount: setupInput.length });
    const validationFailures = setups.rejections.filter((item) => [
        'bars_array_required', 'closed_bar_count_required', 'invalid_closed_bar_count', 'incomplete_closed_bar',
        'unsupported_interval', 'invalid_ohlc', 'invalid_timestamp', 'timestamp_timezone_required',
        'timestamp_not_interval_aligned', 'non_chronological_bars'
    ].includes(item.reason));
    if (validationFailures.length) throw new Error(`T21 rejected ${symbol} source bars: ${validationFailures[0].reason}`);
    const atr = swing.atr(setupInput, 14);
    const eventRows = [];
    const setupRejections = [...setups.rejections];
    const sameTimeCounts = new Map();
    const seenEventIds = new Set();
    const signalEvents = [...setups.events].sort((a, b) => a.confirmationIndex - b.confirmationIndex
        || SETUP_PRIORITY[a.type] - SETUP_PRIORITY[b.type] || a.side.localeCompare(b.side)
        || a.anchorIndex - b.anchorIndex || (a.level ?? a.anchorPrice) - (b.level ?? b.anchorPrice));

    for (const event of signalEvents) {
        const index = event.confirmationIndex;
        const bar = bars[index];
        const planRejection = tradePlanRejection(event);
        if (planRejection) {
            setupRejections.push({
                reason: planRejection, type: event.type, side: event.side,
                anchorIndex: event.anchorIndex, confirmationIndex: index,
                breakoutIndex: event.breakoutIndex ?? null
            });
            continue;
        }
        const sessionDate = bar.sessionDate;
        const session = sessionByDate.get(sessionDate);
        if (!session) throw new Error(`${symbol} signal refers to a date missing from the exchange calendar: ${sessionDate}`);
        const closeAt = Date.parse(event.confirmationTimestamp);
        const { date: closeDate, minute: closeMinute } = newYorkDateAndMinute(closeAt);
        if (closeDate !== sessionDate || closeMinute < session.openMinute || closeMinute > session.closeMinute) {
            throw new Error(`${symbol} signal timestamp is outside its declared regular session`);
        }
        const sameTimeKey = `${symbol}|${event.confirmationTimestamp}`;
        const priorityRank = sameTimeCounts.get(sameTimeKey) || 0;
        sameTimeCounts.set(sameTimeKey, priorityRank + 1);
        const atrAtSignal = atr[index];
        if (!Number.isFinite(atrAtSignal) || atrAtSignal <= 0) throw new Error(`${symbol} setup has no signal-time ATR`);
        const features = {
            sideLong: Number(event.side === 'long'),
            sideShort: Number(event.side === 'short'),
            setupBreakoutRetest: Number(event.type === 'breakout_retest'),
            setupTrendPullback: Number(event.type === 'trend_pullback'),
            setupLevelRejection: Number(event.type === 'level_rejection'),
            riskAtr: Number((event.initialRisk / atrAtSignal).toFixed(8)),
            rewardRisk: Number((Math.abs(event.target - event.plannedEntry) / event.initialRisk).toFixed(8)),
            minutesFromOpen: closeMinute - session.openMinute,
            minutesToClose: session.closeMinute - closeMinute
        };
        const sessionLastIndex = sessionLastIndexByDate.get(sessionDate) ?? null;
        for (const horizonBars of HORIZON_BARS) {
            const outcome = labelSetupOutcome({ bars, event, horizonBars, sessionLastIndex });
            const eventId = stableEventId([
                'us-short-term-outcome-v1', sourceHash, symbol, event.confirmationTimestamp,
                event.type, event.side, String(event.anchorIndex), String(event.breakoutIndex ?? ''),
                String(event.level ?? event.anchorPrice), String(horizonBars * 5)
            ]);
            if (seenEventIds.has(eventId)) throw new Error(`${symbol} generated a duplicate eventId for ${event.confirmationTimestamp}`);
            seenEventIds.add(eventId);
            eventRows.push({
                eventId, symbol, instrumentId: bar.instrumentId || null, sessionDate,
                setupId: event.type, side: event.side,
                signalBarIndex: index,
                signalAt: event.confirmationTimestamp, featureCutoffAt: event.confirmationTimestamp,
                anchorIndex: event.anchorIndex, anchorPrice: event.anchorPrice ?? event.level,
                breakoutIndex: event.breakoutIndex ?? null, invalidationLevel: event.invalidationLevel,
                sameTimestampPriorityRank: priorityRank, preferredAtTimestamp: priorityRank === 0,
                entryAt: outcome.entryAt, scheduledEntryAt: outcome.scheduledEntryAt,
                plannedEntry: event.plannedEntry, actualEntry: outcome.actualEntry,
                stop: event.stop, target: event.target, initialRisk: event.initialRisk,
                horizonMinutes: outcome.horizonMinutes,
                featureVersion: 'setup-context-v1', features,
                status: outcome.status, executed: outcome.executed,
                exitAt: outcome.exitAt, exitBarStartAt: outcome.exitBarStartAt,
                exitBarIndex: outcome.exitBarIndex, exitPrice: outcome.exitPrice,
                labelEndAt: outcome.labelEndAt, outcomeReason: outcome.outcomeReason,
                grossR: outcome.grossR, netRByCost: outcome.netRByCost,
                targetNetPositiveByCost: outcome.targetNetPositiveByCost,
                targetNetPositive: outcome.targetNetPositive, targetBeforeStop: outcome.targetBeforeStop,
                maeR: outcome.maeR, mfeR: outcome.mfeR,
                includeInExecutedWinRate: outcome.includeInExecutedWinRate,
                costAppliedOnce: outcome.costAppliedOnce, costSource: outcome.costSource,
                excursionMethod: outcome.excursionMethod || null,
                sourceHash
            });
        }
    }
    return { rows: eventRows, setupRejections, signalEventCount: setups.events.length };
}

function chooseSourceFile(root, symbol, expandedManifest, sourceSnapshot) {
    const prefix = 'data/ta/incoming/alpaca-sip-expanded/2026-10-04/';
    const developmentPath = `${prefix}symbols-development/${symbol}.jsonl`;
    const snapshotByPath = new Map(sourceSnapshot.files.map((item) => [item.path, item]));
    let selected = developmentPath;
    if (!fs.existsSync(resolveInsideRoot(root, selected))) {
        const entry = expandedManifest.symbols?.find((item) => item.symbol === symbol && item.group === 'us-listed-equity');
        if (!entry || typeof entry.file !== 'string') throw new Error(`No frozen bar file is declared for ${symbol}`);
        selected = `${prefix}symbols/${entry.file}`;
        const declaredHash = entry.sha256;
        if (!SHA256_RE.test(declaredHash || '')) throw new Error(`No valid provider-file hash is declared for ${symbol}`);
        const frozen = snapshotByPath.get(selected);
        if (!frozen || frozen.sha256 !== declaredHash) throw new Error(`Source snapshot and expanded manifest disagree for ${symbol}`);
    }
    const frozen = snapshotByPath.get(selected);
    if (!frozen || !SHA256_RE.test(frozen.sha256 || '')) throw new Error(`Source snapshot does not contain a hash for ${symbol}`);
    return { path: selected, expectedSha256: frozen.sha256, bytes: frozen.bytes };
}

async function readSymbolBars(root, source, symbol, cutoffMs, sessionByDate) {
    const fullPath = resolveInsideRoot(root, source.path);
    const input = fs.createReadStream(fullPath);
    const hash = crypto.createHash('sha256');
    input.on('data', (chunk) => hash.update(chunk));
    const lines = readline.createInterface({ input, crlfDelay: Infinity });
    const bars = [], sessionLastIndexByDate = new Map();
    let previousTimestamp = null, inputRows = 0, includedRows = 0;
    for await (const line of lines) {
        if (!line.trim()) continue;
        inputRows++;
        let row;
        try { row = JSON.parse(line); }
        catch { throw new Error(`${symbol} source contains invalid JSON at row ${inputRows}`); }
        if (row.symbol !== symbol) throw new Error(`${symbol} file contains a row for ${row.symbol || 'unknown symbol'}`);
        const timestampMs = typeof row.timestamp === 'string' ? Date.parse(row.timestamp) : NaN;
        if (!Number.isSafeInteger(timestampMs) || timestampMs % 300000 !== 0) throw new Error(`${symbol} source has an invalid five-minute timestamp at row ${inputRows}`);
        if (timestampMs >= cutoffMs) continue;
        if (previousTimestamp != null && timestampMs <= previousTimestamp) throw new Error(`${symbol} bars are duplicated or out of order at row ${inputRows}`);
        previousTimestamp = timestampMs;
        const prices = [row.open, row.high, row.low, row.close];
        if (!prices.every((value) => typeof value === 'number' && Number.isFinite(value) && value > 0)
            || row.high < Math.max(row.open, row.close) || row.low > Math.min(row.open, row.close) || row.high < row.low
            || typeof row.volume !== 'number' || !Number.isFinite(row.volume) || row.volume < 0) {
            throw new Error(`${symbol} source has invalid OHLCV at row ${inputRows}`);
        }
        const local = newYorkDateAndMinute(timestampMs), session = sessionByDate.get(local.date);
        if (!session || local.minute < session.openMinute || local.minute + 5 > session.closeMinute
            || (local.minute - session.openMinute) % 5 !== 0) {
            throw new Error(`${symbol} source bar is outside the frozen RTH calendar at row ${inputRows}`);
        }
        if (row.source && (row.source.provider !== 'Alpaca' || row.source.feed !== 'sip'
            || row.source.timeframe !== '5Min' || row.source.adjustment !== 'split')) {
            throw new Error(`${symbol} row provenance differs from the frozen SIP split-adjusted 5-minute input`);
        }
        const timestamp = new Date(timestampMs).toISOString();
        const bar = {
            symbol, instrumentId: row.instrumentId || null, timestamp, date: timestamp,
            open: row.open, high: row.high, low: row.low, close: row.close, volume: row.volume,
            interval: '5m', session: 'regular', sessionDate: local.date
        };
        bars.push(bar);
        includedRows++;
        if (local.minute === session.closeMinute - 5) sessionLastIndexByDate.set(local.date, bars.length - 1);
    }
    const actualHash = hash.digest('hex');
    if (actualHash !== source.expectedSha256) throw new Error(`${symbol} source SHA-256 does not match the frozen source snapshot`);
    if (!includedRows) throw new Error(`${symbol} has no bars before the frozen development cutoff`);
    return { bars, inputRows, includedRows, sessionLastIndexByDate, actualHash };
}

function parseArgs(args) {
    const options = { ...DEFAULT_PATHS };
    for (let index = 0; index < args.length; index++) {
        const arg = args[index];
        if (arg === '--help' || arg === '-h') return { help: true };
        if (arg === '--resume') { options.resume = true; continue; }
        if (!['--manifest', '--source-snapshot', '--protocol', '--setup-spec', '--calendar', '--out'].includes(arg)) {
            throw new Error(`Unknown argument: ${arg}`);
        }
        const value = args[++index];
        if (!value || value.startsWith('--')) throw new Error(`Missing value after ${arg}`);
        options[arg.slice(2).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())] = value;
    }
    return options;
}

async function buildEvents(options = {}) {
    const root = path.resolve(options.root || path.resolve(__dirname, '../../..'));
    const paths = { ...DEFAULT_PATHS, ...options };
    const manifest = readJson(root, paths.manifest);
    const rightsCheck = validatePrivateLocalRights(manifest);
    if (!rightsCheck.eligible) throw new Error(`Local event build blocked by rights gate: ${rightsCheck.reasons.join(', ')}`);
    if (manifest.provider !== 'Alpaca' || manifest.feed !== 'sip' || manifest.timeframe !== '5Min' || manifest.adjustment !== 'split') {
        throw new Error('Input manifest must declare Alpaca SIP split-adjusted five-minute bars');
    }
    const sourceSnapshot = readJson(root, paths.sourceSnapshot);
    if (!sourceSnapshot || !Array.isArray(sourceSnapshot.files) || manifest.universe?.equities?.length !== 70) {
        throw new Error('Frozen source snapshot and exact 70-equity universe are required');
    }
    const protocol = readJson(root, paths.protocol);
    const cutoff = protocol.source?.developmentCutoffExclusive;
    const cutoffMs = Date.parse(cutoff || '');
    if (!Number.isSafeInteger(cutoffMs) || !protocol.historicalHoldout?.previouslyEvaluated) {
        throw new Error('Frozen development cutoff and prior-holdout record are required');
    }
    const { spec, codeHash, protocolHash: setupProtocolHash } = verifyFrozenSetupSpec(root, paths.setupSpec);
    if (spec.status !== 'research_only_frozen_before_outcomes' || spec.scope?.market !== 'US equities' || spec.scope?.interval !== '5m') {
        throw new Error('T21 setup specification is not the frozen US-equity five-minute contract');
    }
    const calendar = readJson(root, paths.calendar);
    const sessionByDate = makeSessionMap(calendar);
    const outputPath = resolveInsideRoot(root, paths.output);
    const stagingPath = `${outputPath}.building`;
    const resume = options.resume === true;
    const outputInfo = assertSafeProjectPath(root, outputPath);
    const stagingInfo = assertSafeProjectPath(root, stagingPath);
    const stagingExists = Boolean(stagingInfo);
    if (outputInfo || (stagingExists && !resume)) throw new Error('Output exists or staging exists without --resume; refusing to overwrite it');
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    assertSafeProjectPath(root, path.dirname(outputPath));
    if (!stagingExists) fs.mkdirSync(stagingPath, { recursive: false });
    assertSafeStagingDirectory(root, stagingPath);
    const existingShards = stagingExists ? collectExistingShards(stagingPath) : new Set();

    const counts = {
        sourceBars: 0, signalEvents: 0, eventRows: 0, setupRejections: 0,
        setupRejectionsByReason: {}, byStatus: {}, byReason: {}, bySetup: {}, byHorizon: {}, bySymbol: {}
    };
    const files = [];
    const sourceFiles = [];
    let resumedShardCount = 0;
    try {
        for (const symbol of manifest.universe.equities) {
            const source = chooseSourceFile(root, symbol, manifest, sourceSnapshot);
            const loaded = await readSymbolBars(root, source, symbol, cutoffMs, sessionByDate);
            const built = buildEventRowsForSymbol({
                symbol, bars: loaded.bars, sourceHash: loaded.actualHash,
                sessionByDate, sessionLastIndexByDate: loaded.sessionLastIndexByDate
            });
            counts.sourceBars += loaded.includedRows;
            counts.signalEvents += built.signalEventCount;
            counts.eventRows += built.rows.length;
            counts.setupRejections += built.setupRejections.length;
            const symbolCounts = {
                bars: loaded.includedRows, signalEvents: built.signalEventCount, rows: built.rows.length,
                setupRejections: built.setupRejections.length, setupRejectionsByReason: {},
                byStatus: {}, byOutcomeReason: {}, byHorizonStatus: {}
            };
            for (const rejection of built.setupRejections) {
                byStatus(counts.setupRejectionsByReason, rejection.reason);
                byStatus(symbolCounts.setupRejectionsByReason, rejection.reason);
            }
            counts.bySymbol[symbol] = symbolCounts;
            const bySession = new Map();
            for (const row of built.rows) {
                byStatus(counts.byStatus, row.status);
                byStatus(counts.byReason, row.outcomeReason);
                byStatus(counts.bySetup, row.setupId);
                byStatus(counts.byHorizon, String(row.horizonMinutes));
                byStatus(symbolCounts.byStatus, row.status);
                byStatus(symbolCounts.byOutcomeReason, row.outcomeReason);
                byStatus(symbolCounts.byHorizonStatus, `${row.horizonMinutes}m:${row.status}`);
                if (!bySession.has(row.sessionDate)) bySession.set(row.sessionDate, []);
                bySession.get(row.sessionDate).push(JSON.stringify(row));
            }
            symbolCounts.censoringRate = symbolCounts.rows
                ? Number(((symbolCounts.byStatus.censored || 0) / symbolCounts.rows).toFixed(8)) : null;
            symbolCounts.noFillRate = symbolCounts.rows
                ? Number(((symbolCounts.byStatus.no_fill || 0) / symbolCounts.rows).toFixed(8)) : null;
            for (const [sessionDate, serializedRows] of bySession) {
                const directory = path.join(stagingPath, `symbol=${symbol}`);
                fs.mkdirSync(directory, { recursive: true });
                const relativePath = `symbol=${symbol}/session=${sessionDate}.jsonl`;
                const contents = `${serializedRows.join('\n')}\n`;
                if (!writeOrVerifyShard(stagingPath, relativePath, contents, { resume, existingShards })) resumedShardCount++;
                files.push({ path: relativePath, rows: serializedRows.length, sha256: crypto.createHash('sha256').update(contents, 'utf8').digest('hex') });
            }
            sourceFiles.push({ symbol, path: source.path, sha256: loaded.actualHash, inputRows: loaded.inputRows, developmentBars: loaded.includedRows });
        }
        if (existingShards.size) throw new Error(`Resume staging contains ${existingShards.size} shard(s) not produced by the current frozen inputs and code`);
        const manifestHash = sha256File(resolveInsideRoot(root, paths.manifest));
        const snapshotHash = sha256File(resolveInsideRoot(root, paths.sourceSnapshot));
        const protocolHash = sha256File(resolveInsideRoot(root, paths.protocol));
        const outputManifest = {
            schemaVersion: 'us-short-term-event-dataset-v1',
            status: 'private_local_research_labels_not_release_approved',
            createdAt: new Date().toISOString(),
            rights: {
                basis: manifest.rights.basis,
                use: manifest.rights.use,
                externalSharing: false,
                modelWeightsRetained: false,
                appForecastApproved: false
            },
            source: {
                provider: manifest.provider, feed: manifest.feed, interval: manifest.timeframe,
                adjustment: manifest.adjustment, session: 'regular America/New_York',
                developmentCutoffExclusive: cutoff,
                manifestPath: paths.manifest, manifestSha256: manifestHash,
                sourceSnapshotPath: paths.sourceSnapshot, sourceSnapshotSha256: snapshotHash,
                protocolPath: paths.protocol, protocolSha256: protocolHash,
                setupSpecPath: paths.setupSpec, setupCodeSha256: codeHash, setupProtocolSha256: setupProtocolHash,
                calendarPath: paths.calendar, calendarSha256: sha256File(resolveInsideRoot(root, paths.calendar)),
                symbolCount: sourceFiles.length, symbols: sourceFiles
            },
            labelProtocol: {
                setupProtocolVersion: spec.protocolVersion,
                horizons: HORIZON_BARS.map((bars) => ({ bars, minutes: bars * 5 })),
                entry: 'next bar open proxy only when the next expected five-minute interval exists in the same session',
                entryGap: 'no-fill if the entry open is at or through the frozen stop or target; no-fill if the next scheduled interval is missing; never move the stop, target, or initial risk',
                exit: 'stop/target are OHLC touch proxies; adverse stop gaps exit at the open; if one bar touches both stop and target, stop wins; target exits use the frozen target price',
                horizon: 'The entry bar is future bar one; 3 or 6 same-session bars end at 15 or 30 minutes. Flatten at a verified final regular-session bar when it precedes the horizon.',
                dataGap: 'Censor an executed event when a required future interval is missing before a known stop, target, or verified session close.',
                noFill: 'netRByCost is zero and targetNetPositive is false; exclude no-fill rows from executed-trade win-rate denominators.',
                invalidTradePlan: 'A T21 setup with non-finite/nonpositive entry, stop, target, or risk, inconsistent risk, or invalid side ordering is excluded from outcome rows and counted by reason.',
                costs: '0/5/10 bps all-in round-trip sensitivity from setupExecutionCosts.js; applied once at actual-entry notional.',
                targetNetPositive: 'Boolean netR > 0 by cost; targetNetPositive aliases the predeclared primary 5 bps scenario.',
                targetBeforeStop: 'True only when target is the first known threshold exit; stop-first on same-bar ambiguity.',
                excursions: 'MAE/MFE use the full OHLC envelope through the exit bar; intrabar ordering is unavailable.',
                featureVersion: 'setup-context-v1; only signal-time setup/side/risk/reward/session-clock values; F0 and pattern packs remain pending T23/T24.',
                potentialEvents: 'All candidate setup events are retained before policy execution; same-timestamp rank follows breakout_retest, trend_pullback, level_rejection.',
                positionScheduler: 'Not applied in this dataset; one-position-per-symbol/per-horizon scheduling belongs to candidate policy evaluation.',
                outcomesAreFeatures: false
            },
            counts,
            resumedShardCount,
            eventShardCount: files.length,
            eventShards: files.sort((a, b) => a.path.localeCompare(b.path))
        };
        const publishedManifest = publishOutputManifest(stagingPath, outputManifest);
        fs.renameSync(stagingPath, outputPath);
        return { outputPath, manifest: publishedManifest };
    } catch (error) {
        throw new Error(`${error.message}. Partial private research output, if any, remains isolated at ${stagingPath}; resume with --resume after resolving the cause.`);
    }
}

function byStatus(counts, key) { counts[key] = (counts[key] || 0) + 1; }

async function main() {
    const options = parseArgs(process.argv.slice(2));
    if (options.help) {
        process.stdout.write('Usage: node scripts/ta-data/model-improvement/build-events.js [--manifest path --source-snapshot path --protocol path --setup-spec path --calendar path --out path] [--resume]\n');
        return;
    }
    const result = await buildEvents(options);
    process.stdout.write(`${JSON.stringify({ outputPath: result.outputPath, counts: result.manifest.counts, eventShardCount: result.manifest.eventShardCount, rights: result.manifest.rights }, null, 2)}\n`);
}

if (require.main === module) {
    main().catch((error) => {
        process.stderr.write(`${error.message}\n`);
        process.exitCode = 1;
    });
}

module.exports = {
    assertSafeProjectPath, assertSafeStagingDirectory, buildEventRowsForSymbol, buildEvents, chooseSourceFile, collectExistingShards,
    makeSessionMap, manifestsMatchForResume, newYorkDateAndMinute, publishOutputManifest, readSymbolBars, resolveInsideRoot,
    tradePlanRejection, validatePrivateLocalRights, writeOrVerifyShard
};
