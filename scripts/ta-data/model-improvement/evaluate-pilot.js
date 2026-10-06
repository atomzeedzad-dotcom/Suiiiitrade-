'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const readline = require('node:readline');
const { Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { labelSetupOutcome } = require('../../../services/ta/setupOutcomeLabels');

const EVALUATION_SCHEMA = 'private-short-term-model-evaluation-v1';
const BLOCK_LENGTH = 20;
const RESAMPLES = 2000;
const BOOTSTRAP_SEED = 20261005;
const COST_SCENARIOS = Object.freeze(['cost0', 'cost5', 'cost10']);
const REQUIRED_OUTCOMES = Object.freeze([...COST_SCENARIOS, 'delay1Bar10Bps']);
const EXPECTED_SETUP_FAMILIES = Object.freeze(['breakout_retest', 'trend_pullback', 'level_rejection']);
const EXPECTED_TREND_REGIMES = Object.freeze(['bull', 'bear', 'range']);
const EXPECTED_VOLATILITY_REGIMES = Object.freeze(['highvol', 'normalvol']);
const EXPECTED_SIDE_BUCKETS = Object.freeze(['long', 'short']);
const EXPECTED_TIME_BUCKETS = Object.freeze(['open', 'midday', 'close']);
const EXPECTED_RISK_BUCKETS = Object.freeze(['low', 'medium', 'high']);
const SHA256_RE = /^[a-f0-9]{64}$/;
const EVALUATION_ROW_SCHEMA = 'private-short-term-evaluation-row-v1';
const EVALUATION_ROW_KEYS = new Set(['foldId', 'candidateId', 'eventId', 'featureEventId', 'symbol', 'sessionDate', 'signalAt',
    'horizonMinutes', 'setupId', 'side', 'status', 'entryAt', 'plannedEntry', 'initialRisk', 'exitAt', 'labelEndAt', 'target',
    'netRByCost', 'targetNetPositiveByCost', 'outcomeReason', 'targetBeforeStop', 'probability', 'rawProbability', 'calibratedProbability', 'calibrated', 'threshold',
    'action', 'actionReason', 'selected', 'schemaVersion', 'stopRiskFraction', 'regime', 'timeOfDayBucket', 'atrBucket',
    'costRiskBucket', 'outcomes', 'oosSourceSha256', 'decisionSourceSha256']);
const COST_OUTCOME_KEYS = new Set(['status', 'entryAt', 'exitAt', 'netR', 'stopFirstApplied']);
const DELAYED_OUTCOME_KEYS = new Set(['status', 'scheduledEntryAt', 'entryAt', 'entryPrice', 'exitAt', 'outcomeReason',
    'netRByCost', 'stopFirstApplied']);
const DELAYED_OUTCOME_REASONS = new Set(['no_fill_session_end_before_entry', 'censored_missing_next_bar_unknown',
    'censored_session_close_bar_missing', 'no_fill_next_bar_gap', 'no_fill_entry_gap_through_stop',
    'no_fill_entry_gap_through_target', 'stop_gap_after_entry', 'stop_gap', 'stop_and_target_same_bar_stop_first',
    'stop_hit', 'target_hit', 'censored_data_gap', 'censored_insufficient_future_bars', 'timeout', 'session_close']);
const CANDIDATE_HORIZON = Object.freeze({ C01: 15, C02: 15, C03: 15, C04: 15, C05: 15, C06: 15,
    C07: 15, C08: 15, C09: 30, C10: 30, C11: 15, C12: 15 });
const RULE_BASELINE_BLOCK_REASON = 'The frozen protocol does not define the rule-only comparator entry/action rule.';
const FULL_SEQUENCE_ALGORITHM = 'sha256-utf8-eventid-newline-canonical-codepoint-event-shard-path-order-source-row-order-v1';
const OUTER_SEQUENCE_ALGORITHM = 'sha256-utf8-eventid-newline-manifest-outer-source-order-oos-jsonl-row-order-v1';
const DELAYED_BAR_INTERVAL_MS = 5 * 60_000;

function compareIsoDates(a, b) { return String(a).localeCompare(String(b)); }

function validateBootstrapOptions(options = {}) {
    const blockLength = options.blockLength ?? BLOCK_LENGTH;
    const resamples = options.resamples ?? RESAMPLES;
    const seed = options.seed ?? BOOTSTRAP_SEED;
    if (!Number.isSafeInteger(blockLength) || blockLength < 1
        || !Number.isSafeInteger(resamples) || resamples < 1
        || !Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff) {
        throw new RangeError('block bootstrap options are invalid');
    }
    return { blockLength, resamples, seed };
}

function createRandom(seed) {
    let state = seed >>> 0;
    return () => {
        state ^= state << 13;
        state ^= state >>> 17;
        state ^= state << 5;
        return (state >>> 0) / 0x100000000;
    };
}

function quantile(sorted, probability) {
    if (!sorted.length) return null;
    const index = (sorted.length - 1) * probability;
    const lower = Math.floor(index), upper = Math.ceil(index);
    return sorted[lower] + (sorted[upper] - sorted[lower]) * (index - lower);
}

function bootstrapSessionBlockCi(sessions, options = {}) {
    const { blockLength, resamples, seed } = validateBootstrapOptions(options);
    if (!Array.isArray(sessions)) throw new TypeError('bootstrap sessions must be an array');
    const ordered = [...sessions].sort((a, b) => compareIsoDates(a.sessionDate, b.sessionDate));
    if (ordered.some((item, index) => !/^\d{4}-\d{2}-\d{2}$/.test(item.sessionDate || '')
        || (index > 0 && item.sessionDate === ordered[index - 1].sessionDate)
        || !Number.isFinite(item.sum) || !Number.isFinite(item.count) || item.count < 0)) {
        throw new TypeError('bootstrap session summaries must have unique ordered dates and finite sums/counts');
    }
    if (ordered.length < blockLength) {
        return { status: 'unavailable_insufficient_sessions', sessionCount: ordered.length, blockLength, resamples, seed,
            lower: null, upper: null, point: null };
    }
    const total = ordered.reduce((acc, item) => ({ sum: acc.sum + item.sum, count: acc.count + item.count }), { sum: 0, count: 0 });
    if (total.count === 0) {
        return { status: 'unavailable_no_observations', sessionCount: ordered.length, blockLength, resamples, seed,
            lower: null, upper: null, point: null };
    }
    const point = total.sum / total.count;
    const random = createRandom(seed);
    const values = new Array(resamples);
    const blocks = Math.ceil(ordered.length / blockLength);
    for (let sampleIndex = 0; sampleIndex < resamples; sampleIndex += 1) {
        let sum = 0, count = 0, sampled = 0;
        for (let block = 0; block < blocks && sampled < ordered.length; block += 1) {
            const start = Math.floor(random() * (ordered.length - blockLength + 1));
            const take = Math.min(blockLength, ordered.length - sampled);
            for (let offset = 0; offset < take; offset += 1) {
                const session = ordered[start + offset];
                sum += session.sum;
                count += session.count;
            }
            sampled += take;
        }
        values[sampleIndex] = count ? sum / count : Number.NaN;
    }
    values.sort((a, b) => a - b);
    return { status: 'available', sessionCount: ordered.length, blockLength, resamples, seed,
        lower: quantile(values, 0.025), upper: quantile(values, 0.975), point };
}

function assertFiniteNumber(value, name, { min = -Infinity, max = Infinity } = {}) {
    if (!Number.isFinite(value) || value < min || value > max) throw new RangeError(`${name} is invalid`);
}

function validateOutcome(value, name) {
    if (!value || typeof value !== 'object' || Array.isArray(value)
        || !['executed', 'no_fill', 'missing_quote', 'censored'].includes(value.status)
        || !Number.isFinite(value.netR) || typeof value.stopFirstApplied !== 'boolean' && value.stopFirstApplied !== null
        || (value.entryAt !== null && value.entryAt !== undefined && !Number.isFinite(Date.parse(value.entryAt)))
        || (value.exitAt !== null && value.exitAt !== undefined && !Number.isFinite(Date.parse(value.exitAt)))) {
        throw new TypeError(`${name} outcome is missing or malformed`);
    }
    if (value.status !== 'executed' && value.netR !== 0) throw new RangeError(`${name} non-executed outcomes must have netR=0`);
    if (value.status === 'executed' && (!Number.isFinite(Date.parse(value.entryAt || ''))
        || !Number.isFinite(Date.parse(value.exitAt || '')) || Date.parse(value.exitAt) < Date.parse(value.entryAt))) {
        throw new RangeError(`${name} executed outcome needs a finite exitAt`);
    }
    if (value.status === 'executed' && value.stopFirstApplied !== true
        || value.status !== 'executed' && value.stopFirstApplied !== null) {
        throw new Error(`${name} stop-first evidence must be true for executed labels and null when no exit was resolved`);
    }
}

function validateDelayedOutcome(value, signalAt) {
    assertExactKeys(value, DELAYED_OUTCOME_KEYS, 'delayed-entry evaluation outcome');
    if (!['executed', 'no_fill', 'censored'].includes(value.status) || !DELAYED_OUTCOME_REASONS.has(value.outcomeReason)
        || !value.netRByCost
        || typeof value.netRByCost !== 'object' || Array.isArray(value.netRByCost)
        || Object.keys(value.netRByCost).sort().join('|') !== '0|10|5'
        || !Number.isFinite(Date.parse(value.scheduledEntryAt || ''))
        || value.scheduledEntryAt !== new Date(Date.parse(signalAt) + 5 * 60_000).toISOString()
        || typeof value.stopFirstApplied !== 'boolean' && value.stopFirstApplied !== null) {
        throw new TypeError('delayed-entry outcome identity, schedule, status, or cost map is malformed');
    }
    if (value.status === 'executed') {
        if (!Number.isFinite(Date.parse(value.entryAt || '')) || !Number.isFinite(value.entryPrice) || value.entryPrice <= 0
            || !Number.isFinite(Date.parse(value.exitAt || '')) || Date.parse(value.entryAt) < Date.parse(value.scheduledEntryAt)
            || Date.parse(value.exitAt) < Date.parse(value.entryAt) || value.stopFirstApplied !== true
            || value.outcomeReason.startsWith('censored_') || value.outcomeReason.startsWith('no_fill_')
            || ['0', '5', '10'].some((key) => !Number.isFinite(value.netRByCost[key]))) {
            throw new RangeError('executed delayed-entry outcome needs verified fill/exit values and finite cost returns');
        }
    } else if (value.status === 'no_fill') {
        if (value.entryAt !== null || value.entryPrice !== null || value.exitAt !== null || value.stopFirstApplied !== null
            || !value.outcomeReason.startsWith('no_fill_')
            || ['0', '5', '10'].some((key) => value.netRByCost[key] !== 0)) {
            throw new Error('delayed no-fill must have no fill/exit, no stop-first claim, and protocol-defined zero R');
        }
    } else if (!Number.isFinite(Date.parse(value.entryAt || ''))
        || !Number.isFinite(value.entryPrice) || value.entryPrice <= 0
        || Date.parse(value.entryAt) < Date.parse(value.scheduledEntryAt)
        || value.exitAt !== null || value.stopFirstApplied !== null || !value.outcomeReason.startsWith('censored_')
        || ['0', '5', '10'].some((key) => value.netRByCost[key] !== null)) {
        throw new Error('delayed censored outcome must follow a verified fill, omit exit, and keep all R values unknown');
    }
    return value;
}

function replayDelayedOutcome({ event, bars, sessionLastIndex } = {}) {
    if (!event || !Array.isArray(bars) || !Number.isSafeInteger(event.signalBarIndex)
        || event.signalBarIndex < 0 || event.signalBarIndex >= bars.length
        || ![15, 30].includes(event.horizonMinutes)) {
        throw new EvaluationEvidenceError('delayed_replay_identity', 'delayed replay needs a verified source event, bar index, and frozen horizon');
    }
    const signalAtMs = Date.parse(event.signalAt || '');
    const signalBar = bars[event.signalBarIndex];
    if (!Number.isSafeInteger(signalAtMs) || signalBar?.sessionDate !== event.sessionDate
        || Date.parse(signalBar.timestamp || '') + DELAYED_BAR_INTERVAL_MS !== signalAtMs) {
        throw new EvaluationEvidenceError('delayed_replay_identity', `source signal bar/time does not match frozen event ${event.eventId}`);
    }
    const scheduledEntryAt = new Date(signalAtMs + DELAYED_BAR_INTERVAL_MS).toISOString();
    const delayedSignalIndex = event.signalBarIndex + 1;
    const interveningBar = bars[delayedSignalIndex];
    if (!interveningBar || interveningBar.sessionDate !== event.sessionDate
        || Date.parse(interveningBar.timestamp || '') !== signalAtMs) {
        return makeDelayedNoFill(event, scheduledEntryAt,
            sessionLastIndex === event.signalBarIndex ? 'no_fill_session_end_before_entry' : 'no_fill_next_bar_gap');
    }
    const entryIndex = delayedSignalIndex + 1;
    const expectedEntryMs = signalAtMs + DELAYED_BAR_INTERVAL_MS;
    const entryBar = bars[entryIndex];
    if (!entryBar || entryBar.sessionDate !== event.sessionDate || Date.parse(entryBar.timestamp || '') !== expectedEntryMs) {
        return makeDelayedNoFill(event, scheduledEntryAt,
            sessionLastIndex === delayedSignalIndex ? 'no_fill_session_end_before_entry' : 'no_fill_next_bar_gap');
    }
    const shiftedEvent = { ...event, confirmationIndex: delayedSignalIndex,
        confirmationTimestamp: scheduledEntryAt };
    const outcome = labelSetupOutcome({ bars, event: shiftedEvent, horizonBars: event.horizonMinutes / 5,
        sessionLastIndex });
    if (outcome.scheduledEntryAt != null && outcome.scheduledEntryAt !== scheduledEntryAt) {
        throw new EvaluationEvidenceError('delayed_replay_schedule', `relabel output schedule differs from exact shifted source bars at ${event.eventId}`);
    }
    if (outcome.status === 'no_fill') return makeDelayedNoFill(event, scheduledEntryAt, outcome.outcomeReason);
    if (outcome.status === 'censored' && outcome.executed !== true) {
        return makeDelayedNoFill(event, scheduledEntryAt, 'no_fill_next_bar_gap');
    }
    if (!['executed', 'censored'].includes(outcome.status) || outcome.entryAt !== scheduledEntryAt
        || !Number.isFinite(outcome.actualEntry) || outcome.actualEntry <= 0) {
        throw new EvaluationEvidenceError('delayed_replay_outcome', `relabel output is not a filled trade or post-fill censor at ${event.eventId}`);
    }
    return { horizonMinutes: event.horizonMinutes, eventId: event.eventId, status: outcome.status,
        scheduledEntryAt, entryAt: outcome.entryAt, entryPrice: outcome.actualEntry,
        exitAt: outcome.exitAt, outcomeReason: outcome.outcomeReason,
        netRByCost: outcome.status === 'executed' ? outcome.netRByCost : { '0': null, '5': null, '10': null },
        stopFirstApplied: outcome.status === 'executed' ? true : null };
}

function makeDelayedNoFill(event, scheduledEntryAt, outcomeReason) {
    if (!DELAYED_OUTCOME_REASONS.has(outcomeReason) || !outcomeReason.startsWith('no_fill_')) {
        throw new EvaluationEvidenceError('delayed_replay_no_fill', `delayed no-fill has an unsupported source-label reason at ${event.eventId}`);
    }
    return { horizonMinutes: event.horizonMinutes, eventId: event.eventId, status: 'no_fill', scheduledEntryAt,
        entryAt: null, entryPrice: null, exitAt: null, outcomeReason,
        netRByCost: { '0': 0, '5': 0, '10': 0 }, stopFirstApplied: null };
}

function validateEvaluationRow(row, { allowBlockedDelayedStress = false } = {}) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw new TypeError('evaluation row must be an object');
    if (Object.keys(row).some((key) => /^(?:bars?|rawBars?|featureValues|features|availability|weights?|trees?|coefficients?|modelState|learnerState)$/i.test(key))) {
        throw new Error('evaluation rows cannot persist raw market bars, feature vectors, model state, or weights');
    }
    assertExactKeys(row, EVALUATION_ROW_KEYS, 'prepared evaluation row');
    if (row.schemaVersion !== EVALUATION_ROW_SCHEMA) throw new TypeError('prepared evaluation row schemaVersion is invalid');
    for (const key of ['foldId', 'candidateId', 'eventId', 'symbol', 'setupId']) {
        if (typeof row[key] !== 'string' || !row[key]) throw new TypeError(`evaluation row ${key} is required`);
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.sessionDate || '') || !Number.isFinite(Date.parse(row.signalAt || ''))
        || (row.entryAt !== null && !Number.isFinite(Date.parse(row.entryAt)))
        || (row.exitAt !== null && !Number.isFinite(Date.parse(row.exitAt)))
        || !Number.isFinite(Date.parse(row.labelEndAt || ''))) {
        throw new RangeError('evaluation row timestamps are invalid');
    }
    if (row.entryAt && row.exitAt && row.exitAt < row.entryAt) throw new RangeError('evaluation row exit precedes entry');
    if (!Number.isSafeInteger(row.horizonMinutes) || row.horizonMinutes < 1 || !['long', 'short'].includes(row.side)) {
        throw new RangeError('evaluation row horizon or side is invalid');
    }
    if (!['executed', 'no_fill'].includes(row.status) || row.featureEventId !== row.eventId) {
        throw new Error('evaluation row must map to an executed/no-fill T26 event and the exact F3 event identity');
    }
    assertHash(row.oosSourceSha256, 'row T26 OOS source SHA-256');
    assertHash(row.decisionSourceSha256, 'row T27 decision source SHA-256');
    if (row.target !== 0 && row.target !== 1) throw new RangeError('evaluation row target must be binary');
    assertFiniteNumber(row.probability, 'probability', { min: 0, max: 1 });
    assertFiniteNumber(row.rawProbability, 'rawProbability', { min: 0, max: 1 });
    assertFiniteNumber(row.calibratedProbability, 'calibratedProbability', { min: 0, max: 1 });
    if (row.calibratedProbability !== row.probability || typeof row.calibrated !== 'boolean') {
        throw new Error('prepared calibrated probability fields are inconsistent');
    }
    assertFiniteNumber(row.stopRiskFraction, 'stopRiskFraction', { min: Number.EPSILON, max: 1 });
    assertFiniteNumber(row.plannedEntry, 'plannedEntry', { min: Number.EPSILON });
    assertFiniteNumber(row.initialRisk, 'initialRisk', { min: Number.EPSILON });
    const derivedRiskFraction = row.initialRisk / row.plannedEntry;
    if (Math.abs(row.stopRiskFraction - derivedRiskFraction) > Math.max(1e-10, derivedRiskFraction * 1e-8)) {
        throw new Error('portfolio stop-risk fraction does not match frozen event initialRisk / plannedEntry');
    }
    if (typeof row.selected !== 'boolean') throw new TypeError('evaluation row policy action must be boolean');
    assertExactKeys(row.regime, new Set(['trend', 'volatility']), 'evaluation regime');
    if (!row.regime || !['bull', 'bear', 'range'].includes(row.regime.trend)
        || !['highvol', 'normalvol'].includes(row.regime.volatility)) {
        throw new TypeError('evaluation row needs a train-thresholded trend and volatility regime');
    }
    for (const key of ['timeOfDayBucket', 'atrBucket', 'costRiskBucket']) {
        if (typeof row[key] !== 'string' || !row[key]) throw new TypeError(`evaluation row ${key} is required`);
    }
    if (!EXPECTED_TIME_BUCKETS.includes(row.timeOfDayBucket)
        || row.timeOfDayBucket !== deriveTimeOfDayBucket(row.signalAt)) {
        throw new Error('evaluation time-of-day bucket does not match America/New_York signal time');
    }
    if (!EXPECTED_RISK_BUCKETS.includes(row.atrBucket) || !EXPECTED_RISK_BUCKETS.includes(row.costRiskBucket)) {
        throw new RangeError('ATR and cost-risk bucket labels must use the frozen low/medium/high fit-only cuts');
    }
    if (!EXPECTED_SETUP_FAMILIES.includes(row.setupId)) throw new RangeError('evaluation setup family is outside the frozen protocol');
    if (!['take', 'no_trade'].includes(row.action)) throw new RangeError('evaluation action is invalid');
    if (row.selected !== (row.action === 'take')) throw new Error('evaluation selected flag differs from the frozen outer decision action');
    if (!['threshold_pass', 'below_threshold', 'unsupported_side', 'unsupported_setup', 'policy_no_trade'].includes(row.actionReason)) {
        throw new RangeError('outer decision actionReason is invalid');
    }
    if (row.threshold !== null) assertFiniteNumber(row.threshold, 'outer decision threshold', { min: 0, max: 1 });
    if (row.action === 'take' && (row.threshold === null || row.probability < row.threshold || row.actionReason !== 'threshold_pass')) {
        throw new Error('outer take action does not match the logged calibrated threshold');
    }
    if (row.action === 'no_trade' && row.actionReason === 'threshold_pass') throw new Error('outer no-trade action has a take reason');
    if (row.actionReason === 'below_threshold' && (row.threshold === null || row.probability >= row.threshold)) {
        throw new Error('outer no-trade reason does not match the logged calibrated threshold');
    }
    if (row.threshold === null && !['policy_no_trade', 'unsupported_side', 'unsupported_setup'].includes(row.actionReason)) {
        throw new Error('null policy threshold must map to a supported no-trade reason');
    }
    if (row.threshold !== null && row.probability < row.threshold
        && !['below_threshold', 'unsupported_side', 'unsupported_setup'].includes(row.actionReason)) {
        throw new Error('below-threshold outer probability has a conflicting decision reason');
    }
    if (!row.calibrated && row.probability !== row.rawProbability) {
        throw new Error('uncalibrated fallback probability must equal the raw outer probability');
    }
    if (typeof row.outcomeReason !== 'string' || !row.outcomeReason
        || row.targetBeforeStop !== null && typeof row.targetBeforeStop !== 'boolean') {
        throw new TypeError('T22 outcome-reason and target-before-stop evidence is required');
    }
    if (row.outcomeReason === 'stop_and_target_same_bar_stop_first' && row.targetBeforeStop !== false
        || ['stop_hit', 'stop_gap', 'stop_gap_after_entry'].includes(row.outcomeReason) && row.targetBeforeStop !== false
        || row.outcomeReason === 'target_hit' && row.targetBeforeStop !== true
        || row.status !== 'executed' && row.targetBeforeStop !== null) {
        throw new Error('T22 outcomeReason and targetBeforeStop combination violates the frozen stop-first label rule');
    }
    if (!row.outcomes || typeof row.outcomes !== 'object') throw new TypeError('evaluation row outcomes are required');
    const expectedOutcomeKeys = allowBlockedDelayedStress ? new Set(COST_SCENARIOS) : new Set([...COST_SCENARIOS, 'delay1Bar10Bps']);
    assertExactKeys(row.outcomes, expectedOutcomeKeys, 'evaluation outcomes');
    assertExactKeys(row.netRByCost, new Set(['0', '5', '10']), 'evaluation netRByCost');
    assertExactKeys(row.targetNetPositiveByCost, new Set(['0', '5', '10']), 'evaluation targetNetPositiveByCost');
    if (['0', '5', '10'].some((key) => !Number.isFinite(row.netRByCost[key])
        || typeof row.targetNetPositiveByCost[key] !== 'boolean'
        || row.targetNetPositiveByCost[key] !== (row.netRByCost[key] > 0))) {
        throw new Error('T22 netR and targetNetPositive cost maps are inconsistent');
    }
    if (row.status !== row.outcomes.cost5.status || row.target !== Number(row.targetNetPositiveByCost['5'])) {
        throw new Error('normalized row primary status/target differs from frozen T22 5 bps outcome');
    }
    for (const outcomeKey of COST_SCENARIOS) {
        assertExactKeys(row.outcomes[outcomeKey], COST_OUTCOME_KEYS, `${outcomeKey} evaluation outcome`);
        validateOutcome(row.outcomes[outcomeKey], outcomeKey);
        const cost = outcomeKey.slice(4);
        if (row.outcomes[outcomeKey].netR !== row.netRByCost[cost]
            || row.outcomes[outcomeKey].status !== row.status
            || row.outcomes[outcomeKey].entryAt !== row.entryAt || row.outcomes[outcomeKey].exitAt !== row.exitAt) {
            throw new Error(`normalized ${outcomeKey} outcome differs from top-level frozen T22 labels`);
        }
    }
    if (allowBlockedDelayedStress && Object.hasOwn(row.outcomes, 'delay1Bar10Bps')) {
        throw new Error('blocked delayed-entry stress must omit unverified delayed outcome values');
    }
    const primaryExitAt = row.outcomes.cost5.exitAt;
    if (row.outcomes.cost0.status !== row.outcomes.cost5.status || row.outcomes.cost10.status !== row.outcomes.cost5.status
        || row.outcomes.cost0.exitAt !== primaryExitAt || row.outcomes.cost10.exitAt !== primaryExitAt) {
        throw new Error('cost-only scenarios must preserve the same execution status and exit timestamp');
    }
    for (const key of COST_SCENARIOS) {
        if (row.outcomes[key].status === 'executed' && row.outcomes[key].entryAt < row.signalAt) throw new RangeError(`${key} entry precedes signal`);
        if (row.outcomes[key].status === 'executed' && row.outcomes[key].exitAt < row.outcomes[key].entryAt) throw new RangeError(`${key} exit precedes entry`);
    }
    for (const key of COST_SCENARIOS) if (row.outcomes[key].entryAt !== row.entryAt || row.outcomes[key].exitAt !== row.exitAt) {
        throw new Error('cost-only scenarios must preserve the base entry and exit timestamps');
    }
    if (!allowBlockedDelayedStress) {
        validateDelayedOutcome(row.outcomes.delay1Bar10Bps, row.signalAt);
    }
    return row;
}

