'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const zlib = require('node:zlib');

const { buildFeatureSeries } = require('../../../services/ta/features');
const indicators = require('../../../services/ta/indicators');
const swing = require('../../../services/swingTrade');
const { findConfirmedPivots } = require('../../../services/ta/patterns');
const { buildShortTermSetups } = require('../../../services/ta/shortTermSetups');
const {
    CONTEXT_FEATURES, FEATURES, STRUCTURE_FEATURES, buildCompleted15mContext, confirmedTechnicalStructure
} = require('../train-short-term');
const {
    buildFeatureSchema, buildSetupPatternFeatures, createPreparedSetupPatternFeatureBuilder
} = require('../../../services/ta/setupPatternFeatures');
const {
    assertSafeProjectPath, assertSafeStagingDirectory, chooseSourceFile, makeSessionMap,
    newYorkDateAndMinute, readSymbolBars, resolveInsideRoot, validatePrivateLocalRights
} = require('./build-events');

const ROOT = path.resolve(__dirname, '../../..');
const EVENT_MANIFEST_PATH = 'data/ta/model-improvement/events-v1/manifest.json';
const DEFAULT_OUTPUT_PATH = 'data/ta/model-improvement/features-v1';
const FEATURE_SCHEMA_PATH = 'data/ta/model-improvement/feature-schema-v1.json';
const MULTIASSET_DIRECTORY = 'data/ta/incoming/alpaca-sip-multiasset/2026-10-04T14-27-58-250Z';
const MULTIASSET_MANIFEST_PATH = `${MULTIASSET_DIRECTORY}/manifest.json`;
const REQUIRED_CONTEXT_SYMBOLS = Object.freeze(['SPY', 'GLD', 'SLV', 'USO']);
const MULTIASSET_CONTEXT_SYMBOLS = Object.freeze(['GLD', 'SLV', 'USO']);
const CONTEXT_ASSETS = Object.freeze(['GLD', 'SLV', 'USO']);
const FROZEN_CODE_PATHS = Object.freeze([
    'scripts/ta-data/model-improvement/build-events.js', 'scripts/ta-data/model-improvement/audit-parity.js',
    'services/ta/setupPatternFeatures.js', 'services/ta/shortTermSetups.js', 'services/ta/features.js',
    'services/ta/indicators.js', 'services/ta/patterns.js', 'services/ta/structure.js',
    'services/ta/catalog/detectors.js', 'services/ta/catalog/period-pivots.js',
    'services/ta/shortTermSetupFeatures.js', 'services/ta/timeframes.js', 'services/swingTrade.js',
    'services/ta/setupOutcomeLabels.js', 'services/ta/setupExecutionCosts.js',
    'scripts/ta-data/train-short-term.js', 'scripts/ta-data/model-improvement/materialize-features.js'
]);
const BAR_MS = 5 * 60 * 1000;
const SHA256_RE = /^[a-f0-9]{64}$/i;

function sha256(value) {
    return crypto.createHash('sha256').update(value).digest('hex');
}

function sha256File(filePath) {
    const hash = crypto.createHash('sha256');
    const bytes = fs.readFileSync(filePath);
    return hash.update(bytes).digest('hex');
}

function assertRegularFileInside(root, relativePath) {
    const absolute = resolveInsideRoot(root, relativePath);
    const info = assertSafeProjectPath(root, absolute);
    if (!info?.isFile()) throw new Error(`Expected a regular frozen input file: ${relativePath}`);
    return absolute;
}

function parseVerifiedJson(root, relativePath, expectedSha256) {
    const absolute = assertRegularFileInside(root, relativePath);
    const bytes = fs.readFileSync(absolute);
    if (expectedSha256 && (!SHA256_RE.test(expectedSha256) || sha256(bytes) !== expectedSha256.toLowerCase())) {
        throw new Error(`Referenced frozen manifest SHA-256 mismatch: ${relativePath}`);
    }
    return { value: JSON.parse(bytes.toString('utf8')), sha256: sha256(bytes), bytes: bytes.length };
}

function validateRoster(equities, sourceSymbols, contextSymbols) {
    if (!Array.isArray(equities) || equities.length !== 70 || new Set(equities).size !== 70
        || equities.some((symbol) => typeof symbol !== 'string' || !/^[A-Z][A-Z0-9.-]{0,14}$/.test(symbol))) {
        throw new Error('The frozen 70-equity universe must contain 70 unique valid symbols');
    }
    const sourceRoster = sourceSymbols.map((item) => item.symbol).sort();
    if (JSON.stringify(sourceRoster) !== JSON.stringify([...equities].sort())) {
        throw new Error('Event dataset source symbol roster differs from the frozen 70-equity universe');
    }
    if (JSON.stringify([...contextSymbols].sort()) !== JSON.stringify([...REQUIRED_CONTEXT_SYMBOLS].sort())) {
        throw new Error('Frozen context symbols must be SPY, GLD, SLV and USO');
    }
}

function signalGroupKey(row) {
    return [row.symbol, row.sessionDate, row.signalAt, row.signalBarIndex, row.setupId, row.side,
        row.anchorIndex, row.breakoutIndex ?? null].join('\0');
}

function sharedSetupFields(row) {
    return {
        symbol: row.symbol, sessionDate: row.sessionDate, signalAt: row.signalAt,
        signalBarIndex: row.signalBarIndex, setupId: row.setupId, side: row.side,
        anchorIndex: row.anchorIndex, breakoutIndex: row.breakoutIndex ?? null,
        anchorPrice: row.anchorPrice, invalidationLevel: row.invalidationLevel,
        plannedEntry: row.plannedEntry, stop: row.stop, target: row.target, initialRisk: row.initialRisk
    };
}

function sameSharedFields(left, right) {
    const keys = Object.keys(left);
    return keys.every((name) => {
        const a = left[name], b = right[name];
        if (typeof a === 'number' || typeof b === 'number') {
            return Number.isFinite(a) && Number.isFinite(b)
                && Math.abs(a - b) <= Math.max(1e-8, Number.EPSILON * Math.max(1, Math.abs(a), Math.abs(b)) * 16);
        }
        return a === b;
    });
}

function groupEventRowsBySignal(rows) {
    if (!Array.isArray(rows)) throw new TypeError('event rows must be an array');
    const byKey = new Map(), eventIds = new Set();
    rows.forEach((row, sourceOrdinal) => {
        if (!row || typeof row.eventId !== 'string' || !row.eventId || eventIds.has(row.eventId)) {
            throw new Error('invalid or duplicate event id in source event rows');
        }
        eventIds.add(row.eventId);
        if (!Number.isInteger(row.horizonMinutes) || ![15, 30].includes(row.horizonMinutes)) {
            throw new Error(`unsupported outcome horizon for event ${row.eventId}`);
        }
        const key = signalGroupKey(row), shared = sharedSetupFields(row);
        let group = byKey.get(key);
        if (!group) {
            group = { ...shared, eventIds: [], eventOrdinals: [], horizons: new Set(), sourceOrdinal };
            byKey.set(key, group);
        } else if (!sameSharedFields(sharedSetupFields(group), shared)) {
            throw new Error(`inconsistent shared setup fields for signal group ${key.replaceAll('\0', '|')}`);
        }
        if (group.horizons.has(row.horizonMinutes)) throw new Error(`duplicate outcome horizon in signal group ${key.replaceAll('\0', '|')}`);
        group.horizons.add(row.horizonMinutes);
        group.eventIds.push(row.eventId);
        group.eventOrdinals.push(sourceOrdinal);
    });
    for (const [key, group] of byKey) {
        if (group.horizons.size !== 2 || !group.horizons.has(15) || !group.horizons.has(30)) {
            throw new Error(`signal group ${key.replaceAll('\0', '|')} must contain exactly 15m and 30m outcomes`);
        }
    }
    return [...byKey.values()].sort((left, right) => left.sourceOrdinal - right.sourceOrdinal)
        .map(({ horizons, ...group }) => group);
}

function validateEventFeatureJoin(eventRows, featureGroups) {
    if (!Array.isArray(eventRows) || !Array.isArray(featureGroups)) throw new TypeError('event rows and feature groups are required');
    const expected = eventRows.map((row) => row.eventId), expectedSet = new Set(expected);
    if (expectedSet.size !== expected.length) throw new Error('duplicate event id in source event rows');
    const observed = [], observedSet = new Set(), ordinals = [], ordinalGroups = [];
    for (const group of featureGroups) {
        if (!Array.isArray(group.eventIds) || group.eventIds.length === 0) throw new Error('feature group has no event ids');
        if (group.eventOrdinals != null && !Array.isArray(group.eventOrdinals)) throw new Error('feature group event ordinals must be an array');
        group.eventIds.forEach((eventId, index) => {
            if (!expectedSet.has(eventId)) throw new Error(`unknown event in feature join: ${eventId}`);
            if (observedSet.has(eventId)) throw new Error(`duplicate event in feature join: ${eventId}`);
            observedSet.add(eventId);
            observed.push(eventId);
        });
        if (group.eventOrdinals != null) ordinalGroups.push(group);
    }
    if (observed.length !== expected.length) throw new Error(`missing event in feature join: ${expected.find((id) => !observedSet.has(id)) || 'unknown'}`);
    let ordered = observed;
    if (ordinalGroups.length) {
        for (const group of ordinalGroups) {
            if (group.eventOrdinals.length !== group.eventIds.length) throw new Error('feature group event ordinal length mismatch');
            group.eventIds.forEach((eventId, index) => ordinals.push({ eventId, ordinal: group.eventOrdinals[index] }));
        }
        if (ordinals.length !== expected.length || ordinals.some((item) => !Number.isInteger(item.ordinal) || item.ordinal < 0)
            || new Set(ordinals.map((item) => item.ordinal)).size !== ordinals.length) throw new Error('invalid or duplicate source event ordinal');
        ordinals.sort((left, right) => left.ordinal - right.ordinal);
        ordered = ordinals.map((item) => item.eventId);
        for (let index = 0; index < ordered.length; index++) {
            if (ordinals[index].ordinal !== index) throw new Error('source event ordinals are not contiguous');
        }
    }
    if (ordered.some((eventId, index) => eventId !== expected[index])) throw new Error('eventId order mismatch in feature join');
    return { eventRows: expected.length, featureGroups: featureGroups.length, joinedEventIds: observed.length };
}

