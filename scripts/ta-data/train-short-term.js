'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { buildFeatureSeries } = require('../../services/ta/features');
const { buildShortTermLabels } = require('../../services/ta/shortTermForecastLabels');
const { validateShortTermBars, validateShortTermManifest, sha256 } = require('../../services/ta/shortTermForecastDataset');
const { fitSoftmax, multiclassMetrics, predictSoftmax, stationaryBlockBootstrapCI } = require('./three-state-model');
const ta = require('../../services/ta/indicators');
const { findConfirmedPivots } = require('../../services/ta/patterns');
const { sessionDateKey } = require('../../services/ta/timeframes');

const TARGET_ID = 'us-equity-5m-15m-v1';
const FEATURE_VERSION = 'us-short-term-technical-features-v2';
const NEUTRAL_ATR_MULTIPLIER = 0.5;
// Fixed before inspecting candidate metrics. These are minimum research-sample guards,
// not evidence that the model is accurate; all statistical gates still apply.
const MIN_SESSION_COUNT = 450;
const MIN_FOLD_TRAIN_ROWS = 1000;
const MIN_FOLD_TRAIN_INSTRUMENTS = 10;
const MIN_FOLD_VALIDATION_ROWS = 300;
const MIN_FOLD_VALIDATION_SESSIONS = 30;
const MIN_FOLD_VALIDATION_INSTRUMENTS = 10;
const CONTEXT_FEATURES = Object.freeze([
    'context15_close_ema20_atr', 'context15_ema20_ema50_atr', 'context15_ema20_slope4',
    'context15_rsi14', 'context15_atr_pct'
]);
const STRUCTURE_FEATURES = Object.freeze([
    'support_level_present', 'support_level_distance_atr', 'resistance_level_present', 'resistance_level_distance_atr',
    'higher_high', 'higher_low', 'lower_high', 'lower_low',
    'support_line_present', 'support_line_distance_atr', 'support_line_break',
    'resistance_line_present', 'resistance_line_distance_atr', 'resistance_line_break'
]);
const FEATURES = Object.freeze([
    'ema20_slope20', 'close_ema20_atr', 'ema50_slope20', 'close_ema50_atr',
    'ema50_ema200_distance_atr', 'rsi14', 'macd_hist_atr', 'adx14', 'plus_di14', 'minus_di14',
    'atr14_pct', 'bb_width20', 'bb_percent_b20', 'volume_ratio20', 'obv_slope20', 'cmf20',
    'distance_high20_atr', 'distance_low20_atr', 'breakout20', 'breakdown20', 'roc3', ...CONTEXT_FEATURES, ...STRUCTURE_FEATURES
]);
const OPTIONAL_STRUCTURE_FEATURES = new Set([
    'support_level_present', 'support_level_distance_atr', 'resistance_level_present', 'resistance_level_distance_atr',
    'higher_high', 'higher_low', 'lower_high', 'lower_low', 'support_line_present', 'support_line_distance_atr',
    'support_line_break', 'resistance_line_present', 'resistance_line_distance_atr', 'resistance_line_break'
]);
const SESSION_FORMATTER = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });

function sessionMinute(timestampMs) {
    const parts = Object.fromEntries(SESSION_FORMATTER.formatToParts(new Date(timestampMs)).map((part) => [part.type, part.value]));
    return { minute: Number(parts.hour) * 60 + Number(parts.minute), second: Number(parts.second) };
}