const NY_CLOCK_PARTS = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

function deriveTimeOfDayBucket(signalAt) {
    const parts = Object.fromEntries(NY_CLOCK_PARTS.formatToParts(new Date(signalAt)).map((part) => [part.type, part.value]));
    const minuteOfDay = Number(parts.hour) * 60 + Number(parts.minute);
    if (minuteOfDay < 9 * 60 + 30 || minuteOfDay > 16 * 60) throw new RangeError('signal time is outside regular U.S. equity hours');
    if (minuteOfDay < 10 * 60 + 30) return 'open';
    if (minuteOfDay < 15 * 60) return 'midday';
    return 'close';
}

function addSessionTotal(map, date, value, count = 1) {
    const current = map.get(date) || { sessionDate: date, sum: 0, count: 0 };
    current.sum += value;
    current.count += count;
    map.set(date, current);
}

function scenarioNetR(outcome) {
    if (Number.isFinite(outcome?.netR)) return outcome.netR;
    if (Number.isFinite(outcome?.netRByCost?.['10'])) return outcome.netRByCost['10'];
    return null;
}

function summarizeGroups(rows, groupDimension, groupValue, scenario = 'cost5', expectedKeys = []) {
    const groups = new Map();
    for (const row of rows) {
        const key = groupValue(row);
        const aggregate = groups.get(key) || { key, opportunities: 0, selectedOpportunities: 0, closedExecutedTrades: 0,
            noFill: 0, missingQuote: 0, censored: 0, sessions: new Set(), netRSum: 0 };
        aggregate.opportunities += 1;
        if (row.selected) aggregate.selectedOpportunities += 1;
        const outcome = row.outcomes[scenario];
        if (row.selected) {
            aggregate.netRSum += outcome.netR;
            if (outcome.status === 'executed') {
                aggregate.closedExecutedTrades += 1;
                aggregate.sessions.add(row.sessionDate);
            }
            else if (outcome.status === 'no_fill') aggregate.noFill += 1;
            else if (outcome.status === 'missing_quote') aggregate.missingQuote += 1;
            else if (outcome.status === 'censored') aggregate.censored += 1;
        }
        groups.set(key, aggregate);
    }
    for (const key of expectedKeys) if (!groups.has(key)) groups.set(key, { key, opportunities: 0, selectedOpportunities: 0,
        closedExecutedTrades: 0, noFill: 0, missingQuote: 0, censored: 0, sessions: new Set(), netRSum: 0 });
    return [...groups.values()].map((aggregate) => ({ dimension: groupDimension, key: aggregate.key,
        opportunities: aggregate.opportunities, selectedOpportunities: aggregate.selectedOpportunities,
        closedExecutedTrades: aggregate.closedExecutedTrades, noFill: aggregate.noFill,
        missingQuote: aggregate.missingQuote, censored: aggregate.censored, sessions: aggregate.sessions.size,
        pointNetEVPerSelectedEventR: aggregate.selectedOpportunities ? aggregate.netRSum / aggregate.selectedOpportunities : null,
        failure: aggregate.closedExecutedTrades >= 100 && aggregate.sessions >= 20 && aggregate.netRSum < 0 }));
}

function simulatePolicyPortfolio(rows, { selectionKey, outcomeKey, riskPerPosition = 0.001,
    maxPositions = 5, maxGrossNotional = 1 } = {}) {
    if (typeof selectionKey !== 'string' || typeof outcomeKey !== 'string') throw new TypeError('portfolio selection/outcome keys are required');
    assertFiniteNumber(riskPerPosition, 'riskPerPosition', { min: Number.EPSILON, max: 1 });
    if (!Number.isSafeInteger(maxPositions) || maxPositions < 1) throw new RangeError('maxPositions is invalid');
    assertFiniteNumber(maxGrossNotional, 'maxGrossNotional', { min: Number.EPSILON, max: 1 });
    const candidates = rows.filter((row) => row[selectionKey]).map((row) => ({ row,
        outcome: row.outcomes[outcomeKey] })).sort((a, b) => a.row.signalAt.localeCompare(b.row.signalAt)
            || a.row.symbol.localeCompare(b.row.symbol) || a.row.eventId.localeCompare(b.row.eventId));
    const exits = [];
    const active = new Map();
    const activeSymbolHorizon = new Set();
    const acceptedEventIds = [];
    const suppressed = { duplicateSymbolHorizon: 0, maxPositions: 0, grossNotional: 0, noFill: 0, missingQuote: 0, censored: 0 };
    const sessions = new Map();
    let equity = 1, grossDollars = 0, maxConcurrentPositions = 0, maxGrossDollars = 0;
    const closeThrough = (timestamp) => {
        exits.sort((a, b) => a.exitAt.localeCompare(b.exitAt) || a.symbol.localeCompare(b.symbol) || a.eventId.localeCompare(b.eventId));
        while (exits.length && exits[0].exitAt <= timestamp) {
            const position = exits.shift();
            const pnl = position.notionalDollars * position.stopRiskFraction * position.netR;
            const sessionDate = position.exitAt.slice(0, 10);
            const opening = sessions.get(sessionDate) || { sessionDate, pnl: 0, openingEquity: equity };
            opening.pnl += pnl;
            sessions.set(sessionDate, opening);
            equity += pnl;
            grossDollars -= position.notionalDollars;
            active.delete(position.positionKey);
            activeSymbolHorizon.delete(position.symbolHorizonKey);
        }
    };
    for (const { row, outcome } of candidates) {
        closeThrough(row.signalAt);
        if (!outcome) throw new TypeError(`missing portfolio outcome ${outcomeKey}`);
        if (outcome.status !== 'executed') { suppressed[outcome.status === 'no_fill' ? 'noFill'
            : outcome.status === 'missing_quote' ? 'missingQuote' : 'censored'] += 1; continue; }
        const symbolHorizonKey = `${row.symbol}|${row.horizonMinutes}`;
        if (activeSymbolHorizon.has(symbolHorizonKey)) { suppressed.duplicateSymbolHorizon += 1; continue; }
        if (active.size >= maxPositions) { suppressed.maxPositions += 1; continue; }
        const grossRoom = Math.max(0, equity * maxGrossNotional - grossDollars);
        const notionalDollars = Math.min(equity * riskPerPosition / row.stopRiskFraction, grossRoom);
        if (notionalDollars <= 0) { suppressed.grossNotional += 1; continue; }
        const positionKey = row.eventId;
        active.set(positionKey, true);
        activeSymbolHorizon.add(symbolHorizonKey);
        grossDollars += notionalDollars;
        maxGrossDollars = Math.max(maxGrossDollars, grossDollars / equity);
        maxConcurrentPositions = Math.max(maxConcurrentPositions, active.size);
        acceptedEventIds.push(row.eventId);
        const netR = scenarioNetR(outcome);
        if (!Number.isFinite(netR)) throw new TypeError(`missing finite portfolio return ${outcomeKey}`);
        exits.push({ eventId: row.eventId, exitAt: outcome.exitAt, symbol: row.symbol,
            positionKey, symbolHorizonKey, notionalDollars, stopRiskFraction: row.stopRiskFraction, netR });
    }
    while (exits.length) closeThrough('9999-12-31T23:59:59.999Z');
    const sessionDates = new Set([...rows.map((row) => row.sessionDate), ...sessions.keys()]);
    const sessionReturns = [...sessionDates].map((sessionDate) => {
        const item = sessions.get(sessionDate);
        return { sessionDate, sum: item?.openingEquity ? item.pnl / item.openingEquity : 0, count: 1 };
    }).sort((a, b) => compareIsoDates(a.sessionDate, b.sessionDate));
    return { acceptedEventIds, acceptedTrades: acceptedEventIds.length, suppressed, maxConcurrentPositions,
        maxGrossNotional: maxGrossDollars, endingEquity: equity, sessionReturns };
}

function aggregateScenario(rows, scenario, options) {
    const selected = rows.filter((row) => row.selected);
    const tradeSessions = new Map(), folds = new Map();
    const counts = { selectedOpportunities: selected.length, closedExecutedTrades: 0, noFill: 0, missingQuote: 0, censored: 0 };
    for (const sessionDate of new Set(selected.map((row) => row.sessionDate))) {
        tradeSessions.set(sessionDate, { sessionDate, sum: 0, count: 0 });
    }
    for (const row of selected) {
        const outcome = row.outcomes[scenario];
        const netR = scenarioNetR(outcome);
        if (!Number.isFinite(netR)) throw new TypeError(`missing finite ${scenario} outcome for selected event ${row.eventId}`);
        addSessionTotal(tradeSessions, row.sessionDate, netR, 1);
        const fold = folds.get(row.foldId) || { foldId: row.foldId, sum: 0, selectedEvents: 0,
            count: 0, sessions: new Set() };
        fold.sum += netR; fold.selectedEvents += 1;
        if (outcome.status === 'executed') {
            counts.closedExecutedTrades += 1;
            fold.sessions.add(row.sessionDate);
        } else counts[outcome.status === 'no_fill' ? 'noFill' : outcome.status === 'missing_quote' ? 'missingQuote' : 'censored'] += 1;
        folds.set(row.foldId, fold);
    }
    const ci = bootstrapSessionBlockCi([...tradeSessions.values()], options.bootstrap);
    const closedTradeSessions = new Set(selected.filter((row) => row.outcomes[scenario].status === 'executed')
        .map((row) => row.sessionDate)).size;
    return { costScenario: scenario, ...counts, selectedEventSessions: new Set(selected.map((row) => row.sessionDate)).size,
        closedTradeSessions,
        pointNetEVPerSelectedEventR: selected.length ? [...tradeSessions.values()].reduce((sum, item) => sum + item.sum, 0) / selected.length : null,
        netEvBlockCi: ci,
        foldMetrics: [...folds.values()].map((fold) => ({ foldId: fold.foldId, selectedEvents: fold.selectedEvents,
            closedExecutedTrades: fold.count, sessions: fold.sessions.size,
            pointNetEVPerSelectedEventR: fold.selectedEvents ? fold.sum / fold.selectedEvents : null })) };
}