function packF3FeatureRecord(result, featureNames) {
    if (!result || !Array.isArray(featureNames) || featureNames.length === 0) throw new TypeError('F3 feature result and ordered schema are required');
    if (result.featureNames && JSON.stringify(result.featureNames) !== JSON.stringify(featureNames)) {
        throw new Error('F3 feature name order differs from the frozen schema');
    }
    const values = result.featurePacks?.F3;
    if (!Array.isArray(values) || values.length !== featureNames.length) throw new Error('F3 feature vector length differs from schema length');
    const availability = featureNames.map((name, index) => {
        const value = values[index], namedValue = result.features?.[name], available = result.availability?.[name];
        if (value !== null && (typeof value !== 'number' || !Number.isFinite(value))) throw new Error(`F3 feature ${name} must be finite or null`);
        if (namedValue !== value) throw new Error(`F3 feature pack value differs from named feature ${name}`);
        if (typeof available !== 'boolean') throw new Error(`F3 feature ${name} availability must be boolean`);
        if (available !== (value !== null)) throw new Error(`F3 feature ${name} availability disagrees with value`);
        return available;
    });
    return { featureNames: [...featureNames], values: [...values], availability };
}

function assertTechnicalFeatureParity(actual, reference, featureNames, tolerance = 1e-9) {
    if (!actual || !reference || !Array.isArray(featureNames) || featureNames.length === 0) {
        throw new TypeError('technical parity requires two raw feature maps and an ordered feature list');
    }
    let maxAbsoluteError = 0;
    for (const name of featureNames) {
        const left = actual[name], right = reference[name];
        if (left == null || right == null) {
            if (left !== right) throw new Error(`technical feature ${name} availability mismatch against T24 reference`);
            continue;
        }
        if (!Number.isFinite(left) || !Number.isFinite(right)) throw new Error(`technical feature ${name} is not finite or null`);
        const delta = Math.abs(left - right);
        maxAbsoluteError = Math.max(maxAbsoluteError, delta);
        if (delta > tolerance) throw new Error(`technical feature ${name} value mismatch against T24 reference (${delta})`);
    }
    return { featuresCompared: featureNames.length, maxAbsoluteError };
}

function assertF3FeatureParity(preparedResult, directResult, featureNames, tolerance = 1e-9) {
    const prepared = packF3FeatureRecord(preparedResult, featureNames);
    const direct = packF3FeatureRecord(directResult, featureNames);
    let maxAbsoluteError = 0;
    for (let index = 0; index < featureNames.length; index++) {
        if (prepared.availability[index] !== direct.availability[index]) {
            throw new Error(`F3 availability mismatch for ${featureNames[index]} between prepared and direct builders`);
        }
        const left = prepared.values[index], right = direct.values[index];
        if (left == null || right == null) {
            if (left !== right) throw new Error(`F3 null mismatch for ${featureNames[index]} between prepared and direct builders`);
            continue;
        }
        const delta = Math.abs(left - right);
        maxAbsoluteError = Math.max(maxAbsoluteError, delta);
        if (delta > tolerance) throw new Error(`F3 value mismatch for ${featureNames[index]} between prepared and direct builders (${delta})`);
    }
    return { featuresCompared: featureNames.length, maxAbsoluteError };
}

function createBreadthAccumulator(universeSymbols) {
    if (!Array.isArray(universeSymbols) || universeSymbols.length !== 70
        || new Set(universeSymbols).size !== 70) throw new TypeError('breadth requires observations and the frozen 70-symbol universe');
    const universe = new Set(universeSymbols), grouped = new Map(), seen = new Set();
    function add(row) {
        const symbol = String(row?.symbol || '').toUpperCase(), timestamp = Date.parse(row?.signalTimestamp);
        if (!universe.has(symbol)) throw new Error(`breadth observation is outside frozen universe: ${symbol || 'unknown'}`);
        if (!Number.isSafeInteger(timestamp) || timestamp % BAR_MS !== 0 || new Date(timestamp).toISOString() !== row.signalTimestamp) {
            throw new Error('breadth signal close must be a canonical five-minute UTC timestamp');
        }
        const key = `${timestamp}\0${symbol}`;
        if (seen.has(key)) throw new Error(`duplicate breadth observation for ${symbol} at ${row.signalTimestamp}`);
        seen.add(key);
        if (typeof row.roc3 !== 'number' || !Number.isFinite(row.roc3)
            || typeof row.close_ema20_atr !== 'number' || !Number.isFinite(row.close_ema20_atr)) return;
        if (!grouped.has(timestamp)) grouped.set(timestamp, []);
        grouped.get(timestamp).push({ roc: row.roc3, emaDistance: row.close_ema20_atr });
    }
    function finish() {
        const breadth = new Map();
        for (const [timestamp, rows] of grouped) {
            const values = rows.map((row) => row.roc).sort((a, b) => a - b);
            const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
            const dispersion = Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length);
            const middle = Math.floor(values.length / 2);
            const median = values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
            breadth.set(timestamp, {
                up: values.filter((value) => value > 0).length / values.length,
                down: values.filter((value) => value < 0).length / values.length,
                median, dispersion,
                aboveEma20: rows.filter((row) => row.emaDistance > 0).length / rows.length,
                n: rows.length, nScaled: Math.min(1, rows.length / 70), available: rows.length >= 35
            });
        }
        return breadth;
    }
    return Object.freeze({ add, finish });
}

function buildBreadthBySignalClose(observations, universeSymbols) {
    if (!Array.isArray(observations)) throw new TypeError('breadth observations must be an array');
    const accumulator = createBreadthAccumulator(universeSymbols);
    for (const row of observations) accumulator.add(row);
    return accumulator.finish();
}

function splitAtIntradayGaps(bars) {
    const segments = [];
    let start = 0;
    for (let index = 1; index <= bars.length; index++) {
        if (index === bars.length) { segments.push({ start, end: index }); break; }
        const previous = bars[index - 1], current = bars[index];
        const previousMs = Date.parse(previous.timestamp), currentMs = Date.parse(current.timestamp);
        const previousDate = previous.sessionDate || newYorkDateAndMinute(previousMs).date;
        const currentDate = current.sessionDate || newYorkDateAndMinute(currentMs).date;
        if (currentDate === previousDate && currentMs - previousMs !== BAR_MS) {
            segments.push({ start, end: index });
            start = index;
        }
    }
    return segments;
}

function prepareTechnicalFeatures(symbol, bars) {
    const byIndex = new Array(bars.length), prepared = [];
    for (const bounds of splitAtIntradayGaps(bars)) {
        const segmentBars = bars.slice(bounds.start, bounds.end);
        const series = buildFeatureSeries({ symbol, market: 'US', bars: segmentBars });
        const atr = indicators.atr(segmentBars, 14), pivots = findConfirmedPivots(segmentBars, 5);
        const context15 = buildCompleted15mContext(segmentBars);
        let contextIndex = 0, currentContext = null;
        const segment = { bounds, bars: segmentBars, series, atr, pivots, context15 };
        prepared.push(segment);
        for (let localIndex = 0; localIndex < segmentBars.length; localIndex++) {
            const signalCloseMs = Date.parse(segmentBars[localIndex].timestamp) + BAR_MS;
            while (contextIndex < context15.length && context15[contextIndex].timestampMs <= signalCloseMs) {
                currentContext = context15[contextIndex++];
            }
            const freshContext = currentContext && signalCloseMs - currentContext.timestampMs <= 30 * BAR_MS ? currentContext : null;
            byIndex[bounds.start + localIndex] = { segment, localIndex, context15: freshContext };
        }
    }
    return { byIndex, prepared };
}

function technicalFeaturesAt(prepared, globalIndex) {
    const slot = prepared.byIndex[globalIndex];
    if (!slot) throw new Error('T22 signal index is outside prepared intraday feature segments');
    const { segment, localIndex, context15 } = slot;
    const { bars, series, atr, pivots } = segment;
    const structure = confirmedTechnicalStructure(bars, atr, pivots, localIndex);
    const close = Number(bars[localIndex].close), priorClose = localIndex >= 3 ? Number(bars[localIndex - 3].close) : NaN;
    const raw = {};
    for (const name of FEATURES) {
        if (name === 'roc3') raw[name] = priorClose > 0 ? close / priorClose - 1 : null;
        else if (CONTEXT_FEATURES.includes(name)) raw[name] = context15?.features?.[name] ?? null;
        else if (STRUCTURE_FEATURES.includes(name)) raw[name] = structure[name] ?? 0;
        else {
            const value = series.features[name]?.[localIndex];
            raw[name] = Number.isFinite(value) ? Number(value) : null;
        }
    }
    return raw;
}

function buildPriorDailyContext(spyBars) {
    const closeByDate = new Map();
    for (const bar of spyBars) closeByDate.set(bar.sessionDate, Number(bar.close));
    const dates = [...closeByDate.keys()].sort(), output = new Map();
    for (let index = 21; index < dates.length; index++) {
        const priorClose = closeByDate.get(dates[index - 1]), olderClose = closeByDate.get(dates[index - 21]);
        const return20 = priorClose / olderClose - 1;
        const returns = [];
        for (let cursor = index - 20; cursor < index; cursor++) {
            returns.push(Math.log(closeByDate.get(dates[cursor]) / closeByDate.get(dates[cursor - 1])));
        }
        const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length;
        const variance = returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / returns.length;
        output.set(dates[index], { return20, realizedVol20: Math.sqrt(variance * 252), asOfDate: dates[index - 1] });
    }
    return output;
}

