'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const fsp = require('node:fs/promises');
const path = require('node:path');
const readline = require('node:readline');
const { PassThrough, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const zlib = require('node:zlib');
const { once } = require('node:events');

const learners = require('./learners');
const { assessEventForBlock } = require('./splits');

const PATHS = Object.freeze({
    protocol: 'data/ta/model-improvement/protocol-v2.json',
    events: 'data/ta/model-improvement/events-v1/manifest.json',
    features: 'data/ta/model-improvement/features-v1/manifest.json',
    schema: 'data/ta/model-improvement/feature-schema-v1.json',
    folds: 'data/ta/model-improvement/folds-v1.json',
    runs: 'data/ta/model-improvement/runs'
});
const EXPECTED_PACK_WIDTHS = Object.freeze({ F0: 45, F1: 53, F2: 98, F3: 128 });
const SHA256_RE = /^[a-f0-9]{64}$/i;
const MEMORY_RESERVE_BYTES = 2 * 1024 ** 3;
const CANDIDATE_IDS = Object.freeze(Array.from({ length: 12 }, (_, index) => `C${String(index + 1).padStart(2, '0')}`));
const INNER_PACK_SOURCE_IDS = Object.freeze(['C01', 'C02', 'C03', 'C04', 'C05', 'C06', 'C07', 'C08', 'C11', 'C12']);
const OOS_ROLES = Object.freeze(['tune', 'calibration', 'policy', 'outer-validation']);
const EXPECTED_CANDIDATES = Object.freeze([
    ...['F0', 'F1', 'F2', 'F3'].map((featurePack, index) => ({ id: `C${String(index + 1).padStart(2, '0')}`, model: 'logistic', featurePack, horizonMinutes: 15, history: 'expanding' })),
    ...['F0', 'F1', 'F2', 'F3'].map((featurePack, index) => ({ id: `C${String(index + 5).padStart(2, '0')}`, model: 'small_gbm', featurePack, horizonMinutes: 15, history: 'expanding' })),
    { id: 'C09', model: 'logistic', featurePack: 'inner_selected', horizonMinutes: 30, history: 'expanding' },
    { id: 'C10', model: 'small_gbm', featurePack: 'inner_selected', horizonMinutes: 30, history: 'expanding' },
    { id: 'C11', model: 'logistic', featurePack: 'F3', horizonMinutes: 15, history: 'rolling_2y' },
    { id: 'C12', model: 'small_gbm', featurePack: 'F3', horizonMinutes: 15, history: 'rolling_5y' }
]);

function resolveInsideRoot(root, relativePath) {
    if (typeof relativePath !== 'string' || !relativePath.trim()) throw new TypeError('A project-relative path is required');
    const absoluteRoot = path.resolve(root);
    const fullPath = path.resolve(absoluteRoot, relativePath);
    const relative = path.relative(absoluteRoot, fullPath);
    if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
        throw new Error(`Path must stay inside the project root: ${relativePath}`);
    }
    return fullPath;
}

function assertSafeProjectPath(root, target) {
    const absoluteRoot = path.resolve(root);
    const absoluteTarget = path.resolve(target);
    const relative = path.relative(absoluteRoot, absoluteTarget);
    if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
        throw new Error('Run output path must remain inside the project root');
    }
    const realRoot = fs.realpathSync(absoluteRoot);
    let current = absoluteRoot;
    for (const [index, segment] of relative.split(path.sep).entries()) {
        current = path.join(current, segment);
        let info;
        try { info = fs.lstatSync(current); }
        catch (error) { if (error.code === 'ENOENT') break; throw error; }
        if (info.isSymbolicLink()) throw new Error(`Run output path contains a symlink: ${current}`);
        const expected = path.resolve(realRoot, ...relative.split(path.sep).slice(0, index + 1));
        const actual = fs.realpathSync(current);
        const normalize = (value) => process.platform === 'win32' ? path.resolve(value).toLowerCase() : path.resolve(value);
        if (normalize(actual) !== normalize(expected)) throw new Error(`Run output path resolves outside its intended location: ${current}`);
    }
    return absoluteTarget;
}

function sha256Buffer(value) {
    return crypto.createHash('sha256').update(value).digest('hex');
}

async function sha256File(filePath) {
    const hash = crypto.createHash('sha256');
    const input = fs.createReadStream(filePath);
    for await (const chunk of input) hash.update(chunk);
    return hash.digest('hex');
}

function canonicalJson(value) {
    if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
    if (value && typeof value === 'object') {
        return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
    }
    return JSON.stringify(value);
}

function signalGroupKey(value) {
    return JSON.stringify([
        value?.symbol ?? null, value?.sessionDate ?? null, value?.signalAt ?? null,
        value?.signalBarIndex ?? null, value?.setupId ?? null, value?.side ?? null,
        value?.anchorIndex ?? null, value?.breakoutIndex ?? null
    ]);
}

function validateFeatureGroup(group, featureNames) {
    if (!Array.isArray(featureNames) || featureNames.length === 0 || new Set(featureNames).size !== featureNames.length) {
        throw new RangeError('featureNames must be a non-empty ordered list of unique names');
    }
    if (!group || !Array.isArray(group.featureValues) || !Array.isArray(group.availability)
        || group.featureValues.length !== featureNames.length || group.availability.length !== featureNames.length) {
        throw new RangeError('feature vector or availability mask width does not match schema');
    }
    if (!Array.isArray(group.eventIds) || !group.eventIds.length || !Array.isArray(group.eventOrdinals)
        || group.eventIds.length !== group.eventOrdinals.length || !Array.isArray(group.eventAudit)
        || group.eventAudit.length !== group.eventIds.length) {
        throw new RangeError('feature group event IDs, ordinals, and event audit must align');
    }
    for (let index = 0; index < featureNames.length; index++) {
        const value = group.featureValues[index], available = group.availability[index];
        if (typeof available !== 'boolean') throw new RangeError(`availability for ${featureNames[index]} must be boolean`);
        if (available && (typeof value !== 'number' || !Number.isFinite(value))) {
            throw new RangeError(`availability mask marks ${featureNames[index]} present but its value is not finite`);
        }
        if (!available && value !== null) throw new RangeError(`unavailable feature ${featureNames[index]} must remain null`);
    }
    for (let index = 0; index < group.eventIds.length; index++) {
        const audit = group.eventAudit[index];
        if (typeof group.eventIds[index] !== 'string' || !group.eventIds[index]
            || !Number.isInteger(group.eventOrdinals[index]) || group.eventOrdinals[index] < 0
            || audit?.eventId !== group.eventIds[index] || typeof audit?.labelEndAt !== 'string'
            || typeof audit?.contiguousBars !== 'boolean') {
            throw new RangeError('feature group eventId/ordinal audit is malformed');
        }
    }
    return true;
}

function validateExactEventFeatureJoin(events, groups, { featureNames } = {}) {
    if (!Array.isArray(events) || !Array.isArray(groups)) throw new TypeError('event rows and feature groups must be arrays');
    const ids = new Set();
    for (const event of events) {
        if (typeof event?.eventId !== 'string' || !event.eventId) throw new RangeError('source event is missing eventId');
        if (ids.has(event.eventId)) throw new RangeError(`duplicate eventId in source shard: ${event.eventId}`);
        ids.add(event.eventId);
    }
    const joined = new Set();
    let eventOffset = 0;
    for (const group of groups) {
        if (Array.isArray(group?.eventIds) && new Set(group.eventIds).size !== group.eventIds.length) {
            throw new RangeError('duplicate eventId in feature group');
        }
        validateFeatureGroup(group, featureNames);
        for (let index = 0; index < group.eventIds.length; index++) {
            const eventId = group.eventIds[index];
            if (joined.has(eventId)) throw new RangeError(`duplicate feature eventId: ${eventId}`);
            const event = events[eventOffset];
            if (!event) throw new RangeError(`feature eventId has no source row: ${eventId}`);
            if (event.eventId !== eventId) throw new RangeError(`eventId/order mismatch at source ordinal ${eventOffset}`);
            if (group.eventOrdinals[index] !== eventOffset) throw new RangeError(`event ordinal mismatch for ${eventId}`);
            if (signalGroupKey(event) !== signalGroupKey(group)) throw new RangeError(`event identity mismatch for ${eventId}`);
            const audit = group.eventAudit[index];
            if (audit.eventId !== event.eventId || audit.labelEndAt !== event.labelEndAt) {
                throw new RangeError(`event audit identity or label end mismatch for ${eventId}`);
            }
            if (event.horizonMinutes !== 15 && event.horizonMinutes !== 30) {
                throw new RangeError(`unsupported event horizon for ${eventId}`);
            }
            joined.add(eventId);
            eventOffset++;
        }
    }
    if (eventOffset !== events.length || joined.size !== ids.size) {
        throw new RangeError(`event feature join is incomplete: ${eventOffset}/${events.length} joined`);
    }
    return { eventRows: events.length, featureGroups: groups.length, joinedEventIds: joined.size };
}

function prepareTargetLabel(event) {
    const result = learners.prepareTrainingLabel(event);
    if (!result.eligible) return { eligible: false, target: null, netR: null, reasonCode: result.reasonCode };
    return { eligible: true, target: result.target, netR: result.netR };
}

function assessEventForBlockWithAudit(event, audit, block) {
    if (!audit || typeof audit.contiguousBars !== 'boolean') {
        return { eligible: false, reasonCode: 'contiguity_status_missing', target: null, netR: null };
    }
    if (audit.eventId !== undefined && audit.eventId !== event?.eventId) {
        return { eligible: false, reasonCode: 'event_audit_identity_mismatch', target: null, netR: null };
    }
    if (audit.labelEndAt !== undefined && audit.labelEndAt !== event?.labelEndAt) {
        return { eligible: false, reasonCode: 'event_audit_label_end_mismatch', target: null, netR: null };
    }
    const assessment = assessEventForBlock({ ...event, contiguousBars: audit.contiguousBars }, block);
    if (!assessment.eligible) return { ...assessment, target: null, netR: null };
    const label = prepareTargetLabel(event);
    if (!label.eligible) return { ...label, eligible: false };
    return { ...assessment, ...label };
}

function medianInPlace(values) {
    if (!values.length) return 0;
    values.sort();
    const middle = Math.floor(values.length / 2);
    return values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
}

function fitTypedArrayPreprocessor({ rawValues, availability, nRows, rawFeatureNames }) {
    if (!(rawValues instanceof Float64Array) || !(availability instanceof Uint8Array)
        || !Number.isInteger(nRows) || nRows < 1 || !Array.isArray(rawFeatureNames) || !rawFeatureNames.length
        || rawFeatureNames.some((name) => typeof name !== 'string' || !name)
        || new Set(rawFeatureNames).size !== rawFeatureNames.length) {
        throw new TypeError('typed preprocessor requires aligned Float64 values, Uint8 masks, rows, and unique feature names');
    }
    const rawWidth = rawFeatureNames.length;
    if (rawValues.length !== nRows * rawWidth || availability.length !== rawValues.length) {
        throw new RangeError('raw values and availability must match the declared row-major matrix shape');
    }
    const featureNames = rawFeatureNames.flatMap((name) => [name, `${name}__available`]);
    if (new Set(featureNames).size !== featureNames.length) throw new RangeError('raw feature names collide with availability masks');
    const medians = Object.create(null);
    const observedScratch = new Float64Array(nRows);
    for (let column = 0; column < rawWidth; column++) {
        let count = 0;
        for (let row = 0; row < nRows; row++) {
            const offset = row * rawWidth + column, present = availability[offset];
            if (present !== 0 && present !== 1) throw new RangeError(`availability mask is not binary at row ${row}, feature ${rawFeatureNames[column]}`);
            const value = rawValues[offset];
            if (present) {
                if (!Number.isFinite(value)) throw new RangeError(`available raw value is non-finite at row ${row}, feature ${rawFeatureNames[column]}`);
                observedScratch[count++] = value;
            } else if (!Number.isNaN(value)) {
                throw new RangeError(`unavailable raw value must be NaN at row ${row}, feature ${rawFeatureNames[column]}`);
            }
        }
        medians[rawFeatureNames[column]] = medianInPlace(observedScratch.subarray(0, count));
    }
    const width = rawWidth * 2;
    const fitX = new Float32Array(nRows * width);
    for (let row = 0; row < nRows; row++) {
        for (let column = 0; column < rawWidth; column++) {
            const inputOffset = row * rawWidth + column, outputOffset = row * width + column * 2;
            fitX[outputOffset] = availability[inputOffset] ? rawValues[inputOffset] : medians[rawFeatureNames[column]];
            fitX[outputOffset + 1] = availability[inputOffset];
        }
    }
    const means = new Float64Array(width), scales = new Float64Array(width);
    for (let row = 0; row < nRows; row++) {
        const offset = row * width;
        for (let column = 0; column < width; column++) means[column] += fitX[offset + column];
    }
    for (let column = 0; column < width; column++) means[column] /= nRows;
    for (let row = 0; row < nRows; row++) {
        const offset = row * width;
        for (let column = 0; column < width; column++) {
            const delta = fitX[offset + column] - means[column];
            scales[column] += delta * delta;
        }
    }
    for (let column = 0; column < width; column++) {
        scales[column] = Math.sqrt(scales[column] / nRows);
        if (!Number.isFinite(scales[column]) || scales[column] < 1e-12) scales[column] = 1;
    }
    for (let row = 0; row < nRows; row++) {
        const offset = row * width;
        for (let column = 0; column < width; column++) fitX[offset + column] = (fitX[offset + column] - means[column]) / scales[column];
    }
    return {
        rawFeatureNames: rawFeatureNames.slice(), featureNames, medians, means, scales,
        fitMatrix: fitX,
        transformFeatureGroup(group, output, targetRow) {
            if (!group || !Array.isArray(group.featureValues) || !Array.isArray(group.availability)
                || group.featureValues.length !== rawWidth || group.availability.length !== rawWidth
                || !(output instanceof Float32Array) || !Number.isInteger(targetRow) || targetRow < 0
                || output.length < (targetRow + 1) * width) {
                throw new RangeError('feature group and output row do not match the fitted transform schema');
            }
            const targetOffset = targetRow * width;
            for (let column = 0; column < rawWidth; column++) {
                const present = group.availability[column], value = group.featureValues[column];
                if (typeof present !== 'boolean' || present && (typeof value !== 'number' || !Number.isFinite(value))
                    || !present && value !== null) {
                    throw new RangeError(`feature group value/mask is invalid for ${rawFeatureNames[column]}`);
                }
                output[targetOffset + column * 2] = ((present ? value : medians[rawFeatureNames[column]])
                    - means[column * 2]) / scales[column * 2];
                output[targetOffset + column * 2 + 1] = (Number(present) - means[column * 2 + 1]) / scales[column * 2 + 1];
            }
            return output;
        },
        transform(values, masks, rows) {
            if (!(values instanceof Float64Array) || !(masks instanceof Uint8Array)
                || !Number.isInteger(rows) || rows < 1 || values.length !== rows * rawWidth || masks.length !== values.length) {
                throw new RangeError('transform arrays do not match the fitted raw feature width');
            }
            const output = new Float32Array(rows * width);
            for (let row = 0; row < rows; row++) {
                for (let column = 0; column < rawWidth; column++) {
                    const inputOffset = row * rawWidth + column, outputOffset = row * width + column * 2;
                    const present = masks[inputOffset], value = values[inputOffset];
                    if (present !== 0 && present !== 1) throw new RangeError(`availability mask is not binary at transform row ${row}`);
                    if (present && !Number.isFinite(value)) throw new RangeError(`available transform value is non-finite at row ${row}`);
                    if (!present && !Number.isNaN(value)) throw new RangeError(`unavailable transform value must be NaN at row ${row}`);
                    output[outputOffset] = ((present ? value : medians[rawFeatureNames[column]]) - means[column * 2]) / scales[column * 2];
                    output[outputOffset + 1] = (present - means[column * 2 + 1]) / scales[column * 2 + 1];
                }
            }
            return output;
        }
    };
}

function validateTrainingRights(protocol, events, features) {
    const rights = protocol?.dataRights || protocol?.rights;
    if (protocol?.status !== 'frozen_pretraining_overlay_before_candidate_training'
        || typeof rights?.basis !== 'string' || !/Alpaca Support permission for local model training/i.test(rights.basis)
        || rights?.modelWeightsRetained !== false || rights?.appForecastApproved !== false) {
        throw new Error('protocol rights or frozen training status do not authorize this private run');
    }
    if (events?.status !== 'private_local_research_labels_not_release_approved'
        || events?.rights?.externalSharing !== false || events?.rights?.modelWeightsRetained !== false
        || events?.rights?.appForecastApproved !== false) throw new Error('event rights do not match private local training scope');
    if (features?.rights?.externalSharing !== false || features?.rights?.modelWeightsRetained !== false
        || features?.rights?.appForecastApproved !== false) throw new Error('feature rights violate private local research restrictions');
    if (features?.status !== 'private_local_research_features_not_release_approved'
        || features?.eventJoinAudit?.exactOneToOne !== true || features?.eventJoinAudit?.fullDataset !== true) {
        throw new Error('full audited private feature sidecar is required; pilot data cannot train the model');
    }
    return true;
}

function validateResumeCheckpoint(checkpoint, expected) {
    if (!checkpoint || checkpoint.status !== 'complete' || !expected
        || checkpoint.foldId !== expected.foldId
        || !SHA256_RE.test(checkpoint.outputSha256 || '') || !SHA256_RE.test(expected.outputSha256 || '')
        || canonicalJson(checkpoint.inputHashes) !== canonicalJson(expected.inputHashes)
        || checkpoint.outputSha256 !== expected.outputSha256) {
        throw new Error('checkpoint provenance or output hash mismatch; refusing resume');
    }
    return true;
}

function buildOosPredictionRecord({ foldId, candidateId, role, event, probability, weights, bars, featureValues, featureMask,
    target, netR, selectedSteps, selectedRounds, calibrated = false } = {}) {
    if (!['tune', 'calibration', 'policy', 'outer-validation'].includes(role)) throw new RangeError('OOS prediction role is invalid');
    if (!Number.isFinite(probability) || probability < 0 || probability > 1) throw new RangeError('OOS probability must be within [0,1]');
    const frozenCandidate = EXPECTED_CANDIDATES.find((item) => item.id === candidateId);
    if (!frozenCandidate || event?.horizonMinutes !== frozenCandidate.horizonMinutes) {
        throw new RangeError('OOS candidate horizon does not match the frozen candidate contract');
    }
    const label = prepareTargetLabel(event);
    if (!label.eligible) throw new RangeError('OOS record cannot include a censored or unavailable label');
    if (target !== undefined && target !== label.target || netR !== undefined && netR !== label.netR) {
        throw new RangeError('OOS target and net-R must match the frozen event label');
    }
    target = label.target;
    netR = label.netR;
    if (target !== 0 && target !== 1) throw new RangeError('OOS label must be binary');
    if (netR !== null && !Number.isFinite(netR)) throw new RangeError('OOS netR must be finite or null');
    // Explicitly do not serialize the learner object, raw feature pack, mask, or source bars.
    return {
        foldId, candidateId, role, eventId: event.eventId, symbol: event.symbol, sessionDate: event.sessionDate,
        signalAt: event.signalAt, horizonMinutes: event.horizonMinutes, setupId: event.setupId, side: event.side,
        status: event.status, target, netR, probability, calibrated: Boolean(calibrated),
        netRByCost: { '0': event.netRByCost?.['0'], '5': event.netRByCost?.['5'], '10': event.netRByCost?.['10'] },
        targetNetPositiveByCost: { '0': event.targetNetPositiveByCost?.['0'], '5': event.targetNetPositiveByCost?.['5'],
            '10': event.targetNetPositiveByCost?.['10'] },
        exitAt: event.exitAt ?? null, labelEndAt: event.labelEndAt,
        ...(Number.isInteger(selectedSteps) ? { selectedSteps } : {}),
        ...(Number.isInteger(selectedRounds) ? { selectedRounds } : {})
    };
}