function buildCompleted15mContext(bars) {
    if (!Array.isArray(bars) || bars.length === 0) return [];
    const buckets = new Map();
    for (const bar of bars) {
        const timestampMs = Date.parse(bar.timestamp);
        if (!Number.isFinite(timestampMs)) continue;
        const { minute, second } = sessionMinute(timestampMs);
        if (minute < 570 || minute >= 960 || second !== 0) continue;
        const bucketIndex = Math.floor((minute - 570) / 15), bucketStartMinute = 570 + bucketIndex * 15;
        const slot = (minute - bucketStartMinute) / 5;
        if (!Number.isInteger(slot) || slot < 0 || slot > 2) continue;
        const sessionDate = sessionDateKey(Math.floor(timestampMs / 1000), 'America/New_York');
        const key = `${sessionDate}|${bucketIndex}`;
        if (!buckets.has(key)) buckets.set(key, { sessionDate, bucketIndex, rows: [] });
        buckets.get(key).rows.push({ ...bar, timestampMs, slot });
    }

    const completed = [];
    for (const bucket of buckets.values()) {
        const rows = bucket.rows.sort((a, b) => a.timestampMs - b.timestampMs);
        if (rows.length !== 3 || rows.some((bar, index) => bar.slot !== index || bar.isClosed === false
            || (index > 0 && bar.timestampMs - rows[index - 1].timestampMs !== 300000))) continue;
        const first = rows[0];
        completed.push({ sessionDate: bucket.sessionDate, timestampMs: rows[2].timestampMs + 300000,
            timestamp: new Date(rows[2].timestampMs + 300000).toISOString(), open: first.open,
            high: Math.max(...rows.map((bar) => Number(bar.high))), low: Math.min(...rows.map((bar) => Number(bar.low))),
            close: rows[2].close, volume: rows.every((bar) => Number.isFinite(Number(bar.volume))) ? rows.reduce((sum, bar) => sum + Number(bar.volume), 0) : null });
    }
    completed.sort((a, b) => a.timestampMs - b.timestampMs);
    const closes = completed.map((bar) => Number(bar.close)), ema20 = ta.ema(closes, 20), ema50 = ta.ema(closes, 50);
    const atr14 = ta.atr(completed, 14), rsi14 = ta.rsi(closes, 14);
    return completed.map((bar, index) => {
        const feature = {
            context15_close_ema20_atr: Number.isFinite(atr14[index]) && atr14[index] > 0 && Number.isFinite(ema20[index])
                ? (closes[index] - ema20[index]) / atr14[index] : null,
            context15_ema20_ema50_atr: Number.isFinite(atr14[index]) && atr14[index] > 0 && Number.isFinite(ema20[index]) && Number.isFinite(ema50[index])
                ? (ema20[index] - ema50[index]) / atr14[index] : null,
            context15_ema20_slope4: index >= 4 && Number.isFinite(ema20[index]) && Number.isFinite(ema20[index - 4]) && ema20[index - 4] !== 0
                ? ema20[index] / ema20[index - 4] - 1 : null,
            context15_rsi14: Number.isFinite(rsi14[index]) ? rsi14[index] : null,
            context15_atr_pct: Number.isFinite(atr14[index]) && closes[index] > 0 ? atr14[index] / closes[index] : null
        };
        return { ...bar, features: feature };
    });
}

function findConfirmedLine(bars, atr, pivots, end, side) {
    const points = [];
    for (const point of pivots) {
        if (!point || point.confirmedAt > end || point.index < end - 180
            || !Number.isFinite(atr[point.index]) || atr[point.index] <= 0) continue;
        points.push(point);
        if (points.length > 10) points.shift();
    }
    const sign = side === 'support' ? 1 : -1;
    let best = null;
    for (let left = 0; left < points.length; left++) for (let right = left + 1; right < points.length; right++) {
        const first = points[left], second = points[right], span = second.index - first.index;
        if (span < 8) continue;
        const slope = (Math.log(second.price) - Math.log(first.price)) / span;
        if (slope * sign <= 0 || Math.abs(Math.exp(slope) - 1) > 0.0045) continue;
        const at = (index) => Math.exp(Math.log(first.price) + slope * (index - first.index));
        let valid = true;
        for (let index = first.index; index <= second.index && valid; index++) {
            const currentAtr = atr[index];
            if (!Number.isFinite(currentAtr) || currentAtr <= 0) { valid = false; break; }
            const line = at(index), bar = bars[index];
            const beyond = side === 'support' ? line - Number(bar.close) : Number(bar.close) - line;
            const wick = side === 'support' ? line - Number(bar.low) : Number(bar.high) - line;
            if (beyond > 0.3 * currentAtr || wick > 0.75 * currentAtr) valid = false;
        }
        if (!valid) continue;
        const laterTouches = points.filter((point) => point.index > second.index
            && Math.abs(point.price - at(point.index)) <= 0.5 * atr[point.index]).length;
        if (laterTouches < 1) continue; // two anchors plus a separately confirmed touch
        const touches = laterTouches + 2, score = touches * 3 + Math.min(end - first.index, 100) / 20 + second.index / (end + 1);
        if (!best || score > best.score) best = { at, score };
    }
    return best;
}