function deriveEventContinuity(row, bars) {
    if (!row || !Array.isArray(bars) || !Number.isInteger(row.signalBarIndex)
        || row.signalBarIndex < 0 || row.signalBarIndex >= bars.length) {
        return { eventId: row?.eventId ?? null, labelEndAt: row?.labelEndAt ?? null, contiguousBars: false, reason: 'label_end_missing_or_signal_invalid' };
    }
    const signalBar = bars[row.signalBarIndex], signalStartMs = Date.parse(signalBar.timestamp);
    if (!Number.isSafeInteger(signalStartMs) || signalStartMs % BAR_MS !== 0) {
        return { eventId: row.eventId, labelEndAt: row.labelEndAt ?? null, contiguousBars: false, reason: 'signal_bar_timestamp_invalid' };
    }
    const signalClose = new Date(signalStartMs + BAR_MS).toISOString();
    if (signalBar.sessionDate !== row.sessionDate || row.signalAt !== signalClose) {
        return { eventId: row.eventId, labelEndAt: row.labelEndAt ?? null, contiguousBars: false, reason: 'signal_bar_identity_mismatch' };
    }
    if (row.status === 'censored') {
        return { eventId: row.eventId, labelEndAt: row.labelEndAt ?? null, contiguousBars: false, reason: 'continuity_not_proven' };
    }
    if (row.status === 'no_fill' && (row.outcomeReason === 'no_fill_entry_gap_through_stop' || row.outcomeReason === 'no_fill_entry_gap_through_target')) {
        const scheduledStart = Date.parse(row.scheduledEntryAt || '');
        const entryBar = bars[row.signalBarIndex + 1];
        const contiguousBars = row.scheduledEntryAt === row.signalAt && Number.isSafeInteger(scheduledStart)
            && entryBar?.sessionDate === row.sessionDate && Date.parse(entryBar.timestamp) === scheduledStart
            && scheduledStart - Date.parse(signalBar.timestamp) === BAR_MS && row.labelEndAt === row.scheduledEntryAt;
        return { eventId: row.eventId, labelEndAt: row.labelEndAt ?? null, contiguousBars,
            reason: contiguousBars ? null : 'no_fill_entry_bar_missing_or_misaligned' };
    }
    if (row.status === 'no_fill' && row.outcomeReason === 'no_fill_session_end_before_entry') {
        const nextBar = bars[row.signalBarIndex + 1];
        const hasNextSameSessionBar = nextBar?.sessionDate === row.sessionDate;
        const contiguousBars = row.scheduledEntryAt === null && row.labelEndAt === row.signalAt && !hasNextSameSessionBar;
        return { eventId: row.eventId, labelEndAt: row.labelEndAt ?? null, contiguousBars,
            reason: contiguousBars ? null : 'session_end_no_fill_metadata_mismatch' };
    }
    if (row.status === 'no_fill') {
        return { eventId: row.eventId, labelEndAt: row.labelEndAt ?? null, contiguousBars: false,
            reason: 'continuity_not_proven' };
    }
    if (row.status !== 'executed') {
        return { eventId: row.eventId, labelEndAt: row.labelEndAt ?? null, contiguousBars: false, reason: 'unsupported_event_status' };
    }
    if (typeof row.labelEndAt !== 'string') {
        return { eventId: row.eventId, labelEndAt: null, contiguousBars: false, reason: 'label_end_missing' };
    }
    const endStartMs = Date.parse(row.labelEndAt) - BAR_MS;
    if (!Number.isSafeInteger(endStartMs) || endStartMs % BAR_MS !== 0) {
        return { eventId: row.eventId, labelEndAt: row.labelEndAt, contiguousBars: false, reason: 'label_end_timestamp_invalid' };
    }
    let endIndex = -1;
    for (let index = row.signalBarIndex + 1; index < bars.length; index++) {
        const start = Date.parse(bars[index].timestamp);
        if (start === endStartMs) { endIndex = index; break; }
        if (start > endStartMs) break;
    }
    if (endIndex < row.signalBarIndex + 1 || !Number.isInteger(row.exitBarIndex) || row.exitBarIndex !== endIndex) {
        return { eventId: row.eventId, labelEndAt: row.labelEndAt, contiguousBars: false, reason: 'label_end_bar_missing_or_index_mismatch' };
    }
    for (let index = row.signalBarIndex + 1; index <= endIndex; index++) {
        const current = bars[index], previous = bars[index - 1];
        if (current.sessionDate !== row.sessionDate || previous.sessionDate !== row.sessionDate
            || Date.parse(current.timestamp) - Date.parse(previous.timestamp) !== BAR_MS) {
            return { eventId: row.eventId, labelEndAt: row.labelEndAt, contiguousBars: false, reason: 'five_minute_or_session_gap' };
        }
    }
    if (new Date(endStartMs + BAR_MS).toISOString() !== row.labelEndAt) {
        return { eventId: row.eventId, labelEndAt: row.labelEndAt, contiguousBars: false, reason: 'label_end_close_mismatch' };
    }
    return { eventId: row.eventId, labelEndAt: row.labelEndAt, contiguousBars: true, reason: null };
}

function buildIntradayContext(bars, priorDailyByDate = new Map(), includedSignalCloses = null) {
    const output = new Map();
    let segmentStart = 0, previousTimestamp = null, previousDate = null;
    for (let index = 0; index < bars.length; index++) {
        const bar = bars[index], timestamp = Date.parse(bar.timestamp), date = bar.sessionDate;
        if (date !== previousDate || timestamp - previousTimestamp !== BAR_MS) segmentStart = index;
        const close = Number(bar.close);
        const returnAtLag = (lag) => index - lag >= segmentStart && Number(bars[index - lag].close) > 0
            ? close / Number(bars[index - lag].close) - 1 : null;
        const return15m = returnAtLag(3), return60m = returnAtLag(12);
        let realizedVol60m = null;
        if (index - 12 >= segmentStart) {
            const returns = [];
            for (let cursor = index - 11; cursor <= index; cursor++) {
                const previousClose = Number(bars[cursor - 1].close), currentClose = Number(bars[cursor].close);
                if (!(previousClose > 0 && currentClose > 0)) { returns.length = 0; break; }
                returns.push(Math.log(currentClose / previousClose));
            }
            if (returns.length === 12) {
                const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length;
                realizedVol60m = Math.sqrt(returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / returns.length);
            }
        }
        const daily = priorDailyByDate.get(date);
        const signalClose = timestamp + BAR_MS;
        if (!includedSignalCloses || includedSignalCloses.has(signalClose)) {
            output.set(signalClose, {
                sessionDate: date, return15m, return60m, realizedVol60m,
                prior20dReturn: daily?.return20 ?? null,
                prior20dRealizedVol: daily?.realizedVol20 ?? null,
                priorDailyAsOfDate: daily?.asOfDate ?? null
            });
        }
        previousTimestamp = timestamp;
        previousDate = date;
    }
    return output;
}

function buildMarketContextFeatures({ signalAt, symbolReturn15m, spyByClose, breadthByClose, assetsByClose }) {
    const timestamp = Date.parse(signalAt), spy = spyByClose.get(timestamp);
    const return15mAvailable = Number.isFinite(spy?.return15m);
    const return60mAvailable = Number.isFinite(spy?.return60m) && Number.isFinite(spy?.realizedVol60m);
    const dailyAvailable = Number.isFinite(spy?.prior20dReturn) && Number.isFinite(spy?.prior20dRealizedVol);
    const breadth = breadthByClose.get(timestamp), breadthAvailable = Boolean(breadth?.available);
    const context = {
        spyReturn15m: return15mAvailable ? spy.return15m : 0,
        spyReturn60m: return60mAvailable ? spy.return60m : 0,
        spyRealizedVol60m: return60mAvailable ? spy.realizedVol60m : 0,
        spyPrior20dReturn: dailyAvailable ? spy.prior20dReturn : 0,
        spyPrior20dRealizedVol: dailyAvailable ? spy.prior20dRealizedVol : 0,
        symbolRelativeReturn15m: return15mAvailable && Number.isFinite(symbolReturn15m) ? symbolReturn15m - spy.return15m : 0,
        spyReturn15mAvailable: Number(return15mAvailable), spyReturn60mAvailable: Number(return60mAvailable),
        spyPriorDailyContextAvailable: Number(dailyAvailable),
        sampleBreadthUp15m: breadthAvailable ? breadth.up : 0,
        sampleBreadthDown15m: breadthAvailable ? breadth.down : 0,
        sampleBreadthMedian15m: breadthAvailable ? breadth.median : 0,
        sampleBreadthDispersion15m: breadthAvailable ? breadth.dispersion : 0,
        sampleBreadthAboveEma20: breadthAvailable ? breadth.aboveEma20 : 0,
        sampleBreadthNScaled: breadth?.nScaled ?? 0,
        sampleBreadthAvailable: Number(breadthAvailable)
    };
    for (const symbol of CONTEXT_ASSETS) {
        const asset = assetsByClose.get(symbol)?.get(timestamp), prefix = symbol.toLowerCase();
        const return15m = Number.isFinite(asset?.return15m), return60m = Number.isFinite(asset?.return60m);
        context[`${prefix}Return15m`] = return15m ? asset.return15m : 0;
        context[`${prefix}Return60m`] = return60m ? asset.return60m : 0;
        context[`${prefix}15mAvailable`] = Number(return15m);
        context[`${prefix}60mAvailable`] = Number(return60m);
    }
    return context;
}