const OOS_RECORD_KEYS = new Set(['foldId', 'candidateId', 'role', 'eventId', 'symbol', 'sessionDate', 'signalAt',
    'horizonMinutes', 'setupId', 'side', 'status', 'target', 'netR', 'netRByCost', 'targetNetPositiveByCost',
    'exitAt', 'labelEndAt', 'probability', 'calibrated', 'selectedSteps', 'selectedRounds']);

function validateOosPredictionRecord(record) {
    if (!record || typeof record !== 'object' || Array.isArray(record)) throw new TypeError('OOS record must be an object');
    for (const key of Object.keys(record)) if (!OOS_RECORD_KEYS.has(key)) throw new Error(`OOS record contains a forbidden field: ${key}`);
    if (!['tune', 'calibration', 'policy', 'outer-validation'].includes(record.role)) throw new RangeError('OOS record role is invalid');
    const candidate = EXPECTED_CANDIDATES.find((item) => item.id === record.candidateId);
    if (typeof record.foldId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(record.foldId)
        || !candidate || record.horizonMinutes !== candidate.horizonMinutes
        || typeof record.calibrated !== 'boolean') throw new RangeError('OOS fold, candidate, horizon, or calibrated status is invalid');
    if (typeof record.eventId !== 'string' || !record.eventId || !/^[A-Z][A-Z0-9.-]{0,14}$/.test(record.symbol || '')
        || !/^\d{4}-\d{2}-\d{2}$/.test(record.sessionDate || '') || !Number.isFinite(Date.parse(record.signalAt || ''))
        || typeof record.setupId !== 'string' || !record.setupId || !['long', 'short'].includes(record.side)
        || !['executed', 'no_fill'].includes(record.status) || !Number.isFinite(record.probability)
        || record.probability < 0 || record.probability > 1 || (record.target !== 0 && record.target !== 1)
        || !Number.isFinite(record.netR)) throw new RangeError('OOS record has invalid event, probability, or label data');
    if (record.status === 'no_fill' && (record.target !== 0 || record.netR !== 0)
        || record.status === 'executed' && record.target !== Number(record.netR > 0)) {
        throw new RangeError('OOS target and net-R are inconsistent with the event outcome');
    }
    const costs = ['0', '10', '5'];
    if (!record.netRByCost || !record.targetNetPositiveByCost
        || canonicalJson(Object.keys(record.netRByCost).sort()) !== canonicalJson(costs)
        || canonicalJson(Object.keys(record.targetNetPositiveByCost).sort()) !== canonicalJson(costs)
        || costs.some((cost) => !Number.isFinite(record.netRByCost[cost])
            || typeof record.targetNetPositiveByCost[cost] !== 'boolean'
            || record.targetNetPositiveByCost[cost] !== (record.netRByCost[cost] > 0))) {
        throw new RangeError('OOS net-R and target cost scenarios are invalid');
    }
    if (record.netRByCost['5'] !== record.netR || Number(record.targetNetPositiveByCost['5']) !== record.target) {
        throw new RangeError('OOS primary target must match the frozen five-basis-point label');
    }
    if (typeof record.labelEndAt !== 'string' || !Number.isFinite(Date.parse(record.labelEndAt))
        || record.status === 'executed' && (typeof record.exitAt !== 'string' || !Number.isFinite(Date.parse(record.exitAt))
            || record.exitAt !== record.labelEndAt || Date.parse(record.exitAt) <= Date.parse(record.signalAt))
        || record.status === 'no_fill' && record.exitAt !== null) {
        throw new RangeError('OOS exit and label maturity timestamps are invalid');
    }
    if (record.selectedSteps !== undefined && (!Number.isInteger(record.selectedSteps) || record.selectedSteps < 0)
        || record.selectedRounds !== undefined && (!Number.isInteger(record.selectedRounds) || record.selectedRounds < 0)) {
        throw new RangeError('OOS selected step and round values must be non-negative integers');
    }
    return true;
}

function assertNoSerializedModelState(value, keyPath = 'artifact') {
    if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
        if (/^(weights?|trees?|stumps?|coefficients?|intercept|rawbars|raw_bars|bars|featurevalues|feature_values|availability|matrix|modelstate|model_state|learnerstate|learner_state|parameters|params|fitx|tunex)$/i.test(key)) {
            throw new Error(`private run artifact cannot serialize model state or raw market data: ${keyPath}.${key}`);
        }
        assertNoSerializedModelState(child, `${keyPath}.${key}`);
    }
}

function assertArtifactKeys(value, allowed, keyPath) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError(`${keyPath} must be an object`);
    const unknown = Object.keys(value).filter((key) => !allowed.has(key));
    if (unknown.length) throw new Error(`private artifact has unexpected field: ${keyPath}.${unknown[0]}`);
    return true;
}

function assertInputHashes(value, keyPath) {
    const allowed = new Set(['protocol', 'events', 'folds', 'schema', 'script', 'learners', 'splits', 'features', 'linked']);
    assertArtifactKeys(value, allowed, keyPath);
    if (!Object.keys(value).length || Object.values(value).some((hash) => !SHA256_RE.test(hash || ''))) {
        throw new Error(`${keyPath} must contain only SHA-256 provenance hashes`);
    }
}

function assertRoleCounts(value, keyPath) {
    const roles = new Set(['tune', 'calibration', 'policy', 'outer-validation']);
    assertArtifactKeys(value, roles, keyPath);
    if (Object.values(value).some((count) => !Number.isSafeInteger(count) || count < 0)) {
        throw new Error(`${keyPath} must contain non-negative role row counts`);
    }
}

function assertPredictionArtifact(value, keyPath) {
    assertArtifactKeys(value, new Set(['role', 'fileName', 'sha256', 'recordCount']), keyPath);
    if (!['tune', 'calibration', 'policy', 'outer-validation'].includes(value.role)
        || typeof value.fileName !== 'string' || !/^oos-C\d{2}-[A-Za-z0-9._-]+-(tune|calibration|policy|outer-validation)\.jsonl\.gz$/.test(value.fileName)
        || !SHA256_RE.test(value.sha256 || '') || !Number.isSafeInteger(value.recordCount) || value.recordCount < 0) {
        throw new Error(`${keyPath} has invalid OOS artifact metadata`);
    }
}

function assertSelection(value, model, keyPath) {
    const parameter = model === 'logistic' ? 'selectedSteps' : 'selectedRounds';
    assertArtifactKeys(value, new Set([parameter, 'tuneLogLoss']), keyPath);
    if (!Number.isSafeInteger(value[parameter]) || value[parameter] < 0 || !Number.isFinite(value.tuneLogLoss)) {
        throw new Error(`${keyPath} has invalid selected learner diagnostics`);
    }
}

function assertCandidateLedger(value, keyPath) {
    if (value?.status === 'unavailable') {
        assertArtifactKeys(value, new Set(['candidateId', 'foldId', 'status', 'reasonCode']), keyPath);
        if (!CANDIDATE_IDS.includes(value.candidateId) || typeof value.foldId !== 'string'
            || typeof value.reasonCode !== 'string' || !value.reasonCode) throw new Error(`${keyPath} has invalid unavailable candidate`);
        return;
    }
    assertArtifactKeys(value, new Set(['candidateId', 'foldId', 'model', 'featurePack', 'horizonMinutes', 'history', 'status',
        'fitRows', 'tuneRows', 'fitPositives', 'fitNegatives', 'tunePositives', 'tuneNegatives', 'selection', 'tuneMetrics', 'memory', 'predictions']), keyPath);
    const candidate = EXPECTED_CANDIDATES.find((item) => item.id === value.candidateId);
    if (!candidate || value.model !== candidate.model || value.horizonMinutes !== candidate.horizonMinutes
        || value.history !== candidate.history || !['F0', 'F1', 'F2', 'F3'].includes(value.featurePack)
        || value.status !== 'complete' || typeof value.foldId !== 'string') throw new Error(`${keyPath} differs from the frozen candidate schema`);
    for (const name of ['fitRows', 'tuneRows', 'fitPositives', 'fitNegatives', 'tunePositives', 'tuneNegatives']) {
        if (!Number.isSafeInteger(value[name]) || value[name] < 0) throw new Error(`${keyPath}.${name} must be a non-negative row count`);
    }
    assertSelection(value.selection, candidate.model, `${keyPath}.selection`);
    assertArtifactKeys(value.tuneMetrics, new Set(['rows', 'brier', 'logLoss']), `${keyPath}.tuneMetrics`);
    if (!Number.isSafeInteger(value.tuneMetrics.rows) || value.tuneMetrics.rows < 1
        || !Number.isFinite(value.tuneMetrics.brier) || !Number.isFinite(value.tuneMetrics.logLoss)) {
        throw new Error(`${keyPath}.tuneMetrics are invalid`);
    }
    assertArtifactKeys(value.memory, new Set(['peakArrayBytes', 'reserveBytes', 'requiredBytes', 'availableBytesAtFitStart',
        'refitRequiredBytes', 'availableBytesAtRefitStart']), `${keyPath}.memory`);
    if (Object.values(value.memory).some((count) => !Number.isSafeInteger(count) || count < 0)) throw new Error(`${keyPath}.memory is invalid`);
    assertArtifactKeys(value.predictions, new Set(['expectedRows', 'observedRows', 'artifacts']), `${keyPath}.predictions`);
    assertRoleCounts(value.predictions.expectedRows, `${keyPath}.predictions.expectedRows`);
    assertRoleCounts(value.predictions.observedRows, `${keyPath}.predictions.observedRows`);
    if (canonicalJson(value.predictions.expectedRows) !== canonicalJson(value.predictions.observedRows)
        || !Array.isArray(value.predictions.artifacts) || value.predictions.artifacts.length !== 4) {
        throw new Error(`${keyPath}.predictions must contain exactly four complete role artifacts`);
    }
    for (let index = 0; index < value.predictions.artifacts.length; index++) {
        const artifact = value.predictions.artifacts[index];
        assertPredictionArtifact(artifact, `${keyPath}.predictions.artifacts[${index}]`);
        if (artifact.fileName !== `oos-${candidate.id}-${value.foldId}-${artifact.role}.jsonl.gz`) {
            throw new Error(`${keyPath}.predictions.artifacts[${index}] does not match candidate/fold/role`);
        }
    }
}

function assertPackSelection(value, keyPath) {
    if (value?.available === false) {
        assertArtifactKeys(value, new Set(['available', 'reasonCode']), keyPath);
        if (typeof value.reasonCode !== 'string' || !value.reasonCode) throw new Error(`${keyPath} has no unavailability reason`);
        return;
    }
    assertArtifactKeys(value, new Set(['available', 'featurePack', 'sourceCandidateId', 'tuneBrier', 'tieEpsilon']), keyPath);
    if (value.available !== true || !['F0', 'F1', 'F2', 'F3'].includes(value.featurePack)
        || !CANDIDATE_IDS.includes(value.sourceCandidateId) || !Number.isFinite(value.tuneBrier)
        || value.tieEpsilon !== 1e-12) throw new Error(`${keyPath} has an invalid inner feature-pack selection`);
}

function assertPreflightSplitAudit(value, keyPath = 'preflightAudit.splitAudit') {
    assertArtifactKeys(value, new Set(['status', 'foldCount', 'folds']), keyPath);
    if (value.status !== 'pass' || !Number.isSafeInteger(value.foldCount) || value.foldCount !== 6
        || !Array.isArray(value.folds) || value.folds.length !== value.foldCount) {
        throw new Error(`${keyPath} must contain a passing six-fold purge audit`);
    }
    for (const [foldIndex, fold] of value.folds.entries()) {
        const foldPath = `${keyPath}.folds[${foldIndex}]`;
        assertArtifactKeys(fold, new Set(['id', 'roles', 'roleAssignmentCount']), foldPath);
        if (typeof fold.id !== 'string' || !Number.isSafeInteger(fold.roleAssignmentCount) || fold.roleAssignmentCount < 0
            || !Array.isArray(fold.roles) || fold.roles.length !== 5) throw new Error(`${foldPath} is malformed`);
        for (const [roleIndex, role] of fold.roles.entries()) {
            const rolePath = `${foldPath}.roles[${roleIndex}]`;
            assertArtifactKeys(role, new Set(['id', 'role', 'startTimestamp', 'endTimestampExclusive', 'sourceSignals',
                'eligibleRows', 'positiveTargets', 'negativeTargets', 'executedRows', 'noFillRows', 'excludedRows', 'exclusions', 'byHorizon']), rolePath);
            if (typeof role.id !== 'string' || !['fit', 'tune', 'calibration', 'policy', 'outer-validation'].includes(role.role)
                || !Number.isFinite(Date.parse(role.startTimestamp || '')) || !Number.isFinite(Date.parse(role.endTimestampExclusive || ''))
                || !['sourceSignals', 'eligibleRows', 'positiveTargets', 'negativeTargets', 'executedRows', 'noFillRows', 'excludedRows']
                    .every((key) => Number.isSafeInteger(role[key]) && role[key] >= 0)) {
                throw new Error(`${rolePath} has invalid role counts or boundaries`);
            }
            assertArtifactKeys(role.byHorizon, new Set(['15', '30']), `${rolePath}.byHorizon`);
            for (const horizon of ['15', '30']) {
                const horizonPath = `${rolePath}.byHorizon.${horizon}`;
                assertArtifactKeys(role.byHorizon[horizon], new Set(['eligibleRows', 'positiveTargets', 'negativeTargets']), horizonPath);
                if (Object.values(role.byHorizon[horizon]).some((count) => !Number.isSafeInteger(count) || count < 0)) {
                    throw new Error(`${horizonPath} contains invalid counts`);
                }
            }
            if (!role.exclusions || typeof role.exclusions !== 'object' || Array.isArray(role.exclusions)
                || Object.values(role.exclusions).some((count) => !Number.isSafeInteger(count) || count < 0)) {
                throw new Error(`${rolePath}.exclusions is malformed`);
            }
        }
    }
    return true;
}

function assertPreflightMemoryAudit(value, keyPath = 'preflightAudit.memoryPreflight') {
    assertArtifactKeys(value, new Set(['ready', 'allCandidatesAvailable', 'availableBytes', 'reserveBytes', 'byFold', 'blocked',
        'worstRequiredBytes', 'worstEstimatedPeakPlusReserveBytes']), keyPath);
    if (!Number.isSafeInteger(value.reserveBytes) || value.reserveBytes < MEMORY_RESERVE_BYTES) {
        throw new Error(`${keyPath}.reserveBytes cannot be below the required 2 GiB reserve`);
    }
    if (value.ready !== true || value.allCandidatesAvailable !== true || !Number.isSafeInteger(value.availableBytes)
        || value.availableBytes < 0 || !Number.isSafeInteger(value.worstRequiredBytes) || value.worstRequiredBytes < 0
        || value.worstEstimatedPeakPlusReserveBytes !== value.worstRequiredBytes
        || !Array.isArray(value.byFold) || value.byFold.length !== 6 || !Array.isArray(value.blocked) || value.blocked.length !== 0) {
        throw new Error(`${keyPath} must be a passing 6-fold/12-candidate memory gate`);
    }
    let worstRequiredBytes = 0;
    const expectedCandidateOrder = CANDIDATE_IDS;
    for (const [foldIndex, fold] of value.byFold.entries()) {
        const foldPath = `${keyPath}.byFold[${foldIndex}]`;
        assertArtifactKeys(fold, new Set(['foldId', 'candidates']), foldPath);
        if (typeof fold.foldId !== 'string' || !Array.isArray(fold.candidates) || fold.candidates.length !== 12
            || fold.candidates.some((item, index) => item.candidateId !== expectedCandidateOrder[index])) {
            throw new Error(`${foldPath} must contain the frozen 12-candidate order`);
        }
        for (const [candidateIndex, candidate] of fold.candidates.entries()) {
            const candidatePath = `${foldPath}.candidates[${candidateIndex}]`;
            assertArtifactKeys(candidate, new Set(['candidateId', 'available', 'reasonCode', 'featurePackUpperBound', 'history',
                'fit', 'tune', 'refitFit', 'refitTune', 'rowRequirements', 'estimatedPeakBytes', 'reserveBytes',
                'estimatedPeakPlusReserveBytes', 'requiredBytes', 'availableBytes']), candidatePath);
            if (candidate.available === true) {
                if (candidate.reasonCode !== null || !Number.isSafeInteger(candidate.estimatedPeakBytes)
                    || candidate.estimatedPeakBytes < 0 || candidate.reserveBytes !== value.reserveBytes
                    || candidate.requiredBytes !== candidate.estimatedPeakBytes + candidate.reserveBytes
                    || candidate.estimatedPeakPlusReserveBytes !== candidate.requiredBytes
                    || candidate.availableBytes !== value.availableBytes || candidate.requiredBytes > value.availableBytes) {
                    throw new Error(`${candidatePath} did not pass its exact memory estimate and reserve`);
                }
                worstRequiredBytes = Math.max(worstRequiredBytes, candidate.requiredBytes);
            } else if (candidate.available !== false || typeof candidate.reasonCode !== 'string' || !candidate.reasonCode
                || candidate.reasonCode === 'insufficient_memory_headroom') {
                throw new Error(`${candidatePath} fit-unavailable status is malformed or memory-blocked`);
            }
        }
    }
    if (value.worstRequiredBytes !== worstRequiredBytes || worstRequiredBytes > value.availableBytes) {
        throw new Error(`${keyPath} worst-case memory requirement is inconsistent`);
    }
    return true;
}

function validatePreflightAudit(value, { runId, inputHashes } = {}) {
    assertNoSerializedModelState(value);
    assertArtifactKeys(value, new Set(['schemaVersion', 'runId', 'inputHashes', 'eventFeatureJoin', 'splitAudit', 'memoryPreflight', 'rights']), 'preflight-audit.json');
    if (value.schemaVersion !== 'private-short-term-model-preflight-audit-v1'
        || value.runId !== runId || canonicalJson(value.inputHashes) !== canonicalJson(inputHashes)) {
        throw new Error('preflight audit schema, run id, or input provenance mismatch');
    }
    assertInputHashes(value.inputHashes, 'preflight-audit.json.inputHashes');
    assertArtifactKeys(value.eventFeatureJoin, new Set(['exactOneToOne', 'fullDataset', 'eventRows', 'featureGroups',
        'joinedEventIds', 'eventIdSequenceSha256', 'featureIdSequenceSha256']), 'preflight-audit.json.eventFeatureJoin');
    const join = value.eventFeatureJoin;
    if (join.exactOneToOne !== true || join.fullDataset !== true || !Number.isSafeInteger(join.eventRows) || join.eventRows < 1
        || !Number.isSafeInteger(join.featureGroups) || join.featureGroups < 1 || join.joinedEventIds !== join.eventRows
        || !SHA256_RE.test(join.eventIdSequenceSha256 || '') || join.eventIdSequenceSha256 !== join.featureIdSequenceSha256) {
        throw new Error('preflight audit does not prove an exact full-dataset event-feature join');
    }
    assertPreflightSplitAudit(value.splitAudit);
    assertPreflightMemoryAudit(value.memoryPreflight);
    assertArtifactKeys(value.rights, new Set(['externalSharing', 'modelWeightsRetained', 'appForecastApproved']), 'preflight-audit.json.rights');
    if (value.rights.externalSharing !== false || value.rights.modelWeightsRetained !== false || value.rights.appForecastApproved !== false) {
        throw new Error('preflight audit rights must preserve the private no-weights contract');
    }
    return true;
}