function evaluateRows(inputRows, options = {}) {
    if (!Array.isArray(inputRows) || inputRows.length === 0) throw new Error('no-go: verified outer evaluation rows are missing');
    const bootstrap = validateBootstrapOptions(options.bootstrap);
    const delayedRowsUnavailable = options.delayedEntryStress?.status === 'blocked'
        && options.delayedEntryStress.artifactVerified !== true;
    const rows = inputRows.map((row) => validateEvaluationRow(row, { allowBlockedDelayedStress: delayedRowsUnavailable }));
    const delayedStatusCounts = delayedRowsUnavailable ? null : { executed: 0, no_fill: 0, censored: 0 };
    const delayedReasonCounts = {};
    if (!delayedRowsUnavailable) {
        for (const row of rows) {
            const outcome = row.outcomes.delay1Bar10Bps;
            delayedStatusCounts[outcome.status] += 1;
            delayedReasonCounts[outcome.outcomeReason] = (delayedReasonCounts[outcome.outcomeReason] || 0) + 1;
        }
    }
    const delayedUnknownRows = delayedStatusCounts?.censored || 0;
    const delayedStressBlocked = options.delayedEntryStress?.status === 'blocked' || delayedUnknownRows > 0;
    const delayedAudit = options.delayedEntryStress?.audit || (delayedStatusCounts ? {
        statusCounts: delayedStatusCounts, reasonCounts: delayedReasonCounts,
        unknownReasons: Object.fromEntries(Object.entries(delayedReasonCounts).filter(([reason]) => reason.startsWith('censored_'))),
        ambiguousScheduleReasons: {}
    } : null);
    const delayedStressReason = options.delayedEntryStress?.reason
        || (delayedUnknownRows ? 'one or more delayed-entry outcomes are censored; no delayed EV or portfolio metric is reported' : null);
    const seen = new Set();
    for (const row of rows) {
        const key = `${row.foldId}|${row.horizonMinutes}|${row.eventId}`;
        if (seen.has(key)) throw new Error(`duplicate outer event identity: ${key}`);
        seen.add(key);
    }
    if (options.expectedFoldIds && (!Array.isArray(options.expectedFoldIds) || options.expectedFoldIds.length !== 6
        || new Set(options.expectedFoldIds).size !== options.expectedFoldIds.length)) {
        throw new RangeError('expectedFoldIds must freeze exactly six distinct outer folds');
    }
    const sessionBrier = new Map();
    let modelSquared = 0;
    for (const row of rows) {
        const modelLoss = (row.probability - row.target) ** 2;
        modelSquared += modelLoss;
        addSessionTotal(sessionBrier, row.sessionDate, modelLoss, 1);
    }
    const brierCi = bootstrapSessionBlockCi([...sessionBrier.values()], bootstrap);
    const costs = {
        '0bps': aggregateScenario(rows, 'cost0', { bootstrap }),
        '5bps': aggregateScenario(rows, 'cost5', { bootstrap }),
        '10bps': aggregateScenario(rows, 'cost10', { bootstrap })
    };
    const delayed = delayedStressBlocked ? null : aggregateScenario(rows, 'delay1Bar10Bps', { bootstrap });
    const policyPortfolio = simulatePolicyPortfolio(rows, { selectionKey: 'selected', outcomeKey: 'cost5' });
    const delayedPortfolio = delayedStressBlocked ? null : simulatePolicyPortfolio(rows, { selectionKey: 'selected', outcomeKey: 'delay1Bar10Bps' });
    const ruleBaselineReason = 'The frozen protocol does not define the rule-only comparator entry/action rule.';
    const rulePortfolio = { status: 'blocked_protocol_undefined', acceptedTrades: null, endingEquity: null,
        sessionReturns: [], reason: ruleBaselineReason };
    const portfolioImprovementCi = { status: 'blocked_protocol_undefined', sessionCount: 0, blockLength: bootstrap.blockLength,
        resamples: bootstrap.resamples, seed: bootstrap.seed, lower: null, upper: null, point: null };
    const expectedSymbols = [...new Set(options.expectedSymbols || [])].sort();
    const expectedRiskBuckets = options.expectedRiskBuckets || ['low', 'medium', 'high'];
    const dimensions = [
        ['trend', (row) => row.regime.trend, EXPECTED_TREND_REGIMES],
        ['volatility', (row) => row.regime.volatility, EXPECTED_VOLATILITY_REGIMES],
        ['setup', (row) => row.setupId, EXPECTED_SETUP_FAMILIES], ['side', (row) => row.side, EXPECTED_SIDE_BUCKETS],
        ['symbol', (row) => row.symbol, expectedSymbols], ['timeOfDay', (row) => row.timeOfDayBucket, EXPECTED_TIME_BUCKETS],
        ['atrBucket', (row) => row.atrBucket, expectedRiskBuckets], ['costRiskBucket', (row) => row.costRiskBucket, expectedRiskBuckets]
    ];
    const groups = Object.fromEntries(dimensions.map(([name, value, keys]) => [name, summarizeGroups(rows, name, value, 'cost5', keys)]));
    const support = {
        potentialEvents: rows.length,
        sessions: new Set(rows.map((row) => row.sessionDate)).size,
        folds: [...new Set(rows.map((row) => row.foldId))].sort(),
        symbols: [...new Set(rows.map((row) => row.symbol))].sort(),
        horizons: [...new Set(rows.map((row) => row.horizonMinutes))].sort((a, b) => a - b),
        setupFamilies: [...new Set(rows.map((row) => row.setupId))].sort()
    };
    const primary = costs['5bps'], stress = costs['10bps'];
    const expectedFolds = options.expectedFoldIds || support.folds;
    const positiveFolds = primary.foldMetrics.filter((fold) => fold.pointNetEVPerSelectedEventR > 0).length;
    const stressPositiveFolds = stress.foldMetrics.filter((fold) => fold.pointNetEVPerSelectedEventR > 0).length;
    const materialRegimes = ['bull', 'bear', 'range', 'highvol'].flatMap((key) => {
        const dim = key === 'highvol' ? 'volatility' : 'trend';
        return groups[dim].filter((group) => group.key === key && group.closedExecutedTrades >= 100 && group.sessions >= 20);
    });
    const majorRegimeFailures = materialRegimes.filter((group) => group.failure);
    const requiredHeldOut = options.heldOutSymbolDiagnostic;
    const diagnosticsComplete = false;
    const heldOutBlocked = requiredHeldOut?.status === 'blocked'
        && requiredHeldOut.reasonCode === 'diagnostic_refit_not_materialized';
    const delayedSelectedMissing = delayed ? delayed.missingQuote + delayed.censored : null;
    const gates = [
        { id: 'base_stop_first_label_provenance', status: options.baseStopFirstProvenance?.status === 'pass' ? 'pass' : 'no-go',
            reason: options.baseStopFirstProvenance?.status === 'pass' ? null
                : 'T22 stop-first label protocol and exact code hashes were not verified' },
        { id: 'net_ev_5bps_lower_ci_positive', status: primary.netEvBlockCi.status !== 'available' ? 'no-go'
            : primary.netEvBlockCi.lower > 0 ? 'pass' : 'fail', value: primary.netEvBlockCi.lower },
        { id: 'net_ev_10bps_lower_ci_positive', status: stress.netEvBlockCi.status !== 'available' ? 'no-go'
            : stress.netEvBlockCi.lower > 0 ? 'pass' : 'fail', value: stress.netEvBlockCi.lower },
        { id: 'minimum_trades', status: stress.closedExecutedTrades >= 500 ? 'pass' : 'fail', value: stress.closedExecutedTrades, required: 500 },
        { id: 'minimum_sessions', status: stress.closedTradeSessions >= 60 ? 'pass' : 'fail', value: stress.closedTradeSessions, required: 60 },
        { id: 'positive_folds_at_5bps', status: expectedFolds.length === 6 && expectedFolds.every((id) => support.folds.includes(id))
            ? (positiveFolds >= 4 ? 'pass' : 'fail') : 'no-go', value: positiveFolds, required: 4, of: 6 },
        { id: 'paired_portfolio_improvement_lower_ci_positive', status: 'no-go', value: null, reason: ruleBaselineReason },
        { id: 'delayed_entry_stress_coverage', status: delayedStressBlocked ? 'no-go'
            : delayedSelectedMissing ? 'no-go' : 'pass', value: delayedSelectedMissing,
            reason: delayedStressBlocked ? delayedStressReason || 'delayed-entry label reconstruction is not independently verified'
                : delayedSelectedMissing ? 'selected delayed-entry outcomes contain missing quotes or censoring' : null,
            diagnostics: delayedAudit || { censoredRows: delayedUnknownRows } },
        { id: 'major_regime_nonnegative', status: majorRegimeFailures.length ? 'fail' : 'pass', failures: majorRegimeFailures },
        { id: 'held_out_symbol_diagnostic', status: diagnosticsComplete ? 'pass' : 'no-go',
            reason: diagnosticsComplete ? null : heldOutBlocked
                ? 'diagnostic refit and outer predictions are not materialized in the frozen T26/T32 artifacts'
                : 'hash-verified held-out-symbol refit diagnostic is missing' }
    ];
    const status = gates.some((gate) => gate.status === 'no-go') ? 'no-go'
        : gates.some((gate) => gate.status === 'fail') ? 'fail' : 'pass';
    return {
        schemaVersion: EVALUATION_SCHEMA,
        status: 'complete',
        methodology: { sessionBootstrap: { unit: 'chronological sessions', blockLength: bootstrap.blockLength,
            resamples: bootstrap.resamples, seed: bootstrap.seed, interval: 'percentile 95%' },
        portfolio: { initialCapital: 1, riskPerPosition: 0.001, maxPositions: 5, maxGrossNotional: 1,
            tieBreak: ['signalAt', 'symbol', 'eventId'], perSymbolPerHorizon: true,
            schedulerDecisionAt: 'signalAt; execution outcomes do not advance decision time',
            policy: policyPortfolio, ruleOnly: rulePortfolio },
        performanceClaims: 'historical diagnostic on frozen cohort only; not a forecast guarantee or live-trading result' },
        support,
        metrics: { brier: { pairedPotentialEvents: rows.length, pairingUnit: 'unique eventId within outer fold and horizon',
            model: modelSquared / rows.length, meanBlockCi: brierCi,
            comparator: null, comparatorStatus: 'no frozen probability baseline is defined in the protocol' },
            costs, stress: { cost: '10bps', entryDelayBars: 1, status: delayedStressBlocked ? 'blocked' : 'verified',
                reason: delayedStressBlocked ? delayedStressReason || 'delayed-entry label reconstruction is not independently verified' : null,
                outcome: delayed,
                portfolio: delayedPortfolio,
                positiveFoldsAt10Bps: stressPositiveFolds,
                stopFirstAppliedAllExecutedBaseRows: rows.every((row) => COST_SCENARIOS.every((key) =>
                    row.outcomes[key].status !== 'executed' || row.outcomes[key].stopFirstApplied === true)),
                delayedStatusCounts: delayedAudit?.statusCounts || null,
                delayedReasonCounts: delayedAudit?.reasonCounts || null,
                delayedUnknownReasons: delayedAudit?.unknownReasons || null,
                missingQuoteRows: null },
            pairedPortfolioImprovement: { status: 'blocked_protocol_undefined', sessionCount: 0, lower95Ci: null,
                upper95Ci: null, interval: portfolioImprovementCi, reason: ruleBaselineReason }, groups },
        decision: { status, promoted: false, gates,
            rationale: status === 'pass' ? 'All numeric and evidence gates passed; independent review and release authorization remain separate requirements.'
                : status === 'fail' ? 'At least one promotion metric failed; do not promote this run.'
                    : 'Required evidence or uncertainty interval is unavailable; no promotion decision can be made.' }
    };
}

function validateSafeArtifactPath(runDirectory, fileName) {
    if (typeof fileName !== 'string' || path.basename(fileName) !== fileName || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(fileName)) {
        throw new Error('evaluation artifact filename must be a plain basename');
    }
    const absoluteDirectory = path.resolve(runDirectory);
    const absoluteFile = path.resolve(absoluteDirectory, fileName);
    if (path.dirname(absoluteFile) !== absoluteDirectory) throw new Error('evaluation artifact path escapes the run directory');
    const stat = fs.lstatSync(absoluteFile);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('evaluation artifact must be a regular non-symlink file');
    return absoluteFile;
}

function sha256File(filePath) {
    const hash = crypto.createHash('sha256');
    return new Promise((resolve, reject) => {
        const input = fs.createReadStream(filePath);
        input.on('data', (chunk) => hash.update(chunk));
        input.on('error', reject);
        input.on('end', () => resolve(hash.digest('hex')));
    });
}

function writeOnceJson(directory, fileName, value) {
    const target = validateSafeArtifactPathForWrite(directory, fileName);
    const temporary = `${target}.tmp`;
    if (fs.existsSync(target) || fs.existsSync(temporary)) throw new Error(`immutable evaluation output already exists: ${fileName}`);
    fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx' });
    fs.renameSync(temporary, target);
    return target;
}

function validateSafeArtifactPathForWrite(runDirectory, fileName) {
    if (typeof fileName !== 'string' || path.basename(fileName) !== fileName || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(fileName)) {
        throw new Error('evaluation output filename must be a plain basename');
    }
    const absoluteDirectory = path.resolve(runDirectory);
    if (!fs.statSync(absoluteDirectory).isDirectory()) throw new Error('evaluation run path must be a directory');
    return path.join(absoluteDirectory, fileName);
}

function renderDecisionReport(evaluation, provenance) {
    const lines = ['# Short-term model promotion review', '', `Decision: **${evaluation.decision.status.toUpperCase()}**`, '',
        `Potential labeled events: ${evaluation.support?.potentialEvents ?? 'unavailable'}`, `Sessions: ${evaluation.support?.sessions ?? 'unavailable'}`,
        `Outer folds: ${evaluation.support?.folds?.join(', ') || 'unavailable'}`, '', '## Promotion gates', ''];
    for (const gate of evaluation.decision.gates) lines.push(`- ${gate.id}: ${gate.status}${gate.value === undefined ? '' : ` (${gate.value})`}${gate.reason ? ` — ${gate.reason}` : ''}`);
    const metrics = evaluation.metrics;
    lines.push('', '## Uncertainty and diagnostics', '',
        `Brier (all paired potential events): ${metrics?.brier?.model ?? 'unavailable'}`,
        `Mean Brier lower 95% block CI: ${metrics?.brier?.meanBlockCi?.lower ?? 'unavailable'}`,
        `5 bps net EV lower 95% block CI: ${metrics?.costs?.['5bps']?.netEvBlockCi?.lower ?? 'unavailable'}`,
        `10 bps net EV lower 95% block CI: ${metrics?.costs?.['10bps']?.netEvBlockCi?.lower ?? 'unavailable'}`,
        `Policy portfolio ending capital: ${evaluation.methodology?.portfolio?.policy?.endingEquity ?? 'unavailable'}`,
        `Rule-only portfolio ending capital: ${evaluation.methodology?.portfolio?.ruleOnly?.endingEquity ?? 'unavailable'}`,
        '', '## Provenance', '', `Input manifest SHA-256: ${provenance.inputManifestSha256 || 'unavailable'}`,
        `Policy artifact SHA-256: ${provenance.policyArtifactSha256 || 'unavailable'}`,
        '', evaluation.decision.rationale, '');
    return lines.join('\n');
}

function writeEvaluationArtifacts(runDirectory, evaluation, provenance = {}) {
    const evaluationArtifact = { ...evaluation, provenance };
    const decision = { schemaVersion: 'private-short-term-promotion-decision-v1', status: evaluation.decision.status,
        promoted: false, createdAt: provenance.createdAt || null, runId: provenance.runId || null,
        evaluationSha256: null, provenance, gates: evaluation.decision.gates, rationale: evaluation.decision.rationale };
    const evaluationFile = path.join(path.resolve(runDirectory), 'evaluation.json');
    const decisionFile = path.join(path.resolve(runDirectory), 'promotion-decision.json');
    const reportFile = path.join(path.resolve(runDirectory), 'report.md');
    if ([evaluationFile, decisionFile, reportFile, `${evaluationFile}.tmp`, `${decisionFile}.tmp`, `${reportFile}.tmp`].some((file) => fs.existsSync(file))) {
        throw new Error('immutable evaluation output already exists or has an interrupted write');
    }
    const evaluationPath = writeOnceJson(runDirectory, 'evaluation.json', evaluationArtifact);
    decision.evaluationSha256 = crypto.createHash('sha256').update(fs.readFileSync(evaluationPath)).digest('hex');
    const decisionPath = writeOnceJson(runDirectory, 'promotion-decision.json', decision);
    const reportPath = validateSafeArtifactPathForWrite(runDirectory, 'report.md');
    fs.writeFileSync(`${reportPath}.tmp`, renderDecisionReport(evaluation, provenance), { flag: 'wx' });
    fs.renameSync(`${reportPath}.tmp`, reportPath);
    return { evaluationPath, decisionPath, reportPath, decision: decision.status };
}

class EvaluationEvidenceError extends Error {
    constructor(code, message) { super(message); this.name = 'EvaluationEvidenceError'; this.code = code; }
}