function canonicalBar(row, symbol, sessionMap, cutoffMs) {
    const timestampMs = typeof row.timestamp === 'string' ? Date.parse(row.timestamp) : NaN;
    if (!Number.isSafeInteger(timestampMs) || timestampMs % BAR_MS !== 0 || timestampMs >= cutoffMs) return null;
    if (row.symbol !== symbol) throw new Error(`Multiasset source row expected ${symbol}, received ${row.symbol || 'unknown'}`);
    const prices = [row.open, row.high, row.low, row.close];
    if (!prices.every((value) => typeof value === 'number' && Number.isFinite(value) && value > 0)
        || row.high < Math.max(row.open, row.close) || row.low > Math.min(row.open, row.close) || row.low > row.high
        || typeof row.volume !== 'number' || !Number.isFinite(row.volume) || row.volume < 0) {
        throw new Error(`Multiasset ${symbol} source contains invalid OHLCV`);
    }
    if (row.source && (row.source.provider !== 'Alpaca' || row.source.feed !== 'sip'
        || row.source.timeframe !== '5Min' || row.source.adjustment !== 'split')) {
        throw new Error(`Multiasset ${symbol} source provenance mismatch`);
    }
    const local = newYorkDateAndMinute(timestampMs), session = sessionMap.get(local.date);
    if (!session || local.minute < session.openMinute || local.minute + 5 > session.closeMinute
        || (local.minute - session.openMinute) % 5 !== 0) throw new Error(`Multiasset ${symbol} bar is outside the frozen RTH calendar`);
    return {
        symbol, instrumentId: row.instrumentId || null,
        timestamp: new Date(timestampMs).toISOString(), date: new Date(timestampMs).toISOString(),
        open: row.open, high: row.high, low: row.low, close: row.close, volume: row.volume,
        interval: '5m', session: 'regular', sessionDate: local.date
    };
}

async function loadContextBars(root, sourceSnapshot, sourceManifest, eventManifest, cutoffMs, sessionMap, signalCloseTimestamps) {
    const multiasset = parseVerifiedJson(root, MULTIASSET_MANIFEST_PATH,
        sourceSnapshot.files.find((item) => item.path === MULTIASSET_MANIFEST_PATH)?.sha256);
    const manifest = multiasset.value;
    if (manifest.provider !== 'Alpaca' || manifest.feed !== 'sip' || manifest.timeframe !== '5Min'
        || manifest.adjustment !== 'split' || manifest.calendarSha256 !== eventManifest.source.calendarSha256) {
        throw new Error('Frozen multiasset market-context manifest does not match the event source contract');
    }
    const manifestSymbols = manifest.symbols.filter((item) => MULTIASSET_CONTEXT_SYMBOLS.includes(item.symbol));
    if (manifestSymbols.length !== MULTIASSET_CONTEXT_SYMBOLS.length
        || JSON.stringify(manifestSymbols.map((item) => item.symbol).sort()) !== JSON.stringify([...MULTIASSET_CONTEXT_SYMBOLS].sort())
        || manifestSymbols.some((item) => item.group !== 'commodity-linked-us-listed-etf-proxy')) {
        throw new Error('Frozen multiasset manifest lacks GLD/SLV/USO context sources');
    }
    const fileNames = Array.isArray(manifest.files) ? manifest.files : [];
    const yearlyHashes = manifest.stats?.perYear;
    if (!fileNames.length || !Array.isArray(yearlyHashes) || yearlyHashes.length !== fileNames.length) {
        throw new Error('Frozen multiasset manifest has no yearly input file hashes');
    }
    const barsBySymbol = new Map(MULTIASSET_CONTEXT_SYMBOLS.map((symbol) => [symbol, []]));
    const expectedYearFiles = new Map(yearlyHashes.map((item) => [`${MULTIASSET_DIRECTORY}/bars-${item.year}.jsonl`, item]));
    const sourceFiles = sourceSnapshot.files;
    for (const fileName of fileNames) {
        if (typeof fileName !== 'string' || !/^bars-20\d{2}\.jsonl$/.test(fileName)) throw new Error('Multiasset manifest has an invalid yearly filename');
        const relativePath = `${MULTIASSET_DIRECTORY}/${fileName}`, yearEntry = expectedYearFiles.get(relativePath);
        const snapshotEntry = sourceFiles.find((item) => item.path === relativePath);
        if (!yearEntry || !snapshotEntry || yearEntry.sha256 !== snapshotEntry.sha256 || yearEntry.bytes !== snapshotEntry.bytes) {
            throw new Error(`Frozen yearly source and source-snapshot hashes disagree: ${relativePath}`);
        }
        const filePath = assertRegularFileInside(root, relativePath), stat = fs.statSync(filePath);
        if (stat.size !== yearEntry.bytes) throw new Error(`Frozen multiasset byte count mismatch: ${relativePath}`);
        const hash = crypto.createHash('sha256'), input = fs.createReadStream(filePath);
        input.on('data', (chunk) => hash.update(chunk));
        const lines = readline.createInterface({ input, crlfDelay: Infinity });
        let rowCount = 0;
        for await (const line of lines) {
            if (!line.trim()) continue;
            rowCount++;
            let row;
            try { row = JSON.parse(line); } catch { throw new Error(`${relativePath} contains invalid JSON at row ${rowCount}`); }
            if (!barsBySymbol.has(row.symbol)) continue;
            const bar = canonicalBar(row, row.symbol, sessionMap, cutoffMs);
            if (bar) barsBySymbol.get(row.symbol).push(bar);
        }
        const actualHash = hash.digest('hex');
        if (actualHash !== yearEntry.sha256 || actualHash !== snapshotEntry.sha256) throw new Error(`Frozen multiasset source SHA-256 mismatch: ${relativePath}`);
    }
    for (const symbol of MULTIASSET_CONTEXT_SYMBOLS) {
        const bars = barsBySymbol.get(symbol);
        if (!bars.length || bars.some((bar, index) => index > 0 && Date.parse(bar.timestamp) <= Date.parse(bars[index - 1].timestamp))) {
            throw new Error(`Frozen market-context bars are empty, duplicated or out of order: ${symbol}`);
        }
    }
    const spyManifestEntry = sourceManifest.symbols?.find((item) => item.symbol === 'SPY' && item.group === 'market-regime-benchmark-only');
    if (!spyManifestEntry || typeof spyManifestEntry.file !== 'string' || !SHA256_RE.test(spyManifestEntry.sha256 || '')) {
        throw new Error('Frozen expanded source manifest lacks its declared SPY benchmark input');
    }
    const spyPath = `data/ta/incoming/alpaca-sip-expanded/2026-10-04/symbols/${spyManifestEntry.file}`;
    const spySnapshotEntry = sourceSnapshot.files.find((item) => item.path === spyPath);
    if (!spySnapshotEntry || spySnapshotEntry.sha256 !== spyManifestEntry.sha256) throw new Error('SPY source manifest and frozen snapshot hashes disagree');
    const loadedSpy = await readSymbolBars(root, { path: spyPath, expectedSha256: spySnapshotEntry.sha256, bytes: spySnapshotEntry.bytes },
        'SPY', cutoffMs, sessionMap);
    const spyBars = loadedSpy.bars;
    const dailyByDate = buildPriorDailyContext(spyBars);
    const spyByClose = buildIntradayContext(spyBars, dailyByDate, signalCloseTimestamps);
    const assetsByClose = new Map(CONTEXT_ASSETS.map((symbol) => [symbol,
        buildIntradayContext(barsBySymbol.get(symbol), new Map(), signalCloseTimestamps)]));
    const counts = { SPY: spyBars.length, ...Object.fromEntries(CONTEXT_ASSETS.map((symbol) => [symbol, barsBySymbol.get(symbol).length])) };
    for (const symbol of MULTIASSET_CONTEXT_SYMBOLS) barsBySymbol.get(symbol).length = 0;
    spyBars.length = 0;
    return { spyByClose, assetsByClose, multiassetManifestSha256: multiasset.sha256, spySourcePath: spyPath,
        spySourceSha256: loadedSpy.actualHash, contextBarCounts: counts };
}

function verifyEventManifestShape(eventManifest) {
    if (eventManifest.schemaVersion !== 'us-short-term-event-dataset-v1'
        || eventManifest.status !== 'private_local_research_labels_not_release_approved'
        || eventManifest.labelProtocol?.outcomesAreFeatures !== false
        || !Array.isArray(eventManifest.eventShards) || eventManifest.eventShardCount !== eventManifest.eventShards.length) {
        throw new Error('Frozen T22 event manifest does not match the expected private event dataset schema');
    }
    const seen = new Set();
    for (const shard of eventManifest.eventShards) {
        if (!/^symbol=[A-Z][A-Z0-9.-]{0,14}\/session=\d{4}-\d{2}-\d{2}\.jsonl$/.test(shard.path || '')
            || !Number.isInteger(shard.rows) || shard.rows < 1 || !SHA256_RE.test(shard.sha256 || '') || seen.has(shard.path)) {
            throw new Error('Frozen event manifest contains an invalid or duplicate event shard reference');
        }
        seen.add(shard.path);
    }
    validateRoster(eventManifest.source.symbols.map((item) => item.symbol), eventManifest.source.symbols, REQUIRED_CONTEXT_SYMBOLS);
}