function validatePrivateArtifactSchema(fileName, value) {
    assertNoSerializedModelState(value);
    if (fileName === 'run-complete.json') {
        assertArtifactKeys(value, new Set(['schemaVersion', 'inputHashes', 'foldIds', 'foldCheckpoints', 'preflightAudit', 'modelPersistence', 'rights']), fileName);
        if (value.schemaVersion !== 'private-short-term-run-complete-v2' || value.modelPersistence !== 'in_memory_only_no_serialization'
            || !Array.isArray(value.foldIds) || !Array.isArray(value.foldCheckpoints)) throw new Error(`${fileName} schema is invalid`);
        assertInputHashes(value.inputHashes, `${fileName}.inputHashes`);
        assertArtifactKeys(value.preflightAudit, new Set(['fileName', 'sha256']), `${fileName}.preflightAudit`);
        if (value.preflightAudit.fileName !== 'preflight-audit.json' || !SHA256_RE.test(value.preflightAudit.sha256 || '')) {
            throw new Error(`${fileName} has an invalid preflight audit reference`);
        }
        if (value.foldCheckpoints.length !== value.foldIds.length) throw new Error(`${fileName} fold references do not match fold ids`);
        for (let index = 0; index < value.foldCheckpoints.length; index++) {
            const reference = value.foldCheckpoints[index];
            assertArtifactKeys(reference, new Set(['foldId', 'fileName', 'sha256']), `${fileName}.foldCheckpoints[${index}]`);
            if (reference.foldId !== value.foldIds[index] || reference.fileName !== foldCheckpointFileName(reference.foldId)
                || !SHA256_RE.test(reference.sha256 || '')) throw new Error(`${fileName} has an invalid fold checkpoint reference`);
        }
        assertArtifactKeys(value.rights, new Set(['externalSharing', 'modelWeightsRetained', 'appForecastApproved']), `${fileName}.rights`);
        if (value.rights.externalSharing !== false || value.rights.modelWeightsRetained !== false || value.rights.appForecastApproved !== false) {
            throw new Error(`${fileName} rights must preserve the private no-weights contract`);
        }
        return true;
    }
    if (fileName === 'preflight-audit.json') {
        return validatePreflightAudit(value, { runId: validateRunId(value.runId), inputHashes: value.inputHashes });
    }
    const candidateMatch = /^candidate-([A-Za-z0-9][A-Za-z0-9._-]{0,63})-(C\d{2})(-ref)?\.json$/.exec(fileName);
    if (candidateMatch && candidateMatch[3]) {
        assertArtifactKeys(value, new Set(['schemaVersion', 'foldId', 'candidateId', 'inputHashes', 'checkpointFileName', 'checkpointSha256']), fileName);
        if (value.schemaVersion !== 'private-short-term-candidate-checkpoint-reference-v2'
            || value.foldId !== candidateMatch[1] || value.candidateId !== candidateMatch[2]
            || value.checkpointFileName !== candidateCheckpointFileName(value.foldId, value.candidateId)
            || !SHA256_RE.test(value.checkpointSha256 || '')) throw new Error(`${fileName} schema is invalid`);
        assertInputHashes(value.inputHashes, `${fileName}.inputHashes`);
        return true;
    }
    if (candidateMatch) {
        assertArtifactKeys(value, new Set(['schemaVersion', 'foldId', 'candidateId', 'status', 'inputHashes', 'predictionArtifacts', 'ledger']), fileName);
        if (value.schemaVersion !== 'private-short-term-candidate-checkpoint-v2'
            || value.foldId !== candidateMatch[1] || value.candidateId !== candidateMatch[2]
            || !['complete', 'unavailable'].includes(value.status)) throw new Error(`${fileName} schema is invalid`);
        assertInputHashes(value.inputHashes, `${fileName}.inputHashes`);
        if (!Array.isArray(value.predictionArtifacts)) throw new Error(`${fileName} predictionArtifacts must be an array`);
        for (let index = 0; index < value.predictionArtifacts.length; index++) assertPredictionArtifact(value.predictionArtifacts[index], `${fileName}.predictionArtifacts[${index}]`);
        assertCandidateLedger(value.ledger, `${fileName}.ledger`);
        if (value.ledger.candidateId !== value.candidateId || value.ledger.foldId !== value.foldId || value.ledger.status !== value.status) {
            throw new Error(`${fileName} candidate identity/status does not match its ledger`);
        }
        if (value.status === 'unavailable' && value.predictionArtifacts.length !== 0
            || value.status === 'complete' && value.predictionArtifacts.length !== 4) throw new Error(`${fileName} artifact count does not match candidate status`);
        const ledgerArtifacts = value.ledger.predictions?.artifacts || [];
        if (canonicalJson(value.predictionArtifacts) !== canonicalJson(ledgerArtifacts)) {
            throw new Error(`${fileName} prediction artifacts differ from the candidate ledger`);
        }
        return true;
    }
    const foldMatch = /^fold-([A-Za-z0-9][A-Za-z0-9._-]{0,63})-checkpoint\.json$/.exec(fileName);
    if (foldMatch) {
        assertArtifactKeys(value, new Set(['schemaVersion', 'foldId', 'inputHashes', 'candidates', 'innerSelectedPacks']), fileName);
        if (value.schemaVersion !== 'private-short-term-fold-checkpoint-v2' || value.foldId !== foldMatch[1]
            || !Array.isArray(value.candidates) || value.candidates.length !== CANDIDATE_IDS.length
            || canonicalJson(value.candidates.map((item) => item.candidateId)) !== canonicalJson(CANDIDATE_IDS)) throw new Error(`${fileName} schema is invalid`);
        assertInputHashes(value.inputHashes, `${fileName}.inputHashes`);
        for (let index = 0; index < value.candidates.length; index++) {
            const reference = value.candidates[index];
            assertArtifactKeys(reference, new Set(['candidateId', 'fileName', 'sha256', 'referenceFileName', 'referenceSha256']), `${fileName}.candidates[${index}]`);
            const id = CANDIDATE_IDS[index];
            if (reference.candidateId !== id || reference.fileName !== candidateCheckpointFileName(value.foldId, id)
                || reference.referenceFileName !== candidateCheckpointReferenceFileName(value.foldId, id)
                || !SHA256_RE.test(reference.sha256 || '') || !SHA256_RE.test(reference.referenceSha256 || '')) {
                throw new Error(`${fileName} candidate checkpoint reference is invalid`);
            }
        }
        assertArtifactKeys(value.innerSelectedPacks, new Set(['logistic', 'smallGbm']), `${fileName}.innerSelectedPacks`);
        assertPackSelection(value.innerSelectedPacks.logistic, `${fileName}.innerSelectedPacks.logistic`);
        assertPackSelection(value.innerSelectedPacks.smallGbm, `${fileName}.innerSelectedPacks.smallGbm`);
        return true;
    }
    throw new Error(`unsupported private artifact schema: ${fileName}`);
}

function validateRunManifest(value, runId, inputHashes) {
    assertNoSerializedModelState(value);
    assertArtifactKeys(value, new Set(['schemaVersion', 'runId', 'createdAt', 'protocolPath', 'protocolSha256',
        'protocolVersion', 'inputHashes', 'immutableOutputs', 'modelPersistence', 'rights']), 'run-manifest.json');
    if (value.schemaVersion !== 'private-short-term-model-run-v2' || value.runId !== runId
        || !Number.isFinite(Date.parse(value.createdAt)) || value.protocolPath !== PATHS.protocol
        || value.protocolVersion !== 'us-setup-net-outcome-pilot-v2'
        || value.protocolSha256 !== inputHashes.protocol || value.immutableOutputs !== true
        || value.modelPersistence !== 'in_memory_only_no_serialization'
        || canonicalJson(value.inputHashes) !== canonicalJson(inputHashes)) {
        throw new Error('run manifest schema or provenance mismatch');
    }
    assertInputHashes(value.inputHashes, 'run-manifest.json.inputHashes');
    assertArtifactKeys(value.rights, new Set(['externalSharing', 'modelWeightsRetained', 'appForecastApproved']), 'run-manifest.json.rights');
    if (value.rights.externalSharing !== false || value.rights.modelWeightsRetained !== false || value.rights.appForecastApproved !== false) {
        throw new Error('run manifest rights must preserve the private no-weights contract');
    }
    return true;
}

async function createPrivateOosJsonlGzip(runDirectory, fileName) {
    if (path.basename(fileName) !== fileName || !/^oos-[A-Za-z0-9][A-Za-z0-9._-]{0,95}\.jsonl\.gz$/.test(fileName)) {
        throw new Error('invalid private OOS filename');
    }
    const outputPath = path.join(runDirectory, fileName);
    const temporaryPath = `${outputPath}.tmp`;
    if (fs.existsSync(outputPath) || fs.existsSync(temporaryPath)) throw new Error('immutable OOS output already exists or has an interrupted write');
    const output = fs.createWriteStream(temporaryPath, { flags: 'wx' });
    const gzip = zlib.createGzip({ level: zlib.constants.Z_BEST_SPEED });
    gzip.pipe(output);
    let recordCount = 0;
    let closed = false;
    return {
        async write(record) {
            if (closed) throw new Error('OOS writer is already closed');
            validateOosPredictionRecord(record);
            if (!gzip.write(`${JSON.stringify(record)}\n`)) await once(gzip, 'drain');
            recordCount++;
        },
        async close() {
            if (closed) throw new Error('OOS writer is already closed');
            closed = true;
            gzip.end();
            await once(output, 'finish');
            fs.renameSync(temporaryPath, outputPath);
            return { outputPath, sha256: await sha256File(outputPath), recordCount };
        }
    };
}

function estimateCandidatePeakBytes({ fitRows, tuneRows, rawFeatureCount, model = 'logistic',
    refitFitRows = fitRows, refitTuneRows = tuneRows, rollingRefit = false } = {}) {
    if (![fitRows, tuneRows, rawFeatureCount, refitFitRows, refitTuneRows].every(Number.isSafeInteger)
        || fitRows < 1 || tuneRows < 1 || rawFeatureCount < 1 || refitFitRows < 1 || refitTuneRows < 1
        || refitFitRows > fitRows || refitTuneRows > tuneRows || typeof rollingRefit !== 'boolean'
        || !['logistic', 'small_gbm'].includes(model)) throw new RangeError('fit/tune row counts, feature width, and model are required');
    const rows = fitRows + tuneRows;
    const refitRows = refitFitRows + refitTuneRows;
    const rawAndMaskBytes = rows * rawFeatureCount * 9;
    const labelsBytes = rows;
    const signalTimeBytes = rows * Float64Array.BYTES_PER_ELEMENT;
    // Each raw input becomes one Float32 value and one Float32 availability mask.
    const transformedMatrixBytes = rows * rawFeatureCount * 8;
    const refitTransformedMatrixBytes = refitRows * rawFeatureCount * 8;
    const medianScratchBytes = fitRows * Float64Array.BYTES_PER_ELEMENT;
    const learnerScratch = (learnerRows, learnerFitRows) => model === 'small_gbm'
        // fit scores, tune scores, residuals, plus retained threshold samples for each value and mask column.
        ? learnerRows * 24 + rawFeatureCount * 2 * 4096 * Float64Array.BYTES_PER_ELEMENT
        : learnerRows * Float64Array.BYTES_PER_ELEMENT + learnerFitRows * Float64Array.BYTES_PER_ELEMENT
            + rawFeatureCount * 2 * Float64Array.BYTES_PER_ELEMENT;
    const selectionScratchBytes = learnerScratch(rows, fitRows);
    const refitScratchBytes = model === 'small_gbm'
        ? refitRows * 16 + rawFeatureCount * 2 * 4096 * Float64Array.BYTES_PER_ELEMENT
        : refitRows * 2 * Float64Array.BYTES_PER_ELEMENT + rawFeatureCount * 2 * Float64Array.BYTES_PER_ELEMENT;
    const fitRawAndMaskBytes = fitRows * rawFeatureCount * 9;
    const tuneRawAndMaskBytes = tuneRows * rawFeatureCount * 9;
    // Fit data, labels, and one transformed fit matrix overlap while fit-only preprocessing is computed.
    const preprocessingFitPeakBytes = rawAndMaskBytes + labelsBytes + signalTimeBytes
        + fitRows * rawFeatureCount * 8 + medianScratchBytes;
    // Release fit raw buffers before transforming tune rows; only tune raw data and one full matrix remain.
    const preprocessingTunePeakBytes = tuneRawAndMaskBytes + labelsBytes + signalTimeBytes + transformedMatrixBytes;
    const preprocessingPeakBytes = Math.max(preprocessingFitPeakBytes, preprocessingTunePeakBytes);
    // Selection keeps only transformed role matrices and labels; raw and timestamp buffers are released first.
    const selectionPeakBytes = transformedMatrixBytes + labelsBytes + selectionScratchBytes;
    // The final refit reloads frozen shards into one contiguous transformed matrix, then fits in place.
    const refitPeakBytes = refitTransformedMatrixBytes + refitRows + refitScratchBytes;
    return {
        fitRows, tuneRows, refitFitRows, refitTuneRows, rawFeatureCount, model, rollingRefit,
        rawAndMaskBytes, labelsBytes, signalTimeBytes, transformedMatrixBytes, refitTransformedMatrixBytes,
        medianScratchBytes, fitRawAndMaskBytes, tuneRawAndMaskBytes, learnerScratchBytes: selectionScratchBytes,
        refitLearnerScratchBytes: refitScratchBytes,
        peakArrayBytes: Math.max(preprocessingPeakBytes, selectionPeakBytes, refitPeakBytes),
        phases: { preprocessingPeakBytes, preprocessingFitPeakBytes, preprocessingTunePeakBytes,
            selectionPeakBytes, refitPeakBytes, refitIncludesRawArrays: false,
            refitUsesSingleTransformedMatrix: true }
    };
}

function assertMemoryHeadroom(estimate, { availableBytes = require('node:os').freemem(), reserveBytes = MEMORY_RESERVE_BYTES } = {}) {
    if (!Number.isSafeInteger(estimate?.peakArrayBytes) || !Number.isSafeInteger(availableBytes)
        || !Number.isSafeInteger(reserveBytes) || availableBytes < 0 || reserveBytes < MEMORY_RESERVE_BYTES) {
        throw new RangeError('memory estimate and available bytes must be non-negative safe integers; reserve cannot be below 2 GiB');
    }
    const requiredBytes = estimate.peakArrayBytes + reserveBytes;
    if (availableBytes < requiredBytes) {
        throw new Error(`candidate memory guard: need ${requiredBytes} available bytes, have ${availableBytes}; no fitting started`);
    }
    return { allowed: true, requiredBytes, availableBytes, estimate };
}

function subtractCalendarYears(isoTimestamp, years) {
    const epoch = Date.parse(isoTimestamp || '');
    if (!Number.isFinite(epoch) || !Number.isInteger(years) || years < 1) throw new RangeError('rolling history anchor and years are invalid');
    const source = new Date(epoch), targetYear = source.getUTCFullYear() - years;
    const month = source.getUTCMonth(), day = source.getUTCDate();
    const finalDay = new Date(Date.UTC(targetYear, month + 1, 0)).getUTCDate();
    return new Date(Date.UTC(targetYear, month, Math.min(day, finalDay), source.getUTCHours(), source.getUTCMinutes(),
        source.getUTCSeconds(), source.getUTCMilliseconds())).toISOString();
}

function getRollingHistoryWindows(candidate, fold, protocol) {
    if (!['rolling_2y', 'rolling_5y'].includes(candidate?.history)) return { available: true, selection: null, refit: null };
    const years = candidate.history === 'rolling_2y' ? 2 : 5;
    const tune = fold.innerSplits?.find((split) => split.role === 'tune');
    const calibration = fold.innerSplits?.find((split) => split.role === 'calibration');
    const sourceStart = Date.parse(`${protocol?.source?.requestedFrom || ''}T00:00:00.000Z`);
    const sourceEnd = Date.parse(protocol?.dataCutoffExclusive || '');
    if (!tune || !calibration || !Number.isFinite(sourceStart) || !Number.isFinite(sourceEnd)) {
        return { available: false, reasonCode: 'history_coverage_provenance_missing' };
    }
    const selection = { startAt: subtractCalendarYears(tune.startTimestamp, years), endAtExclusive: tune.startTimestamp };
    const refit = { startAt: subtractCalendarYears(calibration.startTimestamp, years), endAtExclusive: calibration.startTimestamp };
    if (sourceStart > Date.parse(selection.startAt) || sourceEnd < Date.parse(selection.endAtExclusive)
        || sourceStart > Date.parse(refit.startAt) || sourceEnd < Date.parse(refit.endAtExclusive)) {
        return { available: false, reasonCode: 'incomplete_history_window', selection, refit };
    }
    return { available: true, selection, refit };
}

function roleAuditCount(foldAudit, role, horizonMinutes) {
    const count = foldAudit?.roles?.find((entry) => entry.role === role)?.byHorizon?.[String(horizonMinutes)];
    if (!count || !Number.isSafeInteger(count.eligibleRows)) throw new Error(`split audit lacks exact ${role}/${horizonMinutes}m counts`);
    return { rows: count.eligibleRows, positives: count.positiveTargets, negatives: count.negativeTargets };
}

function candidateRowAvailability(candidate, fitCount, tuneCount, refitFitCount = fitCount, refitTuneCount = tuneCount) {
    if (!fitCount || !tuneCount || !refitFitCount || !refitTuneCount) return { available: false, reasonCode: 'missing_exact_role_counts' };
    if (fitCount.rows < 20 || tuneCount.rows < 20 || fitCount.positives === 0 || fitCount.negatives === 0) {
        return { available: false, reasonCode: 'insufficient_fit_or_tune_rows' };
    }
    const refitRows = refitFitCount.rows + refitTuneCount.rows;
    if (refitRows < 20) return { available: false, reasonCode: 'insufficient_refit_history_rows', refitRows };
    if (candidate.model === 'small_gbm') {
        const minimumSelectionRows = 2 * learners.minimumLeaf(fitCount.rows);
        const minimumRefitRows = 2 * learners.minimumLeaf(Math.max(1, refitRows));
        const refitPositive = refitFitCount.positives + refitTuneCount.positives;
        const refitNegative = refitFitCount.negatives + refitTuneCount.negatives;
        if (fitCount.rows < minimumSelectionRows || refitRows < minimumRefitRows || refitPositive === 0 || refitNegative === 0) {
            return { available: false, reasonCode: 'insufficient_small_gbm_rows_or_classes',
                minimumSelectionRows, minimumRefitRows, refitRows };
        }
    } else if (candidate.model !== 'logistic') throw new Error(`unsupported frozen learner: ${candidate.model}`);
    return { available: true, reasonCode: null };
}