function createNoGoEvaluation(reason, code = 'evidence_unavailable') {
    return {
        schemaVersion: EVALUATION_SCHEMA,
        status: 'no-go',
        blockedReason: { code, message: String(reason || 'required evaluation evidence is unavailable') },
        methodology: { sessionBootstrap: { unit: 'chronological sessions', blockLength: BLOCK_LENGTH,
            resamples: RESAMPLES, seed: BOOTSTRAP_SEED, interval: 'percentile 95%' },
        performanceClaims: 'No performance estimate was computed because required verified evidence was unavailable.' },
        support: null,
        metrics: null,
        decision: { status: 'no-go', promoted: false,
            gates: [{ id: 'verified_outer_evidence_complete', status: 'no-go', reason: String(reason || 'required evidence unavailable') }],
            rationale: 'No performance claim is made; required input provenance or coverage is missing.' }
    };
}

function projectFile(root, relativePath) {
    if (typeof relativePath !== 'string' || path.isAbsolute(relativePath) || relativePath.includes('\\')) {
        throw new EvaluationEvidenceError('unsafe_path', 'evaluation source path must be project-relative POSIX path');
    }
    const absoluteRoot = path.resolve(root);
    const segments = relativePath.split('/');
    if (!segments.length || segments.some((segment) => !segment || segment === '.' || segment === '..' || segment.includes(':'))) {
        throw new EvaluationEvidenceError('unsafe_path', 'evaluation source path contains an unsafe segment');
    }
    const resolved = path.resolve(absoluteRoot, ...segments);
    if (resolved !== absoluteRoot && !resolved.startsWith(absoluteRoot + path.sep)) {
        throw new EvaluationEvidenceError('unsafe_path', 'evaluation source path escapes project root');
    }
    let current = absoluteRoot;
    for (let index = 0; index < segments.length; index += 1) {
        current = path.join(current, segments[index]);
        const stat = fs.lstatSync(current);
        if (stat.isSymbolicLink() || (index === segments.length - 1 ? !stat.isFile() : !stat.isDirectory())) {
            throw new EvaluationEvidenceError('unsafe_file', 'evaluation source path contains a symlink or unexpected file type');
        }
        const real = path.resolve(fs.realpathSync(current));
        const expected = path.resolve(absoluteRoot, ...segments.slice(0, index + 1));
        const normalize = (value) => process.platform === 'win32' ? value.toLowerCase() : value;
        if (normalize(real) !== normalize(expected)) throw new EvaluationEvidenceError('unsafe_path', 'evaluation source path resolves outside its intended location');
    }
    return resolved;
}

function projectDirectory(root, relativePath) {
    if (typeof relativePath !== 'string' || path.isAbsolute(relativePath) || relativePath.includes('\\')) {
        throw new EvaluationEvidenceError('unsafe_path', 'evaluation directory must be project-relative POSIX path');
    }
    const absoluteRoot = path.resolve(root), segments = relativePath.split('/');
    if (!segments.length || segments.some((segment) => !segment || segment === '.' || segment === '..' || segment.includes(':'))) {
        throw new EvaluationEvidenceError('unsafe_path', 'evaluation directory contains an unsafe segment');
    }
    const resolved = path.resolve(absoluteRoot, ...segments);
    if (!resolved.startsWith(absoluteRoot + path.sep)) throw new EvaluationEvidenceError('unsafe_path', 'evaluation directory escapes project root');
    let current = absoluteRoot;
    for (const segment of segments) {
        current = path.join(current, segment);
        const stat = fs.lstatSync(current);
        if (stat.isSymbolicLink() || !stat.isDirectory()) throw new EvaluationEvidenceError('unsafe_run', 'evaluation directory contains a symlink or non-directory');
        const real = path.resolve(fs.realpathSync(current));
        const expected = path.resolve(current);
        const normalize = (value) => process.platform === 'win32' ? value.toLowerCase() : value;
        if (normalize(real) !== normalize(expected)) throw new EvaluationEvidenceError('unsafe_path', 'evaluation directory resolves outside project root');
    }
    return resolved;
}

function assertRightsClosed(value, name) {
    if (!value || value.externalSharing !== false || value.modelWeightsRetained !== false || value.appForecastApproved !== false) {
        throw new EvaluationEvidenceError('rights_gate', `${name} must assert private local use, no retained model weights, and no app approval`);
    }
}

function assertHash(value, name) {
    if (!SHA256_RE.test(value || '')) throw new EvaluationEvidenceError('invalid_hash', `${name} must be a lowercase SHA-256 digest`);
}

async function verifyRunFile(runDirectory, fileName, expectedSha256, { optional = false } = {}) {
    assertHash(expectedSha256, `${fileName} hash`);
    let absolute;
    try { absolute = validateSafeArtifactPath(runDirectory, fileName); }
    catch (error) {
        if (optional && error.code === 'ENOENT') return null;
        throw error;
    }
    if (await sha256File(absolute) !== expectedSha256) throw new EvaluationEvidenceError('hash_mismatch', `${fileName} SHA-256 mismatch`);
    return absolute;
}

async function* readVerifiedJsonlGzip(filePath, expectedSha256) {
    assertHash(expectedSha256, 'compressed evaluation rows hash');
    const hash = crypto.createHash('sha256');
    const input = fs.createReadStream(filePath);
    const hasher = new Transform({ transform(chunk, encoding, callback) { hash.update(chunk); callback(null, chunk); } });
    const unzip = zlib.createGunzip();
    const pump = pipeline(input, hasher, unzip);
    pump.catch(() => {});
    const lines = readline.createInterface({ input: unzip, crlfDelay: Infinity });
    let completed = false;
    try {
        for await (const line of lines) {
            if (!line) throw new EvaluationEvidenceError('invalid_jsonl', 'blank row in immutable evaluation JSONL');
            let value;
            try { value = JSON.parse(line); }
            catch (error) { throw new EvaluationEvidenceError('invalid_jsonl', `invalid evaluation JSONL row: ${error.message}`); }
            yield value;
        }
        await pump;
        completed = true;
        const actual = hash.digest('hex');
        if (actual !== expectedSha256) throw new EvaluationEvidenceError('hash_mismatch', 'evaluation rows changed while they were being read');
    } finally {
        lines.close();
        if (!completed) { input.destroy(); hasher.destroy(); unzip.destroy(); }
        await pump.catch(() => {});
    }
}

async function readVerifiedJsonlPlain(filePath, expectedSha256) {
    assertHash(expectedSha256, 'plain JSONL shard hash');
    const hash = crypto.createHash('sha256');
    const input = fs.createReadStream(filePath);
    const hasher = new Transform({ transform(chunk, encoding, callback) { hash.update(chunk); callback(null, chunk); } });
    const pump = pipeline(input, hasher);
    pump.catch(() => {});
    const lines = readline.createInterface({ input: hasher, crlfDelay: Infinity });
    const rows = [];
    let completed = false;
    try {
        for await (const line of lines) {
            if (!line) throw new EvaluationEvidenceError('invalid_source_jsonl', 'blank row in event source shard');
            let value;
            try { value = JSON.parse(line); }
            catch (error) { throw new EvaluationEvidenceError('invalid_source_jsonl', `invalid event source row: ${error.message}`); }
            rows.push(value);
        }
        await pump;
        if (hash.digest('hex') !== expectedSha256) throw new EvaluationEvidenceError('source_hash', 'event source shard SHA-256 mismatch');
        completed = true;
        return rows;
    } finally {
        lines.close();
        if (!completed) { input.destroy(); hasher.destroy(); }
        await pump.catch(() => {});
    }
}

const NY_SOURCE_BAR_PARTS = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric',
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

function getNewYorkDateAndMinute(epoch) {
    const parts = Object.fromEntries(NY_SOURCE_BAR_PARTS.formatToParts(new Date(epoch)).map((part) => [part.type, part.value]));
    return { date: `${parts.year}-${parts.month}-${parts.day}`, minute: Number(parts.hour) * 60 + Number(parts.minute) };
}

function parseCalendarClock(value, label) {
    if (typeof value !== 'string' || !/^\d{2}:\d{2}$/.test(value)) {
        throw new EvaluationEvidenceError('delayed_calendar', `frozen calendar has an invalid ${label} clock`);
    }
    const hour = Number(value.slice(0, 2)), minute = Number(value.slice(3));
    if (hour > 23 || minute > 59) throw new EvaluationEvidenceError('delayed_calendar', `frozen calendar has an invalid ${label} clock`);
    return hour * 60 + minute;
}

function buildFrozenSessionMap(calendar) {
    if (!Array.isArray(calendar) || !calendar.length) throw new EvaluationEvidenceError('delayed_calendar', 'frozen U.S. exchange calendar is empty');
    const sessions = new Map();
    for (const session of calendar) {
        const openMinute = parseCalendarClock(session?.open, 'open'), closeMinute = parseCalendarClock(session?.close, 'close');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(session?.date || '') || sessions.has(session.date)
            || closeMinute <= openMinute || (closeMinute - openMinute) % 5 !== 0) {
            throw new EvaluationEvidenceError('delayed_calendar', 'frozen U.S. exchange calendar has a duplicate or invalid session');
        }
        sessions.set(session.date, { openMinute, closeMinute });
    }
    return sessions;
}

async function readVerifiedDelayedBars({ filePath, expectedSha256, expectedRowCount, symbol, cutoffExclusive,
    sessionByDate }) {
    const cutoffMs = Date.parse(cutoffExclusive);
    if (!Number.isSafeInteger(cutoffMs) || !Number.isSafeInteger(expectedRowCount) || expectedRowCount < 1) {
        throw new EvaluationEvidenceError('delayed_source', `source-bar count or cutoff is invalid for ${symbol}`);
    }
    const hash = crypto.createHash('sha256');
    const input = fs.createReadStream(filePath);
    const hasher = new Transform({ transform(chunk, encoding, callback) { hash.update(chunk); callback(null, chunk); } });
    const pump = pipeline(input, hasher);
    pump.catch(() => {});
    const lines = readline.createInterface({ input: hasher, crlfDelay: Infinity });
    const bars = [], sessionLastIndexByDate = new Map();
    let inputRows = 0, previousTimestamp = null, completed = false;
    try {
        for await (const line of lines) {
            if (!line.trim()) continue;
            inputRows += 1;
            let row;
            try { row = JSON.parse(line); }
            catch (error) { throw new EvaluationEvidenceError('delayed_source_jsonl', `${symbol} source-bar row is invalid JSON: ${error.message}`); }
            if (row.symbol !== symbol) throw new EvaluationEvidenceError('delayed_source_symbol', `${symbol} shard contains a different symbol`);
            const timestampMs = typeof row.timestamp === 'string' ? Date.parse(row.timestamp) : NaN;
            if (!Number.isSafeInteger(timestampMs) || timestampMs % DELAYED_BAR_INTERVAL_MS !== 0) {
                throw new EvaluationEvidenceError('delayed_source_timestamp', `${symbol} source-bar timestamp is not five-minute aligned`);
            }
            if (timestampMs >= cutoffMs) continue;
            if (previousTimestamp != null && timestampMs <= previousTimestamp) {
                throw new EvaluationEvidenceError('delayed_source_order', `${symbol} source bars are duplicated or out of order before the frozen cutoff`);
            }
            previousTimestamp = timestampMs;
            const { open, high, low, close, volume } = row;
            if (![open, high, low, close].every(Number.isFinite) || Math.min(open, high, low, close) <= 0
                || high < Math.max(open, close) || low > Math.min(open, close) || high < low
                || !Number.isFinite(volume) || volume < 0) {
                throw new EvaluationEvidenceError('delayed_source_ohlcv', `${symbol} has an invalid pre-cutoff OHLCV row`);
            }
            const local = getNewYorkDateAndMinute(timestampMs), session = sessionByDate.get(local.date);
            if (!session || local.minute < session.openMinute || local.minute + 5 > session.closeMinute
                || (local.minute - session.openMinute) % 5 !== 0) {
                throw new EvaluationEvidenceError('delayed_source_calendar', `${symbol} has a bar outside frozen regular session hours`);
            }
            if (row.source && (row.source.provider !== 'Alpaca' || row.source.feed !== 'sip'
                || row.source.timeframe !== '5Min' || row.source.adjustment !== 'split')) {
                throw new EvaluationEvidenceError('delayed_source_rights', `${symbol} bar provenance differs from the frozen SIP split-adjusted input`);
            }
            const timestamp = new Date(timestampMs).toISOString();
            bars.push({ symbol, instrumentId: row.instrumentId || null, timestamp, date: timestamp, open, high, low, close,
                volume, interval: '5m', session: 'regular', sessionDate: local.date });
            if (local.minute === session.closeMinute - 5) sessionLastIndexByDate.set(local.date, bars.length - 1);
        }
        await pump;
        if (inputRows !== expectedRowCount) throw new EvaluationEvidenceError('delayed_source_count', `${symbol} source row count differs from its frozen source roster`);
        if (hash.digest('hex') !== expectedSha256) throw new EvaluationEvidenceError('delayed_source_hash', `${symbol} source-bar SHA-256 mismatch during deterministic replay`);
        if (!bars.length) throw new EvaluationEvidenceError('delayed_source_empty', `${symbol} has no pre-cutoff source bars`);
        completed = true;
        return { bars, sessionLastIndexByDate, sourceRows: inputRows };
    } finally {
        lines.close();
        if (!completed) { input.destroy(); hasher.destroy(); }
        await pump.catch(() => {});
    }
}

function assertManifestRelativeShardPath(manifestPath, shardPath) {
    if (typeof shardPath !== 'string' || path.posix.isAbsolute(shardPath) || shardPath.includes('\\')
        || shardPath.split('/').some((segment) => !segment || segment === '.' || segment === '..' || segment.includes(':'))) {
        throw new EvaluationEvidenceError('unsafe_source_shard', 'event or F3 shard path is unsafe');
    }
    return path.posix.join(path.posix.dirname(manifestPath), shardPath);
}

function compareCodepointPath(a, b) { return a < b ? -1 : a > b ? 1 : 0; }