function verifyFrozenInputs(root, eventManifestPath = EVENT_MANIFEST_PATH) {
    const eventFile = parseVerifiedJson(root, eventManifestPath);
    const eventManifest = eventFile.value;
    const rights = validatePrivateLocalRights(eventManifest);
    if (!rights.eligible || eventManifest.rights?.modelWeightsRetained !== false || eventManifest.rights?.appForecastApproved !== false) {
        throw new Error(`Private feature materialization blocked by rights gate: ${rights.reasons.join(', ') || 'rights scope mismatch'}`);
    }
    verifyEventManifestShape(eventManifest);
    const source = eventManifest.source;
    const expandedFile = parseVerifiedJson(root, source.manifestPath, source.manifestSha256);
    const snapshotFile = parseVerifiedJson(root, source.sourceSnapshotPath, source.sourceSnapshotSha256);
    const protocolFile = parseVerifiedJson(root, source.protocolPath, source.protocolSha256);
    const setupSpecFile = parseVerifiedJson(root, source.setupSpecPath);
    const calendarFile = parseVerifiedJson(root, source.calendarPath, source.calendarSha256);
    const expanded = expandedFile.value, snapshot = snapshotFile.value, protocol = protocolFile.value;
    if (expanded.provider !== source.provider || expanded.feed !== source.feed || expanded.timeframe !== source.interval
        || expanded.adjustment !== source.adjustment || expanded.universe?.equities?.length !== 70
        || source.symbolCount !== 70 || protocol.source?.developmentCutoffExclusive !== source.developmentCutoffExclusive) {
        throw new Error('Frozen equity source manifest differs from T22 metadata');
    }
    if (!Array.isArray(snapshot.files) || snapshot.fileCount !== snapshot.files.length) throw new Error('Frozen source snapshot file manifest is invalid');
    const cutoffMs = Date.parse(protocol.source?.developmentCutoffExclusive || '');
    if (!Number.isSafeInteger(cutoffMs) || !protocol.historicalHoldout?.previouslyEvaluated) throw new Error('Frozen model protocol is incomplete');
    if (setupSpecFile.value.status !== 'research_only_frozen_before_outcomes'
        || setupSpecFile.value.scope?.market !== 'US equities' || setupSpecFile.value.scope?.interval !== '5m') {
        throw new Error('Frozen T21 setup specification is invalid');
    }
    const setupCodePath = assertRegularFileInside(root, setupSpecFile.value.implementation?.path);
    const setupCodeSha256 = sha256File(setupCodePath);
    if (setupCodeSha256 !== source.setupCodeSha256 || setupCodeSha256 !== setupSpecFile.value.implementation?.sha256) {
        throw new Error('Frozen T21 setup implementation hash mismatch');
    }
    const setupProtocolPayload = JSON.parse(JSON.stringify(setupSpecFile.value));
    const expectedSetupProtocol = setupProtocolPayload.hashes?.protocolSha256;
    delete setupProtocolPayload.hashes.protocolSha256;
    const setupProtocolSha256 = sha256(Buffer.from(JSON.stringify(setupProtocolPayload), 'utf8'));
    if (setupProtocolSha256 !== source.setupProtocolSha256 || setupProtocolSha256 !== expectedSetupProtocol) {
        throw new Error('Frozen T21 setup protocol hash mismatch');
    }
    const sessionMap = makeSessionMap(calendarFile.value);
    const calendarSnapshotEntry = snapshot.files.find((item) => item.path === source.calendarPath);
    if (!calendarSnapshotEntry || calendarSnapshotEntry.sha256 !== source.calendarSha256) throw new Error('Frozen calendar hash is absent from source snapshot');
    const sourceSymbolMap = new Map(source.symbols.map((item) => [item.symbol, item]));
    const contextSymbols = REQUIRED_CONTEXT_SYMBOLS;
    validateRoster(expanded.universe.equities, source.symbols, contextSymbols);
    const multiassetManifestSnapshot = snapshot.files.find((item) => item.path === MULTIASSET_MANIFEST_PATH);
    if (!multiassetManifestSnapshot) throw new Error('Frozen source snapshot lacks the SPY/GLD/SLV/USO manifest');
    const featureSchemaFile = parseVerifiedJson(root, FEATURE_SCHEMA_PATH);
    const featureSchema = buildFeatureSchema();
    if (JSON.stringify(featureSchemaFile.value) !== JSON.stringify(featureSchema)) {
        throw new Error('Frozen feature schema JSON differs from the current buildFeatureSchema() output');
    }
    const featureSchemaSha256 = sha256(Buffer.from(JSON.stringify(featureSchema), 'utf8'));
    const { PACK_FEATURES } = require('../../../services/ta/setupPatternFeatures');
    const featureNames = PACK_FEATURES.F3;
    if (!Array.isArray(featureNames) || featureNames.length < 100 || featureSchemaSha256.length !== 64) {
        throw new Error('F3 ordered feature schema is missing or unexpectedly small');
    }
    const frozenPaths = [...new Set([
        source.manifestPath, source.sourceSnapshotPath, source.protocolPath, source.setupSpecPath,
        source.calendarPath, MULTIASSET_MANIFEST_PATH, FEATURE_SCHEMA_PATH, ...FROZEN_CODE_PATHS
    ])];
    const codeHashes = Object.fromEntries(frozenPaths.map((relativePath) => [relativePath,
        sha256File(assertRegularFileInside(root, relativePath))]));
    return {
        eventManifest, eventManifestSha256: eventFile.sha256, sourceManifest: expanded,
        sourceManifestSha256: expandedFile.sha256, sourceSnapshot: snapshot,
        sourceSnapshotSha256: snapshotFile.sha256, protocol, protocolSha256: protocolFile.sha256,
        setupSpec: setupSpecFile.value, setupSpecSha256: setupSpecFile.sha256,
        setupCodeSha256, setupProtocolSha256, calendar: calendarFile.value,
        calendarSha256: calendarFile.sha256, sessionMap, cutoffMs,
        sourceSymbolMap, codeHashes, featureSchema, featureSchemaSha256,
        featureSchemaFileSha256: featureSchemaFile.sha256, featureNames
    };
}

function eventShardPath(root, relativePath) {
    const expectedRoot = path.dirname(EVENT_MANIFEST_PATH);
    const absolute = resolveInsideRoot(root, path.join(expectedRoot, relativePath));
    const info = assertSafeProjectPath(root, absolute);
    if (!info?.isFile()) throw new Error(`Missing frozen event shard: ${relativePath}`);
    return absolute;
}