function confirmedTechnicalStructure(bars, atr, pivots, index) {
    const close = Number(bars[index]?.close), currentAtr = Number(atr[index]);
    const base = Object.fromEntries(STRUCTURE_FEATURES.map((name) => [name, 0]));
    if (!(Number.isFinite(close) && Number.isFinite(currentAtr) && currentAtr > 0)) return base;
    const from = index - 180;
    const highs = [], lows = [];
    const firstPivotIndex = Math.max(0, from);
    for (let pivotIndex = firstPivotIndex; pivotIndex <= index; pivotIndex++) {
        const high = pivots.high[pivotIndex], low = pivots.low[pivotIndex];
        if (high && high.confirmedAt <= index && high.index >= from) highs.push(high);
        if (low && low.confirmedAt <= index && low.index >= from) lows.push(low);
    }
    const priorHighs = highs.filter((point) => point.price >= close), priorLows = lows.filter((point) => point.price <= close);
    const nearestResistance = priorHighs.length ? Math.min(...priorHighs.map((point) => point.price)) : null;
    const nearestSupport = priorLows.length ? Math.max(...priorLows.map((point) => point.price)) : null;
    if (nearestSupport !== null) { base.support_level_present = 1; base.support_level_distance_atr = (close - nearestSupport) / currentAtr; }
    if (nearestResistance !== null) { base.resistance_level_present = 1; base.resistance_level_distance_atr = (nearestResistance - close) / currentAtr; }
    const pairState = (items, high) => {
        if (items.length < 2) return null;
        const previous = items.at(-2).price, latest = items.at(-1).price;
        return latest > previous ? (high ? 'higher_high' : 'higher_low') : latest < previous ? (high ? 'lower_high' : 'lower_low') : null;
    };
    for (const state of [pairState(highs, true), pairState(lows, false)]) if (state) base[state] = 1;
    for (const side of ['support', 'resistance']) {
        const line = findConfirmedLine(bars, atr, side === 'support' ? lows : highs, index, side);
        if (!line) continue;
        const distance = (close - line.at(index)) / currentAtr * (side === 'support' ? 1 : -1);
        base[`${side}_line_present`] = 1;
        base[`${side}_line_distance_atr`] = distance;
        base[`${side}_line_break`] = side === 'support'
            ? Number(close < line.at(index) - 0.5 * currentAtr)
            : Number(close > line.at(index) + 0.5 * currentAtr);
    }
    return base;
}

function splitAtIntradayGaps(bars) {
    const segments = [], gaps = [];
    let current = [];
    for (const bar of bars) {
        const timestampMs = Date.parse(bar.timestamp);
        const prior = current.at(-1), priorMs = prior ? Date.parse(prior.timestamp) : NaN;
        const currentDate = sessionDateKey(Math.floor(timestampMs / 1000), 'America/New_York');
        const priorDate = prior ? sessionDateKey(Math.floor(priorMs / 1000), 'America/New_York') : null;
        if (prior && currentDate === priorDate && timestampMs - priorMs !== 300000) {
            segments.push(current);
            gaps.push({ instrumentId: bar.instrumentId || bar.symbol, from: prior.timestamp, to: bar.timestamp,
                missingIntervals: Math.max(0, (timestampMs - priorMs) / 300000 - 1) });
            current = [];
        }
        current.push(bar);
    }
    if (current.length) segments.push(current);
    return { segments, gaps };
}

function sortedUnique(values) { return [...new Set(values)].sort(); }

function buildWalkForwardFolds(rows, { validationWindows = 6, devFraction = 0.8, purgeMinutes = 15 } = {}) {
    if (!Array.isArray(rows) || rows.length === 0) return { folds: [], shadowStartDate: null, reasonCode: 'no_training_rows' };
    if (!Number.isInteger(validationWindows) || validationWindows < 2 || !Number.isFinite(devFraction) || devFraction <= 0.5 || devFraction >= 1
        || !Number.isFinite(purgeMinutes) || purgeMinutes < 15) throw new RangeError('Invalid short-term walk-forward configuration');
    const dates = sortedUnique(rows.map((row) => row.sessionDate).filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date || '')));
    const devCount = Math.floor(dates.length * devFraction), firstValidation = Math.floor(devCount * 0.5);
    if (dates.length < validationWindows * 2 || devCount - firstValidation < validationWindows) {
        return { folds: [], holdoutStartDate: dates[devCount] || null, reasonCode: 'insufficient_sessions' };
    }
    const folds = [];
    for (let index = 0; index < validationWindows; index++) {
        const startIndex = firstValidation + Math.floor((devCount - firstValidation) * index / validationWindows);
        const endIndex = firstValidation + Math.floor((devCount - firstValidation) * (index + 1) / validationWindows);
        if (endIndex <= startIndex) continue;
        const validationStartDate = dates[startIndex], validationEndDateExclusive = dates[endIndex] || dates[devCount];
        const validation = rows.filter((row) => row.sessionDate >= validationStartDate
            && (validationEndDateExclusive == null || row.sessionDate < validationEndDateExclusive));
        const validationStartTimestamp = validation.reduce((minimum, row) => !minimum || row.signalTimestamp < minimum ? row.signalTimestamp : minimum, null);
        if (!validationStartTimestamp) continue;
        const cutoffMs = Date.parse(validationStartTimestamp) - purgeMinutes * 60000;
        const train = rows.filter((row) => row.sessionDate < validationStartDate && Date.parse(row.labelEndTimestamp) < cutoffMs);
        if (!train.length || !validation.length) continue;
        const trainInstruments = new Set(train.map((row) => row.instrumentId || row.symbol).filter(Boolean)).size;
        const validationInstruments = new Set(validation.map((row) => row.instrumentId || row.symbol).filter(Boolean)).size;
        const validationSessions = new Set(validation.map((row) => row.sessionDate)).size;
        if (train.length < MIN_FOLD_TRAIN_ROWS || trainInstruments < MIN_FOLD_TRAIN_INSTRUMENTS
            || validation.length < MIN_FOLD_VALIDATION_ROWS || validationSessions < MIN_FOLD_VALIDATION_SESSIONS
            || validationInstruments < MIN_FOLD_VALIDATION_INSTRUMENTS) {
            return { folds: [], holdoutStartDate: dates[devCount] || null, reasonCode: 'insufficient_fold_sample',
                sample: { trainRows: train.length, trainInstruments, validationRows: validation.length,
                    validationSessions, validationInstruments }, minimums: {
                    trainRows: MIN_FOLD_TRAIN_ROWS, trainInstruments: MIN_FOLD_TRAIN_INSTRUMENTS,
                    validationRows: MIN_FOLD_VALIDATION_ROWS, validationSessions: MIN_FOLD_VALIDATION_SESSIONS,
                    validationInstruments: MIN_FOLD_VALIDATION_INSTRUMENTS } };
        }
        folds.push({ id: `fold-${index + 1}`, train, validation, validationStartDate,
            validationEndDateExclusive: validationEndDateExclusive || null, validationStartTimestamp,
            purgeMinutes, trainEndTimestamp: train.reduce((maximum, row) => !maximum || row.labelEndTimestamp > maximum ? row.labelEndTimestamp : maximum, null) });
    }
    return { folds, holdoutStartDate: dates[devCount] || null, reasonCode: folds.length === validationWindows ? null : 'insufficient_fold_coverage' };
}