async function verifyFullEventFeatureSequence({ root, eventManifestPath, events, featureManifestPath, features,
    joinAudit, preparedRows = [] }) {
    assertRightsClosed(events?.rights, 'T22 event manifest');
    assertRightsClosed(features?.rights, 'F3 feature manifest');
    const eventRefs = events.eventShards, featureRefs = features.eventShards;
    if (!Array.isArray(eventRefs) || !Array.isArray(featureRefs) || eventRefs.length !== events.eventShardCount
        || eventRefs.length !== featureRefs.length || features.featureContract?.pack !== 'F3'
        || features.eventJoinAudit?.exactOneToOne !== true || features.eventJoinAudit?.exactEventIdOrder !== true
        || features.eventJoinAudit?.fullDataset !== true || events.counts?.eventRows !== features.eventJoinAudit.eventRows
        || features.eventJoinAudit.eventRows !== features.eventJoinAudit.joinedEventIds) {
        throw new EvaluationEvidenceError('source_join', 'full T22/F3 manifests do not prove a complete one-to-one ordered join');
    }
    const featureByEventPath = new Map();
    for (const ref of featureRefs) {
        if (typeof ref.eventShardPath !== 'string' || featureByEventPath.has(ref.eventShardPath)) {
            throw new EvaluationEvidenceError('source_join', 'F3 manifest has duplicate or missing event shard references');
        }
        featureByEventPath.set(ref.eventShardPath, ref);
    }
    const orderedEvents = [...eventRefs].sort((a, b) => compareCodepointPath(a.path, b.path));
    const seenEventPaths = new Set();
    const preparedByEventId = new Map();
    const sourceEventsByEventId = new Map();
    for (const row of preparedRows) {
        if (preparedByEventId.has(row.eventId)) throw new EvaluationEvidenceError('event_join', `duplicate prepared eventId ${row.eventId}`);
        preparedByEventId.set(row.eventId, row);
    }
    const eventHash = crypto.createHash('sha256'), featureHash = crypto.createHash('sha256');
    let totalEventRows = 0, totalFeatureGroups = 0;
    for (const eventRef of orderedEvents) {
        if (typeof eventRef.path !== 'string' || seenEventPaths.has(eventRef.path)) {
            throw new EvaluationEvidenceError('source_join', 'T22 event shard path inventory is duplicate or invalid');
        }
        seenEventPaths.add(eventRef.path);
        const featureRef = featureByEventPath.get(eventRef.path);
        if (!featureRef || featureRef.eventRows !== eventRef.rows || featureRef.eventShardSha256 !== eventRef.sha256
            || !Number.isSafeInteger(eventRef.rows) || eventRef.rows < 0 || !Number.isSafeInteger(featureRef.rows)
            || featureRef.rows < 0) throw new EvaluationEvidenceError('source_join', `F3 shard provenance differs at ${eventRef.path}`);
        const eventFile = projectFile(root, assertManifestRelativeShardPath(eventManifestPath, eventRef.path));
        const featureFile = projectFile(root, assertManifestRelativeShardPath(featureManifestPath, featureRef.path));
        const eventRows = await readVerifiedJsonlPlain(eventFile, eventRef.sha256);
        if (eventRows.length !== eventRef.rows) throw new EvaluationEvidenceError('source_join', `event shard count differs at ${eventRef.path}`);
        const featuresForShard = [];
        for await (const group of readVerifiedJsonlGzip(featureFile, featureRef.sha256)) featuresForShard.push(group);
        if (featuresForShard.length !== featureRef.rows) throw new EvaluationEvidenceError('source_join', `F3 shard count differs at ${featureRef.path}`);
        const featureIdsByOrdinal = new Map();
        for (const group of featuresForShard) {
            if (!Array.isArray(group.eventIds) || !Array.isArray(group.eventOrdinals) || !Array.isArray(group.eventAudit)
                || group.eventIds.length !== group.eventOrdinals.length || group.eventIds.length !== group.eventAudit.length) {
                throw new EvaluationEvidenceError('source_join', `F3 event membership is malformed at ${featureRef.path}`);
            }
            for (let index = 0; index < group.eventIds.length; index += 1) {
                const ordinal = group.eventOrdinals[index], eventId = group.eventIds[index];
                const event = eventRows[ordinal];
                if (!Number.isSafeInteger(ordinal) || ordinal < 0 || ordinal >= eventRows.length
                    || typeof eventId !== 'string' || featureIdsByOrdinal.has(ordinal)
                    || group.eventAudit[index]?.eventId !== eventId
                    || group.eventAudit[index]?.labelEndAt !== event?.labelEndAt
                    || group.symbol !== event?.symbol || group.sessionDate !== event?.sessionDate
                    || group.signalAt !== event?.signalAt || group.setupId !== event?.setupId || group.side !== event?.side
                    || group.signalBarIndex !== event?.signalBarIndex) {
                    throw new EvaluationEvidenceError('source_join', `F3 event identity/order mismatch at ${featureRef.path}`);
                }
                featureIdsByOrdinal.set(ordinal, eventId);
            }
        }
        if (featureIdsByOrdinal.size !== eventRows.length) throw new EvaluationEvidenceError('source_join', `F3 event membership is incomplete at ${featureRef.path}`);
        for (let ordinal = 0; ordinal < eventRows.length; ordinal += 1) {
            const event = eventRows[ordinal], eventId = event?.eventId;
            if (typeof eventId !== 'string' || !eventId || featureIdsByOrdinal.get(ordinal) !== eventId) {
                throw new EvaluationEvidenceError('source_join', `T22/F3 ordered eventId mismatch at ${featureRef.path}/${ordinal}`);
            }
            const prepared = preparedByEventId.get(eventId);
            if (prepared) {
                if (prepared.symbol !== event.symbol || prepared.sessionDate !== event.sessionDate
                    || prepared.signalAt !== event.signalAt || prepared.horizonMinutes !== event.horizonMinutes
                    || prepared.setupId !== event.setupId || prepared.side !== event.side
                    || prepared.entryAt !== event.entryAt || prepared.plannedEntry !== event.plannedEntry
                    || prepared.initialRisk !== event.initialRisk || prepared.exitAt !== event.exitAt
                    || prepared.labelEndAt !== event.labelEndAt || prepared.target !== Number(event.targetNetPositiveByCost?.['5'])
                    || prepared.outcomeReason !== event.outcomeReason || prepared.targetBeforeStop !== event.targetBeforeStop
                    || prepared.status !== event.status || prepared.targetNetPositiveByCost?.['0'] !== event.targetNetPositiveByCost?.['0']
                    || prepared.targetNetPositiveByCost?.['5'] !== event.targetNetPositiveByCost?.['5']
                    || prepared.targetNetPositiveByCost?.['10'] !== event.targetNetPositiveByCost?.['10']) {
                    throw new EvaluationEvidenceError('event_join', `prepared evaluation row does not match hash-verified event data at ${eventId}`);
                }
                for (const [scenario, bps] of [['cost0', '0'], ['cost5', '5'], ['cost10', '10']]) {
                    if (prepared.netRByCost?.[bps] !== event.netRByCost?.[bps]
                    || prepared.outcomes?.[scenario]?.stopFirstApplied !== (event.status === 'executed' ? true : null)
                        || prepared.outcomes?.[scenario]?.netR !== event.netRByCost?.[bps]
                        || prepared.outcomes?.[scenario]?.status !== event.status
                        || prepared.outcomes?.[scenario]?.entryAt !== event.entryAt
                        || prepared.outcomes?.[scenario]?.exitAt !== event.exitAt) {
                        throw new EvaluationEvidenceError('event_join', `prepared cost outcome does not match hash-verified event data at ${eventId}/${bps}bps`);
                    }
                }
                sourceEventsByEventId.set(eventId, event);
                preparedByEventId.delete(eventId);
            }
            eventHash.update(`${eventId}\n`, 'utf8');
            featureHash.update(`${featureIdsByOrdinal.get(ordinal)}\n`, 'utf8');
        }
        totalEventRows += eventRows.length;
        totalFeatureGroups += featuresForShard.length;
    }
    if (featureByEventPath.size !== seenEventPaths.size || totalEventRows !== events.counts?.eventRows
        || totalEventRows !== features.eventJoinAudit.eventRows || totalFeatureGroups !== features.eventJoinAudit.featureGroups) {
        throw new EvaluationEvidenceError('source_join', 'full T22/F3 shard totals differ from hash-pinned manifests');
    }
    if (preparedByEventId.size) throw new EvaluationEvidenceError('event_join', 'prepared outer rows are absent from verified T22 event shards');
    const eventSequenceSha256 = eventHash.digest('hex'), featureSequenceSha256 = featureHash.digest('hex');
    if (eventSequenceSha256 !== featureSequenceSha256
        || eventSequenceSha256 !== features.eventJoinAudit.eventIdSequenceSha256
        || eventSequenceSha256 !== joinAudit.fullEventIdSequenceSha256
        || featureSequenceSha256 !== joinAudit.fullFeatureIdSequenceSha256) {
        throw new EvaluationEvidenceError('source_join', 'recomputed full T22/F3 event sequence digest differs from the manifests');
    }
    return { eventRows: totalEventRows, featureGroups: totalFeatureGroups, eventIdSequenceSha256: eventSequenceSha256,
        featureIdSequenceSha256: featureSequenceSha256, sourceEventsByEventId };
}

async function verifyDelayedSourceBars({ root, sourceManifests, events, features, expectedSymbols, rows, sourceEvents }) {
    const sources = new Map(sourceManifests.map((source) => [source.key, source]));
    const expandedRef = sources.get('expandedManifest'), snapshotRef = sources.get('sourceSnapshot'), codeRef = sources.get('delayCode');
    if (!expandedRef || !snapshotRef || !codeRef) throw new EvaluationEvidenceError('delayed_source', 'expanded manifest, source snapshot, and relabel code provenance are required');
    if (codeRef.relativePath !== 'services/ta/setupOutcomeLabels.js'
        || codeRef.sha256 !== features.codeSha256?.['services/ta/setupOutcomeLabels.js']
        || await sha256File(projectFile(root, codeRef.relativePath)) !== codeRef.sha256) {
        throw new EvaluationEvidenceError('delayed_code_hash', 'delayed replay must use the exact F3-pinned setupOutcomeLabels implementation');
    }
    const expandedPath = projectFile(root, expandedRef.relativePath);
    const snapshotPath = projectFile(root, snapshotRef.relativePath);
    if (await sha256File(expandedPath) !== expandedRef.sha256 || await sha256File(snapshotPath) !== snapshotRef.sha256) {
        throw new EvaluationEvidenceError('delayed_source_hash', 'expanded manifest or source snapshot changed during delayed replay verification');
    }
    const expandedManifest = JSON.parse(fs.readFileSync(expandedPath, 'utf8'));
    const sourceSnapshot = JSON.parse(fs.readFileSync(snapshotPath, 'utf8'));
    assertRightsClosed(expandedManifest.rights, 'expanded Alpaca source manifest');
    if (expandedManifest.schemaVersion !== 'alpaca-sip-expanded-private-exploratory-v1'
        || expandedManifest.provider !== 'Alpaca' || expandedManifest.feed !== 'sip'
        || expandedManifest.timeframe !== '5Min' || expandedManifest.adjustment !== 'split'
        || !Array.isArray(expandedManifest.symbols)
        || sourceSnapshot.schemaVersion !== 'short-term-model-source-snapshot-v1'
        || !Array.isArray(sourceSnapshot.files) || sourceSnapshot.files.length !== sourceSnapshot.fileCount) {
        throw new EvaluationEvidenceError('delayed_source', 'expanded source manifest or snapshot schema is incomplete');
    }
    if (events.source?.manifestPath !== expandedRef.relativePath || events.source?.manifestSha256 !== expandedRef.sha256
        || events.source?.sourceSnapshotPath !== snapshotRef.relativePath || events.source?.sourceSnapshotSha256 !== snapshotRef.sha256) {
        throw new EvaluationEvidenceError('delayed_source', 'events-v1 does not pin the exact expanded-manifest and source-snapshot files');
    }
    const snapshotById = new Map(sourceSnapshot.files.map((item) => [item.id, item]));
    const snapshotExpanded = snapshotById.get('expandedManifest');
    if (!snapshotExpanded || snapshotExpanded.path !== expandedRef.relativePath || snapshotExpanded.sha256 !== expandedRef.sha256
        || !snapshotExpanded.bytes || fs.statSync(expandedPath).size !== snapshotExpanded.bytes
        || snapshotById.size !== sourceSnapshot.files.length) {
        throw new EvaluationEvidenceError('delayed_source', 'source snapshot does not pin the expanded manifest');
    }
    const expandedDirectory = path.posix.dirname(expandedRef.relativePath);
    const expandedSymbols = new Map(expandedManifest.symbols.map((item) => [item.symbol, item]));
    const sortedExpectedSymbols = [...expectedSymbols].sort();
    const frozenEquities = expandedManifest.universe?.equities;
    const eventSourceSymbols = events.source?.symbols;
    const eventSourceBySymbol = new Map(Array.isArray(eventSourceSymbols)
        ? eventSourceSymbols.map((item) => [item.symbol, item]) : []);
    if (expandedSymbols.size !== expandedManifest.symbols.length || expectedSymbols.length !== 70
        || expectedSymbols.some((symbol) => typeof symbol !== 'string' || !/^[A-Z0-9.-]+$/.test(symbol))
        || !Array.isArray(frozenEquities) || frozenEquities.length !== expectedSymbols.length
        || new Set(frozenEquities).size !== frozenEquities.length
        || [...frozenEquities].sort().some((symbol, index) => symbol !== sortedExpectedSymbols[index])
        || events.source?.symbolCount !== expectedSymbols.length || eventSourceBySymbol.size !== expectedSymbols.length
        || !Array.isArray(eventSourceSymbols) || eventSourceSymbols.length !== expectedSymbols.length
        || expectedSymbols.some((symbol) => !eventSourceBySymbol.has(symbol))) {
        throw new EvaluationEvidenceError('delayed_cohort_mismatch', 'expanded universe, T22 raw-source roster, and the frozen evaluation cohort must contain the same 70 unique equities');
    }
    if (!Array.isArray(rows) || !sourceEvents || typeof sourceEvents.get !== 'function') {
        throw new EvaluationEvidenceError('delayed_replay_inputs', 'hash-verified T22 event rows and normalized evaluation rows are required for independent relabeling');
    }
    const calendarPath = projectFile(root, events.source?.calendarPath || '');
    if (!SHA256_RE.test(events.source?.calendarSha256 || '') || await sha256File(calendarPath) !== events.source.calendarSha256) {
        throw new EvaluationEvidenceError('delayed_calendar_hash', 'T22 source calendar is missing or differs from its frozen hash');
    }
    const sessionByDate = buildFrozenSessionMap(JSON.parse(fs.readFileSync(calendarPath, 'utf8')));
    const cutoffExclusive = events.source?.developmentCutoffExclusive;
    if (!Number.isFinite(Date.parse(cutoffExclusive || ''))) {
        throw new EvaluationEvidenceError('delayed_cutoff', 'T22 frozen source-bar cutoff is invalid');
    }
    const rowsBySymbol = new Map(expectedSymbols.map((symbol) => [symbol, []]));
    for (const row of rows) {
        if (!rowsBySymbol.has(row.symbol)) throw new EvaluationEvidenceError('delayed_replay_universe', `outer event ${row.eventId} is outside the frozen source cohort`);
        rowsBySymbol.get(row.symbol).push(row);
    }
    const replayByKey = new Map();
    const verified = [];
    for (const symbol of expectedSymbols) {
        const eventSource = eventSourceBySymbol.get(symbol);
        const developmentRelativePath = path.posix.join(expandedDirectory, 'symbols-development', `${symbol}.jsonl`);
        let sourceKind, relativePath, expectedSha256, expectedRowCount, snapshotRefForSymbol;
        if (fs.existsSync(path.resolve(root, ...developmentRelativePath.split('/')))) {
            sourceKind = 'development-partition';
            relativePath = developmentRelativePath;
            snapshotRefForSymbol = snapshotById.get(`development-partition:${symbol}`);
            if (!snapshotRefForSymbol || snapshotRefForSymbol.path !== relativePath
                || !SHA256_RE.test(snapshotRefForSymbol.sha256 || '')
                || !Number.isSafeInteger(snapshotRefForSymbol.bytes) || snapshotRefForSymbol.bytes < 1) {
                throw new EvaluationEvidenceError('delayed_source', `source snapshot does not pin the T22 development partition for ${symbol}`);
            }
            expectedSha256 = snapshotRefForSymbol.sha256;
            expectedRowCount = eventSource?.inputRows;
        } else {
            sourceKind = 'expanded-manifest';
            const entry = expandedSymbols.get(symbol);
            if (!entry || entry.group !== 'us-listed-equity' || typeof entry.file !== 'string'
                || path.posix.basename(entry.file) !== entry.file || !SHA256_RE.test(entry.sha256 || '')
                || !Number.isSafeInteger(entry.bars) || entry.bars < 1) {
                throw new EvaluationEvidenceError('delayed_source', `expanded manifest has no valid source-bar reference for ${symbol}`);
            }
            relativePath = path.posix.join(expandedDirectory, 'symbols', entry.file);
            expectedSha256 = entry.sha256;
            expectedRowCount = entry.bars;
            snapshotRefForSymbol = snapshotById.get(`expanded:${symbol}`);
            if (!snapshotRefForSymbol || snapshotRefForSymbol.path !== relativePath
                || snapshotRefForSymbol.sha256 !== entry.sha256 || snapshotRefForSymbol.manifestSha256 !== entry.sha256
                || snapshotRefForSymbol.manifestHashMatches !== true
                || !Number.isSafeInteger(snapshotRefForSymbol.bytes) || snapshotRefForSymbol.bytes < 1) {
                throw new EvaluationEvidenceError('delayed_source', `source snapshot and expanded manifest disagree for ${symbol}`);
            }
        }
        if (!eventSource || eventSource.path !== relativePath || eventSource.sha256 !== expectedSha256
            || !Number.isSafeInteger(eventSource.inputRows) || eventSource.inputRows < 1
            || expectedRowCount !== eventSource.inputRows) {
            throw new EvaluationEvidenceError('delayed_source', `T22 source roster, frozen source snapshot, and selected source file disagree for ${symbol}`);
        }
        const absolute = projectFile(root, relativePath);
        const stat = fs.statSync(absolute);
        if (stat.size !== snapshotRefForSymbol.bytes) {
            throw new EvaluationEvidenceError('delayed_source_hash', `raw-bar shard size differs from the source snapshot for ${symbol}`);
        }
        verified.push({ symbol, sourceKind, relativePath, sha256: expectedSha256, bars: expectedRowCount, bytes: stat.size });
        const symbolRows = rowsBySymbol.get(symbol);
        if (!symbolRows.length) {
            if (await sha256File(absolute) !== expectedSha256) {
                throw new EvaluationEvidenceError('delayed_source_hash', `raw-bar shard SHA-256 mismatch for ${symbol}`);
            }
            continue;
        }
        const sourceBars = await readVerifiedDelayedBars({ filePath: absolute, expectedSha256,
            expectedRowCount, symbol, cutoffExclusive, sessionByDate });
        for (const row of symbolRows) {
            const event = sourceEvents.get(row.eventId);
            if (!event || event.eventId !== row.eventId || event.symbol !== row.symbol
                || event.sessionDate !== row.sessionDate || event.signalAt !== row.signalAt
                || event.horizonMinutes !== row.horizonMinutes || event.setupId !== row.setupId || event.side !== row.side
                || event.plannedEntry !== row.plannedEntry || event.initialRisk !== row.initialRisk) {
                throw new EvaluationEvidenceError('delayed_event_join', `delayed replay event does not match hash-verified T22 identity/plan at ${row.eventId}`);
            }
            const replay = replayDelayedOutcome({ event, bars: sourceBars.bars,
                sessionLastIndex: sourceBars.sessionLastIndexByDate.get(event.sessionDate) ?? null });
            const key = `${row.foldId}|${row.horizonMinutes}|${row.eventId}`;
            if (replayByKey.has(key)) throw new EvaluationEvidenceError('delayed_event_duplicate', `duplicate delayed replay event ${key}`);
            replayByKey.set(key, { foldId: row.foldId, horizonMinutes: row.horizonMinutes, eventId: row.eventId,
                status: replay.status, scheduledEntryAt: replay.scheduledEntryAt, entryAt: replay.entryAt,
                entryPrice: replay.entryPrice, exitAt: replay.exitAt, outcomeReason: replay.outcomeReason,
                netRByCost: replay.netRByCost, stopFirstApplied: replay.stopFirstApplied });
        }
    }
    if (replayByKey.size !== rows.length) throw new EvaluationEvidenceError('delayed_replay_coverage', 'independent delayed replay does not cover every normalized outer event');
    const replayedLabels = rows.map((row) => {
        const key = `${row.foldId}|${row.horizonMinutes}|${row.eventId}`;
        const replay = replayByKey.get(key);
        if (!replay) throw new EvaluationEvidenceError('delayed_replay_coverage', `independent delayed replay is missing ${key}`);
        return replay;
    });
    return { status: 'pass', expandedManifestSha256: expandedRef.sha256, sourceSnapshotSha256: snapshotRef.sha256,
        calendarSha256: events.source.calendarSha256, delayCodeSha256: codeRef.sha256,
        symbolShardCount: verified.length, totalBars: verified.reduce((sum, item) => sum + item.bars, 0),
        replayedRows: replayedLabels.length, shards: verified, replayedLabels };
}