function readVerifiedEventShard(root, shard, symbol, eventManifest) {
    const match = /^symbol=([A-Z][A-Z0-9.-]{0,14})\/session=(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(shard.path);
    if (!match || match[1] !== symbol) throw new Error('Event shard symbol/session path mismatch');
    const bytes = fs.readFileSync(eventShardPath(root, shard.path));
    if (sha256(bytes) !== shard.sha256) throw new Error(`Frozen event shard SHA-256 mismatch: ${shard.path}`);
    const rows = bytes.toString('utf8').split(/\r?\n/).filter(Boolean).map((line, index) => {
        let row;
        try { row = JSON.parse(line); } catch { throw new Error(`Invalid event JSON in ${shard.path} row ${index + 1}`); }
        if (row.symbol !== symbol || row.sessionDate !== match[2] || row.featureVersion !== 'setup-context-v1'
            || row.featureCutoffAt !== row.signalAt || row.sourceHash !== eventManifest.source.symbols.find((item) => item.symbol === symbol)?.sha256) {
            throw new Error(`Frozen event identity/provenance mismatch in ${shard.path}`);
        }
        return row;
    });
    if (rows.length !== shard.rows) throw new Error(`Frozen event row count mismatch: ${shard.path}`);
    return rows;
}

function closeEnough(left, right) {
    return Number.isFinite(left) && Number.isFinite(right)
        && Math.abs(left - right) <= Math.max(1e-8, Number.EPSILON * Math.max(1, Math.abs(left), Math.abs(right)) * 16);
}

function candidateKey(event) {
    return [event.signalIndex, event.type, event.side, event.anchorIndex, event.breakoutIndex ?? null].join('\0');
}

function verifyStoredSetupFields(row, event, bars) {
    const signalBar = bars[row.signalBarIndex];
    const signalAt = new Date(Date.parse(signalBar.timestamp) + BAR_MS).toISOString();
    if (!signalBar || signalAt !== row.signalAt || signalBar.sessionDate !== row.sessionDate
        || event.type !== row.setupId || event.side !== row.side || event.signalIndex !== row.signalBarIndex
        || event.anchorIndex !== row.anchorIndex || (event.breakoutIndex ?? null) !== (row.breakoutIndex ?? null)) {
        throw new Error(`Stored event identity differs from one full-series T21 pass: ${row.eventId}`);
    }
    const fields = {
        anchorPrice: event.anchorPrice ?? event.level,
        invalidationLevel: event.invalidationLevel,
        plannedEntry: event.plannedEntry, stop: event.stop, target: event.target, initialRisk: event.initialRisk
    };
    for (const [name, value] of Object.entries(fields)) {
        if (!closeEnough(value, row[name])) throw new Error(`Stored T22 setup field ${name} differs from T21 for event ${row.eventId}`);
    }
    return event;
}

function verifyLegacyDescriptors(row, featureResult) {
    const names = {
        sideLong: 'side_long', sideShort: 'side_short', setupBreakoutRetest: 'setup_breakout_retest',
        setupTrendPullback: 'setup_trend_pullback', setupLevelRejection: 'setup_level_rejection',
        riskAtr: 'risk_atr', rewardRisk: 'reward_risk', minutesFromOpen: 'minutes_since_rth_open'
    };
    for (const [stored, computed] of Object.entries(names)) {
        const sourceValue = row.features?.[stored], actual = featureResult.features?.[computed];
        if (!Number.isFinite(sourceValue) || !Number.isFinite(actual) || !closeEnough(sourceValue, Number(actual.toFixed(8)))) {
            throw new Error(`T22 descriptor ${stored} differs from generated F3 setup fields for event ${row.eventId}`);
        }
    }
}

function serializeFeatureGroup(group, packed, featureVersion, eventAudit) {
    return {
        schemaVersion: 'us-short-term-f3-signal-feature-v1', featureVersion,
        symbol: group.symbol, sessionDate: group.sessionDate, signalAt: group.signalAt,
        signalBarIndex: group.signalBarIndex, setupId: group.setupId, side: group.side,
        anchorIndex: group.anchorIndex, breakoutIndex: group.breakoutIndex,
        eventIds: group.eventIds, eventOrdinals: group.eventOrdinals, eventAudit,
        featureValues: packed.values, availability: packed.availability
    };
}

function buildEventAudit(rows, bars) {
    if (!Array.isArray(rows)) throw new TypeError('event rows must be an array for the continuity audit');
    return rows.map((row) => {
        const { eventId, labelEndAt, contiguousBars } = deriveEventContinuity(row, bars);
        return { eventId, labelEndAt, contiguousBars };
    });
}

function resolveOutput(root, options) {
    const isPilot = options.pilot === true;
    if ((options.symbols || options.sessions) && !isPilot) throw new Error('--symbols/--sessions require --pilot so a partial dataset cannot be published as features-v1');
    if (isPilot && (!Array.isArray(options.symbols) || options.symbols.length === 0)) {
        throw new Error('--pilot requires explicit --symbols and cannot default to the full universe');
    }
    if (isPilot && !Number.isInteger(options.sessions)) throw new Error('--pilot requires explicit --sessions to remain bounded');
    if (isPilot && options.symbols.length > 5) throw new Error('Pilot mode is limited to five symbols');
    if (isPilot && options.sessions != null && options.sessions > 30) throw new Error('Pilot mode is limited to 30 sessions per symbol');
    const defaultPath = isPilot ? 'data/ta/model-improvement/features-v1-pilot' : DEFAULT_OUTPUT_PATH;
    const outputPath = resolveInsideRoot(root, options.out || defaultPath);
    if (!isPilot && path.resolve(outputPath) !== path.resolve(root, DEFAULT_OUTPUT_PATH)) {
        throw new Error('A full immutable feature dataset must use the canonical features-v1 output path');
    }
    if (isPilot && path.resolve(outputPath) === path.resolve(root, DEFAULT_OUTPUT_PATH)) {
        throw new Error('A partial pilot cannot target the canonical features-v1 path');
    }
    const stagePath = `${outputPath}.building`;
    const outputInfo = assertSafeProjectPath(root, outputPath), stageInfo = assertSafeProjectPath(root, stagePath);
    if (outputInfo || (stageInfo && !options.resume)) throw new Error('Feature output exists or staging exists without --resume; refusing to overwrite it');
    if (stageInfo && !stageInfo.isDirectory()) throw new Error('Feature staging path is not a directory');
    return { outputPath, stagePath, stagingExists: Boolean(stageInfo), isPilot };
}

function parseArgs(args) {
    const options = {};
    for (let index = 0; index < args.length; index++) {
        const arg = args[index];
        if (arg === '--help' || arg === '-h') return { help: true };
        if (arg === '--resume') { options.resume = true; continue; }
        if (arg === '--pilot') { options.pilot = true; continue; }
        if (!['--out', '--symbols', '--sessions'].includes(arg)) throw new Error(`Unknown argument: ${arg}`);
        const value = args[++index];
        if (!value || value.startsWith('--')) throw new Error(`Missing value after ${arg}`);
        if (arg === '--out') options.out = value;
        if (arg === '--symbols') {
            options.symbols = value.split(',').map((symbol) => symbol.trim().toUpperCase()).filter(Boolean);
            if (!options.symbols.length || new Set(options.symbols).size !== options.symbols.length
                || options.symbols.some((symbol) => !/^[A-Z][A-Z0-9.-]{0,14}$/.test(symbol))) throw new Error('--symbols must be a comma-separated list of unique US symbols');
        }
        if (arg === '--sessions') {
            options.sessions = Number(value);
            if (!Number.isInteger(options.sessions) || options.sessions < 1) throw new Error('--sessions must be a positive integer');
        }
    }
    return options;
}

function collectExistingFeatureShards(stagePath) {
    const existing = new Set();
    for (const symbolEntry of fs.readdirSync(stagePath, { withFileTypes: true })) {
        if (symbolEntry.name === 'manifest.json') {
            if (!symbolEntry.isFile() || symbolEntry.isSymbolicLink()) throw new Error('Staging contains an unsafe manifest entry');
            continue;
        }
        if (symbolEntry.name === 'manifest.json.tmp') {
            const temporary = path.join(stagePath, symbolEntry.name);
            if (!symbolEntry.isFile() || symbolEntry.isSymbolicLink()) throw new Error('Staging temporary manifest is unsafe');
            fs.unlinkSync(temporary);
            continue;
        }
        if (!symbolEntry.isDirectory() || symbolEntry.isSymbolicLink() || !/^symbol=[A-Z][A-Z0-9.-]{0,14}$/.test(symbolEntry.name)) {
            throw new Error(`Staging contains an unexpected entry: ${symbolEntry.name}`);
        }
        const symbolPath = path.join(stagePath, symbolEntry.name);
        for (const shard of fs.readdirSync(symbolPath, { withFileTypes: true })) {
            if (shard.name.endsWith('.tmp')) {
                const temporary = path.join(symbolPath, shard.name);
                if (!shard.isFile() || shard.isSymbolicLink()) throw new Error('Staging temporary feature shard is unsafe');
                fs.unlinkSync(temporary);
                continue;
            }
            if (!shard.isFile() || shard.isSymbolicLink() || !/^session=\d{4}-\d{2}-\d{2}\.jsonl\.gz$/.test(shard.name)) {
                throw new Error(`Staging contains an unexpected feature shard: ${symbolEntry.name}/${shard.name}`);
            }
            existing.add(`${symbolEntry.name}/${shard.name}`);
        }
    }
    return existing;
}

function writeOrVerifyFeatureShard(stagePath, relativePath, contents, { resume, existingShards }) {
    if (!/^symbol=[A-Z][A-Z0-9.-]{0,14}\/session=\d{4}-\d{2}-\d{2}\.jsonl\.gz$/.test(relativePath)) {
        throw new Error('Feature shard path is outside frozen symbol/session layout');
    }
    const fullPath = path.join(stagePath, ...relativePath.split('/'));
    const expectedHash = sha256(contents);
    if (fs.existsSync(fullPath)) {
        const info = fs.lstatSync(fullPath);
        if (!resume || !existingShards.has(relativePath) || !info.isFile() || info.isSymbolicLink()) {
            throw new Error(`Feature shard already exists outside verified resume state: ${relativePath}`);
        }
        if (sha256File(fullPath) !== expectedHash) throw new Error(`Existing feature shard differs from regenerated content: ${relativePath}`);
        existingShards.delete(relativePath);
        return false;
    }
    const directory = path.dirname(fullPath);
    fs.mkdirSync(directory, { recursive: true });
    const tempPath = `${fullPath}.tmp`;
    fs.writeFileSync(tempPath, contents, { flag: 'wx' });
    fs.renameSync(tempPath, fullPath);
    return true;
}

function readFeatureShard(stagePath, relativePath, expectedSha256) {
    const fullPath = path.join(stagePath, ...relativePath.split('/'));
    const bytes = fs.readFileSync(fullPath);
    if (sha256(bytes) !== expectedSha256) throw new Error(`Published feature shard hash mismatch: ${relativePath}`);
    return zlib.gunzipSync(bytes).toString('utf8').split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
}

function publishManifest(stagePath, manifest) {
    const manifestPath = path.join(stagePath, 'manifest.json'), tempPath = `${manifestPath}.tmp`;
    const contents = `${JSON.stringify(manifest, null, 2)}\n`;
    if (fs.existsSync(manifestPath)) {
        const info = fs.lstatSync(manifestPath);
        if (!info.isFile() || info.isSymbolicLink()) throw new Error('Staged feature manifest is unsafe');
        const existing = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        const normalize = (value) => { const copy = JSON.parse(JSON.stringify(value)); delete copy.createdAt; return copy; };
        if (JSON.stringify(normalize(existing)) !== JSON.stringify(normalize(manifest))) throw new Error('Staged feature manifest differs from regenerated source provenance');
        return existing;
    }
    fs.writeFileSync(tempPath, contents, { flag: 'wx' });
    fs.renameSync(tempPath, manifestPath);
    return manifest;
}

function validateSourceEventRows(rows, symbol, sessionDate) {
    if (!rows.length) throw new Error(`Selected T22 shard is empty: ${symbol}/${sessionDate}`);
    for (const row of rows) {
        if (row.symbol !== symbol || row.sessionDate !== sessionDate || !Number.isInteger(row.signalBarIndex)
            || !Number.isInteger(row.horizonMinutes) || !['long', 'short'].includes(row.side)
            || !['breakout_retest', 'trend_pullback', 'level_rejection'].includes(row.setupId)) {
            throw new Error('T22 event row has an invalid symbol/session/setup identity');
        }
    }
}

function setupFeatureInput(row, event, bars, technical, marketContextFeatures) {
    const bar = bars[row.signalBarIndex];
    const start = Date.parse(bar.timestamp), signalAt = new Date(start + BAR_MS).toISOString();
    return {
        event: { ...event, symbol: row.symbol, signalTimestamp: signalAt },
        technicalFeatures: technical, marketContextFeatures, roundTripCostBps: 5
    };
}

async function verifyDeterministicParity({ root, symbol, refs, frozen, sourceManifest, sourceSnapshot, sessionMap,
    cutoffMs, context, breadthByClose, featureNames }) {
    const source = chooseSourceFile(root, symbol, sourceManifest, sourceSnapshot);
    const loaded = await readSymbolBars(root, source, symbol, cutoffMs, sessionMap);
    const recorded = frozen.sourceSymbolMap.get(symbol);
    if (!recorded || recorded.path !== source.path || recorded.sha256 !== loaded.actualHash) {
        throw new Error(`Deterministic parity source hash mismatch for ${symbol}`);
    }
    const sourceRows = [], seenEventIds = new Set();
    for (const ref of refs) {
        const sessionDate = /^symbol=[^/]+\/session=(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(ref.path)?.[1];
        if (!sessionDate) throw new Error('Deterministic parity received an invalid T22 shard path');
        const rows = readVerifiedEventShard(root, ref, symbol, frozen.eventManifest);
        validateSourceEventRows(rows, symbol, sessionDate);
        for (const row of rows) {
            if (seenEventIds.has(row.eventId)) throw new Error(`Duplicate T22 event in deterministic parity sample: ${row.eventId}`);
            seenEventIds.add(row.eventId);
            sourceRows.push(row);
        }
    }
    const groups = groupEventRowsBySignal(sourceRows);
    if (!groups.length) throw new Error(`No signal groups for deterministic parity symbol ${symbol}`);
    const sampleIndexes = [...new Set([0, Math.floor((groups.length - 1) / 2), groups.length - 1])];
    const setupBars = loaded.bars.map((bar) => ({ ...bar, interval: '5m', complete: true }));
    const generated = buildShortTermSetups({ interval: '5m', bars: setupBars, closedBarCount: setupBars.length });
    const candidates = new Map();
    for (const event of generated.events) {
        const key = candidateKey(event);
        if (candidates.has(key)) throw new Error(`T21 produced duplicate setup identity in deterministic parity for ${symbol}`);
        candidates.set(key, event);
    }
    const technical = prepareTechnicalFeatures(symbol, loaded.bars);
    const preparedBuilder = createPreparedSetupPatternFeatureBuilder(loaded.bars);
    const parityReference = require('./audit-parity');
    const samples = [];
    for (const sampleIndex of sampleIndexes) {
        const group = groups[sampleIndex], row = sourceRows[group.eventOrdinals[0]];
        const event = candidates.get(candidateKey({ signalIndex: group.signalBarIndex, type: group.setupId,
            side: group.side, anchorIndex: group.anchorIndex, breakoutIndex: group.breakoutIndex }));
        if (!event) throw new Error(`T22 sample does not reproduce from one full-series T21 pass: ${row.eventId}`);
        for (const ordinal of group.eventOrdinals) verifyStoredSetupFields(sourceRows[ordinal], event, loaded.bars);

        const preparedTechnical = technicalFeaturesAt(technical, group.signalBarIndex);
        const referenceBounds = parityReference.splitBoundsAt(loaded.bars, group.signalBarIndex);
        const referenceBars = loaded.bars.slice(referenceBounds.start, group.signalBarIndex + 1);
        const referenceTechnical = parityReference.technicalFeaturesAt(symbol, referenceBars, referenceBars.length - 1);
        const technicalParity = assertTechnicalFeatureParity(preparedTechnical, referenceTechnical, FEATURES);
        const market = buildMarketContextFeatures({ signalAt: group.signalAt, symbolReturn15m: preparedTechnical.roc3,
            spyByClose: context.spyByClose, breadthByClose, assetsByClose: context.assetsByClose });
        const input = setupFeatureInput(row, event, loaded.bars, preparedTechnical, market);
        const preparedFeatures = preparedBuilder.build(input);
        const directFeatures = buildSetupPatternFeatures({ ...input, bars: loaded.bars });
        const featureParity = assertF3FeatureParity(preparedFeatures, directFeatures, featureNames);
        samples.push({ eventId: row.eventId, signalAt: row.signalAt, technicalParity, featureParity });
    }
    loaded.bars.length = 0;
    setupBars.length = 0;
    generated.events.length = 0;
    return { passed: true, representativeSymbol: symbol, signalsChecked: samples.length,
        technicalReference: 'scripts/ta-data/model-improvement/audit-parity.js#technicalFeaturesAt',
        featureReference: 'services/ta/setupPatternFeatures.js#buildSetupPatternFeatures',
        tolerance: 1e-9, samples };
}

async function materializeFeatures(options = {}) {
    const root = path.resolve(options.root || ROOT), output = resolveOutput(root, options);
    const frozen = verifyFrozenInputs(root);
    const { eventManifest, sourceManifest, sourceSnapshot, protocol, sessionMap, cutoffMs, featureNames } = frozen;
    const allSymbols = [...sourceManifest.universe.equities];
    const selectedSymbols = [...(options.symbols || allSymbols)].sort();
    for (const symbol of selectedSymbols) if (!allSymbols.includes(symbol)) throw new Error(`Pilot symbol is outside frozen equity cohort: ${symbol}`);
    if (!options.pilot && selectedSymbols.length !== 70) throw new Error('A full materialization requires all 70 equities');
    const selectedSet = new Set(selectedSymbols);
    const selectedShardRefs = eventManifest.eventShards.filter((item) => {
        const match = /^symbol=([A-Z][A-Z0-9.-]{0,14})\/session=(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(item.path);
        if (!match) throw new Error('Invalid source event shard path');
        return selectedSet.has(match[1]);
    });
    const selectedSessionDates = new Map();
    for (const symbol of selectedSymbols) {
        const dates = selectedShardRefs.map((item) => /^symbol=[^/]+\/session=(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(item.path)?.[1])
            .filter((date, index) => selectedShardRefs[index].path.startsWith(`symbol=${symbol}/`));
        const unique = [...new Set(dates)].sort();
        if (!unique.length) throw new Error(`No event shards available for selected symbol ${symbol}`);
        selectedSessionDates.set(symbol, options.sessions ? new Set(unique.slice(0, options.sessions)) : new Set(unique));
    }
    const boundedRefs = selectedShardRefs.filter((item) => {
        const match = /^symbol=([^/]+)\/session=(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(item.path);
        return selectedSessionDates.get(match[1]).has(match[2]);
    });
    if (!options.pilot && boundedRefs.length !== eventManifest.eventShardCount) throw new Error('Full materialization does not cover every T22 event shard');
    const targetSignalCloses = new Set();
    for (const ref of boundedRefs) {
        const symbol = /^symbol=([^/]+)\//.exec(ref.path)[1];
        for (const row of readVerifiedEventShard(root, ref, symbol, eventManifest)) targetSignalCloses.add(Date.parse(row.signalAt));
    }
    const context = await loadContextBars(root, sourceSnapshot, sourceManifest, eventManifest, cutoffMs, sessionMap, targetSignalCloses);
    const breadthAccumulator = createBreadthAccumulator(allSymbols);
    const sourceRefBySymbol = new Map(sourceSnapshot.files.filter((item) => item.path.includes('/symbols-development/')
        || item.path.includes('/symbols/')).map((item) => [item.path, item]));
    for (let symbolIndex = 0; symbolIndex < allSymbols.length; symbolIndex++) {
        const symbol = allSymbols[symbolIndex], source = chooseSourceFile(root, symbol, sourceManifest, sourceSnapshot);
        const loaded = await readSymbolBars(root, source, symbol, cutoffMs, sessionMap);
        const recorded = frozen.sourceSymbolMap.get(symbol), snapshotEntry = sourceRefBySymbol.get(source.path);
        if (!recorded || !snapshotEntry || recorded.path !== source.path || recorded.sha256 !== loaded.actualHash
            || snapshotEntry.sha256 !== loaded.actualHash || snapshotEntry.bytes !== fs.statSync(resolveInsideRoot(root, source.path)).size) {
            throw new Error(`Frozen equity source manifest/snapshot mismatch for ${symbol}`);
        }
        for (const bounds of splitAtIntradayGaps(loaded.bars)) {
            const segment = loaded.bars.slice(bounds.start, bounds.end);
            const closes = segment.map((bar) => Number(bar.close)), ema20 = swing.ema(closes, 20), atr14 = indicators.atr(segment, 14);
            for (let localIndex = 3; localIndex < segment.length; localIndex++) {
                const signalTimestamp = new Date(Date.parse(segment[localIndex].timestamp) + BAR_MS).toISOString();
                if (targetSignalCloses.has(Date.parse(signalTimestamp))
                    && Number.isFinite(ema20[localIndex]) && Number.isFinite(atr14[localIndex]) && atr14[localIndex] > 0) {
                    breadthAccumulator.add({
                        symbol, signalTimestamp,
                        roc3: closes[localIndex] / closes[localIndex - 3] - 1,
                        close_ema20_atr: (closes[localIndex] - ema20[localIndex]) / atr14[localIndex]
                    });
                }
            }
        }
        loaded.bars.length = 0;
        if ((symbolIndex + 1) % 10 === 0) process.stdout.write(`Verified breadth source bars: ${symbolIndex + 1}/70 equities\n`);
    }
    const breadthByClose = breadthAccumulator.finish();
    const paritySymbol = selectedSymbols[0];
    const parityAudit = await verifyDeterministicParity({ root, symbol: paritySymbol,
        refs: boundedRefs.filter((item) => item.path.startsWith(`symbol=${paritySymbol}/`)), frozen,
        sourceManifest, sourceSnapshot, sessionMap, cutoffMs, context, breadthByClose, featureNames });
    const stagingExists = output.stagingExists;
    if (!stagingExists) fs.mkdirSync(output.stagePath, { recursive: false });
    assertSafeStagingDirectory(root, output.stagePath);
    const existingShards = stagingExists ? collectExistingFeatureShards(output.stagePath) : new Set();
    const schema = frozen.featureSchema, schemaVersion = require('../../../services/ta/setupPatternFeatures').VERSION;
    const shards = [], totals = { eventRows: 0, signalGroups: 0, sourceBarsVerified: 0, sourceEventShardsVerified: 0, joinedEventIds: 0 };
    const eventDigest = crypto.createHash('sha256'), featureDigest = crypto.createHash('sha256');
    try {
        for (const [symbolIndex, symbol] of selectedSymbols.entries()) {
            const source = chooseSourceFile(root, symbol, sourceManifest, sourceSnapshot);
            const loaded = await readSymbolBars(root, source, symbol, cutoffMs, sessionMap);
            const eventShardRows = [];
            const seenEventIdsForSymbol = new Set();
            const refs = boundedRefs.filter((item) => item.path.startsWith(`symbol=${symbol}/`));
            for (const ref of refs) {
                const sessionDate = /^symbol=[^/]+\/session=(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(ref.path)[1];
                const rows = readVerifiedEventShard(root, ref, symbol, eventManifest);
                validateSourceEventRows(rows, symbol, sessionDate);
                for (const row of rows) {
                    if (seenEventIdsForSymbol.has(row.eventId)) throw new Error(`Duplicate T22 eventId across source shards: ${row.eventId}`);
                    seenEventIdsForSymbol.add(row.eventId);
                }
                eventShardRows.push({ ref, rows });
            }
            const setupBars = loaded.bars.map((bar) => ({ ...bar, interval: '5m', complete: true }));
            const generated = buildShortTermSetups({ interval: '5m', bars: setupBars, closedBarCount: setupBars.length });
            const requestedKeys = new Set(eventShardRows.flatMap(({ rows }) => groupEventRowsBySignal(rows))
                .map((group) => [group.signalBarIndex, group.setupId, group.side, group.anchorIndex, group.breakoutIndex].join('\0')));
            const candidateByKey = new Map();
            for (const event of generated.events) {
                const key = candidateKey(event);
                if (requestedKeys.has(key)) {
                    if (candidateByKey.has(key)) throw new Error(`T21 produced duplicate setup identity for ${symbol}`);
                    candidateByKey.set(key, event);
                }
            }
            const techPrepared = prepareTechnicalFeatures(symbol, loaded.bars);
            const preparedBuilder = createPreparedSetupPatternFeatureBuilder(loaded.bars);
            for (const { ref, rows } of eventShardRows) {
                const groups = groupEventRowsBySignal(rows), featureGroups = [];
                for (const group of groups) {
                    const firstRow = rows[group.eventOrdinals[0]], key = [group.signalBarIndex, group.setupId, group.side, group.anchorIndex, group.breakoutIndex].join('\0');
                    const candidate = candidateByKey.get(key);
                    if (!candidate) throw new Error(`Stored setup is absent from one full-series T21 pass: ${firstRow.eventId}`);
                    verifyStoredSetupFields(firstRow, candidate, loaded.bars);
                    for (const rowIndex of group.eventOrdinals) verifyStoredSetupFields(rows[rowIndex], candidate, loaded.bars);
                    const technical = technicalFeaturesAt(techPrepared, group.signalBarIndex);
                    const market = buildMarketContextFeatures({
                        signalAt: group.signalAt, symbolReturn15m: technical.roc3,
                        spyByClose: context.spyByClose, breadthByClose, assetsByClose: context.assetsByClose
                    });
                    const featureResult = preparedBuilder.build(setupFeatureInput(firstRow, candidate, loaded.bars, technical, market));
                    for (const rowIndex of group.eventOrdinals) verifyLegacyDescriptors(rows[rowIndex], featureResult);
                    const packed = packF3FeatureRecord(featureResult, featureNames);
                    const eventAudit = buildEventAudit(group.eventOrdinals.map((ordinal) => rows[ordinal]), loaded.bars);
                    featureGroups.push({ ...serializeFeatureGroup(group, packed, schemaVersion, eventAudit), sourceOrdinal: group.sourceOrdinal });
                }
                const join = validateEventFeatureJoin(rows, featureGroups);
                const relativePath = ref.path.replace(/\.jsonl$/, '.jsonl.gz');
                const serialized = featureGroups.map(({ sourceOrdinal, ...record }) => JSON.stringify(record)).join('\n') + '\n';
                const compressed = zlib.gzipSync(Buffer.from(serialized, 'utf8'), { level: 9, mtime: 0 });
                const compressedHash = sha256(compressed);
                const wrote = writeOrVerifyFeatureShard(output.stagePath, relativePath, compressed, {
                    resume: options.resume === true, existingShards
                });
                const reopened = readFeatureShard(output.stagePath, relativePath, compressedHash);
                const reopenedJoin = validateEventFeatureJoin(rows, reopened);
                if (JSON.stringify(join) !== JSON.stringify(reopenedJoin)) throw new Error(`Read-back join audit changed for ${relativePath}`);
                for (const row of rows) eventDigest.update(`${row.eventId}\n`, 'utf8');
                reopened.flatMap((featureGroup) => featureGroup.eventIds.map((eventId, index) => ({
                    eventId, ordinal: featureGroup.eventOrdinals?.[index]
                }))).sort((left, right) => left.ordinal - right.ordinal)
                    .forEach(({ eventId }) => featureDigest.update(`${eventId}\n`, 'utf8'));
                totals.eventRows += rows.length;
                totals.signalGroups += featureGroups.length;
                totals.joinedEventIds += reopenedJoin.joinedEventIds;
                totals.sourceEventShardsVerified++;
                shards.push({ path: relativePath, rows: reopened.length, eventRows: rows.length, sha256: compressedHash,
                    eventShardPath: ref.path, eventShardSha256: ref.sha256 });
                if (!wrote) process.stdout.write(`Resume verified ${relativePath}\n`);
            }
            totals.sourceBarsVerified += loaded.bars.length;
            loaded.bars.length = 0;
            setupBars.length = 0;
            generated.events.length = 0;
            if (global.gc) global.gc();
            process.stdout.write(`Materialized ${symbolIndex + 1}/${selectedSymbols.length} symbols: ${symbol}\n`);
        }
        if (existingShards.size) throw new Error(`Resume stage has ${existingShards.size} unexpected feature shard(s)`);
        const eventIdSequenceSha256 = eventDigest.copy().digest('hex');
        const featureIdSequenceSha256 = featureDigest.copy().digest('hex');
        if (eventIdSequenceSha256 !== featureIdSequenceSha256) throw new Error('Full ordered eventId join digest mismatch before publication');
        if (!output.isPilot && (totals.sourceEventShardsVerified !== eventManifest.eventShardCount
            || totals.eventRows !== eventManifest.counts?.eventRows || totals.joinedEventIds !== eventManifest.counts?.eventRows)) {
            throw new Error('Full one-to-one eventId audit did not cover the complete T22 dataset');
        }
        const manifest = {
            schemaVersion: 'us-short-term-f3-feature-sidecar-v1',
            status: output.isPilot ? 'private_bounded_pilot_not_full_dataset' : 'private_local_research_features_not_release_approved',
            createdAt: new Date().toISOString(),
            rights: { basis: eventManifest.rights.basis, use: eventManifest.rights.use,
                externalSharing: false, modelWeightsRetained: false, appForecastApproved: false },
            featureContract: {
                version: schemaVersion, pack: 'F3', featureNames, featureCount: featureNames.length,
                schemaSha256: frozen.featureSchemaSha256, schema,
                vector: 'ordered numeric or null values; null means unavailable; availability is a parallel boolean vector',
                sourceEventRowsAreTargetsOnly: true, outcomeFieldsCopied: false,
                grouping: 'one vector per symbol/session/signalAt/signalBarIndex/setupId/side; eventIds and source ordinals retain exact T22 row membership/order',
                eventAudit: 'eventId, labelEndAt and contiguousBars through labelEndAt are derived from source bars and stored outside the feature vector; outcomes and event status are not copied',
                marketContextAsOf: 'signal bar close only; SPY prior-daily context ends at the immediately preceding exchange session; breadth uses signal-close observations from the frozen 70 equities; GLD/SLV/USO use same-close intraday context',
                roundTripCostBps: 5
            },
            inputs: {
                eventManifestPath: EVENT_MANIFEST_PATH, eventManifestSha256: frozen.eventManifestSha256,
                sourceManifestPath: eventManifest.source.manifestPath, sourceManifestSha256: frozen.sourceManifestSha256,
                sourceSnapshotPath: eventManifest.source.sourceSnapshotPath, sourceSnapshotSha256: frozen.sourceSnapshotSha256,
                protocolPath: eventManifest.source.protocolPath, protocolSha256: frozen.protocolSha256,
                setupSpecPath: eventManifest.source.setupSpecPath, setupSpecSha256: frozen.setupSpecSha256,
                setupImplementationSha256: frozen.setupCodeSha256, setupProtocolSha256: frozen.setupProtocolSha256,
                featureSchemaPath: FEATURE_SCHEMA_PATH, featureSchemaFileSha256: frozen.featureSchemaFileSha256,
                featureSchemaSha256: frozen.featureSchemaSha256,
                calendarPath: eventManifest.source.calendarPath, calendarSha256: frozen.calendarSha256,
                contextManifestPath: MULTIASSET_MANIFEST_PATH, contextManifestSha256: context.multiassetManifestSha256,
                spySourcePath: context.spySourcePath, spySourceSha256: context.spySourceSha256,
                eventShardCount: output.isPilot ? boundedRefs.length : eventManifest.eventShardCount,
                eventRows: totals.eventRows,
                symbols: selectedSymbols,
                sessionsPerSymbol: Object.fromEntries([...selectedSessionDates].map(([symbol, dates]) => [symbol, dates.size])),
                developmentCutoffExclusive: eventManifest.source.developmentCutoffExclusive,
                provider: 'Alpaca', feed: 'sip', interval: '5Min', adjustment: 'split', session: 'regular America/New_York'
            },
            codeSha256: frozen.codeHashes,
            contextCoverage: { symbols: REQUIRED_CONTEXT_SYMBOLS, barCountsBeforeCutoff: context.contextBarCounts,
                breadthUniverse: allSymbols, breadthMinimumCoverage: 35 },
            counts: { ...totals, featureShardCount: shards.length },
            eventJoinAudit: {
                exactOneToOne: true, exactEventIdOrder: true, eventIdSequenceSha256,
                eventRows: totals.eventRows, featureGroups: totals.signalGroups, joinedEventIds: totals.joinedEventIds,
                fullDataset: !output.isPilot
            },
            deterministicParity: parityAudit,
            eventShards: shards.sort((left, right) => left.path.localeCompare(right.path))
        };
        publishManifest(output.stagePath, manifest);
        fs.renameSync(output.stagePath, output.outputPath);
        return { outputPath: output.outputPath, manifest };
    } catch (error) {
        throw new Error(`${error.message}. Incomplete private sidecar remains at ${output.stagePath}; resume with --resume after resolving the cause.`);
    }
}

async function main() {
    const options = parseArgs(process.argv.slice(2));
    if (options.help) {
        process.stdout.write('Usage: node scripts/ta-data/model-improvement/materialize-features.js [--resume] [--pilot --symbols AAPL,MSFT] [--sessions N] [--out project-relative-path]\n');
        return;
    }
    const result = await materializeFeatures(options);
    process.stdout.write(`${JSON.stringify({ outputPath: result.outputPath, counts: result.manifest.counts,
        status: result.manifest.status, eventJoinAudit: result.manifest.eventJoinAudit, rights: result.manifest.rights }, null, 2)}\n`);
}

if (require.main === module) {
    main().catch((error) => {
        process.stderr.write(`${error.message}\n`);
        process.exitCode = 1;
    });
}

module.exports = {
    assertF3FeatureParity, assertTechnicalFeatureParity, buildBreadthBySignalClose, buildEventAudit, buildIntradayContext,
    buildMarketContextFeatures, buildPriorDailyContext, collectExistingFeatureShards, deriveEventContinuity,
    FROZEN_CODE_PATHS, groupEventRowsBySignal, materializeFeatures, packF3FeatureRecord, parseArgs,
    prepareTechnicalFeatures, validateEventFeatureJoin, verifyStoredSetupFields
};