function standardize(train, validation) {
    const width = train[0]?.x?.length || 0;
    const means = new Array(width).fill(0), scales = new Array(width).fill(1);
    for (const row of train) for (let j = 0; j < width; j++) means[j] += row.x[j] / train.length;
    for (let j = 0; j < width; j++) {
        const variance = train.reduce((sum, row) => sum + (row.x[j] - means[j]) ** 2, 0) / train.length;
        scales[j] = variance > 1e-12 ? Math.sqrt(variance) : 1;
    }
    const transform = (rows) => rows.map((row) => ({ ...row, x: row.x.map((value, index) => (value - means[index]) / scales[index]) }));
    return { train: transform(train), validation: transform(validation), means, scales };
}

function classPrior(rows) {
    const counts = [0, 0, 0];
    for (const row of rows) counts[row.targetId]++;
    const total = rows.length + counts.length;
    return counts.map((count) => (count + 1) / total);
}

function scoreBySession(rows, probabilities, baselineProbabilities) {
    const daily = new Map();
    for (let i = 0; i < rows.length; i++) {
        const row = rows[i], model = probabilities[i], baseline = baselineProbabilities[i];
        let candidate = 0, prior = 0;
        for (let c = 0; c < 3; c++) {
            const truth = Number(row.targetId === c);
            candidate += (model[c] - truth) ** 2 / 3;
            prior += (baseline[c] - truth) ** 2 / 3;
        }
        if (!daily.has(row.sessionDate)) daily.set(row.sessionDate, []);
        daily.get(row.sessionDate).push(prior - candidate);
    }
    return [...daily.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([sessionDate, values]) => ({
        sessionDate, brierSkill: values.reduce((sum, value) => sum + value, 0) / values.length
    }));
}

function probabilityRowsForClass(probabilities, count) { return Array.from({ length: count }, () => probabilities.slice()); }

function trendBaseline(row) {
    if (row.rawFeatures.breakout20 === 1) return 2;
    if (row.rawFeatures.breakdown20 === 1) return 0;
    const trend = row.rawFeatures.close_ema20_atr, slope = row.rawFeatures.ema20_slope20;
    return trend > 0 && slope > 0 ? 2 : trend < 0 && slope < 0 ? 0 : 1;
}

function momentumBaseline(row) {
    return row.rawFeatures.roc3 > row.neutralBand ? 2 : row.rawFeatures.roc3 < -row.neutralBand ? 0 : 1;
}

function fitRuleBaseline(trainRows, validationRows, rule) {
    const countsByPrediction = new Map();
    for (const row of trainRows) {
        const prediction = rule(row);
        if (!countsByPrediction.has(prediction)) countsByPrediction.set(prediction, [0, 0, 0]);
        countsByPrediction.get(prediction)[row.targetId]++;
    }
    return validationRows.map((row) => {
        const counts = countsByPrediction.get(rule(row)) || [0, 0, 0], total = counts.reduce((sum, value) => sum + value, 0) + 3;
        return counts.map((count) => (count + 1) / total);
    });
}