async function verifyBaseStopFirstProvenance({ root, events, features }) {
    const expected = {
        'scripts/ta-data/model-improvement/build-events.js': features.codeSha256?.['scripts/ta-data/model-improvement/build-events.js'],
        'services/ta/setupOutcomeLabels.js': features.codeSha256?.['services/ta/setupOutcomeLabels.js']
    };
    const exitRule = String(events.labelProtocol?.exit || '').toLowerCase();
    const targetRule = String(events.labelProtocol?.targetBeforeStop || '').toLowerCase();
    if (!exitRule.includes('one bar touches both stop and target, stop wins') || !exitRule.includes('stop-first')
        || !targetRule.includes('stop-first on same-bar ambiguity') || !expected['scripts/ta-data/model-improvement/build-events.js']
        || !expected['services/ta/setupOutcomeLabels.js']) {
        throw new EvaluationEvidenceError('stop_first_provenance', 'T22 label protocol or feature code-hash manifest does not establish stop-first outcomes');
    }
    const codeHashes = {};
    for (const [relativePath, expectedHash] of Object.entries(expected)) {
        assertHash(expectedHash, `${relativePath} frozen label-code SHA-256`);
        const actualHash = await sha256File(projectFile(root, relativePath));
        if (actualHash !== expectedHash) throw new EvaluationEvidenceError('stop_first_provenance', `${relativePath} changed from the T22/F3 frozen label pipeline`);
        codeHashes[relativePath] = actualHash;
    }
    return { status: 'pass', protocolExitRule: events.labelProtocol.exit, protocolTargetBeforeStop: events.labelProtocol.targetBeforeStop,
        codeHashes };
}

function validateInputManifest(manifest, runId) {
    if (!manifest || manifest.schemaVersion !== 'private-short-term-evaluation-input-v1' || manifest.runId !== runId) {
        throw new EvaluationEvidenceError('manifest_schema', 'evaluation-input-v1.json schema or run id mismatch');
    }
    assertRightsClosed(manifest.rights, 'evaluation input manifest');
    if (!manifest.policyArtifact || manifest.policyArtifact.fileName !== 'calibration-policy-v1.json') {
        throw new EvaluationEvidenceError('policy_artifact', 'hash-linked T27 calibration-policy-v1.json is required');
    }
    assertHash(manifest.policyArtifact.sha256, 'T27 calibration-policy-v1.json SHA-256');
    if (!manifest.rows || manifest.rows.fileName !== 'evaluation-rows.jsonl.gz'
        || !Number.isSafeInteger(manifest.rows.recordCount) || manifest.rows.recordCount < 1) {
        throw new EvaluationEvidenceError('rows_manifest', 'evaluation rows metadata is missing or empty');
    }
    assertHash(manifest.rows.sha256, 'evaluation rows SHA-256');
    if (!Array.isArray(manifest.outerSources) || manifest.outerSources.length !== 12) {
        throw new EvaluationEvidenceError('outer_coverage', 'evaluation input must list six folds across both frozen horizons');
    }
    const artifactNames = new Set();
    const combinations = new Set();
    const foldIds = new Set();
    const horizonsByFold = new Map();
    let referencedRows = 0;
    for (const source of manifest.outerSources) {
        if (!source || typeof source.foldId !== 'string' || !Object.hasOwn(CANDIDATE_HORIZON, source.candidateId)
            || CANDIDATE_HORIZON[source.candidateId] !== source.horizonMinutes || ![15, 30].includes(source.horizonMinutes)) {
            throw new EvaluationEvidenceError('outer_coverage', 'outer source has invalid frozen candidate/horizon mapping');
        }
        const key = `${source.foldId}|${source.horizonMinutes}`;
        if (combinations.has(key)) throw new EvaluationEvidenceError('outer_coverage', 'duplicate fold/horizon source');
        combinations.add(key); foldIds.add(source.foldId);
        const horizons = horizonsByFold.get(source.foldId) || new Set();
        horizons.add(source.horizonMinutes);
        horizonsByFold.set(source.foldId, horizons);
        for (const field of ['oos', 'decisions']) {
            const reference = source[field];
            if (!reference || typeof reference.fileName !== 'string' || !Number.isSafeInteger(reference.recordCount)
                || reference.recordCount < 1) throw new EvaluationEvidenceError('outer_reference', `${field} outer source reference is malformed or empty`);
            if (artifactNames.has(reference.fileName)) throw new EvaluationEvidenceError('outer_reference', 'outer source artifact filename is reused');
            artifactNames.add(reference.fileName);
            assertHash(reference.sha256, `${field} SHA-256`);
        }
        if (source.decisions.sourceOuterOosSha256 !== source.oos.sha256
            || source.oos.recordCount !== source.decisions.recordCount) {
            throw new EvaluationEvidenceError('outer_pairing', 'outer decisions do not reference the exact OOS artifact/count');
        }
        referencedRows += source.oos.recordCount;
    }
    if (foldIds.size !== 6 || [...horizonsByFold.values()].some((horizons) => horizons.size !== 2 || !horizons.has(15) || !horizons.has(30))
        || referencedRows !== manifest.rows.recordCount) {
        throw new EvaluationEvidenceError('outer_coverage', 'outer fold/horizon or joined row counts are incomplete');
    }
    if (!manifest.joinAudit || manifest.joinAudit.status !== 'pass' || manifest.joinAudit.exactOneToOne !== true
        || manifest.joinAudit.eventIdOrderPreserved !== true || manifest.joinAudit.rows !== manifest.rows.recordCount
        || manifest.joinAudit.unmatchedDecisions !== 0 || manifest.joinAudit.unmatchedOutcomes !== 0
        || manifest.joinAudit.identityMismatches !== 0 || manifest.joinAudit.duplicateEventKeys !== 0) {
        throw new EvaluationEvidenceError('join_audit', 'event, decision, and outcome join audit is incomplete or failed');
    }
    for (const key of ['fullEventIdSequenceSha256', 'fullFeatureIdSequenceSha256',
        'outerEventIdSequenceSha256', 'outerFeatureIdSequenceSha256']) {
        assertHash(manifest.joinAudit[key], `${key} SHA-256`);
    }
    if (manifest.joinAudit.fullSequenceAlgorithm !== FULL_SEQUENCE_ALGORITHM
        || manifest.joinAudit.outerSequenceAlgorithm !== OUTER_SEQUENCE_ALGORITHM) {
        throw new EvaluationEvidenceError('join_audit', 'event sequence digest algorithm does not match the frozen canonical order contract');
    }
    if (manifest.joinAudit.fullEventIdSequenceSha256 !== manifest.joinAudit.fullFeatureIdSequenceSha256
        || manifest.joinAudit.outerEventIdSequenceSha256 !== manifest.joinAudit.outerFeatureIdSequenceSha256) {
        throw new EvaluationEvidenceError('join_audit', 'event and F3 feature sequences must match for full and outer joins');
    }
    const hasDelayedArtifact = Boolean(manifest.delayedEntryStress?.artifact);
    if (manifest.joinAudit.sourceShardsVerified !== true
        || (hasDelayedArtifact && manifest.joinAudit.delayedLabelJoinExact !== true)
        || (!hasDelayedArtifact && manifest.joinAudit.delayedLabelJoinExact !== false)) {
        throw new EvaluationEvidenceError('join_audit', 'event/F3 source shards or delayed-label join status is inconsistent');
    }
    const baseSourceKeys = ['events', 'features', 'protocol', 'foldSchedule'];
    const delayedSourceKeys = ['expandedManifest', 'sourceSnapshot', 'delayCode'];
    const requiredSourceKeys = hasDelayedArtifact
        ? [...baseSourceKeys, ...delayedSourceKeys] : baseSourceKeys;
    const sourceKeys = Array.isArray(manifest.sourceManifests) ? manifest.sourceManifests.map((item) => item?.key) : [];
    if (!Array.isArray(manifest.sourceManifests) || new Set(sourceKeys).size !== sourceKeys.length
        || !requiredSourceKeys.every((key) => manifest.sourceManifests.some((item) =>
            item.key === key && typeof item.relativePath === 'string' && SHA256_RE.test(item.sha256 || '')))) {
        throw new EvaluationEvidenceError('source_manifest', 'event/feature/protocol/fold, delayed-outcome, and delayed-label code hashes are required');
    }
    if (!manifest.regimeThresholds || manifest.regimeThresholds.method !== 'fold-fit-only-quantiles-v1'
        || manifest.regimeThresholds.fitRoleOnly !== true || !Array.isArray(manifest.regimeThresholds.folds)
        || manifest.regimeThresholds.folds.length !== 6
        || new Set(manifest.regimeThresholds.folds.map((item) => item.foldId)).size !== 6
        || manifest.regimeThresholds.folds.some((item) => !foldIds.has(item.foldId) || !Number.isSafeInteger(item.fitRows) || item.fitRows < 1
            || !Number.isFinite(item.trendDeadzoneAbsReturn) || item.trendDeadzoneAbsReturn < 0
            || !Number.isFinite(item.highVolatilityCutoff) || item.highVolatilityCutoff <= 0
            || !Number.isFinite(item.atrLowCutoff) || !Number.isFinite(item.atrHighCutoff) || item.atrLowCutoff >= item.atrHighCutoff
            || !Number.isFinite(item.costRiskLowCutoff) || !Number.isFinite(item.costRiskHighCutoff) || item.costRiskLowCutoff >= item.costRiskHighCutoff)) {
        throw new EvaluationEvidenceError('regime_thresholds', 'six fold-specific train-only regime/bucket cut definitions are required');
    }
    if (!manifest.heldOutSymbolDiagnostic || manifest.heldOutSymbolDiagnostic.status !== 'blocked'
        || manifest.heldOutSymbolDiagnostic.reasonCode !== 'diagnostic_refit_not_materialized'
        || !Array.isArray(manifest.heldOutSymbolDiagnostic.excludedSymbols) || !manifest.heldOutSymbolDiagnostic.excludedSymbols.length
        || !manifest.heldOutSymbolDiagnostic.sourceHashes || requiredSourceKeys.slice(0, 4).some((key) => {
            const source = manifest.sourceManifests.find((item) => item.key === key);
            const sourceHashKey = key === 'foldSchedule' ? 'foldSchedule' : key;
            return manifest.heldOutSymbolDiagnostic.sourceHashes[sourceHashKey] !== source.sha256;
        })) {
        throw new EvaluationEvidenceError('heldout_diagnostic', 'held-out-symbol diagnostic must be explicitly blocked and hash-linked to frozen sources');
    }
    if (!manifest.ruleBaseline || manifest.ruleBaseline.status !== 'blocked_protocol_undefined'
        || manifest.ruleBaseline.reason !== RULE_BASELINE_BLOCK_REASON) {
        throw new EvaluationEvidenceError('baseline_provenance', 'protocol-v2 comparator ambiguity must remain explicitly blocked');
    }
    if (manifest.delayedEntryStress?.status === 'complete' || hasDelayedArtifact) {
        if (manifest.delayedEntryStress.method !== 'next-completed-five-minute-bar-relabel-v1'
            || manifest.delayedEntryStress.rowCount !== manifest.rows.recordCount
            || !SHA256_RE.test(manifest.delayedEntryStress.sourceDataSha256 || '')
            || !SHA256_RE.test(manifest.delayedEntryStress.labelCodeSha256 || '')
            || !manifest.delayedEntryStress.artifact
            || manifest.delayedEntryStress.artifact.fileName !== 'delayed-labels.jsonl.gz'
            || manifest.delayedEntryStress.artifact.recordCount !== manifest.rows.recordCount) {
            throw new EvaluationEvidenceError('delayed_entry', 'delayed labels need a hash/count-pinned artifact and source/code provenance');
        }
        assertHash(manifest.delayedEntryStress.artifact.sha256, 'delayed-labels.jsonl.gz SHA-256');
        if (artifactNames.has(manifest.delayedEntryStress.artifact.fileName)) {
            throw new EvaluationEvidenceError('delayed_entry', 'delayed-label artifact reuses an outer decision/OOS filename');
        }
        if (!['complete', 'blocked'].includes(manifest.delayedEntryStress.status)
            || manifest.delayedEntryStress.status === 'blocked'
                && (!manifest.delayedEntryStress.reasonCode || !manifest.delayedEntryStress.reason)) {
            throw new EvaluationEvidenceError('delayed_entry', 'delayed artifact status must be complete or explicitly blocked');
        }
    } else if (manifest.delayedEntryStress?.status !== 'blocked'
        || typeof manifest.delayedEntryStress.reasonCode !== 'string' || !manifest.delayedEntryStress.reasonCode
        || typeof manifest.delayedEntryStress.reason !== 'string' || !manifest.delayedEntryStress.reason
        || manifest.delayedEntryStress.artifact !== undefined) {
        throw new EvaluationEvidenceError('delayed_entry', 'delayed stress must be complete with a pinned label file or explicitly blocked with a reason');
    }
    return manifest;
}

function sameObjectValues(a, b) {
    if (!a || !b || Object.keys(a).length !== Object.keys(b).length) return false;
    return Object.keys(a).every((key) => Object.hasOwn(b, key) && a[key] === b[key]);
}

function verifyCalibrationPolicy(policy, { runId, runCompleteSha256, outerSources, expectedFoldIds,
    expectedInputHashes, protocolSha256, foldsSha256 } = {}) {
    if (!policy || policy.schemaVersion !== 'private-short-term-calibration-policy-v1' || policy.runId !== runId
        || policy.runCompleteSha256 !== runCompleteSha256 || policy.status !== 'private_local_policy_research_not_release_approved'
        || policy.protocolVersion !== 'us-setup-net-outcome-pilot-v2' || policy.protocolSha256 !== protocolSha256
        || policy.foldsSha256 !== foldsSha256 || !sameObjectValues(policy.inputRunHashes, expectedInputHashes)
        || !Array.isArray(policy.folds) || policy.folds.length !== 6
        || new Set(policy.folds.map((item) => item.foldId)).size !== 6
        || !Array.isArray(expectedFoldIds) || expectedFoldIds.length !== 6
        || [...policy.folds.map((item) => item.foldId)].sort().join('|') !== [...expectedFoldIds].sort().join('|')) {
        throw new EvaluationEvidenceError('policy_artifact', 'T27 calibration-policy-v1.json does not match the completed T26 run');
    }
    assertRightsClosed(policy.rights, 'T27 calibration policy');
    if (policy.rights.calibratorCoefficientsPersisted !== false || policy.rights.outerOutcomesUsed !== false
        || !policy.codeHashes || !SHA256_RE.test(policy.codeHashes.script || '')
        || !SHA256_RE.test(policy.codeHashes.decisionPolicyService || '')
        || policy.candidateSelection?.metric !== 'tune_brier' || policy.candidateSelection?.role !== 'tune'
        || policy.scheduler?.policy !== 'one_open_position_per_symbol_per_horizon_until_exitAt'
        || policy.scheduler?.tieOrder !== 'signalAt,symbol,eventId' || policy.scheduler?.noFillOccupiesPosition !== false) {
        throw new EvaluationEvidenceError('policy_rights', 'T27 policy artifact rights or code-hash audit is incomplete');
    }
    for (const fold of policy.folds) {
        if (!Array.isArray(fold.horizons) || fold.horizons.length !== 2
            || new Set(fold.horizons.map((item) => item.horizonMinutes)).size !== 2
            || !fold.horizons.some((item) => item.horizonMinutes === 15)
            || !fold.horizons.some((item) => item.horizonMinutes === 30)) {
            throw new EvaluationEvidenceError('policy_coverage', 'T27 policy must contain exactly one complete 15m and 30m horizon per fold');
        }
    }
    for (const source of outerSources) {
        const fold = policy.folds.find((item) => item.foldId === source.foldId);
        const horizon = fold?.horizons?.find((item) => item.horizonMinutes === source.horizonMinutes);
        if (!horizon || horizon.status !== 'complete' || horizon.selection?.candidateId !== source.candidateId
            || CANDIDATE_HORIZON[horizon.selection?.candidateId] !== source.horizonMinutes
            || horizon.calibrator?.sourceRole !== 'calibration'
            || !['calibrated', 'uncalibrated_raw_fallback'].includes(horizon.calibrator?.status)
            || horizon.outerSourceArtifact?.role !== 'outer-validation'
            || horizon.outerSourceArtifact.fileName !== source.oos.fileName
            || horizon.outerSourceArtifact.sha256 !== source.oos.sha256
            || horizon.outerSourceArtifact.recordCount !== source.oos.recordCount
            || horizon.outerDecisions?.fileName !== source.decisions.fileName
            || horizon.outerDecisions?.sha256 !== source.decisions.sha256
            || horizon.outerDecisions?.recordCount !== source.decisions.recordCount
            || horizon.outerDecisions?.sourceOuterOosSha256 !== source.oos.sha256) {
            throw new EvaluationEvidenceError('policy_outer_link', 'T27 selected candidate or outer-decision reference does not match the evaluation input manifest');
        }
        if (source.threshold !== horizon.policy?.threshold || source.policyStatus !== horizon.policy?.status) {
            throw new EvaluationEvidenceError('policy_threshold', 'T27 policy threshold/status differs from the frozen evaluation input');
        }
    }
    return true;
}

const OUTER_DECISION_KEYS = new Set(['schemaVersion', 'foldId', 'candidateId', 'horizonMinutes', 'eventId', 'symbol',
    'sessionDate', 'signalAt', 'setupId', 'side', 'rawProbability', 'calibratedProbability', 'calibrated',
    'threshold', 'action', 'actionReason']);
const T26_OOS_KEYS = new Set(['foldId', 'candidateId', 'role', 'eventId', 'symbol', 'sessionDate', 'signalAt',
    'horizonMinutes', 'setupId', 'side', 'status', 'target', 'netR', 'probability', 'calibrated', 'netRByCost',
    'targetNetPositiveByCost', 'exitAt', 'labelEndAt', 'selectedSteps', 'selectedRounds']);