async function preflightCandidateMemory({ root, inputs, splitAudit, rollingWindowCounts,
    availableBytes = os.freemem(), reserveBytes = MEMORY_RESERVE_BYTES } = {}) {
    if (!Number.isSafeInteger(availableBytes) || availableBytes < 0) throw new RangeError('available memory must be a non-negative safe integer');
    if (!Number.isSafeInteger(reserveBytes) || reserveBytes < MEMORY_RESERVE_BYTES) throw new RangeError('candidate preflight reserve cannot be below 2 GiB');
    if (splitAudit?.status !== 'pass' || splitAudit.foldCount !== inputs.folds.folds.length) {
        throw new Error('exact fold purge/count audit must pass before candidate memory preflight');
    }
    const byFold = [], blocked = [];
    for (let foldIndex = 0; foldIndex < inputs.folds.folds.length; foldIndex++) {
        const fold = inputs.folds.folds[foldIndex], foldAudit = splitAudit.folds[foldIndex];
        if (foldAudit.id !== fold.id) throw new Error('fold count audit ordering differs from frozen schedule');
        const roleBlocks = Object.fromEntries([...fold.innerSplits, fold.outerValidation].map((block) => [block.role, block]));
        const candidates = [];
        for (const candidate of EXPECTED_CANDIDATES) {
            const history = getRollingHistoryWindows(candidate, fold, inputs.protocol);
            if (!history.available) {
                candidates.push({ candidateId: candidate.id, available: false, reasonCode: history.reasonCode });
                continue;
            }
            const horizon = candidate.horizonMinutes;
            let fitCount = roleAuditCount(foldAudit, 'fit', horizon);
            const tuneCount = roleAuditCount(foldAudit, 'tune', horizon);
            let refitFitCount = fitCount, refitTuneCount = tuneCount;
            const rollingCounts = rollingWindowCounts?.[fold.id]?.[candidate.id];
            if (history.selection) {
                if (!rollingCounts?.selectionFit) throw new Error(`full audit is missing exact rolling selection counts for ${fold.id}/${candidate.id}`);
                fitCount = rollingCounts.selectionFit;
            }
            if (history.refit) {
                if (!rollingCounts?.refitFit || !rollingCounts?.refitTune) throw new Error(`full audit is missing exact rolling refit counts for ${fold.id}/${candidate.id}`);
                refitFitCount = rollingCounts.refitFit;
                refitTuneCount = rollingCounts.refitTune;
            }
            const rowRequirements = candidateRowAvailability(candidate, fitCount, tuneCount, refitFitCount, refitTuneCount);
            if (!rowRequirements.available) {
                candidates.push({ candidateId: candidate.id, available: false, reasonCode: rowRequirements.reasonCode,
                    rowRequirements, fit: fitCount, tune: tuneCount, refitFit: refitFitCount, refitTune: refitTuneCount });
                continue;
            }
            const featurePack = candidate.featurePack === 'inner_selected' ? 'F3' : candidate.featurePack;
            const rawFeatureCount = inputs.schema.packs[featurePack].featureNames.length;
            const estimate = estimateCandidatePeakBytes({ fitRows: fitCount.rows, tuneRows: tuneCount.rows,
                refitFitRows: refitFitCount.rows, refitTuneRows: refitTuneCount.rows,
                rollingRefit: Boolean(history.refit), rawFeatureCount, model: candidate.model });
            const requiredBytes = estimate.peakArrayBytes + reserveBytes;
            const allowed = availableBytes >= requiredBytes;
            const record = { candidateId: candidate.id, available: allowed, reasonCode: allowed ? null : 'insufficient_memory_headroom',
                featurePackUpperBound: featurePack, history: candidate.history, fit: fitCount, tune: tuneCount,
                refitFit: refitFitCount, refitTune: refitTuneCount, rowRequirements,
                estimatedPeakBytes: estimate.peakArrayBytes, reserveBytes,
                estimatedPeakPlusReserveBytes: requiredBytes, requiredBytes, availableBytes };
            if (!allowed) blocked.push({ foldId: fold.id, candidateId: candidate.id, requiredBytes, availableBytes });
            candidates.push(record);
        }
        byFold.push({ foldId: fold.id, candidates });
    }
    const worstRequiredBytes = byFold.flatMap((fold) => fold.candidates)
        .reduce((maximum, item) => Math.max(maximum, item.estimatedPeakPlusReserveBytes || 0), 0);
    return { ready: blocked.length === 0, allCandidatesAvailable: blocked.length === 0,
        availableBytes, reserveBytes, byFold, blocked,
        worstRequiredBytes, worstEstimatedPeakPlusReserveBytes: worstRequiredBytes };
}

function validateRunId(runId) {
    if (typeof runId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(runId) || runId === '.' || runId === '..') {
        throw new Error('Invalid run id; use 1-128 letters, digits, dots, underscores, or hyphens');
    }
    return runId;
}

function collectManifestPathHashes(value, output = []) {
    if (!value || typeof value !== 'object') return output;
    if (!Array.isArray(value) && typeof value.path === 'string') {
        const hash = value.sha256 || value.fileSha256 || value.sourceSha256;
        if (typeof hash === 'string') output.push({ path: value.path, sha256: hash });
    }
    if (!Array.isArray(value)) {
        const pairs = [
            ['eventManifestPath', 'eventManifestSha256'], ['sourceManifestPath', 'sourceManifestSha256'],
            ['sourceSnapshotPath', 'sourceSnapshotSha256'], ['protocolPath', 'protocolSha256'],
            ['setupSpecPath', 'setupSpecSha256'], ['calendarPath', 'calendarSha256'],
            ['contextManifestPath', 'contextManifestSha256'], ['spySourcePath', 'spySourceSha256'],
            ['featureSchemaPath', 'featureSchemaFileSha256']
        ];
        for (const [pathKey, hashKey] of pairs) {
            if (typeof value[pathKey] === 'string' && typeof value[hashKey] === 'string') {
                output.push({ path: value[pathKey], sha256: value[hashKey] });
            }
        }
        for (const child of Object.values(value)) collectManifestPathHashes(child, output);
    } else {
        for (const child of value) collectManifestPathHashes(child, output);
    }
    return output;
}

async function verifyManifestLinkedHashes(root, manifest, { ignoredPaths = [] } = {}) {
    const ignored = new Set(ignoredPaths);
    const checked = new Map();
    for (const entry of collectManifestPathHashes(manifest)) {
        if (ignored.has(entry.path)) continue;
        if (!SHA256_RE.test(entry.sha256)) throw new Error(`invalid linked SHA-256 for ${entry.path}`);
        const absolute = resolveInsideRoot(root, entry.path);
        const previous = checked.get(entry.path);
        if (previous && previous !== entry.sha256) throw new Error(`conflicting frozen hashes for ${entry.path}`);
        if (previous) continue;
        const actual = await sha256File(absolute);
        if (actual !== entry.sha256) throw new Error(`frozen source hash mismatch: ${entry.path}`);
        checked.set(entry.path, entry.sha256);
    }
    return Object.fromEntries(checked);
}

function newSplitCounts(block) {
    return { id: block.id, role: block.role, startTimestamp: block.startTimestamp, endTimestampExclusive: block.endTimestampExclusive,
        sourceSignals: 0, eligibleRows: 0, positiveTargets: 0, negativeTargets: 0, executedRows: 0, noFillRows: 0,
        excludedRows: 0, exclusions: Object.create(null), byHorizon: { '15': { eligibleRows: 0, positiveTargets: 0, negativeTargets: 0 },
            '30': { eligibleRows: 0, positiveTargets: 0, negativeTargets: 0 } } };
}

function incrementExclusion(counts, reasonCode) {
    counts.excludedRows++;
    const reason = reasonCode || 'unknown_exclusion';
    counts.exclusions[reason] = (counts.exclusions[reason] || 0) + 1;
}

function auditEventLevelSplits(events, groups, folds) {
    if (!Array.isArray(events) || !Array.isArray(groups) || !Array.isArray(folds) || !folds.length) {
        throw new TypeError('events, feature groups, and frozen folds are required for split audit');
    }
    const auditById = new Map();
    for (const group of groups) for (const record of group.eventAudit) {
        if (auditById.has(record.eventId)) throw new Error(`duplicate event audit record: ${record.eventId}`);
        auditById.set(record.eventId, record);
    }
    if (auditById.size !== events.length) throw new Error('event continuity audit does not cover the complete shard');
    const output = [];
    for (const fold of folds) {
        const blocks = [...(fold.innerSplits || []), fold.outerValidation].filter(Boolean);
        const roles = blocks.map((block) => block.role);
        if (['fit', 'tune', 'calibration', 'policy', 'outer-validation'].some((role) => roles.filter((item) => item === role).length !== 1)) {
            throw new Error(`fold ${fold.id} must contain each chronological role exactly once`);
        }
        const counts = blocks.map(newSplitCounts);
        const roleByEvent = new Map();
        for (const event of events) {
            const label = prepareTargetLabel(event);
            const audit = auditById.get(event.eventId);
            if (!audit || audit.labelEndAt !== event.labelEndAt) throw new Error(`event continuity provenance mismatch: ${event.eventId}`);
            for (let blockIndex = 0; blockIndex < blocks.length; blockIndex++) {
                const block = blocks[blockIndex], start = Date.parse(block.startTimestamp), end = Date.parse(block.endTimestampExclusive);
                const signal = Date.parse(event.signalAt || '');
                if (![start, end, signal].every(Number.isFinite)) throw new Error(`invalid split timestamp on ${block.id}`);
                if (signal < start || signal >= end) continue;
                const count = counts[blockIndex];
                count.sourceSignals++;
                if (!label.eligible) {
                    incrementExclusion(count, label.reasonCode);
                    continue;
                }
                const assessment = assessEventForBlockWithAudit(event, audit, block);
                if (!assessment.eligible) {
                    incrementExclusion(count, assessment.reasonCode);
                    continue;
                }
                if (roleByEvent.has(event.eventId)) throw new Error(`event is assigned to multiple split roles: ${event.eventId}`);
                roleByEvent.set(event.eventId, block.role);
                count.eligibleRows++;
                count.positiveTargets += assessment.target;
                count.negativeTargets += 1 - assessment.target;
                count.executedRows += event.status === 'executed' ? 1 : 0;
                count.noFillRows += event.status === 'no_fill' ? 1 : 0;
                const horizon = count.byHorizon[String(event.horizonMinutes)];
                if (!horizon) throw new Error(`unsupported horizon in split audit: ${event.horizonMinutes}`);
                horizon.eligibleRows++;
                horizon.positiveTargets += assessment.target;
                horizon.negativeTargets += 1 - assessment.target;
            }
        }
        output.push({ id: fold.id, roles: counts, roleAssignmentCount: roleByEvent.size });
    }
    return { status: 'pass', foldCount: output.length, folds: output };
}

function buildPreflightAudit({ runId, inputHashes, joinAudit, memoryPlan } = {}) {
    if (!joinAudit || !memoryPlan?.ready || !Array.isArray(memoryPlan.byFold)) {
        throw new Error('passing full join, split, and memory audits are required for durable run provenance');
    }
    return { schemaVersion: 'private-short-term-model-preflight-audit-v1', runId, inputHashes,
        eventFeatureJoin: { exactOneToOne: joinAudit.exactOneToOne, fullDataset: joinAudit.fullDataset,
            eventRows: joinAudit.eventRows, featureGroups: joinAudit.featureGroups, joinedEventIds: joinAudit.joinedEventIds,
            eventIdSequenceSha256: joinAudit.eventIdSequenceSha256, featureIdSequenceSha256: joinAudit.featureIdSequenceSha256 },
        splitAudit: joinAudit.splitAudit,
        memoryPreflight: { ready: memoryPlan.ready, allCandidatesAvailable: memoryPlan.allCandidatesAvailable,
            availableBytes: memoryPlan.availableBytes, reserveBytes: memoryPlan.reserveBytes, byFold: memoryPlan.byFold,
            blocked: memoryPlan.blocked, worstRequiredBytes: memoryPlan.worstRequiredBytes,
            worstEstimatedPeakPlusReserveBytes: memoryPlan.worstEstimatedPeakPlusReserveBytes },
        rights: { externalSharing: false, modelWeightsRetained: false, appForecastApproved: false } };
}

async function createV2Run({ root, runId, inputHashes, preflightAudit = null, createdAt = new Date().toISOString(), resume = false } = {}) {
    validateRunId(runId);
    if (!inputHashes || Object.values(inputHashes).some((value) => !SHA256_RE.test(value || ''))) throw new RangeError('run input hashes must be SHA-256 values');
    if (!Number.isFinite(Date.parse(createdAt))) throw new RangeError('run creation time must be valid');
    const runsRoot = resolveInsideRoot(root, PATHS.runs);
    fs.mkdirSync(runsRoot, { recursive: true });
    const completed = assertSafeProjectPath(root, path.join(runsRoot, runId));
    const staging = assertSafeProjectPath(root, path.join(runsRoot, `${runId}.building`));
    if (fs.existsSync(completed)) throw new Error('run output already exists; immutable run cannot be overwritten');
    if (fs.existsSync(staging)) {
        if (!resume) throw new Error('run staging already exists; pass --resume after verifying provenance');
        const manifestPath = path.join(staging, 'run-manifest.json');
        if (!fs.existsSync(manifestPath)) throw new Error('resume staging lacks an immutable v2 manifest');
        const existing = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        validateRunManifest(existing, runId, inputHashes);
        let preflightAuditReference = null;
        if (preflightAudit) {
            const auditPath = path.join(staging, 'preflight-audit.json');
            if (!fs.existsSync(auditPath)) throw new Error('resume staging lacks its immutable full preflight audit');
            const savedAudit = JSON.parse(fs.readFileSync(auditPath, 'utf8'));
            validatePreflightAudit(savedAudit, { runId, inputHashes });
            if (canonicalJson(savedAudit.eventFeatureJoin) !== canonicalJson(preflightAudit.eventFeatureJoin)
                || canonicalJson(savedAudit.splitAudit) !== canonicalJson(preflightAudit.splitAudit)) {
                throw new Error('resume preflight audit differs from the recomputed full event/split audit');
            }
            preflightAuditReference = { fileName: 'preflight-audit.json', sha256: await sha256File(auditPath) };
        }
        return { runId, directory: staging, completedDirectory: completed, manifest: existing, resumed: true, preflightAuditReference };
    }
    if (resume) throw new Error('cannot resume because no run staging directory exists');
    fs.mkdirSync(staging, { recursive: false });
    const manifest = {
        schemaVersion: 'private-short-term-model-run-v2', runId, createdAt,
        protocolPath: PATHS.protocol, protocolSha256: inputHashes.protocol,
        protocolVersion: 'us-setup-net-outcome-pilot-v2', inputHashes,
        immutableOutputs: true, modelPersistence: 'in_memory_only_no_serialization',
        rights: { externalSharing: false, modelWeightsRetained: false, appForecastApproved: false }
    };
    validateRunManifest(manifest, runId, inputHashes);
    fs.writeFileSync(path.join(staging, 'run-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, { flag: 'wx' });
    let preflightAuditReference = null;
    if (preflightAudit) {
        validatePreflightAudit(preflightAudit, { runId, inputHashes });
        const savedAudit = writeWriteOnceJson(staging, 'preflight-audit.json', preflightAudit);
        preflightAuditReference = { fileName: 'preflight-audit.json', sha256: await sha256File(savedAudit.outputPath) };
    }
    return { runId, directory: staging, completedDirectory: completed, manifest, resumed: false, preflightAuditReference };
}

function writeWriteOnceJson(runDirectory, fileName, value) {
    if (path.basename(fileName) !== fileName || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(fileName)
        || fileName === 'run-manifest.json') throw new Error('invalid immutable run artifact name');
    const outputPath = path.join(runDirectory, fileName);
    const temporaryPath = `${outputPath}.tmp`;
    if (fs.existsSync(outputPath) || fs.existsSync(temporaryPath)) throw new Error('immutable run artifact already exists or has an interrupted write');
    validatePrivateArtifactSchema(fileName, value);
    const payload = `${JSON.stringify(value, null, 2)}\n`;
    fs.writeFileSync(temporaryPath, payload, { flag: 'wx' });
    fs.renameSync(temporaryPath, outputPath);
    return { outputPath, sha256: sha256Buffer(payload) };
}

async function* readJsonLines(filePath, { gzip = false, expectedSha256 = null } = {}) {
    if (expectedSha256 !== null && !SHA256_RE.test(expectedSha256)) throw new RangeError('expected shard SHA-256 must be lowercase hexadecimal');
    const input = fs.createReadStream(filePath);
    const hash = expectedSha256 === null ? null : crypto.createHash('sha256');
    const hasher = new Transform({ transform(chunk, encoding, callback) {
        if (hash) hash.update(chunk);
        callback(null, chunk);
    } });
    const output = gzip ? zlib.createGunzip() : new PassThrough();
    const pump = pipeline(input, hasher, output);
    pump.catch(() => {});
    const source = output;
    const lines = readline.createInterface({ input: source, crlfDelay: Infinity });
    let completed = false;
    try {
        for await (const line of lines) {
            if (!line) continue;
            let value;
            try { value = JSON.parse(line); }
            catch (error) { throw new Error(`invalid JSONL in ${filePath}: ${error.message}`); }
            yield value;
        }
        await pump;
        completed = true;
        if (hash && hash.digest('hex') !== expectedSha256) throw new Error(`SHA-256 mismatch: ${filePath}`);
    } finally {
        lines.close();
        if (!completed) {
            input.destroy();
            source.destroy();
            await pump.catch(() => {});
        }
    }
}

async function readShardRows(filePath, { gzip = false, expectedSha256 = null } = {}) {
    const rows = [];
    for await (const row of readJsonLines(filePath, { gzip, expectedSha256 })) rows.push(row);
    return rows;
}

function normalizeShardDateRange(dateRange) {
    if (dateRange === null || dateRange === undefined) return null;
    const { startDate, endDateExclusive } = dateRange;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate || '') || !/^\d{4}-\d{2}-\d{2}$/.test(endDateExclusive || '')
        || startDate >= endDateExclusive) throw new RangeError('shard date range must be a non-empty [start, end) interval');
    return { startDate, endDateExclusive };
}

function shardOverlapsDateRange(shardPath, dateRange) {
    if (!dateRange) return true;
    const match = /(?:^|\/)session=(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(shardPath || '');
    if (!match) throw new Error(`event shard path has no verified session date: ${shardPath}`);
    return match[1] >= dateRange.startDate && match[1] < dateRange.endDateExclusive;
}

function dateRangeForTimestamps(startAt, endAtExclusive) {
    const start = Date.parse(startAt || ''), end = Date.parse(endAtExclusive || '');
    if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) throw new RangeError('timestamp interval is invalid');
    const startDate = new Date(start).toISOString().slice(0, 10);
    const endUtc = new Date(end);
    let endDateExclusive = endUtc.toISOString().slice(0, 10);
    if (endUtc.getUTCHours() !== 0 || endUtc.getUTCMinutes() !== 0 || endUtc.getUTCSeconds() !== 0 || endUtc.getUTCMilliseconds() !== 0) {
        const nextDate = new Date(`${endDateExclusive}T00:00:00.000Z`);
        nextDate.setUTCDate(nextDate.getUTCDate() + 1);
        endDateExclusive = nextDate.toISOString().slice(0, 10);
    }
    return { startDate, endDateExclusive };
}