function developmentGate(modelWinsByBaseline, brierSkillLower, { minimumWinningFolds = 5 } = {}) {
    const baselineNames = ['classPrior', 'trendRule', 'momentumRule'];
    return Number.isFinite(brierSkillLower) && brierSkillLower > 0
        && baselineNames.every((name) => Number.isInteger(modelWinsByBaseline?.[name]) && modelWinsByBaseline[name] >= minimumWinningFolds);
}

function evaluateFold(fold) {
    const standardized = standardize(fold.train, fold.validation);
    const model = fitSoftmax(standardized.train.map((row) => ({ x: row.x, target: row.targetId })),
        { classCount: 3, l2: 0.1, iterations: 80, learningRate: 0.1 });
    const modelProbabilities = standardized.validation.map((row) => predictSoftmax(row.x, model));
    const prior = classPrior(standardized.train), priorProbabilities = probabilityRowsForClass(prior, fold.validation.length);
    const trendProbabilities = fitRuleBaseline(fold.train, fold.validation, trendBaseline);
    const momentumProbabilities = fitRuleBaseline(fold.train, fold.validation, momentumBaseline);
    const metricRows = fold.validation.map((row) => ({ target: row.targetId }));
    const scoreDays = scoreBySession(fold.validation, modelProbabilities, priorProbabilities);
    return {
        id: fold.id, validationStartDate: fold.validationStartDate,
        validationEndDateExclusive: fold.validationEndDateExclusive,
        trainingRows: fold.train.length, validationRows: fold.validation.length,
        trainingDateEnd: fold.trainEndTimestamp, purgedMinutes: fold.purgeMinutes,
        model: multiclassMetrics(metricRows, modelProbabilities),
        classPrior: multiclassMetrics(metricRows, priorProbabilities),
        trendRule: multiclassMetrics(metricRows, trendProbabilities),
        momentumRule: multiclassMetrics(metricRows, momentumProbabilities),
        dailyBrierSkill: scoreDays
    };
}

function buildRows(bars, { roundTripCost, neutralAtrMultiplier = NEUTRAL_ATR_MULTIPLIER } = {}) {
    const grouped = new Map();
    for (const bar of bars) {
        const identity = bar.instrumentId || bar.symbol;
        if (!grouped.has(identity)) grouped.set(identity, []);
        grouped.get(identity).push({ ...bar, date: bar.timestamp, time: Math.floor(Date.parse(bar.timestamp) / 1000), adjClose: bar.close });
    }
    const output = [];
    const gapRows = [];
    for (const [instrumentId, seriesBars] of grouped) {
        const separated = splitAtIntradayGaps(seriesBars);
        gapRows.push(...separated.gaps);
        for (const segmentBars of separated.segments) {
            const symbol = segmentBars[0]?.symbol || instrumentId;
            const labels = buildShortTermLabels(segmentBars, { roundTripCost, neutralAtrMultiplier });
            const labelByIndex = new Map(labels.map((label) => [label.signalIndex, label]));
            const featureSeries = buildFeatureSeries({ symbol, market: 'US', bars: segmentBars });
            const atrValues = ta.atr(segmentBars, 14);
            const pivots = findConfirmedPivots(segmentBars, 5);
            const contextBars = buildCompleted15mContext(segmentBars);
            let contextIndex = 0;
            for (let index = 0; index < segmentBars.length; index++) {
            const bar = segmentBars[index], startMs = Date.parse(bar.timestamp), stamp = Math.floor(startMs / 1000);
            const sessionDate = sessionDateKey(stamp, 'America/New_York'), { minute, second } = sessionMinute(startMs);
            if (minute < 570 || minute >= 960 || second !== 0 || (minute - 570) % 5 !== 0) continue;
            const sessionSlot = (minute - 570) / 5;
            // Sample at the session-anchored 15-minute boundary, not every third observed row.
            if (sessionSlot % 3 !== 0) continue;
            const label = labelByIndex.get(index);
            if (!label) continue;
            const signalCloseMs = startMs + 300000;
            while (contextIndex < contextBars.length && contextBars[contextIndex].timestampMs <= signalCloseMs) contextIndex++;
            const contextBar = contextIndex > 0 ? contextBars[contextIndex - 1] : null;
            const contextFresh = contextBar && signalCloseMs - contextBar.timestampMs <= 30 * 60000 ? contextBar : null;
            const structure = confirmedTechnicalStructure(segmentBars, atrValues, pivots, index);
            const rawFeatures = Object.fromEntries(FEATURES.map((name) => {
                if (name === 'roc3') {
                    const prior = index >= 3 ? segmentBars[index - 3].close : null;
                    return [name, prior > 0 ? segmentBars[index].close / prior - 1 : null];
                }
                if (CONTEXT_FEATURES.includes(name)) return [name, contextFresh?.features?.[name] ?? null];
                if (OPTIONAL_STRUCTURE_FEATURES.has(name)) return [name, structure[name] ?? 0];
                const value = featureSeries.features[name]?.[index];
                return [name, Number.isFinite(value) ? Number(value) : null];
            }));
            if (FEATURES.some((name) => !Number.isFinite(rawFeatures[name]))) continue;
            output.push({ symbol: bar.symbol || symbol, instrumentId: bar.instrumentId || instrumentId, sessionDate, signalTimestamp: label.signalTimestamp, labelEndTimestamp: label.labelEndTimestamp,
                target: label.target, targetId: label.targetId, neutralBand: label.neutralBand, rawFeatures,
                x: FEATURES.map((name) => rawFeatures[name]) });
            }
        }
    }
    Object.defineProperty(output, 'gapRows', { value: gapRows, enumerable: false });
    return output.sort((a, b) => a.signalTimestamp.localeCompare(b.signalTimestamp) || a.symbol.localeCompare(b.symbol));
}