const T26_OOS_REQUIRED_KEYS = [...T26_OOS_KEYS].filter((key) => !['selectedSteps', 'selectedRounds'].includes(key));

function assertExactKeys(value, expected, name) {
    if (!value || typeof value !== 'object' || Array.isArray(value)
        || Object.keys(value).some((key) => !expected.has(key))
        || [...expected].some((key) => !Object.hasOwn(value, key))) {
        throw new EvaluationEvidenceError('row_schema', `${name} has unexpected or missing fields`);
    }
}

function assertAllowedKeys(value, allowed, required, name) {
    if (!value || typeof value !== 'object' || Array.isArray(value)
        || Object.keys(value).some((key) => !allowed.has(key))
        || required.some((key) => !Object.hasOwn(value, key))) {
        throw new EvaluationEvidenceError('row_schema', `${name} has unexpected or missing fields`);
    }
}

function verifyOosDecisionRow(oos, decision, source, joined) {
    assertAllowedKeys(oos, T26_OOS_KEYS, T26_OOS_REQUIRED_KEYS, 'T26 outer OOS record');
    assertExactKeys(decision, OUTER_DECISION_KEYS, 'T27 outer decision record');
    const identityKeys = ['foldId', 'candidateId', 'horizonMinutes', 'eventId', 'symbol', 'sessionDate', 'signalAt', 'setupId', 'side'];
    if (decision.schemaVersion !== 'short-term-outer-decision-v1' || oos.role !== 'outer-validation'
        || identityKeys.some((key) => oos[key] !== decision[key] || joined[key] !== decision[key])
        || oos.probability !== decision.rawProbability || joined.rawProbability !== decision.rawProbability
        || joined.calibratedProbability !== decision.calibratedProbability || joined.probability !== decision.calibratedProbability
        || joined.calibrated !== decision.calibrated || joined.threshold !== decision.threshold
        || joined.action !== decision.action || joined.actionReason !== decision.actionReason
        || joined.featureEventId !== decision.eventId
        || joined.oosSourceSha256 !== source.oos.sha256 || joined.decisionSourceSha256 !== source.decisions.sha256) {
        throw new EvaluationEvidenceError('outer_pairing', `outer event identity/probability/policy join mismatch at ${oos.eventId}`);
    }
    if (!['executed', 'no_fill'].includes(oos.status) || oos.target !== joined.target
        || oos.status !== joined.outcomes.cost5.status || oos.exitAt !== joined.exitAt || oos.labelEndAt !== joined.labelEndAt
        || !oos.netRByCost || !oos.targetNetPositiveByCost || !joined.targetNetPositiveByCost
        || !joined.outcomes.cost0 || !joined.outcomes.cost5 || !joined.outcomes.cost10) {
        throw new EvaluationEvidenceError('outcome_join', `outer event lacks frozen cost outcome fields at ${oos.eventId}`);
    }
    for (const [scenario, bps] of [['cost0', '0'], ['cost5', '5'], ['cost10', '10']]) {
        if (joined.outcomes[scenario].status !== oos.status || joined.outcomes[scenario].netR !== oos.netRByCost[bps]
            || joined.netRByCost?.[bps] !== oos.netRByCost[bps]
            || joined.targetNetPositiveByCost[bps] !== oos.targetNetPositiveByCost[bps]
            || typeof oos.targetNetPositiveByCost[bps] !== 'boolean'
            || joined.targetNetPositiveByCost[bps] !== (oos.netRByCost[bps] > 0)) {
            throw new EvaluationEvidenceError('outcome_join', `outer cost outcome mismatch at ${oos.eventId}/${bps}bps`);
        }
    }
    if (oos.netR !== oos.netRByCost['5'] || oos.target !== Number(oos.targetNetPositiveByCost['5'])) {
        throw new EvaluationEvidenceError('outcome_join', `outer primary label mismatch at ${oos.eventId}`);
    }
}

const DELAYED_LABEL_KEYS = new Set(['foldId', 'horizonMinutes', 'eventId', 'status', 'scheduledEntryAt', 'entryAt', 'entryPrice',
    'exitAt', 'outcomeReason', 'netRByCost', 'stopFirstApplied']);

function validateDelayedLabelArtifactRow(record, preparedRow, replayedLabel) {
    assertExactKeys(record, DELAYED_LABEL_KEYS, 'delayed-entry label record');
    if (record.foldId !== preparedRow.foldId || record.horizonMinutes !== preparedRow.horizonMinutes
        || record.eventId !== preparedRow.eventId || !['executed', 'no_fill', 'censored'].includes(record.status)
        || !DELAYED_OUTCOME_REASONS.has(record.outcomeReason)
        || !Number.isFinite(Date.parse(record.scheduledEntryAt || ''))
        || record.scheduledEntryAt !== new Date(Date.parse(preparedRow.signalAt) + 5 * 60_000).toISOString()
        || !record.netRByCost || typeof record.netRByCost !== 'object' || Array.isArray(record.netRByCost)
        || Object.keys(record.netRByCost).sort().join('|') !== '0|10|5'
        || typeof record.stopFirstApplied !== 'boolean' && record.stopFirstApplied !== null) {
        throw new EvaluationEvidenceError('delayed_entry_row', `delayed-label identity, status, or cost outcomes are malformed at ${record.eventId}`);
    }
    if (record.status === 'executed') {
        if (!Number.isFinite(Date.parse(record.entryAt || '')) || !Number.isFinite(record.entryPrice) || record.entryPrice <= 0
            || !Number.isFinite(Date.parse(record.exitAt || '')) || Date.parse(record.exitAt) < Date.parse(record.entryAt)
            || Date.parse(record.entryAt) < Date.parse(record.scheduledEntryAt) || record.stopFirstApplied !== true
            || record.outcomeReason.startsWith('censored_') || record.outcomeReason.startsWith('no_fill_')
            || ['0', '5', '10'].some((key) => !Number.isFinite(record.netRByCost[key]))) {
            throw new EvaluationEvidenceError('delayed_entry_row', `executed delayed label has invalid entry, exit, or price at ${record.eventId}`);
        }
    } else if (record.status === 'no_fill' && (record.entryAt !== null || record.entryPrice !== null || record.exitAt !== null
        || !record.outcomeReason.startsWith('no_fill_')
        || record.stopFirstApplied !== null || ['0', '5', '10'].some((key) => record.netRByCost[key] !== 0))) {
        throw new EvaluationEvidenceError('delayed_entry_row', `non-executed delayed label must have null prices/times and zero R at ${record.eventId}`);
    } else if (record.status === 'censored' && (!Number.isFinite(Date.parse(record.entryAt || ''))
        || !Number.isFinite(record.entryPrice) || record.entryPrice <= 0
        || Date.parse(record.entryAt) < Date.parse(record.scheduledEntryAt)
        || record.exitAt !== null || !record.outcomeReason.startsWith('censored_')
        || record.stopFirstApplied !== null || ['0', '5', '10'].some((key) => record.netRByCost[key] !== null))) {
        throw new EvaluationEvidenceError('delayed_entry_row', `censored delayed label must follow a verified fill and keep exit/returns unknown at ${record.eventId}`);
    }
    if (!replayedLabel || [...DELAYED_LABEL_KEYS].some((key) => key !== 'netRByCost' && replayedLabel[key] !== record[key])
        || !replayedLabel.netRByCost || ['0', '5', '10'].some((key) => replayedLabel.netRByCost[key] !== record.netRByCost[key])) {
        throw new EvaluationEvidenceError('delayed_replay_mismatch', `delayed artifact differs from independent source-bar replay at ${record.eventId}`);
    }
    const outcome = preparedRow.outcomes?.delay1Bar10Bps;
    if (!outcome || outcome.status !== record.status || outcome.scheduledEntryAt !== record.scheduledEntryAt || outcome.entryAt !== record.entryAt
        || outcome.entryPrice !== record.entryPrice || outcome.exitAt !== record.exitAt || outcome.outcomeReason !== record.outcomeReason
        || outcome.stopFirstApplied !== record.stopFirstApplied
        || !outcome.netRByCost || ['0', '5', '10'].some((key) => outcome.netRByCost[key] !== record.netRByCost[key])) {
        throw new EvaluationEvidenceError('delayed_entry_join', `prepared delayed outcome differs from separately materialized labels at ${record.eventId}`);
    }
}

async function verifyDelayedLabelArtifact({ runDirectory, delayedEntryStress, rows, replayedLabels }) {
    const reference = delayedEntryStress?.artifact;
    const labelPath = validateSafeArtifactPath(runDirectory, reference?.fileName);
    let index = 0;
    const statusCounts = { executed: 0, no_fill: 0, censored: 0 };
    const reasonCounts = {};
    for await (const record of readVerifiedJsonlGzip(labelPath, reference.sha256)) {
        const preparedRow = rows[index];
        if (!preparedRow) throw new EvaluationEvidenceError('delayed_entry_count', 'delayed-label artifact exceeds the frozen outer event set');
        validateDelayedLabelArtifactRow(record, preparedRow, replayedLabels?.[index]);
        statusCounts[record.status] += 1;
        reasonCounts[record.outcomeReason] = (reasonCounts[record.outcomeReason] || 0) + 1;
        index += 1;
    }
    if (index !== reference.recordCount || index !== rows.length || index !== replayedLabels?.length
        || delayedEntryStress.rowCount !== index) {
        throw new EvaluationEvidenceError('delayed_entry_count', 'delayed-label artifact does not exactly cover every outer event');
    }
    const unknownReasons = Object.fromEntries(Object.entries(reasonCounts).filter(([reason]) => reason.startsWith('censored_')));
    return { status: statusCounts.censored ? 'blocked' : 'pass', recordCount: index, replayVerified: true, sha256: reference.sha256,
        statusCounts, reasonCounts, unknownReasons,
        sourceDataSha256: delayedEntryStress.sourceDataSha256, labelCodeSha256: delayedEntryStress.labelCodeSha256 };
}

async function verifyPreparedOuterJoins({ runDirectory, outerSources, rows, joinAudit }) {
    let joinedCount = 0;
    const eventSequence = crypto.createHash('sha256');
    const featureSequence = crypto.createHash('sha256');
    for (const source of outerSources) {
        const oosPath = validateSafeArtifactPath(runDirectory, source.oos.fileName);
        const decisionPath = validateSafeArtifactPath(runDirectory, source.decisions.fileName);
        const oosIterator = readVerifiedJsonlGzip(oosPath, source.oos.sha256)[Symbol.asyncIterator]();
        const decisionIterator = readVerifiedJsonlGzip(decisionPath, source.decisions.sha256)[Symbol.asyncIterator]();
        for (let index = 0; index < source.oos.recordCount; index += 1) {
            const [oosResult, decisionResult] = await Promise.all([oosIterator.next(), decisionIterator.next()]);
            if (oosResult.done || decisionResult.done) throw new EvaluationEvidenceError('outer_count', 'outer OOS and decision streams ended before their declared row count');
            const oos = oosResult.value, decision = decisionResult.value;
            const key = `${source.foldId}|${source.horizonMinutes}|${oos.eventId}`;
            const joined = rows[joinedCount];
            if (!joined || `${joined.foldId}|${joined.horizonMinutes}|${joined.eventId}` !== key) {
                throw new EvaluationEvidenceError('outcome_join', `prepared rows do not preserve frozen outer source order at ${key}`);
            }
            verifyOosDecisionRow(oos, decision, source, joined);
            eventSequence.update(`${oos.eventId}\n`, 'utf8');
            featureSequence.update(`${joined.featureEventId}\n`, 'utf8');
            joinedCount += 1;
        }
        const [oosEnd, decisionEnd] = await Promise.all([oosIterator.next(), decisionIterator.next()]);
        if (!oosEnd.done || !decisionEnd.done) throw new EvaluationEvidenceError('outer_count', 'outer OOS or decision stream exceeds its declared row count');
    }
    if (joinedCount !== rows.length) throw new EvaluationEvidenceError('outcome_join', 'prepared evaluation rows do not exactly cover the frozen outer OOS event set');
    const eventIdSequenceSha256 = eventSequence.digest('hex'), featureIdSequenceSha256 = featureSequence.digest('hex');
    if (eventIdSequenceSha256 !== joinAudit.outerEventIdSequenceSha256
        || featureIdSequenceSha256 !== joinAudit.outerFeatureIdSequenceSha256
        || eventIdSequenceSha256 !== featureIdSequenceSha256) {
        throw new EvaluationEvidenceError('join_audit', 'recomputed outer event/F3 feature sequence hashes differ from the prepared audit');
    }
    return { status: 'pass', joinedRows: joinedCount, eventIdSequenceSha256, featureIdSequenceSha256 };
}