async function* readJoinedEventShards({ root, eventsManifest, featuresManifest, featureNames,
    dateRange = null }) {
    if (!Array.isArray(eventsManifest?.eventShards) || !Array.isArray(featuresManifest?.eventShards)
        || eventsManifest.eventShards.length !== featuresManifest.eventShards.length) throw new Error('event and feature shard inventories do not align');
    const normalizedDateRange = normalizeShardDateRange(dateRange);
    const featureDirectory = path.posix.dirname(PATHS.features);
    for (let shardIndex = 0; shardIndex < eventsManifest.eventShards.length; shardIndex++) {
        const eventShard = eventsManifest.eventShards[shardIndex], featureShard = featuresManifest.eventShards[shardIndex];
        if (featureShard.eventShardPath !== eventShard.path || featureShard.eventShardSha256 !== eventShard.sha256
            || featureShard.eventRows !== eventShard.rows) throw new Error(`feature shard provenance mismatch at ordinal ${shardIndex}`);
        if (!shardOverlapsDateRange(eventShard.path, normalizedDateRange)) continue;
        const eventPath = resolveInsideRoot(root, `${path.posix.dirname(PATHS.events)}/${eventShard.path}`);
        const featurePath = shardFeaturePath(root, featureDirectory, featureShard.path);
        const events = await readShardRows(eventPath, { expectedSha256: eventShard.sha256 });
        const groups = await readShardRows(featurePath, { gzip: true, expectedSha256: featureShard.sha256 });
        const joined = validateExactEventFeatureJoin(events, groups, { featureNames });
        if (joined.eventRows !== eventShard.rows || joined.eventRows !== featureShard.eventRows || joined.featureGroups !== featureShard.rows) {
            throw new Error(`shard row-count mismatch: ${eventShard.path}`);
        }
        const groupByEventId = new Map();
        for (const group of groups) for (let index = 0; index < group.eventIds.length; index++) {
            groupByEventId.set(group.eventIds[index], { group, eventAudit: group.eventAudit[index] });
        }
        yield { eventShard, events, groups, groupByEventId };
    }
}

function eventQualifiesForRole(event, eventAudit, block, { horizonMinutes, windowStartAt = null, windowEndAtExclusive = null } = {}) {
    if (event.horizonMinutes !== horizonMinutes) return null;
    const signal = Date.parse(event.signalAt || '');
    if (!Number.isFinite(signal)) throw new Error(`invalid signalAt for ${event.eventId}`);
    if (windowStartAt !== null && signal < Date.parse(windowStartAt)) return null;
    if (windowEndAtExclusive !== null && signal >= Date.parse(windowEndAtExclusive)) return null;
    const assessment = assessEventForBlockWithAudit(event, eventAudit, block);
    return assessment.eligible ? assessment : null;
}

async function countRoleRows({ root, eventsManifest, featuresManifest, featureNames, block, horizonMinutes,
    windowStartAt = null, windowEndAtExclusive = null } = {}) {
    if (!block || ![15, 30].includes(horizonMinutes)) throw new RangeError('frozen role block and supported horizon are required');
    if (windowStartAt !== null && !Number.isFinite(Date.parse(windowStartAt))) throw new RangeError('windowStartAt must be a valid timestamp');
    if (windowEndAtExclusive !== null && !Number.isFinite(Date.parse(windowEndAtExclusive))) throw new RangeError('windowEndAtExclusive must be a valid timestamp');
    const counts = { rows: 0, positives: 0, negatives: 0 };
    const start = Math.max(Date.parse(block.startTimestamp), windowStartAt === null ? -Infinity : Date.parse(windowStartAt));
    const end = Math.min(Date.parse(block.endTimestampExclusive), windowEndAtExclusive === null ? Infinity : Date.parse(windowEndAtExclusive));
    if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) return counts;
    const dateRange = dateRangeForTimestamps(new Date(start).toISOString(), new Date(end).toISOString());
    for await (const shard of readJoinedEventShards({ root, eventsManifest, featuresManifest,
        featureNames: featuresManifest.featureContract.featureNames, dateRange })) {
        for (const event of shard.events) {
            const pair = shard.groupByEventId.get(event.eventId);
            if (!pair) throw new Error(`joined feature event missing during count: ${event.eventId}`);
            if (eventQualifiesForRole(event, pair.eventAudit, block, { horizonMinutes, windowStartAt, windowEndAtExclusive })) {
                const label = prepareTargetLabel(event);
                if (!label.eligible) throw new Error(`split assessor admitted an ineligible target: ${event.eventId}`);
                counts.rows++;
                counts.positives += label.target;
                counts.negatives += 1 - label.target;
            }
        }
    }
    return counts;
}

async function collectRoleData({ root, eventsManifest, featuresManifest, featureNames, block, horizonMinutes, expectedRows,
    windowStartAt = null, windowEndAtExclusive = null } = {}) {
    if (!Number.isSafeInteger(expectedRows) || expectedRows < 1) throw new RangeError('exact eligible row count is required before allocating training arrays');
    const rawFeatureCount = featureNames.length;
    const rawValues = new Float64Array(expectedRows * rawFeatureCount);
    rawValues.fill(Number.NaN);
    const availability = new Uint8Array(expectedRows * rawFeatureCount);
    const targets = new Uint8Array(expectedRows);
    const signalTimes = new Float64Array(expectedRows);
    let offset = 0;
    for await (const shard of readJoinedEventShards({ root, eventsManifest, featuresManifest, featureNames: featuresManifest.featureContract.featureNames })) {
        for (const event of shard.events) {
            const pair = shard.groupByEventId.get(event.eventId);
            if (!pair) throw new Error(`joined feature event missing during collection: ${event.eventId}`);
            const assessment = eventQualifiesForRole(event, pair.eventAudit, block, { horizonMinutes, windowStartAt, windowEndAtExclusive });
            if (!assessment) continue;
            if (offset >= expectedRows) throw new Error('eligible role row count exceeded the exact preflight count');
            const label = prepareTargetLabel(event);
            if (!label.eligible) throw new Error(`split assessor admitted an ineligible target: ${event.eventId}`);
            for (let featureIndex = 0; featureIndex < rawFeatureCount; featureIndex++) {
                const value = pair.group.featureValues[featureIndex], present = pair.group.availability[featureIndex];
                const cell = offset * rawFeatureCount + featureIndex;
                if (present) { rawValues[cell] = value; availability[cell] = 1; }
            }
            targets[offset] = label.target;
            signalTimes[offset] = Date.parse(event.signalAt);
            offset++;
        }
    }
    if (offset !== expectedRows) throw new Error(`eligible role row count changed after preflight: ${offset}/${expectedRows}`);
    return { rawValues, availability, targets, signalTimes, nRows: offset, rawFeatureNames: featureNames.slice() };
}

function appendEventToRoleData(data, event, group, target, count) {
    const row = count.rowsWritten;
    if (row >= data.nRows) throw new Error('eligible role row count exceeded the exact preflight count');
    for (let featureIndex = 0; featureIndex < data.rawFeatureNames.length; featureIndex++) {
        const value = group.featureValues[featureIndex], present = group.availability[featureIndex];
        const cell = row * data.rawFeatureNames.length + featureIndex;
        if (present) { data.rawValues[cell] = value; data.availability[cell] = 1; }
    }
    data.targets[row] = target;
    data.signalTimes[row] = Date.parse(event.signalAt);
    count.rowsWritten++;
}

async function collectCandidateTrainingData({ root, eventsManifest, featuresManifest, featureNames, fitBlock, tuneBlock,
    horizonMinutes, fitRows, tuneRows, fitWindow = null } = {}) {
    for (const count of [fitRows, tuneRows]) if (!Number.isSafeInteger(count) || count < 1) {
        throw new RangeError('positive exact fit and tune counts are required before allocating training arrays');
    }
    const createData = (rows) => ({ rawValues: new Float64Array(rows * featureNames.length).fill(Number.NaN),
        availability: new Uint8Array(rows * featureNames.length), targets: new Uint8Array(rows),
        signalTimes: new Float64Array(rows), nRows: rows, rawFeatureNames: featureNames.slice() });
    const fit = createData(fitRows), tune = createData(tuneRows);
    const fitCount = { rowsWritten: 0 }, tuneCount = { rowsWritten: 0 };
    const start = Math.min(Date.parse(fitWindow?.startAt ?? fitBlock.startTimestamp), Date.parse(tuneBlock.startTimestamp));
    const end = Math.max(Date.parse(fitBlock.endTimestampExclusive), Date.parse(tuneBlock.endTimestampExclusive));
    const dateRange = dateRangeForTimestamps(new Date(start).toISOString(), new Date(end).toISOString());
    for await (const shard of readJoinedEventShards({ root, eventsManifest, featuresManifest,
        featureNames: featuresManifest.featureContract.featureNames, dateRange })) {
        for (const event of shard.events) {
            if (event.horizonMinutes !== horizonMinutes) continue;
            const pair = shard.groupByEventId.get(event.eventId);
            if (!pair) throw new Error(`joined feature event missing during fit/tune collection: ${event.eventId}`);
            const fitAssessment = eventQualifiesForRole(event, pair.eventAudit, fitBlock, {
                horizonMinutes, windowStartAt: fitWindow?.startAt ?? null, windowEndAtExclusive: fitWindow?.endAtExclusive ?? null
            });
            if (fitAssessment) {
                appendEventToRoleData(fit, event, pair.group, fitAssessment.target, fitCount);
                continue;
            }
            const tuneAssessment = eventQualifiesForRole(event, pair.eventAudit, tuneBlock, { horizonMinutes });
            if (tuneAssessment) appendEventToRoleData(tune, event, pair.group, tuneAssessment.target, tuneCount);
        }
    }
    if (fitCount.rowsWritten !== fitRows || tuneCount.rowsWritten !== tuneRows) {
        throw new Error(`fit/tune row count changed after preflight: fit ${fitCount.rowsWritten}/${fitRows}, tune ${tuneCount.rowsWritten}/${tuneRows}`);
    }
    return { fit, tune };
}

async function collectCandidateRefitMatrix({ root, eventsManifest, featuresManifest, featureNames, fitBlock, tuneBlock,
    horizonMinutes, fitRows, tuneRows, fitWindow = null, preprocessor, expectedFitCounts, expectedTuneCounts } = {}) {
    for (const [name, value] of Object.entries({ expectedFitCounts, expectedTuneCounts })) {
        if (!Number.isSafeInteger(value?.rows) || value.rows < 1 || !Number.isSafeInteger(value.positives)
            || !Number.isSafeInteger(value.negatives) || value.positives + value.negatives !== value.rows) {
            throw new RangeError(`${name} must contain exact row and binary class counts`);
        }
    }
    if (!preprocessor || !Array.isArray(featureNames) || !featureNames.length
        || !Array.isArray(featuresManifest?.featureContract?.featureNames)) {
        throw new TypeError('a frozen preprocessor and feature contract are required for refit collection');
    }
    const rawFeatureIndexes = featureNames.map((name) => featuresManifest.featureContract.featureNames.indexOf(name));
    if (rawFeatureIndexes.some((index) => index < 0) || canonicalJson(preprocessor.rawFeatureNames) !== canonicalJson(featureNames)) {
        throw new Error('refit feature pack differs from the frozen training transform');
    }
    const totalRows = fitRows + tuneRows;
    if (fitRows !== expectedFitCounts.rows || tuneRows !== expectedTuneCounts.rows) {
        throw new Error('refit allocation counts differ from the global memory preflight');
    }
    const matrix = { x: new Float32Array(totalRows * preprocessor.featureNames.length), y: new Uint8Array(totalRows),
        nRows: totalRows, nFeatures: preprocessor.featureNames.length, featureNames: preprocessor.featureNames.slice() };
    const fit = { rowsWritten: 0, observedPositives: 0, observedNegatives: 0 };
    const tune = { rowsWritten: 0, observedPositives: 0, observedNegatives: 0 };
    const selectedFeatureValues = new Array(rawFeatureIndexes.length);
    const selectedAvailability = new Array(rawFeatureIndexes.length);
    const selectedGroup = { featureValues: selectedFeatureValues, availability: selectedAvailability };
    const writeTransformedFeatures = (group, row) => {
        for (let index = 0; index < rawFeatureIndexes.length; index++) {
            const sourceIndex = rawFeatureIndexes[index];
            selectedFeatureValues[index] = group.featureValues[sourceIndex];
            selectedAvailability[index] = group.availability[sourceIndex];
        }
        preprocessor.transformFeatureGroup(selectedGroup, matrix.x, row);
    };
    const rawOffset = (window) => ({ windowStartAt: window?.startAt ?? null, windowEndAtExclusive: window?.endAtExclusive ?? null });
    const fitWindowRange = rawOffset(fitWindow), tuneWindowRange = rawOffset(fitWindow);
    let start = Math.min(Date.parse(fitBlock.startTimestamp), Date.parse(tuneBlock.startTimestamp));
    let end = Math.max(Date.parse(fitBlock.endTimestampExclusive), Date.parse(tuneBlock.endTimestampExclusive));
    if (fitWindow) {
        start = Math.max(start, Date.parse(fitWindow.startAt));
        end = Math.min(end, Date.parse(fitWindow.endAtExclusive));
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) {
        throw new Error('refit history window does not intersect the frozen fit/tune roles');
    }
    const dateRange = dateRangeForTimestamps(new Date(start).toISOString(), new Date(end).toISOString());
    for await (const shard of readJoinedEventShards({ root, eventsManifest, featuresManifest,
        featureNames: featuresManifest.featureContract.featureNames, dateRange })) {
        for (const event of shard.events) {
            if (event.horizonMinutes !== horizonMinutes) continue;
            const pair = shard.groupByEventId.get(event.eventId);
            if (!pair) throw new Error(`joined feature event missing during refit collection: ${event.eventId}`);
            const fitAssessment = eventQualifiesForRole(event, pair.eventAudit, fitBlock,
                { horizonMinutes, ...fitWindowRange });
            let destination = null, count = null;
            if (fitAssessment) {
                destination = fit.rowsWritten;
                count = fit;
            } else {
                const tuneAssessment = eventQualifiesForRole(event, pair.eventAudit, tuneBlock,
                    { horizonMinutes, ...tuneWindowRange });
                if (!tuneAssessment) continue;
                destination = fitRows + tune.rowsWritten;
                count = tune;
                if (destination >= totalRows) throw new Error('eligible refit tune rows exceeded their exact preflight count');
                matrix.y[destination] = tuneAssessment.target;
                count.observedPositives += tuneAssessment.target;
                count.observedNegatives += 1 - tuneAssessment.target;
                writeTransformedFeatures(pair.group, destination);
                count.rowsWritten++;
                continue;
            }
            if (destination >= fitRows) throw new Error('eligible refit fit rows exceeded their exact preflight count');
            matrix.y[destination] = fitAssessment.target;
            count.observedPositives += fitAssessment.target;
            count.observedNegatives += 1 - fitAssessment.target;
            writeTransformedFeatures(pair.group, destination);
            count.rowsWritten++;
        }
    }
    for (const [role, observed, expected] of [['fit', fit, expectedFitCounts], ['tune', tune, expectedTuneCounts]]) {
        if (observed.rowsWritten !== expected.rows || observed.observedPositives !== expected.positives
            || observed.observedNegatives !== expected.negatives) {
            throw new Error(`refit ${role} counts changed after hash-verified shard replay: rows ${observed.rowsWritten}/${expected.rows}, `
                + `positive ${observed.observedPositives || 0}/${expected.positives}, negative ${observed.observedNegatives || 0}/${expected.negatives}`);
        }
    }
    return matrix;
}

function makeLearnerMatrix(x, y, featureNames) {
    const nFeatures = featureNames.length;
    if (!(x instanceof Float32Array) || !(y instanceof Uint8Array) || x.length % nFeatures !== 0) {
        throw new RangeError('learner matrix arrays are misaligned');
    }
    return { x, y, nRows: y.length, nFeatures, featureNames: featureNames.slice() };
}

function logisticModelAtSteps(fitMatrix, selectedSteps, options = {}) {
    const config = { l2: 0.01, learningRate: 0.05, ...options };
    if (!Number.isInteger(selectedSteps) || selectedSteps < 0) throw new RangeError('selected logistic steps must be non-negative');
    let positives = 0;
    for (let row = 0; row < fitMatrix.nRows; row++) positives += fitMatrix.y[row];
    const probability = Math.min(1 - 1e-12, Math.max(1e-12, positives / fitMatrix.nRows));
    let intercept = Math.log(probability / (1 - probability));
    const weights = new Float64Array(fitMatrix.nFeatures);
    for (let step = 0; step < selectedSteps; step++) {
        const gradient = learners.logisticObjectiveAndGradient(fitMatrix, weights, config.l2, intercept).gradient;
        const rate = config.learningRate / Math.sqrt(1 + step / 20);
        intercept -= rate * gradient[0];
        for (let feature = 0; feature < fitMatrix.nFeatures; feature++) weights[feature] -= rate * gradient[feature + 1];
    }
    return { type: 'logistic_mean_logloss_l2', intercept, weights, featureNames: fitMatrix.featureNames.slice(), selectedSteps };
}

function probabilityMetrics(targets, probabilities) {
    if (!targets || !probabilities || targets.length !== probabilities.length || !targets.length) {
        throw new RangeError('targets and probabilities must contain the same non-empty rows');
    }
    let brier = 0, logLoss = 0;
    for (let index = 0; index < targets.length; index++) {
        const probability = probabilities[index], target = targets[index];
        if ((target !== 0 && target !== 1) || !Number.isFinite(probability) || probability < 0 || probability > 1) {
            throw new RangeError(`invalid probability metric row ${index}`);
        }
        const error = probability - target;
        brier += error * error;
        logLoss -= target ? Math.log(Math.max(1e-12, probability)) : Math.log(Math.max(1e-12, 1 - probability));
    }
    return { rows: targets.length, brier: brier / targets.length, logLoss: logLoss / targets.length };
}