function blocked(status, reasonCode, extra = {}) {
    return { status, reasonCode, modelWeightsWritten: false, targetId: TARGET_ID, ...extra };
}

function isWithin(root, candidate) {
    const relative = path.relative(root, candidate);
    return relative !== '' && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

function resolveApprovedPath(approvedRoot, baseDir, relativePath) {
    if (typeof relativePath !== 'string' || !relativePath.trim() || relativePath.includes('..') || path.isAbsolute(relativePath)) throw new Error('path_not_approved');
    const realRoot = fs.realpathSync(approvedRoot), lexical = path.resolve(baseDir, relativePath);
    if (!isWithin(approvedRoot, lexical)) throw new Error('path_not_approved');
    const actual = fs.realpathSync(lexical);
    if (!isWithin(realRoot, actual)) throw new Error('path_not_approved');
    return actual;
}

function readApprovedBytes(approvedRoot, baseDir, relativePath, expectedSha256) {
    const file = resolveApprovedPath(approvedRoot, baseDir, relativePath), bytes = fs.readFileSync(file);
    if (sha256(bytes) !== String(expectedSha256 || '').toLowerCase()) throw new Error('asset_hash_mismatch');
    return bytes;
}

function parseApprovedJson(approvedRoot, baseDir, file, hash) {
    const bytes = readApprovedBytes(approvedRoot, baseDir, file, hash);
    return JSON.parse(bytes.toString('utf8'));
}

function reconcileCoverage(bars, manifest) {
    const dates = [...new Set(bars.map((bar) => sessionDateKey(Math.floor(Date.parse(bar.timestamp) / 1000), 'America/New_York')))].sort();
    const symbols = new Set(bars.map((bar) => bar.symbol));
    const instruments = new Set(bars.map((bar) => bar.instrumentId));
    return {
        eligible: dates.length > 0 && dates[0] === manifest.coverage.from && dates.at(-1) === manifest.coverage.through
            && symbols.size === manifest.coverage.symbolCount && instruments.size === manifest.coverage.instrumentCount,
        actualFrom: dates[0] || null, actualThrough: dates.at(-1) || null,
        declaredFrom: manifest.coverage.from, declaredThrough: manifest.coverage.through,
        actualSymbolCount: symbols.size, declaredSymbolCount: manifest.coverage.symbolCount,
        actualInstrumentCount: instruments.size, declaredInstrumentCount: manifest.coverage.instrumentCount
    };
}

function buildRunHashes({ cwd, manifest, rawManifest, roundTripCost }) {
    const codeFiles = [
        'scripts/ta-data/train-short-term.js', 'scripts/ta-data/three-state-model.js',
        'services/ta/features.js', 'services/ta/indicators.js', 'services/ta/patterns.js',
        'services/ta/shortTermForecastLabels.js', 'services/ta/shortTermForecastDataset.js', 'services/ta/timeframes.js'
    ];
    const codeHash = sha256(Buffer.concat(codeFiles.map((file) => fs.readFileSync(path.resolve(cwd, file)))));
    const featureHash = sha256(JSON.stringify({ version: FEATURE_VERSION, features: FEATURES }));
    const labelHash = sha256(Buffer.concat([
        fs.readFileSync(path.resolve(cwd, 'services/ta/shortTermForecastLabels.js')),
        Buffer.from(JSON.stringify({ targetId: TARGET_ID, interval: '5m', horizonBars: 3, entry: 'next_bar_open', exit: 'third_bar_close', neutralAtrMultiplier: NEUTRAL_ATR_MULTIPLIER }))
    ]));
    const configuration = { targetId: TARGET_ID, interval: '5m', horizonBars: 3, neutralAtrMultiplier: NEUTRAL_ATR_MULTIPLIER,
        roundTripCostFraction: roundTripCost, features: FEATURES, validationWindows: 6, devFraction: 0.8,
        purgeMinutes: 15, logistic: { classCount: 3, l2: 0.1, iterations: 80, learningRate: 0.1 },
        developmentGate: { minWinsPerBaseline: 5, brierSkillLowerBound: 0 } };
    const configHash = sha256(JSON.stringify(configuration));
    return {
        data: manifest.sha256.toLowerCase(), manifest: sha256(rawManifest), code: codeHash,
        features: featureHash, labels: labelHash, config: configHash,
        securityMaster: manifest.universe.securityMasterSha256.toLowerCase(),
        calendar: manifest.calendar.sha256.toLowerCase(), rightsEvidence: manifest.rights.evidenceSha256.toLowerCase(),
        costEvidence: manifest.costModel.evidenceSha256.toLowerCase(), adjustmentEvidence: manifest.adjustmentEvidence.sha256.toLowerCase()
    };
}

async function runTrainingFromManifest(manifestPath, { outputRoot = path.resolve('data/ta/us-intraday'), cwd = process.cwd() } = {}) {
    if (!manifestPath) return blocked('data_unavailable', 'manifest_required');
    const approvedRoot = path.resolve(cwd, 'data/ta/approved');
    const absoluteManifest = path.resolve(cwd, manifestPath);
    const relManifest = path.relative(approvedRoot, absoluteManifest);
    if (!relManifest || relManifest.startsWith('..') || path.isAbsolute(relManifest)) return blocked('data_unavailable', 'approved_data_root_required');

    let manifest, rawManifest;
    let realManifest;
    try {
        realManifest = resolveApprovedPath(approvedRoot, approvedRoot, path.relative(approvedRoot, absoluteManifest));
        rawManifest = fs.readFileSync(realManifest);
        manifest = JSON.parse(rawManifest.toString('utf8'));
    }
    catch (_) { return blocked('data_unavailable', 'manifest_unreadable'); }
    const gate = validateShortTermManifest(manifest);
    if (!gate.eligible) return blocked('data_unavailable', 'rights_or_manifest_gate_failed', { gateReasons: gate.reasons });
    const manifestDir = path.dirname(realManifest);
    let securityMaster, calendar, raw;
    try {
        readApprovedBytes(approvedRoot, manifestDir, manifest.rights.evidenceFile, manifest.rights.evidenceSha256);
        readApprovedBytes(approvedRoot, manifestDir, manifest.costModel.evidenceFile, manifest.costModel.evidenceSha256);
        readApprovedBytes(approvedRoot, manifestDir, manifest.adjustmentEvidence.file, manifest.adjustmentEvidence.sha256);
        securityMaster = parseApprovedJson(approvedRoot, manifestDir, manifest.universe.securityMasterFile, manifest.universe.securityMasterSha256);
        calendar = parseApprovedJson(approvedRoot, manifestDir, manifest.calendar.file, manifest.calendar.sha256);
        raw = readApprovedBytes(approvedRoot, manifestDir, manifest.dataFile, manifest.sha256);
    } catch (error) {
        const reasonCode = error.message === 'asset_hash_mismatch' ? 'evidence_or_data_hash_mismatch' : 'approved_asset_unavailable';
        return blocked('data_unavailable', reasonCode);
    }
    let sourceRows;
    try {
        sourceRows = raw.toString('utf8').split(/\r?\n/).filter((line) => line.trim()).map((line) => JSON.parse(line));
    } catch (_) { return blocked('data_unavailable', 'jsonl_parse_failed'); }
    const checked = validateShortTermBars(sourceRows, manifest, { securityMaster, calendar });
    if (!checked.ok) return blocked('data_unavailable', 'data_quality_gate_failed', { quality: checked.counts, qualityReasons: checked.reasons });
    const coverage = reconcileCoverage(checked.accepted, manifest);
    if (!coverage.eligible) return blocked('data_unavailable', 'declared_coverage_mismatch', { coverage });
    const sessionCount = new Set(checked.accepted.map((bar) => sessionDateKey(Math.floor(Date.parse(bar.timestamp) / 1000), 'America/New_York'))).size;
    if (sessionCount < MIN_SESSION_COUNT) return blocked('insufficient_history', 'fewer_than_450_sessions', {
        sessionCount, minimumSessions: MIN_SESSION_COUNT, bars: checked.accepted.length });

    const roundTripCost = manifest.costModel.roundTripCostFraction;
    const rows = buildRows(checked.accepted, { roundTripCost, neutralAtrMultiplier: NEUTRAL_ATR_MULTIPLIER });
    const split = buildWalkForwardFolds(rows);
    if (split.reasonCode || split.folds.length !== 6) return blocked('insufficient_history', split.reasonCode || 'walk_forward_folds_unavailable', {
        sessionCount, rows: rows.length, sample: split.sample || null, minimums: split.minimums || null });
    const folds = split.folds.map(evaluateFold);
    const baselineNames = ['classPrior', 'trendRule', 'momentumRule'];
    const modelWinsByBaseline = Object.fromEntries(baselineNames.map((name) => [name, folds.filter((fold) =>
        fold.model.brier < fold[name].brier && fold.model.logLoss < fold[name].logLoss).length]));
    const dailyDifferences = folds.map((fold) => fold.dailyBrierSkill.map((day) => day.brierSkill));
    const brierSkillCI = stationaryBlockBootstrapCI(dailyDifferences, { resamples: 1000, blockLength: 3, seed: 20261004 });
    const developmentGatePassed = developmentGate(modelWinsByBaseline, brierSkillCI.lower);
    let hashes;
    try { hashes = buildRunHashes({ cwd, manifest, rawManifest, roundTripCost }); }
    catch (_) { return blocked('data_unavailable', 'training_code_hash_unavailable'); }
    const report = {
        status: 'development_only', reasonCode: developmentGatePassed ? 'prospective_shadow_required' : 'development_metrics_gate_failed', targetId: TARGET_ID,
        interval: '5m', horizonMinutes: 15, neutralAtrMultiplier: NEUTRAL_ATR_MULTIPLIER,
        roundTripCostFraction: roundTripCost, costEvidence: manifest.costModel?.evidenceUrl || null,
        costEvidenceSnapshotHashVerified: true, costModelTermsIndependentlyVerified: false,
        costAssumptionReviewer: manifest.costModel.reviewedBy, costAssumptionReviewedAt: manifest.costModel.reviewedAt,
        costAdjustedTradingMetricsAvailable: false,
        provider: manifest.provider, product: manifest.product, sourceVersion: manifest.sourceVersion,
        hashes, dataHash: manifest.sha256.toLowerCase(), sessionCount, symbolCount: new Set(checked.accepted.map((bar) => bar.symbol)).size,
        instrumentCount: new Set(checked.accepted.map((bar) => bar.instrumentId)).size,
        rawRows: checked.accepted.length, trainingRows: rows.length, intradayGapCount: rows.gapRows?.length || 0,
        skippedMissingIntervals: (rows.gapRows || []).reduce((sum, gap) => sum + gap.missingIntervals, 0), featureVersion: FEATURE_VERSION, features: FEATURES,
        candidate: 'multinomial_logistic', baselines: ['class_prior', 'confirmed_trend_structure_rule', 'three_bar_momentum_persistence_rule'],
        validation: { kind: 'expanding_chronological_walk_forward', folds, modelWinsByBaseline,
            brierSkill95CI: { lower: brierSkillCI.lower, upper: brierSkillCI.upper }, historicalHoldoutStartDate: split.holdoutStartDate,
            developmentGatePassed },
        probabilitySupported: false, prospectiveShadow: 'pending', modelWeightsWritten: false,
        minimumSampleGuard: { sessionCount: MIN_SESSION_COUNT, trainRowsPerFold: MIN_FOLD_TRAIN_ROWS,
            trainInstrumentsPerFold: MIN_FOLD_TRAIN_INSTRUMENTS, validationRowsPerFold: MIN_FOLD_VALIDATION_ROWS,
            validationSessionsPerFold: MIN_FOLD_VALIDATION_SESSIONS, validationInstrumentsPerFold: MIN_FOLD_VALIDATION_INSTRUMENTS },
        note: 'ผล development ใช้คัดกรองเท่านั้น; ต้องผ่าน calibration และ prospective shadow ที่ล็อกล่วงหน้าก่อนสร้าง artifact ให้เว็บใช้'
    };
    fs.mkdirSync(outputRoot, { recursive: true });
    const reportPath = path.join(outputRoot, `short-term-${new Date().toISOString().replace(/[:.]/g, '-')}-report.json`);
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
    return { status: report.status, reasonCode: report.reasonCode, modelWeightsWritten: false, reportPath, report };
}

async function main(argv = process.argv.slice(2)) {
    const index = argv.indexOf('--manifest'), manifestPath = index >= 0 ? argv[index + 1] : null;
    const result = await runTrainingFromManifest(manifestPath);
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    if (result.status !== 'development_only') process.exitCode = 2;
}

if (require.main === module) main().catch((error) => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });

module.exports = { CONTEXT_FEATURES, FEATURES, FEATURE_VERSION, STRUCTURE_FEATURES, TARGET_ID, MIN_SESSION_COUNT,
    MIN_FOLD_TRAIN_ROWS, MIN_FOLD_TRAIN_INSTRUMENTS, MIN_FOLD_VALIDATION_ROWS, MIN_FOLD_VALIDATION_SESSIONS,
    MIN_FOLD_VALIDATION_INSTRUMENTS, buildCompleted15mContext, buildRows, buildWalkForwardFolds,
    confirmedTechnicalStructure, developmentGate, runTrainingFromManifest, splitAtIntradayGaps };