async function loadVerifiedEvaluationInput({ root, runId } = {}) {
    if (typeof runId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(runId) || runId === '.' || runId === '..') {
        throw new EvaluationEvidenceError('run_id', 'invalid immutable run id');
    }
    const absoluteRoot = path.resolve(root || path.resolve(__dirname, '../../..'));
    const runDirectory = projectDirectory(absoluteRoot, path.posix.join('data', 'ta', 'model-improvement', 'runs', runId));
    const runManifestPath = validateSafeArtifactPath(runDirectory, 'run-manifest.json');
    const runManifest = JSON.parse(fs.readFileSync(runManifestPath, 'utf8'));
    if (runManifest.schemaVersion !== 'private-short-term-model-run-v2' || runManifest.runId !== runId) {
        throw new EvaluationEvidenceError('run_manifest', 'immutable T26 run manifest is missing or invalid');
    }
    assertRightsClosed(runManifest.rights, 'run manifest');
    if (runManifest.modelPersistence !== 'in_memory_only_no_serialization' || !runManifest.inputHashes
        || runManifest.protocolVersion !== 'us-setup-net-outcome-pilot-v2') {
        throw new EvaluationEvidenceError('weights_gate', 'T26 run did not assert the frozen protocol and in-memory-only model fitting');
    }
    if (!fs.existsSync(path.join(runDirectory, 'run-complete.json'))) {
        throw new EvaluationEvidenceError('run_in_progress', 'T26 run-complete.json is not materialized yet');
    }
    const runCompletePath = validateSafeArtifactPath(runDirectory, 'run-complete.json');
    const runComplete = JSON.parse(fs.readFileSync(runCompletePath, 'utf8'));
    if (runComplete.schemaVersion !== 'private-short-term-run-complete-v2' || !Array.isArray(runComplete.foldCheckpoints)
        || runComplete.foldCheckpoints.length !== 6 || !Array.isArray(runComplete.foldIds) || runComplete.foldIds.length !== 6
        || new Set(runComplete.foldIds).size !== 6 || !sameObjectValues(runComplete.inputHashes, runManifest.inputHashes)) {
        throw new EvaluationEvidenceError('run_complete', 'T26 run is not complete across the frozen six folds');
    }
    assertRightsClosed(runComplete.rights, 'run completion');
    if (!runComplete.preflightAudit || runComplete.preflightAudit.fileName !== 'preflight-audit.json') {
        throw new EvaluationEvidenceError('preflight_audit', 'immutable T26 preflight audit reference is missing from run-complete.json');
    }
    const preflightAuditPath = await verifyRunFile(runDirectory, runComplete.preflightAudit.fileName, runComplete.preflightAudit.sha256);
    const preflightAudit = JSON.parse(fs.readFileSync(preflightAuditPath, 'utf8'));
    if (preflightAudit.schemaVersion !== 'private-short-term-model-preflight-audit-v1' || preflightAudit.runId !== runId
        || !sameObjectValues(preflightAudit.inputHashes, runManifest.inputHashes)
        || preflightAudit.splitAudit?.status !== 'pass' || preflightAudit.splitAudit?.foldCount !== 6
        || preflightAudit.eventFeatureJoin?.exactOneToOne !== true
        || preflightAudit.eventFeatureJoin?.fullDataset !== true
        || preflightAudit.eventFeatureJoin?.eventRows !== preflightAudit.eventFeatureJoin?.joinedEventIds
        || !Number.isSafeInteger(preflightAudit.eventFeatureJoin?.featureGroups)
        || preflightAudit.eventFeatureJoin.featureGroups < 1
        || preflightAudit.memoryPreflight?.ready !== true || preflightAudit.memoryPreflight?.allCandidatesAvailable !== true
        || preflightAudit.memoryPreflight?.reserveBytes < 2 * 1024 ** 3
        || !Array.isArray(preflightAudit.memoryPreflight?.byFold) || preflightAudit.memoryPreflight.byFold.length !== 6
        || preflightAudit.memoryPreflight.byFold.some((fold) => !Array.isArray(fold.candidates) || fold.candidates.length !== 12)) {
        throw new EvaluationEvidenceError('preflight_audit', 'immutable T26 preflight audit is incomplete or mismatched');
    }
    assertRightsClosed(preflightAudit.rights, 'T26 preflight audit');
    for (const key of ['eventIdSequenceSha256', 'featureIdSequenceSha256']) {
        assertHash(preflightAudit.eventFeatureJoin[key], `T26 preflight ${key}`);
    }
    if (preflightAudit.eventFeatureJoin.eventIdSequenceSha256 !== preflightAudit.eventFeatureJoin.featureIdSequenceSha256) {
        throw new EvaluationEvidenceError('preflight_audit', 'T26 full event and F3 feature sequence digests differ');
    }
    const expectedCandidateIds = Object.keys(CANDIDATE_HORIZON).sort();
    const memoryAvailable = preflightAudit.memoryPreflight.availableBytes;
    if (!Number.isSafeInteger(memoryAvailable) || memoryAvailable < 0
        || !Number.isSafeInteger(preflightAudit.memoryPreflight.worstRequiredBytes)
        || preflightAudit.memoryPreflight.worstRequiredBytes > memoryAvailable
        || preflightAudit.memoryPreflight.byFold.some((fold, index) => fold.foldId !== runComplete.foldIds[index]
            || new Set(fold.candidates.map((item) => item.candidateId)).size !== 12
            || [...fold.candidates.map((item) => item.candidateId)].sort().join('|') !== expectedCandidateIds.join('|')
            || fold.candidates.some((item) => item.reasonCode === 'insufficient_memory_headroom'
                || item.available === true && (!Number.isSafeInteger(item.requiredBytes) || item.requiredBytes > memoryAvailable)))) {
        throw new EvaluationEvidenceError('preflight_audit', 'T26 memory preflight does not prove all 12 candidates fit with the frozen reserve');
    }
    if (!Array.isArray(preflightAudit.splitAudit.folds) || preflightAudit.splitAudit.folds.length !== 6
        || preflightAudit.splitAudit.folds.some((fold, index) => fold.id !== runComplete.foldIds[index])) {
        throw new EvaluationEvidenceError('preflight_audit', 'T26 split audit fold roster is incomplete or misordered');
    }
    for (const reference of runComplete.foldCheckpoints) {
        const checkpointPath = await verifyRunFile(runDirectory, reference.fileName, reference.sha256);
        const checkpoint = JSON.parse(fs.readFileSync(checkpointPath, 'utf8'));
        if (checkpoint.status !== 'complete' || checkpoint.foldId !== reference.foldId) {
            throw new EvaluationEvidenceError('fold_checkpoint', 'T26 fold checkpoint is missing or incomplete');
        }
    }
    if (!fs.existsSync(path.join(runDirectory, 'evaluation-input-v1.json'))) {
        throw new EvaluationEvidenceError('input_not_prepared', 'hash-verified evaluation-input-v1.json and outer join preparation are not materialized yet');
    }
    const inputPath = validateSafeArtifactPath(runDirectory, 'evaluation-input-v1.json');
    const manifest = validateInputManifest(JSON.parse(fs.readFileSync(inputPath, 'utf8')), runId);
    const expectedOuterOrder = runComplete.foldIds.flatMap((foldId) => [15, 30].map((horizonMinutes) => `${foldId}|${horizonMinutes}`));
    const actualOuterOrder = manifest.outerSources.map((source) => `${source.foldId}|${source.horizonMinutes}`);
    if (actualOuterOrder.join('|') !== expectedOuterOrder.join('|')) {
        throw new EvaluationEvidenceError('outer_coverage', 'outer sources must follow the immutable fold roster and 15m then 30m order');
    }
    const sourceByKey = new Map(manifest.sourceManifests.map((item) => [item.key, item]));
    const expectedRunSourceHashes = { events: 'events', features: 'features', protocol: 'protocol', foldSchedule: 'folds' };
    for (const [sourceKey, runKey] of Object.entries(expectedRunSourceHashes)) {
        if (sourceByKey.get(sourceKey)?.sha256 !== runManifest.inputHashes[runKey]) {
            throw new EvaluationEvidenceError('source_manifest', `T28 ${sourceKey} source hash differs from immutable T26 run inputs`);
        }
    }
    if (preflightAudit.eventFeatureJoin.eventIdSequenceSha256 !== manifest.joinAudit.fullEventIdSequenceSha256
        || preflightAudit.eventFeatureJoin.featureIdSequenceSha256 !== manifest.joinAudit.fullFeatureIdSequenceSha256) {
        throw new EvaluationEvidenceError('preflight_audit', 'T26 preflight full join audit differs from hash-pinned T28 inputs');
    }
    if (manifest.outerSources.some((source) => !runComplete.foldIds.includes(source.foldId))) {
        throw new EvaluationEvidenceError('outer_coverage', 'T28 outer source fold ids differ from T26 run-complete fold roster');
    }
    const policyPath = await verifyRunFile(runDirectory, 'calibration-policy-v1.json', manifest.policyArtifact?.sha256);
    const policy = JSON.parse(fs.readFileSync(policyPath, 'utf8'));
    const runCompleteSha256 = await sha256File(runCompletePath);
    verifyCalibrationPolicy(policy, { runId, runCompleteSha256, outerSources: manifest.outerSources,
        expectedFoldIds: runComplete.foldIds, expectedInputHashes: runManifest.inputHashes,
        protocolSha256: sourceByKey.get('protocol').sha256, foldsSha256: sourceByKey.get('foldSchedule').sha256 });
    const t27ScriptSha256 = await sha256File(projectFile(absoluteRoot, 'scripts/ta-data/model-improvement/calibrate-policy.js'));
    const decisionServiceSha256 = await sha256File(projectFile(absoluteRoot, 'services/ta/setupDecisionPolicy.js'));
    if (policy.codeHashes.script !== t27ScriptSha256 || policy.codeHashes.decisionPolicyService !== decisionServiceSha256) {
        throw new EvaluationEvidenceError('policy_code_hash', 'T27 producer code hashes do not match the code currently under review');
    }
    const sourceFiles = [];
    const sourceDocuments = new Map();
    let expectedSymbols = null;
    for (const source of manifest.sourceManifests) {
        const absolute = projectFile(absoluteRoot, source.relativePath);
        if (await sha256File(absolute) !== source.sha256) throw new EvaluationEvidenceError('source_hash', `${source.key} manifest hash mismatch`);
        const sourceInfo = { key: source.key, relativePath: source.relativePath, sha256: source.sha256 };
        if (['events', 'features', 'protocol', 'foldSchedule'].includes(source.key)) {
            sourceDocuments.set(source.key, JSON.parse(fs.readFileSync(absolute, 'utf8')));
        }
        if (source.key === 'protocol') {
            const protocol = JSON.parse(fs.readFileSync(absolute, 'utf8'));
            if (!Array.isArray(protocol.cohort?.symbols) || protocol.cohort.symbols.length < 1
                || new Set(protocol.cohort.symbols).size !== protocol.cohort.symbols.length
                || protocol.protocolVersion !== 'us-setup-net-outcome-pilot-v2') {
                throw new EvaluationEvidenceError('protocol_universe', 'frozen protocol symbol universe is missing or invalid');
            }
            expectedSymbols = [...protocol.cohort.symbols].sort();
            sourceInfo.symbols = expectedSymbols;
        }
        sourceFiles.push(sourceInfo);
    }
    const eventManifest = sourceDocuments.get('events'), featureManifest = sourceDocuments.get('features');
    const foldSchedule = sourceDocuments.get('foldSchedule'), frozenProtocol = sourceDocuments.get('protocol');
    let delayedSourceAudit = { status: 'blocked', reason: manifest.delayedEntryStress.reason || 'delayed-entry source bars or relabel rules are not verified' };
    if (manifest.delayedEntryStress.artifact) {
        if (sourceByKey.get('expandedManifest').sha256 !== manifest.delayedEntryStress.sourceDataSha256
            || sourceByKey.get('delayCode').sha256 !== manifest.delayedEntryStress.labelCodeSha256) {
            throw new EvaluationEvidenceError('delayed_entry_provenance', 'delayed stress source-data or relabel-code hash differs from the immutable source manifest');
        }
    }
    const baseStopFirstAudit = await verifyBaseStopFirstProvenance({ root: absoluteRoot,
        events: eventManifest, features: featureManifest });
    if (featureManifest.inputs?.eventManifestPath !== sourceByKey.get('events').relativePath
        || featureManifest.inputs?.eventManifestSha256 !== sourceByKey.get('events').sha256
        || eventManifest.counts?.eventRows !== preflightAudit.eventFeatureJoin.eventRows
        || featureManifest.eventJoinAudit?.featureGroups !== preflightAudit.eventFeatureJoin.featureGroups
        || !Array.isArray(foldSchedule.folds) || foldSchedule.folds.length !== 6
        || [...foldSchedule.folds.map((fold) => fold.id)].sort().join('|') !== [...runComplete.foldIds].sort().join('|')
        || foldSchedule.developmentCutoffExclusive !== frozenProtocol.dataCutoffExclusive
        || foldSchedule.sourceHashes?.protocolSha256 !== frozenProtocol.parentProtocolSha256) {
        throw new EvaluationEvidenceError('source_manifest', 'T22, F3, frozen protocol, fold schedule, and T26 preflight audit do not agree');
    }
    const protocolInfo = sourceFiles.find((item) => item.key === 'protocol');
    if (!expectedSymbols || protocolInfo.symbols.length !== 70) {
        throw new EvaluationEvidenceError('protocol_universe', 'frozen 70-symbol U.S. cohort is required');
    }
    const excludedEverySeventh = expectedSymbols.filter((_, index) => (index + 1) % 7 === 0);
    if (manifest.heldOutSymbolDiagnostic.excludedSymbols.join('|') !== excludedEverySeventh.join('|')) {
        throw new EvaluationEvidenceError('heldout_diagnostic', 'held-out symbol group does not match the frozen every-seventh-name rule');
    }
    for (const [key, sourceKey] of Object.entries({ events: 'events', features: 'features', protocol: 'protocol', foldSchedule: 'foldSchedule' })) {
        if (manifest.heldOutSymbolDiagnostic.sourceHashes[key] !== sourceByKey.get(sourceKey).sha256) {
            throw new EvaluationEvidenceError('heldout_diagnostic', `held-out-symbol blocked record has mismatched ${key} source hash`);
        }
    }
    const rowsPath = await verifyRunFile(runDirectory, manifest.rows.fileName, manifest.rows.sha256);
    const rows = [];
    for await (const row of readVerifiedJsonlGzip(rowsPath, manifest.rows.sha256)) {
        validateEvaluationRow(row, { allowBlockedDelayedStress: manifest.delayedEntryStress.status === 'blocked'
            && !manifest.delayedEntryStress.artifact });
        if (!manifest.outerSources.some((source) => source.foldId === row.foldId && source.horizonMinutes === row.horizonMinutes
            && source.candidateId === row.candidateId)) throw new EvaluationEvidenceError('row_source', 'evaluation row does not map to a frozen selected outer candidate');
        const source = manifest.outerSources.find((item) => item.foldId === row.foldId && item.horizonMinutes === row.horizonMinutes);
        if (row.oosSourceSha256 !== source.oos.sha256 || row.decisionSourceSha256 !== source.decisions.sha256) {
            throw new EvaluationEvidenceError('row_source', 'evaluation row is not linked to verified OOS and outer decision artifacts');
        }
        rows.push(row);
    }
    if (rows.length !== manifest.rows.recordCount) throw new EvaluationEvidenceError('row_count', 'evaluation row count differs from the hash-linked manifest');
    const fullJoinResult = await verifyFullEventFeatureSequence({ root: absoluteRoot,
        eventManifestPath: sourceByKey.get('events').relativePath, events: eventManifest,
        featureManifestPath: sourceByKey.get('features').relativePath, features: featureManifest,
        joinAudit: manifest.joinAudit, preparedRows: rows });
    const sourceEventsByEventId = fullJoinResult.sourceEventsByEventId;
    const { sourceEventsByEventId: _sourceEventsByEventId, ...fullJoinAudit } = fullJoinResult;
    let delayedEntryAudit = { status: 'blocked', reason: manifest.delayedEntryStress.reason,
        reasonCode: manifest.delayedEntryStress.reasonCode, sourceBars: delayedSourceAudit };
    if (manifest.delayedEntryStress.artifact) {
        const delayedSourceResult = await verifyDelayedSourceBars({ root: absoluteRoot,
            sourceManifests: manifest.sourceManifests, events: eventManifest, features: featureManifest,
            expectedSymbols: expectedSymbols || [], rows, sourceEvents: sourceEventsByEventId });
        const { replayedLabels, ...verifiedSourceBars } = delayedSourceResult;
        delayedSourceAudit = verifiedSourceBars;
        const labelAudit = await verifyDelayedLabelArtifact({ runDirectory, delayedEntryStress: manifest.delayedEntryStress,
            rows, replayedLabels });
        if (manifest.delayedEntryStress.status === 'complete' && labelAudit.status !== 'pass') {
            throw new EvaluationEvidenceError('delayed_entry_incomplete', 'delayed-entry stress was marked complete but contains unknown/censored labels');
        }
        delayedEntryAudit = { ...labelAudit, sourceBars: delayedSourceAudit,
            status: manifest.delayedEntryStress.status === 'complete' ? 'pass' : 'blocked',
            reason: manifest.delayedEntryStress.reason || null, reasonCode: manifest.delayedEntryStress.reasonCode || null };
    }
    const outerJoinAudit = await verifyPreparedOuterJoins({ runDirectory, outerSources: manifest.outerSources, rows,
        joinAudit: manifest.joinAudit });
    const inputManifestSha256 = await sha256File(inputPath);
    const policyArtifactSha256 = await sha256File(policyPath);
    const evaluatorCodeSha256 = await sha256File(projectFile(absoluteRoot, 'scripts/ta-data/model-improvement/evaluate-pilot.js'));
    const heldOutSymbolDiagnostic = { status: 'blocked', reasonCode: manifest.heldOutSymbolDiagnostic.reasonCode,
        excludedSymbols: manifest.heldOutSymbolDiagnostic.excludedSymbols, sourceHashes: manifest.heldOutSymbolDiagnostic.sourceHashes };
    return { root: absoluteRoot, runDirectory, runManifest, runComplete, policy, manifest, rows,
        sourceFiles, heldOutSymbolDiagnostic, fullJoinAudit, outerJoinAudit, delayedEntryAudit, baseStopFirstAudit,
        provenance: { runId, createdAt: runManifest.createdAt, inputManifestSha256, policyArtifactSha256,
            runManifestSha256: await sha256File(runManifestPath), runCompleteSha256, evaluatorCodeSha256,
            sourceManifestHashes: Object.fromEntries(sourceFiles.map((item) => [item.key, item.sha256])),
            fullJoinAudit, outerJoinAudit, delayedEntryAudit, baseStopFirstAudit, t27CodeHashes: policy.codeHashes } };
}

async function evaluateVerifiedRun(options = {}) {
    try {
        const loaded = await loadVerifiedEvaluationInput(options);
        const expectedFoldIds = loaded.runComplete.foldIds;
        const evaluation = evaluateRows(loaded.rows, { expectedFoldIds, heldOutSymbolDiagnostic: loaded.heldOutSymbolDiagnostic,
            expectedSymbols: loaded.sourceFiles.find((item) => item.key === 'protocol')?.symbols,
            baseStopFirstProvenance: loaded.baseStopFirstAudit,
            delayedEntryStress: loaded.manifest.delayedEntryStress.status === 'blocked' ? {
                status: 'blocked', reason: loaded.manifest.delayedEntryStress.reason, audit: loaded.delayedEntryAudit,
                artifactVerified: Boolean(loaded.manifest.delayedEntryStress.artifact)
            } : { status: 'verified', audit: loaded.delayedEntryAudit, artifactVerified: true } });
        return { status: evaluation.decision.status, evaluation, provenance: loaded.provenance, runDirectory: loaded.runDirectory };
    } catch (error) {
        const reason = error instanceof EvaluationEvidenceError ? error.message : `evaluation evidence failed: ${error.message}`;
        return { status: 'no-go', evaluation: createNoGoEvaluation(reason, error.code || 'evidence_invalid'),
            provenance: { runId: options.runId || null }, runDirectory: options.runId
                ? path.resolve(options.root || path.resolve(__dirname, '../../..'), 'data', 'ta', 'model-improvement', 'runs', options.runId) : null,
            error: { code: error.code || 'evidence_invalid', message: reason } };
    }
}

async function main(argv = process.argv.slice(2)) {
    const args = new Map();
    for (let index = 0; index < argv.length; index += 1) {
        if (argv[index] === '--run-id' || argv[index] === '--root') {
            const key = argv[index].slice(2), value = argv[index + 1];
            if (!value || value.startsWith('--') || args.has(key)) throw new Error(`invalid or duplicate --${key}`);
            args.set(key, value); index += 1;
        } else throw new Error(`unknown argument: ${argv[index]}`);
    }
    if (!args.has('run-id')) throw new Error('usage: node scripts/ta-data/model-improvement/evaluate-pilot.js --run-id <immutable-run-id> [--root <project-root>]');
    const result = await evaluateVerifiedRun({ runId: args.get('run-id'), root: args.get('root') });
    if (result.runDirectory && fs.existsSync(result.runDirectory)
        && !['input_not_prepared', 'run_in_progress'].includes(result.error?.code)) {
        const files = writeEvaluationArtifacts(result.runDirectory, result.evaluation, result.provenance);
        process.stdout.write(`${JSON.stringify({ status: result.status, files: {
            evaluation: path.basename(files.evaluationPath), decision: path.basename(files.decisionPath), report: path.basename(files.reportPath)
        }, error: result.error || null })}\n`);
    } else process.stdout.write(`${JSON.stringify({ status: result.status, error: result.error || null, outputsWritten: false })}\n`);
    if (result.status !== 'pass') process.exitCode = 2;
}

module.exports = {
    EVALUATION_SCHEMA, BLOCK_LENGTH, RESAMPLES, BOOTSTRAP_SEED, COST_SCENARIOS, REQUIRED_OUTCOMES,
    bootstrapSessionBlockCi, deriveTimeOfDayBucket, evaluateRows, simulatePolicyPortfolio, renderDecisionReport, writeEvaluationArtifacts,
    validateEvaluationRow, replayDelayedOutcome, validateSafeArtifactPath, sha256File, readVerifiedJsonlGzip, validateInputManifest,
    verifyFullEventFeatureSequence, verifyDelayedSourceBars, verifyPreparedOuterJoins, loadVerifiedEvaluationInput,
    verifyDelayedLabelArtifact, evaluateVerifiedRun, createNoGoEvaluation, EvaluationEvidenceError, main
};

if (require.main === module) main().catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 2;
});