async function emitFoldPredictions({ root, inputs, fold, candidate, featurePack, featureNames, preprocessor,
    selectionModel, refitModel, runDirectory, splitAudit } = {}) {
    const horizon = candidate.horizonMinutes;
    const roleBlocks = [...fold.innerSplits, fold.outerValidation];
    const rowExpectations = Object.fromEntries(roleBlocks.filter((block) => block.role !== 'fit')
        .map((block) => [block.role, roleAuditCount(splitAudit, block.role, horizon).rows]));
    const writers = Object.create(null), results = Object.create(null), observed = Object.create(null);
    for (const role of ['tune', 'calibration', 'policy', 'outer-validation']) {
        const safeFold = fold.id.replace(/[^A-Za-z0-9._-]/g, '-');
        writers[role] = await createPrivateOosJsonlGzip(runDirectory, `oos-${candidate.id}-${safeFold}-${role}.jsonl.gz`);
        observed[role] = 0;
    }
    const flush = async (role, bucket) => {
        if (!bucket.events.length) return;
        const rawWidth = featureNames.length, rowCount = bucket.events.length;
        const rawValues = Float64Array.from(bucket.values), availability = Uint8Array.from(bucket.masks), targets = Uint8Array.from(bucket.targets);
        const x = preprocessor.transform(rawValues, availability, rowCount);
        const matrix = makeLearnerMatrix(x, targets, preprocessor.featureNames);
        const model = role === 'tune' ? selectionModel : refitModel;
        const probabilities = candidate.model === 'logistic'
            ? learners.predictLogistic(matrix, model) : learners.predictSmallGbm(matrix, model);
        for (let index = 0; index < rowCount; index++) {
            const record = buildOosPredictionRecord({ foldId: fold.id, candidateId: candidate.id, role,
                event: bucket.events[index], probability: probabilities[index], target: bucket.targets[index], netR: bucket.netRs[index],
                selectedSteps: candidate.model === 'logistic' ? refitModel.selectedSteps : undefined,
                selectedRounds: candidate.model === 'small_gbm' ? refitModel.selectedRounds : undefined });
            await writers[role].write(record);
        }
        observed[role] += rowCount;
        bucket.events.length = 0; bucket.values.length = 0; bucket.masks.length = 0; bucket.targets.length = 0; bucket.netRs.length = 0;
    };
    const firstOos = roleBlocks.find((block) => block.role === 'tune');
    const dateRange = dateRangeForTimestamps(firstOos.startTimestamp, fold.outerValidation.endTimestampExclusive);
    for await (const shard of readJoinedEventShards({ root, eventsManifest: inputs.events, featuresManifest: inputs.features,
        featureNames: inputs.featureNames, dateRange })) {
        const buckets = Object.fromEntries(Object.keys(writers).map((role) => [role,
            { events: [], values: [], masks: [], targets: [], netRs: [] }]));
        for (const event of shard.events) {
            if (event.horizonMinutes !== horizon) continue;
            const pair = shard.groupByEventId.get(event.eventId);
            if (!pair) throw new Error(`joined feature event missing during OOS replay: ${event.eventId}`);
            for (const role of Object.keys(writers)) {
                const block = roleBlocks.find((item) => item.role === role);
                const assessment = eventQualifiesForRole(event, pair.eventAudit, block, { horizonMinutes: horizon });
                if (!assessment) continue;
                const bucket = buckets[role];
                bucket.events.push(event);
                bucket.targets.push(assessment.target);
                bucket.netRs.push(assessment.netR);
                for (let index = 0; index < featureNames.length; index++) {
                    const present = pair.group.availability[index];
                    bucket.values.push(present ? pair.group.featureValues[index] : Number.NaN);
                    bucket.masks.push(present ? 1 : 0);
                }
                if (bucket.events.length >= 512) await flush(role, bucket);
            }
        }
        for (const role of Object.keys(writers)) await flush(role, buckets[role]);
    }
    for (const role of Object.keys(writers)) {
        if (observed[role] !== rowExpectations[role]) throw new Error(`OOS ${role} row count mismatch: ${observed[role]}/${rowExpectations[role]}`);
        results[role] = await writers[role].close();
    }
    return { expectedRows: rowExpectations, observedRows: observed, artifacts: results };
}

async function runCandidateFold({ root, inputs, foldId, candidate, resolvedFeaturePack = null, memoryPlan,
    runDirectory, splitAudit, reserveBytes = MEMORY_RESERVE_BYTES } = {}) {
    const foldIndex = inputs.folds.folds.findIndex((item) => item.id === foldId);
    if (foldIndex < 0) throw new Error(`unknown frozen fold: ${foldId}`);
    if (!candidate || !EXPECTED_CANDIDATES.some((item) => item.id === candidate.id)
        || !runDirectory || !splitAudit) throw new TypeError('frozen candidate, audited split, and private run directory are required');
    assertSafeProjectPath(root, runDirectory);
    if (path.dirname(path.resolve(runDirectory)) !== path.resolve(resolveInsideRoot(root, PATHS.runs))
        || !path.basename(runDirectory).endsWith('.building')) throw new Error('training output must use a private .building run directory');
    const frozen = EXPECTED_CANDIDATES.find((item) => item.id === candidate.id);
    if (canonicalJson(frozen) !== canonicalJson(candidate)) throw new Error(`candidate config differs from protocol v2: ${candidate.id}`);
    if (memoryPlan?.ready !== true) throw new Error('all frozen candidate/fold memory estimates plus the 2 GiB reserve must pass before any candidate fit');
    const foldMemoryPlan = memoryPlan.byFold.find((item) => item.foldId === foldId);
    const candidateMemoryPlan = foldMemoryPlan?.candidates.find((item) => item.candidateId === candidate.id);
    if (!candidateMemoryPlan) throw new Error(`global memory preflight is missing ${foldId}/${candidate.id}`);
    if (!candidateMemoryPlan.available) return { candidateId: candidate.id, foldId, status: 'unavailable', reasonCode: candidateMemoryPlan.reasonCode };
    const featurePack = candidate.featurePack === 'inner_selected' ? resolvedFeaturePack : candidate.featurePack;
    if (!Object.hasOwn(inputs.schema.packs, featurePack)) throw new Error('inner-selected candidate requires a resolved frozen F0-F3 feature pack');
    const featureNames = inputs.schema.packs[featurePack].featureNames;
    const fold = inputs.folds.folds[foldIndex], foldAudit = splitAudit.folds[foldIndex];
    if (!foldAudit || foldAudit.id !== foldId) throw new Error('candidate fold is missing its exact split-count audit');
    const blocks = Object.fromEntries([...fold.innerSplits, fold.outerValidation].map((block) => [block.role, block]));
    const history = getRollingHistoryWindows(candidate, fold, inputs.protocol);
    if (!history.available) return { candidateId: candidate.id, foldId, status: 'unavailable', reasonCode: history.reasonCode };
    if (history.refit && typeof global.gc !== 'function') {
        throw new Error(`rolling candidate ${candidate.id} requires --expose-gc so selection matrices are reclaimed before refit allocation`);
    }
    const fitCount = candidateMemoryPlan.fit;
    const tuneCount = candidateMemoryPlan.tune;
    if (fitCount.rows !== candidateMemoryPlan.fit.rows || tuneCount.rows !== candidateMemoryPlan.tune.rows) {
        throw new Error(`candidate role counts changed after global memory preflight for ${foldId}/${candidate.id}`);
    }
    const estimate = estimateCandidatePeakBytes({ fitRows: fitCount.rows, tuneRows: tuneCount.rows,
        refitFitRows: candidateMemoryPlan.refitFit?.rows ?? fitCount.rows,
        refitTuneRows: candidateMemoryPlan.refitTune?.rows ?? tuneCount.rows,
        rollingRefit: Boolean(history.refit), rawFeatureCount: featureNames.length, model: candidate.model });
    if (estimate.peakArrayBytes > candidateMemoryPlan.estimatedPeakBytes
        || estimate.peakArrayBytes + reserveBytes > candidateMemoryPlan.requiredBytes
        || candidateMemoryPlan.estimatedPeakBytes + candidateMemoryPlan.reserveBytes !== candidateMemoryPlan.requiredBytes) {
        throw new Error(`runtime memory estimate differs from global preflight for ${foldId}/${candidate.id}`);
    }
    const headroom = assertMemoryHeadroom(estimate, { availableBytes: os.freemem(), reserveBytes });
    let data = await collectCandidateTrainingData({ root, eventsManifest: inputs.events, featuresManifest: inputs.features,
        featureNames, fitBlock: blocks.fit, tuneBlock: blocks.tune, horizonMinutes: candidate.horizonMinutes,
        fitRows: fitCount.rows, tuneRows: tuneCount.rows, fitWindow: history.selection });
    data.fit.signalTimes = null;
    data.tune.signalTimes = null;
    const preprocessor = fitTypedArrayPreprocessor({ rawValues: data.fit.rawValues, availability: data.fit.availability,
        nRows: data.fit.nRows, rawFeatureNames: featureNames });
    data.fit.rawValues = null; data.fit.availability = null;
    if (typeof global.gc === 'function') global.gc();
    let fitMatrix = makeLearnerMatrix(preprocessor.fitMatrix, data.fit.targets, preprocessor.featureNames);
    let tuneMatrix = makeLearnerMatrix(preprocessor.transform(data.tune.rawValues, data.tune.availability, data.tune.nRows),
        data.tune.targets, preprocessor.featureNames);
    data.tune.rawValues = null; data.tune.availability = null;
    if (typeof global.gc === 'function') global.gc();
    const config = inputs.protocol.training.learnerConfigurations;
    let selectedParameters, selectionModel, selectionDiagnostics;
    if (candidate.model === 'logistic') {
        const selection = learners.selectLogisticSteps(fitMatrix, tuneMatrix, config.logistic);
        selectedParameters = { selectedSteps: selection.selectedSteps, tuneLogLoss: selection.tuneLogLoss };
        selectionModel = logisticModelAtSteps(fitMatrix, selection.selectedSteps, config.logistic);
        selectionModel.selectedSteps = selection.selectedSteps;
        selectionDiagnostics = probabilityMetrics(tuneMatrix.y, learners.predictLogistic(tuneMatrix, selectionModel));
    } else {
        const minLeaf = learners.minimumLeaf(fitMatrix.nRows);
        const selection = learners.selectSmallGbmRounds(fitMatrix, tuneMatrix, { ...config.smallGbm, minLeaf });
        selectedParameters = { selectedRounds: selection.selectedRounds, tuneLogLoss: selection.tuneLogLoss };
        selectionModel = selection.selectionModel;
        selectionModel.selectedRounds = selection.selectedRounds;
        selectionDiagnostics = probabilityMetrics(tuneMatrix.y, learners.predictSmallGbm(tuneMatrix, selectionModel));
    }
    fitMatrix.x = null; fitMatrix.y = null;
    tuneMatrix.x = null; tuneMatrix.y = null;
    preprocessor.fitMatrix = null;
    data.fit.targets = null; data.tune.targets = null;
    fitMatrix = null; tuneMatrix = null; data = null;
    if (typeof global.gc === 'function') global.gc();
    const refitFit = candidateMemoryPlan.refitFit ?? fitCount;
    const refitTune = candidateMemoryPlan.refitTune ?? tuneCount;
    const refitHeadroom = assertMemoryHeadroom({ peakArrayBytes: estimate.phases.refitPeakBytes },
        { availableBytes: os.freemem(), reserveBytes });
    const refitMatrix = await collectCandidateRefitMatrix({ root, eventsManifest: inputs.events,
        featuresManifest: inputs.features, featureNames, fitBlock: blocks.fit, tuneBlock: blocks.tune,
        horizonMinutes: candidate.horizonMinutes, fitRows: refitFit.rows, tuneRows: refitTune.rows,
        fitWindow: history.refit, preprocessor, expectedFitCounts: refitFit, expectedTuneCounts: refitTune });
    const refitMinimum = candidate.model === 'small_gbm' ? 2 * learners.minimumLeaf(refitMatrix.nRows) : 20;
    if (refitMatrix.nRows < refitMinimum) throw new Error(`refit rows fell below the exact preflight minimum for ${foldId}/${candidate.id}`);
    let refitModel;
    if (candidate.model === 'logistic') {
        refitModel = learners.refitLogisticFixedStepsOnMatrix(refitMatrix, selectedParameters.selectedSteps, config.logistic);
        refitModel.selectedSteps = selectedParameters.selectedSteps;
    } else {
        refitModel = learners.refitSmallGbmFixedRoundsOnMatrix(refitMatrix, selectedParameters.selectedRounds,
            { ...config.smallGbm, minLeaf: learners.minimumLeaf(refitMatrix.nRows) });
        refitModel.selectedRounds = selectedParameters.selectedRounds;
    }
    refitMatrix.x = null; refitMatrix.y = null;
    if (typeof global.gc === 'function') global.gc();
    const predictions = await emitFoldPredictions({ root, inputs, fold, candidate, featurePack, featureNames,
        preprocessor, selectionModel, refitModel, runDirectory, splitAudit: foldAudit });
    const ledger = { candidateId: candidate.id, foldId, model: candidate.model, featurePack, horizonMinutes: candidate.horizonMinutes,
        history: candidate.history, status: 'complete', fitRows: fitCount.rows, tuneRows: tuneCount.rows,
        fitPositives: fitCount.positives, fitNegatives: fitCount.negatives, tunePositives: tuneCount.positives,
        tuneNegatives: tuneCount.negatives, selection: selectedParameters, tuneMetrics: selectionDiagnostics,
        memory: { peakArrayBytes: estimate.peakArrayBytes, reserveBytes, requiredBytes: headroom.requiredBytes,
            availableBytesAtFitStart: headroom.availableBytes, refitRequiredBytes: refitHeadroom.requiredBytes,
            availableBytesAtRefitStart: refitHeadroom.availableBytes }, predictions };
    // Model parameters are intentionally not returned or written; only diagnostics and output hashes survive.
    return ledger;
}

function chooseInnerFeaturePack(records, model) {
    const sourceIds = model === 'logistic' ? ['C01', 'C02', 'C03', 'C04', 'C11']
        : model === 'small_gbm' ? ['C05', 'C06', 'C07', 'C08', 'C12'] : null;
    if (!sourceIds) throw new RangeError('inner feature-pack family must be logistic or small_gbm');
    const tieEpsilon = 1e-12;
    const packOrder = ['F0', 'F1', 'F2', 'F3'];
    const historyOrder = { expanding: 0, rolling_2y: 1, rolling_5y: 2 };
    const candidates = records.filter((record) => sourceIds.includes(record.candidateId) && record.status === 'complete'
        && Number.isFinite(record.tuneMetrics?.brier) && packOrder.includes(record.featurePack));
    if (!candidates.length) return { available: false, reasonCode: 'no_eligible_15m_inner_candidate' };
    const minimumBrier = Math.min(...candidates.map((record) => record.tuneMetrics.brier));
    const tiedCandidates = candidates.filter((record) => record.tuneMetrics.brier <= minimumBrier + tieEpsilon);
    tiedCandidates.sort((left, right) => {
        const packDifference = packOrder.indexOf(left.featurePack) - packOrder.indexOf(right.featurePack);
        if (packDifference) return packDifference;
        const historyDifference = historyOrder[left.history] - historyOrder[right.history];
        if (historyDifference) return historyDifference;
        return left.candidateId.localeCompare(right.candidateId);
    });
    return { available: true, featurePack: tiedCandidates[0].featurePack, sourceCandidateId: tiedCandidates[0].candidateId,
        tuneBrier: tiedCandidates[0].tuneMetrics.brier, tieEpsilon };
}

function candidateCheckpointFileName(foldId, candidateId) {
    if (typeof foldId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(foldId)
        || !CANDIDATE_IDS.includes(candidateId)) throw new Error('invalid fold or candidate checkpoint identity');
    return `candidate-${foldId}-${candidateId}.json`;
}

function candidateCheckpointReferenceFileName(foldId, candidateId) {
    return `candidate-${foldId}-${candidateId}-ref.json`;
}

function foldCheckpointFileName(foldId) {
    if (typeof foldId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(foldId)) throw new Error('invalid fold checkpoint identity');
    return `fold-${foldId}-checkpoint.json`;
}

function expectedOosFileNames(foldId, candidateId) {
    const safeFold = foldId.replace(/[^A-Za-z0-9._-]/g, '-');
    return OOS_ROLES.map((role) => `oos-${candidateId}-${safeFold}-${role}.jsonl.gz`);
}

function normalizeCandidateLedger(ledger, runDirectory) {
    if (!ledger || !['complete', 'unavailable'].includes(ledger.status)
        || !CANDIDATE_IDS.includes(ledger.candidateId) || typeof ledger.foldId !== 'string') {
        throw new Error('candidate runner returned a malformed result');
    }
    const normalized = JSON.parse(JSON.stringify(ledger));
    if (normalized.status === 'unavailable') {
        if (normalized.predictions) throw new Error('unavailable candidate cannot contain predictions');
        return { ledger: normalized, predictionArtifacts: [] };
    }
    const predictions = normalized.predictions;
    if (!predictions || canonicalJson(predictions.expectedRows) !== canonicalJson(predictions.observedRows)
        || !predictions.artifacts || Object.keys(predictions.artifacts).length !== OOS_ROLES.length) {
        throw new Error('completed candidate output lacks exact OOS role predictions');
    }
    const predictionArtifacts = [];
    for (const role of OOS_ROLES) {
        const artifact = predictions.artifacts[role];
        if (!artifact || path.dirname(path.resolve(artifact.outputPath || '')) !== path.resolve(runDirectory)
            || path.basename(artifact.outputPath) !== expectedOosFileNames(ledger.foldId, ledger.candidateId)[OOS_ROLES.indexOf(role)]
            || !SHA256_RE.test(artifact.sha256 || '') || !Number.isSafeInteger(artifact.recordCount) || artifact.recordCount < 0) {
            throw new Error(`completed candidate has an invalid ${role} prediction artifact`);
        }
        predictionArtifacts.push({ role, fileName: path.basename(artifact.outputPath), sha256: artifact.sha256,
            recordCount: artifact.recordCount });
    }
    normalized.predictions.artifacts = predictionArtifacts;
    return { ledger: normalized, predictionArtifacts };
}

function candidateCheckpointPath(runDirectory, foldId, candidateId) {
    return path.join(runDirectory, candidateCheckpointFileName(foldId, candidateId));
}

async function verifyCandidateCheckpoint(runDirectory, checkpoint, { foldId, candidateId, inputHashes } = {}) {
    validatePrivateArtifactSchema(candidateCheckpointFileName(foldId, candidateId), checkpoint);
    if (!checkpoint || checkpoint.schemaVersion !== 'private-short-term-candidate-checkpoint-v2'
        || checkpoint.foldId !== foldId || checkpoint.candidateId !== candidateId
        || canonicalJson(checkpoint.inputHashes) !== canonicalJson(inputHashes)
        || !checkpoint.ledger || checkpoint.ledger.foldId !== foldId || checkpoint.ledger.candidateId !== candidateId
        || checkpoint.status !== checkpoint.ledger.status) throw new Error(`candidate checkpoint provenance mismatch: ${foldId}/${candidateId}`);
    const normalized = normalizeCandidateLedger(checkpoint.ledger.status === 'complete'
        ? { ...checkpoint.ledger, predictions: { ...checkpoint.ledger.predictions, artifacts:
            Object.fromEntries(checkpoint.ledger.predictions.artifacts.map((item) => [item.role, {
                outputPath: path.join(runDirectory, item.fileName), sha256: item.sha256, recordCount: item.recordCount
            }])) } }
        : checkpoint.ledger, runDirectory);
    if (canonicalJson(normalized.predictionArtifacts) !== canonicalJson(checkpoint.predictionArtifacts)) {
        throw new Error(`candidate checkpoint artifact list mismatch: ${foldId}/${candidateId}`);
    }
    if (normalized.ledger.status === 'complete') {
        const expectedNames = expectedOosFileNames(foldId, candidateId);
        if (normalized.predictionArtifacts.length !== expectedNames.length) throw new Error('completed candidate must have four OOS artifacts');
        for (let index = 0; index < expectedNames.length; index++) {
            const artifact = normalized.predictionArtifacts[index];
            if (artifact.fileName !== expectedNames[index]) throw new Error('candidate OOS artifact name does not match the frozen output layout');
            const absolute = path.join(runDirectory, artifact.fileName);
            if (await sha256File(absolute) !== artifact.sha256) throw new Error(`candidate OOS artifact hash mismatch: ${artifact.fileName}`);
        }
    } else if (normalized.predictionArtifacts.length) throw new Error('unavailable candidate has OOS artifacts');
    assertNoSerializedModelState(checkpoint);
    return normalized.ledger;
}

function candidateHasAnyFiles(runDirectory, foldId, candidateId) {
    const checkpoint = candidateCheckpointFileName(foldId, candidateId), reference = candidateCheckpointReferenceFileName(foldId, candidateId);
    return [checkpoint, `${checkpoint}.tmp`, reference, `${reference}.tmp`,
        ...expectedOosFileNames(foldId, candidateId), ...expectedOosFileNames(foldId, candidateId).map((name) => `${name}.tmp`)]
        .some((name) => fs.existsSync(path.join(runDirectory, name)));
}

async function readCandidateCheckpointForResume(runDirectory, foldId, candidateId, inputHashes) {
    const checkpointName = candidateCheckpointFileName(foldId, candidateId);
    const referenceName = candidateCheckpointReferenceFileName(foldId, candidateId);
    const checkpointPath = path.join(runDirectory, checkpointName), referencePath = path.join(runDirectory, referenceName);
    if (fs.existsSync(`${checkpointPath}.tmp`) || fs.existsSync(`${referencePath}.tmp`)) {
        throw new Error(`candidate ${foldId}/${candidateId} has an interrupted checkpoint write`);
    }
    if (!fs.existsSync(checkpointPath)) {
        if (fs.existsSync(referencePath) || candidateHasAnyFiles(runDirectory, foldId, candidateId)) {
            throw new Error(`candidate ${foldId}/${candidateId} has orphaned OOS outputs; use a new immutable run id`);
        }
        return null;
    }
    const checkpoint = JSON.parse(fs.readFileSync(checkpointPath, 'utf8'));
    const ledger = await verifyCandidateCheckpoint(runDirectory, checkpoint, { foldId, candidateId, inputHashes });
    const checkpointSha256 = await sha256File(checkpointPath);
    if (fs.existsSync(referencePath)) {
        const reference = JSON.parse(fs.readFileSync(referencePath, 'utf8'));
        validatePrivateArtifactSchema(referenceName, reference);
        if (reference.schemaVersion !== 'private-short-term-candidate-checkpoint-reference-v2'
            || reference.foldId !== foldId || reference.candidateId !== candidateId
            || canonicalJson(reference.inputHashes) !== canonicalJson(inputHashes)
            || reference.checkpointFileName !== checkpointName || reference.checkpointSha256 !== checkpointSha256) {
            throw new Error(`candidate checkpoint hash reference mismatch: ${foldId}/${candidateId}`);
        }
    } else {
        writeWriteOnceJson(runDirectory, referenceName, { schemaVersion: 'private-short-term-candidate-checkpoint-reference-v2',
            foldId, candidateId, inputHashes, checkpointFileName: checkpointName, checkpointSha256 });
    }
    return { ledger, checkpointSha256, referenceSha256: await sha256File(referencePath), fileName: checkpointName,
        referenceFileName: referenceName };
}

async function readAndVerifyFoldCheckpoint(runDirectory, foldId, inputHashes) {
    const checkpointPath = path.join(runDirectory, foldCheckpointFileName(foldId));
    if (!fs.existsSync(checkpointPath)) return null;
    const checkpoint = JSON.parse(fs.readFileSync(checkpointPath, 'utf8'));
    validatePrivateArtifactSchema(path.basename(checkpointPath), checkpoint);
    if (checkpoint.schemaVersion !== 'private-short-term-fold-checkpoint-v2' || checkpoint.foldId !== foldId
        || canonicalJson(checkpoint.inputHashes) !== canonicalJson(inputHashes)
        || !Array.isArray(checkpoint.candidates) || checkpoint.candidates.length !== CANDIDATE_IDS.length
        || canonicalJson(checkpoint.candidates.map((item) => item.candidateId)) !== canonicalJson(CANDIDATE_IDS)) {
        throw new Error(`fold checkpoint provenance or candidate roster mismatch: ${foldId}`);
    }
    const ledgers = [];
    for (const reference of checkpoint.candidates) {
        const expectedName = candidateCheckpointFileName(foldId, reference.candidateId);
        const expectedReferenceName = candidateCheckpointReferenceFileName(foldId, reference.candidateId);
        if (reference.fileName !== expectedName || reference.referenceFileName !== expectedReferenceName
            || !SHA256_RE.test(reference.sha256 || '') || !SHA256_RE.test(reference.referenceSha256 || '')) {
            throw new Error('fold checkpoint contains an invalid candidate checkpoint reference');
        }
        const candidatePath = path.join(runDirectory, reference.fileName);
        const referencePath = path.join(runDirectory, reference.referenceFileName);
        if (await sha256File(candidatePath) !== reference.sha256) throw new Error(`candidate checkpoint file hash mismatch: ${reference.fileName}`);
        if (await sha256File(referencePath) !== reference.referenceSha256) throw new Error(`candidate checkpoint hash reference file mismatch: ${reference.referenceFileName}`);
        const referenceRecord = JSON.parse(fs.readFileSync(referencePath, 'utf8'));
        validatePrivateArtifactSchema(reference.referenceFileName, referenceRecord);
        if (referenceRecord.checkpointFileName !== reference.fileName || referenceRecord.checkpointSha256 !== reference.sha256
            || referenceRecord.foldId !== foldId || referenceRecord.candidateId !== reference.candidateId
            || canonicalJson(referenceRecord.inputHashes) !== canonicalJson(inputHashes)) {
            throw new Error(`candidate checkpoint hash reference content mismatch: ${reference.referenceFileName}`);
        }
        const candidateCheckpoint = JSON.parse(fs.readFileSync(candidatePath, 'utf8'));
        ledgers.push(await verifyCandidateCheckpoint(runDirectory, candidateCheckpoint, {
            foldId, candidateId: reference.candidateId, inputHashes
        }));
    }
    const logisticPack = chooseInnerFeaturePack(ledgers, 'logistic');
    const gbmPack = chooseInnerFeaturePack(ledgers, 'small_gbm');
    if (canonicalJson(checkpoint.innerSelectedPacks) !== canonicalJson({ logistic: logisticPack, smallGbm: gbmPack })) {
        throw new Error(`fold checkpoint inner-pack decision changed: ${foldId}`);
    }
    assertNoSerializedModelState(checkpoint);
    return { checkpoint, ledgers, checkpointSha256: await sha256File(checkpointPath), resumed: true };
}

async function runFoldCandidates({ root, inputs, fold, splitAudit, memoryPlan, runDirectory, inputHashes,
    runCandidate = runCandidateFold, resume = false } = {}) {
    if (memoryPlan?.ready !== true || !fold || !inputHashes || typeof inputHashes !== 'object' || Array.isArray(inputHashes)
        || Object.values(inputHashes).some((value) => !SHA256_RE.test(value || ''))) {
        throw new Error('global memory preflight, frozen fold, and input provenance are required before candidate execution');
    }
    const foldCheckpointPath = path.join(runDirectory, foldCheckpointFileName(fold.id));
    const saved = await readAndVerifyFoldCheckpoint(runDirectory, fold.id, inputHashes);
    if (saved) return saved;
    if (fs.existsSync(`${foldCheckpointPath}.tmp`)) throw new Error(`fold ${fold.id} has an interrupted checkpoint write`);
    const foldIndex = inputs.folds.folds.findIndex((item) => item.id === fold.id);
    if (foldIndex < 0 || canonicalJson(inputs.folds.folds[foldIndex]) !== canonicalJson(fold)) throw new Error('fold differs from the frozen schedule');
    const foldAudit = splitAudit?.folds?.[foldIndex];
    if (splitAudit?.status !== 'pass' || foldAudit?.id !== fold.id) throw new Error('fold has no passing event-level purge/count audit');
    const records = new Map(), references = new Map();
    const execute = async (candidate, resolvedFeaturePack = null, forcedLedger = null) => {
        if (resume) {
            const restored = await readCandidateCheckpointForResume(runDirectory, fold.id, candidate.id, inputHashes);
            if (restored) {
                records.set(candidate.id, restored.ledger);
                references.set(candidate.id, { candidateId: candidate.id, fileName: restored.fileName,
                    sha256: restored.checkpointSha256, referenceFileName: restored.referenceFileName,
                    referenceSha256: restored.referenceSha256 });
                return restored.ledger;
            }
        } else if (candidateHasAnyFiles(runDirectory, fold.id, candidate.id)) {
            throw new Error(`candidate ${fold.id}/${candidate.id} already has output files; refusing to overwrite`);
        }
        let ledger = forcedLedger || await runCandidate({ root, inputs, foldId: fold.id, candidate, resolvedFeaturePack, memoryPlan,
            runDirectory, splitAudit, reserveBytes: MEMORY_RESERVE_BYTES });
        const normalized = normalizeCandidateLedger(ledger, runDirectory);
        const envelope = { schemaVersion: 'private-short-term-candidate-checkpoint-v2', foldId: fold.id,
            candidateId: candidate.id, status: normalized.ledger.status, inputHashes,
            predictionArtifacts: normalized.predictionArtifacts, ledger: normalized.ledger };
        const savedCheckpoint = writeWriteOnceJson(runDirectory, candidateCheckpointFileName(fold.id, candidate.id), envelope);
        await verifyCandidateCheckpoint(runDirectory, envelope, { foldId: fold.id, candidateId: candidate.id, inputHashes });
        const referenceName = candidateCheckpointReferenceFileName(fold.id, candidate.id);
        const savedReference = writeWriteOnceJson(runDirectory, referenceName, { schemaVersion: 'private-short-term-candidate-checkpoint-reference-v2',
            foldId: fold.id, candidateId: candidate.id, inputHashes,
            checkpointFileName: candidateCheckpointFileName(fold.id, candidate.id), checkpointSha256: savedCheckpoint.sha256 });
        records.set(candidate.id, normalized.ledger);
        references.set(candidate.id, { candidateId: candidate.id,
            fileName: candidateCheckpointFileName(fold.id, candidate.id), sha256: savedCheckpoint.sha256,
            referenceFileName: referenceName, referenceSha256: savedReference.sha256 });
        return normalized.ledger;
    };

    for (const candidateId of INNER_PACK_SOURCE_IDS) {
        const candidate = EXPECTED_CANDIDATES.find((item) => item.id === candidateId);
        await execute(candidate);
    }
    const sourceLedgers = INNER_PACK_SOURCE_IDS.map((id) => records.get(id));
    const innerSelectedPacks = { logistic: chooseInnerFeaturePack(sourceLedgers, 'logistic'),
        smallGbm: chooseInnerFeaturePack(sourceLedgers, 'small_gbm') };
    for (const candidateId of ['C09', 'C10']) {
        const candidate = EXPECTED_CANDIDATES.find((item) => item.id === candidateId);
        const selection = candidate.model === 'logistic' ? innerSelectedPacks.logistic : innerSelectedPacks.smallGbm;
        if (!selection.available) {
            await execute(candidate, null, { candidateId, foldId: fold.id, status: 'unavailable', reasonCode: selection.reasonCode });
        } else await execute(candidate, selection.featurePack);
    }
    const candidates = CANDIDATE_IDS.map((candidateId) => references.get(candidateId));
    if (candidates.some((item) => !item)) throw new Error(`fold ${fold.id} did not checkpoint the complete 12-candidate roster`);
    const checkpoint = { schemaVersion: 'private-short-term-fold-checkpoint-v2', foldId: fold.id,
        inputHashes, candidates, innerSelectedPacks };
    const savedCheckpoint = writeWriteOnceJson(runDirectory, foldCheckpointFileName(fold.id), checkpoint);
    return { checkpoint, ledgers: CANDIDATE_IDS.map((candidateId) => records.get(candidateId)),
        checkpointSha256: savedCheckpoint.sha256, resumed: false, checkpointPath: foldCheckpointPath };
}

async function finalizeV2Run({ runDirectory, completedDirectory, folds, inputHashes, preflightAuditReference } = {}) {
    if (!Array.isArray(folds) || !folds.length || !inputHashes) throw new TypeError('completed run requires frozen folds and input hashes');
    const completionPath = path.join(runDirectory, 'run-complete.json');
    if (fs.existsSync(completionPath)) {
        const completion = JSON.parse(fs.readFileSync(completionPath, 'utf8'));
        validatePrivateArtifactSchema('run-complete.json', completion);
        if (completion.schemaVersion !== 'private-short-term-run-complete-v2'
            || canonicalJson(completion.inputHashes) !== canonicalJson(inputHashes)
            || !preflightAuditReference
            || canonicalJson(completion.preflightAudit) !== canonicalJson(preflightAuditReference)
            || canonicalJson(completion.foldIds) !== canonicalJson(folds.map((fold) => fold.id))
            || !Array.isArray(completion.foldCheckpoints) || completion.foldCheckpoints.length !== folds.length
            || canonicalJson(completion.foldCheckpoints.map((item) => item.foldId)) !== canonicalJson(folds.map((fold) => fold.id))) {
            throw new Error('run-complete checkpoint provenance mismatch');
        }
        await verifyPreflightAuditReference(runDirectory, completion.preflightAudit, { inputHashes });
        for (const reference of completion.foldCheckpoints) {
            if (reference.fileName !== foldCheckpointFileName(reference.foldId) || !SHA256_RE.test(reference.sha256 || '')) {
                throw new Error('run-complete checkpoint contains an invalid fold reference');
            }
            const checkpointPath = path.join(runDirectory, reference.fileName);
            if (await sha256File(checkpointPath) !== reference.sha256) throw new Error(`fold checkpoint hash mismatch: ${reference.fileName}`);
            if (!await readAndVerifyFoldCheckpoint(runDirectory, reference.foldId, inputHashes)) {
                throw new Error(`run-complete checkpoint references a missing fold: ${reference.foldId}`);
            }
        }
    } else {
        if (!preflightAuditReference) throw new Error('cannot finalize without a durable full preflight audit reference');
        await verifyPreflightAuditReference(runDirectory, preflightAuditReference, { inputHashes });
        const foldCheckpoints = [];
        for (const fold of folds) {
            const checkpointPath = path.join(runDirectory, foldCheckpointFileName(fold.id));
            if (!fs.existsSync(checkpointPath)) throw new Error(`cannot finalize without completed fold checkpoint: ${fold.id}`);
            await readAndVerifyFoldCheckpoint(runDirectory, fold.id, inputHashes);
            foldCheckpoints.push({ foldId: fold.id, fileName: path.basename(checkpointPath), sha256: await sha256File(checkpointPath) });
        }
        writeWriteOnceJson(runDirectory, 'run-complete.json', { schemaVersion: 'private-short-term-run-complete-v2',
            inputHashes, foldIds: folds.map((fold) => fold.id), foldCheckpoints, preflightAudit: preflightAuditReference,
            modelPersistence: 'in_memory_only_no_serialization', rights: { externalSharing: false,
                modelWeightsRetained: false, appForecastApproved: false } });
    }
    if (fs.existsSync(completedDirectory)) throw new Error('completed immutable run path already exists');
    fs.renameSync(runDirectory, completedDirectory);
    return { outputDirectory: completedDirectory, status: 'complete' };
}

async function verifyPreflightAuditReference(runDirectory, reference, { runId = path.basename(runDirectory).replace(/\.building$/, ''), inputHashes } = {}) {
    if (reference?.fileName !== 'preflight-audit.json' || !SHA256_RE.test(reference.sha256 || '')) {
        throw new Error('run has an invalid durable preflight audit reference');
    }
    const auditPath = path.join(runDirectory, reference.fileName);
    if (await sha256File(auditPath) !== reference.sha256) throw new Error('preflight audit file hash mismatch');
    const audit = JSON.parse(fs.readFileSync(auditPath, 'utf8'));
    validatePreflightAudit(audit, { runId, inputHashes });
    return true;
}

async function runFrozenTraining({ root, runId, inputs, joinAudit, memoryPlan, resume = false,
    runCandidate = runCandidateFold } = {}) {
    if (!inputs || path.resolve(root) !== path.resolve(inputs.root || '') || !inputs.features || !inputs.events) {
        throw new Error('training inputs must come from frozen preflight for this project root');
    }
    validateFrozenProtocol(inputs.protocol);
    validateTrainingRights(inputs.protocol, inputs.events, inputs.features);
    const frozenFeatures = getFrozenFeatureNames(inputs.schema);
    if (canonicalJson(inputs.featureNames) !== canonicalJson(frozenFeatures)
        || !joinAudit?.exactOneToOne || !joinAudit.fullDataset || joinAudit.splitAudit?.status !== 'pass'
        || joinAudit.eventRows !== inputs.events.counts?.eventRows
        || joinAudit.joinedEventIds !== inputs.events.counts?.eventRows
        || joinAudit.eventIdSequenceSha256 !== inputs.features.eventJoinAudit?.eventIdSequenceSha256
        || joinAudit.featureIdSequenceSha256 !== inputs.features.eventJoinAudit?.eventIdSequenceSha256
        || inputs.features.eventJoinAudit?.exactOneToOne !== true
        || inputs.features.eventJoinAudit?.fullDataset !== true) {
        throw new Error('full audited events-v1/features-v1 join and exact split audit are required before training');
    }
    if (memoryPlan?.ready !== true) throw new Error('all exact candidate/fold estimates plus the 2 GiB reserve must pass before creating a run');
    if (typeof global.gc !== 'function') throw new Error('bounded fitting requires explicit Node garbage collection; invoke `node --expose-gc` after a passing preflight');
    const preflightAudit = buildPreflightAudit({ runId, inputHashes: inputs.inputHashes, joinAudit, memoryPlan });
    const run = await createV2Run({ root, runId, inputHashes: inputs.inputHashes, preflightAudit, resume });
    for (const fold of inputs.folds.folds) {
        await runFoldCandidates({ root, inputs, fold, splitAudit: joinAudit.splitAudit, memoryPlan,
            runDirectory: run.directory, inputHashes: inputs.inputHashes, runCandidate, resume: run.resumed });
    }
    return finalizeV2Run({ runDirectory: run.directory, completedDirectory: run.completedDirectory,
        folds: inputs.folds.folds, inputHashes: inputs.inputHashes, preflightAuditReference: run.preflightAuditReference });
}

function shardFeaturePath(root, featureDirectory, shardPath) {
    if (typeof shardPath !== 'string' || !/^symbol=[A-Z][A-Z0-9.-]{0,14}\/session=\d{4}-\d{2}-\d{2}\.jsonl\.gz$/.test(shardPath)) {
        throw new Error(`feature shard path is outside the frozen layout: ${shardPath}`);
    }
    return resolveInsideRoot(root, `${featureDirectory}/${shardPath}`);
}

function mergeSplitAuditTotals(totals, shardAudit) {
    if (!totals) return JSON.parse(JSON.stringify(shardAudit));
    for (let foldIndex = 0; foldIndex < shardAudit.folds.length; foldIndex++) {
        const totalFold = totals.folds[foldIndex], sourceFold = shardAudit.folds[foldIndex];
        totalFold.roleAssignmentCount += sourceFold.roleAssignmentCount;
        for (let roleIndex = 0; roleIndex < sourceFold.roles.length; roleIndex++) {
            const total = totalFold.roles[roleIndex], source = sourceFold.roles[roleIndex];
            for (const key of ['sourceSignals', 'eligibleRows', 'positiveTargets', 'negativeTargets', 'executedRows', 'noFillRows', 'excludedRows']) {
                total[key] += source[key];
            }
            for (const [reason, count] of Object.entries(source.exclusions)) total.exclusions[reason] = (total.exclusions[reason] || 0) + count;
            for (const horizon of ['15', '30']) for (const key of ['eligibleRows', 'positiveTargets', 'negativeTargets']) {
                total.byHorizon[horizon][key] += source.byHorizon[horizon][key];
            }
        }
    }
    return totals;
}

async function auditFullFeatureSidecar({ root, eventsManifest, featuresManifest, featureNames, folds, protocol }) {
    validateTrainingRights({ status: 'frozen_pretraining_overlay_before_candidate_training', dataRights: {
        basis: 'User-reported Alpaca Support permission for local model training', modelWeightsRetained: false, appForecastApproved: false
    } }, eventsManifest, featuresManifest);
    const shardPairs = canonicalEventFeatureShardPairs(eventsManifest, featuresManifest);
    const featureDirectory = path.posix.dirname(PATHS.features);
    let eventRows = 0, featureGroups = 0, joinedEventIds = 0, splitAudit = null;
    const rollingWindowPlans = folds && protocol ? createRollingWindowCountPlans(folds, protocol) : [];
    const eventIdHash = crypto.createHash('sha256'), featureIdHash = crypto.createHash('sha256');
    for (const { eventShard, featureShard } of shardPairs) {
        const eventPath = resolveInsideRoot(root, `${path.posix.dirname(PATHS.events)}/${eventShard.path}`);
        const featurePath = shardFeaturePath(root, featureDirectory, featureShard.path);
        const events = await readShardRows(eventPath, { expectedSha256: eventShard.sha256 });
        const groups = await readShardRows(featurePath, { gzip: true, expectedSha256: featureShard.sha256 });
        const joined = validateExactEventFeatureJoin(events, groups, { featureNames });
        if (joined.eventRows !== eventShard.rows || joined.eventRows !== featureShard.eventRows
            || joined.featureGroups !== featureShard.rows) throw new Error(`shard row-count mismatch: ${eventShard.path}`);
        for (const event of events) eventIdHash.update(`${event.eventId}\n`, 'utf8');
        for (const group of groups) {
            for (const eventId of group.eventIds) featureIdHash.update(`${eventId}\n`, 'utf8');
        }
        if (rollingWindowPlans.length) accumulateRollingWindowCounts(events, groups, rollingWindowPlans);
        if (folds) splitAudit = mergeSplitAuditTotals(splitAudit, auditEventLevelSplits(events, groups, folds));
        eventRows += joined.eventRows;
        featureGroups += joined.featureGroups;
        joinedEventIds += joined.joinedEventIds;
    }
    const rollingWindowCounts = Object.fromEntries(rollingWindowPlans.map((foldPlan) => [foldPlan.foldId,
        Object.fromEntries(Object.entries(foldPlan.byCandidate).map(([candidateId, plan]) => [candidateId, plan.counts]))]));
    const eventIdSequenceSha256 = eventIdHash.digest('hex');
    const featureIdSequenceSha256 = featureIdHash.digest('hex');
    const expectedSequenceSha256 = featuresManifest.eventJoinAudit?.eventIdSequenceSha256;
    if (eventRows !== eventsManifest.counts?.eventRows || joinedEventIds !== eventRows
        || eventRows !== featuresManifest.eventJoinAudit?.eventRows
        || joinedEventIds !== featuresManifest.eventJoinAudit?.joinedEventIds
        || featuresManifest.eventJoinAudit?.exactEventIdOrder !== true
        || !SHA256_RE.test(expectedSequenceSha256 || '')
        || eventIdSequenceSha256 !== featureIdSequenceSha256 || eventIdSequenceSha256 !== expectedSequenceSha256) {
        throw new Error('full sidecar row totals or canonical event/feature sequence digest do not match frozen manifests');
    }
    return { exactOneToOne: true, fullDataset: true, eventRows, featureGroups, joinedEventIds,
        eventIdSequenceSha256, featureIdSequenceSha256, splitAudit, rollingWindowCounts };
}

function canonicalEventFeatureShardPairs(eventsManifest, featuresManifest) {
    if (!Array.isArray(eventsManifest?.eventShards) || !Array.isArray(featuresManifest?.eventShards)
        || eventsManifest.eventShards.length !== featuresManifest.eventShards.length) {
        throw new Error('event and feature shard inventories do not align');
    }
    const eventByPath = new Map();
    for (const eventShard of eventsManifest.eventShards) {
        if (typeof eventShard?.path !== 'string' || eventByPath.has(eventShard.path)) {
            throw new Error('event shard inventory has a missing or duplicate path');
        }
        eventByPath.set(eventShard.path, eventShard);
    }
    const paired = new Map();
    for (const featureShard of featuresManifest.eventShards) {
        const eventPath = featureShard?.eventShardPath, eventShard = eventByPath.get(eventPath);
        if (!eventShard || paired.has(eventPath) || featureShard.eventShardSha256 !== eventShard.sha256
            || featureShard.eventRows !== eventShard.rows) {
            throw new Error(`feature shard provenance mismatch: ${String(eventPath)}`);
        }
        paired.set(eventPath, { eventShard, featureShard });
    }
    if (paired.size !== eventByPath.size) throw new Error('feature shard inventory is missing a source event shard');
    return [...paired.values()].sort((left, right) => left.eventShard.path < right.eventShard.path ? -1
        : left.eventShard.path > right.eventShard.path ? 1 : 0);
}

function createRollingWindowCountPlans(folds, protocol) {
    if (!Array.isArray(folds) || !folds.length) throw new TypeError('frozen folds are required for rolling history counts');
    const candidates = EXPECTED_CANDIDATES.filter((candidate) => ['rolling_2y', 'rolling_5y'].includes(candidate.history));
    return folds.map((fold) => {
        const roleBlocks = Object.fromEntries([...(fold.innerSplits || []), fold.outerValidation]
            .filter(Boolean).map((block) => [block.role, block]));
        const byCandidate = Object.create(null);
        for (const candidate of candidates) {
            const history = getRollingHistoryWindows(candidate, fold, protocol);
            if (!history.available) continue;
            if (!roleBlocks.fit || !roleBlocks.tune) throw new Error(`fold ${fold.id} lacks rolling-fit role blocks`);
            byCandidate[candidate.id] = { horizonMinutes: candidate.horizonMinutes,
                selectionFitWindow: history.selection, refitWindow: history.refit,
                fitBlock: roleBlocks.fit, tuneBlock: roleBlocks.tune,
                counts: { selectionFit: { rows: 0, positives: 0, negatives: 0 },
                    refitFit: { rows: 0, positives: 0, negatives: 0 },
                    refitTune: { rows: 0, positives: 0, negatives: 0 } } };
        }
        return { foldId: fold.id, byCandidate };
    });
}

function incrementRoleRowCount(counts, assessment, eventId) {
    if (!assessment) return;
    if (assessment.target !== 0 && assessment.target !== 1) throw new Error(`rolling count target is invalid: ${eventId}`);
    counts.rows++;
    counts.positives += assessment.target;
    counts.negatives += 1 - assessment.target;
}

function accumulateRollingWindowCounts(events, groups, plans) {
    if (!Array.isArray(events) || !Array.isArray(groups) || !Array.isArray(plans)) {
        throw new TypeError('event rows, feature groups, and rolling count plans are required');
    }
    const eventAuditById = new Map();
    for (const group of groups) for (const audit of group.eventAudit) {
        if (eventAuditById.has(audit.eventId)) throw new Error(`duplicate event audit record in rolling window pass: ${audit.eventId}`);
        eventAuditById.set(audit.eventId, audit);
    }
    if (eventAuditById.size !== events.length) throw new Error('rolling window continuity audit does not cover the source shard');
    for (const event of events) {
        if (event.horizonMinutes !== 15) continue;
        const eventAudit = eventAuditById.get(event.eventId);
        if (!eventAudit || eventAudit.labelEndAt !== event.labelEndAt) throw new Error(`rolling window event provenance mismatch: ${event.eventId}`);
        for (const foldPlan of plans) {
            for (const plan of Object.values(foldPlan.byCandidate)) {
                if (plan.horizonMinutes !== event.horizonMinutes) continue;
                const selection = eventQualifiesForRole(event, eventAudit, plan.fitBlock, { horizonMinutes: plan.horizonMinutes,
                    windowStartAt: plan.selectionFitWindow.startAt, windowEndAtExclusive: plan.selectionFitWindow.endAtExclusive });
                incrementRoleRowCount(plan.counts.selectionFit, selection, event.eventId);
                const refitFit = eventQualifiesForRole(event, eventAudit, plan.fitBlock, { horizonMinutes: plan.horizonMinutes,
                    windowStartAt: plan.refitWindow.startAt, windowEndAtExclusive: plan.refitWindow.endAtExclusive });
                incrementRoleRowCount(plan.counts.refitFit, refitFit, event.eventId);
                const refitTune = eventQualifiesForRole(event, eventAudit, plan.tuneBlock, { horizonMinutes: plan.horizonMinutes,
                    windowStartAt: plan.refitWindow.startAt, windowEndAtExclusive: plan.refitWindow.endAtExclusive });
                incrementRoleRowCount(plan.counts.refitTune, refitTune, event.eventId);
            }
        }
    }
    return plans;
}

function getFrozenFeatureNames(schema) {
    const f3 = schema?.packs?.F3?.featureNames;
    if (!Array.isArray(f3) || f3.length !== EXPECTED_PACK_WIDTHS.F3
        || Object.entries(EXPECTED_PACK_WIDTHS).some(([name, width]) => schema?.packs?.[name]?.featureNames?.length !== width)) {
        throw new Error('frozen F0-F3 feature schema widths do not match protocol v2');
    }
    for (const [pack, width] of Object.entries(EXPECTED_PACK_WIDTHS)) {
        if (schema.packs[pack].count !== width) throw new Error(`frozen ${pack} feature count differs from its schema`);
        if (pack !== 'F3' && f3.slice(0, width).some((name, index) => schema.packs[pack].featureNames[index] !== name)) {
            throw new Error(`${pack} is not the ordered prefix of F3`);
        }
    }
    return f3.slice();
}

function validateFrozenProtocol(protocol) {
    if (protocol?.protocolVersion !== 'us-setup-net-outcome-pilot-v2' || protocol?.frozen !== true
        || protocol?.candidateCount !== 12 || protocol?.candidateLimit !== 12
        || canonicalJson(protocol.candidateIds) !== canonicalJson(CANDIDATE_IDS)
        || canonicalJson(protocol.candidates) !== canonicalJson(EXPECTED_CANDIDATES)
        || canonicalJson(protocol.training?.candidates) !== canonicalJson(EXPECTED_CANDIDATES)) {
        throw new Error('protocol v2 is not frozen with the exact 12-candidate roster');
    }
    const training = protocol.training;
    if (training?.labelEligibility?.primaryTarget !== "targetNetPositiveByCost['5']"
        || training?.labelEligibility?.executedTargetConsistency !== 'targetNetPositiveByCost[5] must equal (netRByCost[5] > 0)'
        || protocol.execution?.primaryAssumedRoundTripCostBps !== 5
        || training?.modelPersistence !== 'in_memory_only_no_serialization'
        || training?.preprocessing?.imputation?.fitRowsOnly !== true
        || training?.preprocessing?.availabilityMasks?.appendOneBinaryMaskPerRawFeature !== true
        || training?.preprocessing?.standardization?.fitRowsOnly !== true) {
        throw new Error('protocol v2 label, cost, preprocessing, or model-retention contract changed');
    }
    return true;
}

async function loadPreflightInputs(root) {
    const absoluteRoot = path.resolve(root);
    const read = (relative) => JSON.parse(fs.readFileSync(resolveInsideRoot(absoluteRoot, relative), 'utf8'));
    const protocol = read(PATHS.protocol), events = read(PATHS.events), folds = read(PATHS.folds), schema = read(PATHS.schema);
    const inputHashes = {
        protocol: await sha256File(resolveInsideRoot(absoluteRoot, PATHS.protocol)),
        events: await sha256File(resolveInsideRoot(absoluteRoot, PATHS.events)),
        folds: await sha256File(resolveInsideRoot(absoluteRoot, PATHS.folds)),
        schema: await sha256File(resolveInsideRoot(absoluteRoot, PATHS.schema)),
        script: await sha256File(__filename),
        learners: await sha256File(resolveInsideRoot(absoluteRoot, 'scripts/ta-data/model-improvement/learners.js')),
        splits: await sha256File(resolveInsideRoot(absoluteRoot, 'scripts/ta-data/model-improvement/splits.js'))
    };
    validateFrozenProtocol(protocol);
    if (events?.status !== 'private_local_research_labels_not_release_approved'
        || !Array.isArray(folds?.folds) || folds.folds.length !== 6
        || folds.developmentCutoffExclusive !== protocol.dataCutoffExclusive
        || folds.sourceHashes?.protocolSha256 !== protocol.parentProtocolSha256) {
        throw new Error('events or frozen fold schedule is not ready');
    }
    getFrozenFeatureNames(schema);
    const featureFile = resolveInsideRoot(absoluteRoot, PATHS.features);
    if (!fs.existsSync(featureFile)) {
        return { root: absoluteRoot, protocol, events, folds, schema, featureNames: schema.packs.F3.featureNames,
            inputHashes, blocked: 'canonical features-v1 manifest is missing; pilot sidecars are not trainable' };
    }
    const features = read(PATHS.features);
    inputHashes.features = await sha256File(featureFile);
    validateTrainingRights(protocol, events, features);
    if (features.featureContract?.featureNames?.length !== 128
        || features.featureContract.featureNames.some((name, index) => name !== schema.packs.F3.featureNames[index])) {
        throw new Error('feature sidecar schema differs from the frozen F3 schema');
    }
    if (features.inputs?.eventManifestPath !== PATHS.events || features.inputs?.eventManifestSha256 !== inputHashes.events) {
        throw new Error('feature sidecar points to a different event manifest');
    }
    if (features.inputs?.featureSchemaPath !== PATHS.schema || features.inputs?.featureSchemaFileSha256 !== inputHashes.schema) {
        throw new Error('feature sidecar points to a different frozen feature schema');
    }
    const parentProtocolPath = 'data/ta/model-improvement/protocol-v1.json';
    if (!SHA256_RE.test(protocol.parentProtocolSha256 || '')
        || await sha256File(resolveInsideRoot(absoluteRoot, parentProtocolPath)) !== protocol.parentProtocolSha256
        || events.source?.protocolSha256 !== protocol.parentProtocolSha256
        || features.inputs?.protocolSha256 !== protocol.parentProtocolSha256) {
        throw new Error('protocol v2 parent provenance differs from events or feature sidecar');
    }
    const linkedHashes = await verifyManifestLinkedHashes(absoluteRoot, features.inputs,
        { ignoredPaths: [PATHS.events, PATHS.schema, PATHS.protocol] });
    inputHashes.linked = sha256Buffer(canonicalJson(linkedHashes));
    return { root: absoluteRoot, protocol, events, features, folds, schema, featureNames: schema.packs.F3.featureNames,
        inputHashes, blocked: null };
}

async function main(argv = process.argv.slice(2)) {
    const args = new Set(argv);
    const preflightOnly = args.has('--preflight-only'), train = args.has('--train'), resume = args.has('--resume');
    const runIdIndex = argv.indexOf('--run-id');
    const runId = runIdIndex >= 0 ? argv[runIdIndex + 1] : null;
    if (preflightOnly === train || resume && !train || train && !runId || runIdIndex >= 0 && !runId) {
        throw new Error('choose exactly one of --preflight-only or --train; --train requires --run-id <immutable-id>, and --resume is valid only with --train');
    }
    if (runIdIndex >= 0 && argv[runIdIndex + 2] && !argv[runIdIndex + 2].startsWith('--')) {
        throw new Error('--run-id accepts exactly one value');
    }
    if (runId !== null) validateRunId(runId);
    if (train && typeof global.gc !== 'function') throw new Error('private training requires `node --expose-gc` for the frozen memory gate');
    const rootIndex = argv.indexOf('--root');
    const root = rootIndex >= 0 ? path.resolve(argv[rootIndex + 1] || '') : path.resolve(__dirname, '../../..');
    const inputs = await loadPreflightInputs(root);
    if (inputs.blocked) throw new Error(inputs.blocked);
    const joinAudit = await auditFullFeatureSidecar({ root, eventsManifest: inputs.events,
        featuresManifest: inputs.features, featureNames: inputs.featureNames, folds: inputs.folds.folds,
        protocol: inputs.protocol });
    if (!joinAudit.exactOneToOne || joinAudit.eventRows !== inputs.events.counts.eventRows) {
        throw new Error('full event-feature join audit did not pass; training is blocked');
    }
    if (!joinAudit.splitAudit || joinAudit.splitAudit.status !== 'pass') throw new Error('event-level purge/count audit did not pass; training is blocked');
    // The streamed full join can leave short-lived shard/parser objects awaiting collection.
    // Reclaim them before sampling OS headroom for the candidate memory gate.
    if (train && typeof global.gc === 'function') global.gc();
    const memoryPreflight = await preflightCandidateMemory({ root, inputs, splitAudit: joinAudit.splitAudit,
        rollingWindowCounts: joinAudit.rollingWindowCounts, availableBytes: os.freemem() });
    if (!memoryPreflight.ready) {
        process.stdout.write(JSON.stringify({ status: train ? 'training_blocked_memory' : 'preflight_blocked_memory', joinAudit, memoryPreflight,
            candidates: CANDIDATE_IDS, runOutput: PATHS.runs }, null, 2) + '\n');
        return;
    }
    if (preflightOnly) {
        process.stdout.write(JSON.stringify({ status: 'preflight_pass', joinAudit, memoryPreflight,
            candidates: CANDIDATE_IDS, runOutput: PATHS.runs }, null, 2) + '\n');
        return;
    }
    const result = await runFrozenTraining({ root, runId, inputs, joinAudit, memoryPlan: memoryPreflight, resume });
    process.stdout.write(JSON.stringify({ status: result.status, runId, outputDirectory: result.outputDirectory,
        candidates: CANDIDATE_IDS, inputHashes: inputs.inputHashes }, null, 2) + '\n');
}

if (require.main === module) {
    main().catch((error) => {
        process.stderr.write(`${error.stack || error.message || String(error)}\n`);
        process.exitCode = 1;
    });
}

module.exports = {
    assertMemoryHeadroom, assessEventForBlockWithAudit, auditEventLevelSplits, auditFullFeatureSidecar,
    buildOosPredictionRecord, candidateCheckpointFileName, canonicalEventFeatureShardPairs, chooseInnerFeaturePack,
    createRollingWindowCountPlans, accumulateRollingWindowCounts, collectRoleData, countRoleRows,
    createPrivateOosJsonlGzip, createV2Run, dateRangeForTimestamps, estimateCandidatePeakBytes, finalizeV2Run, fitTypedArrayPreprocessor,
    foldCheckpointFileName, getFrozenFeatureNames, getRollingHistoryWindows, loadPreflightInputs, logisticModelAtSteps,
    collectCandidateRefitMatrix, main, prepareTargetLabel, preflightCandidateMemory, readJsonLines, runCandidateFold, runFoldCandidates,
    runFrozenTraining, shardOverlapsDateRange, signalGroupKey, validateExactEventFeatureJoin, validateFeatureGroup, validateFrozenProtocol,
    validateResumeCheckpoint, validateRunId, validateTrainingRights, verifyCandidateCheckpoint,
    validateOosPredictionRecord, validatePrivateArtifactSchema, writeWriteOnceJson
};
