'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const readline = require('node:readline');
const { Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const zlib = require('node:zlib');

const {
    DEFAULT_THRESHOLD_GRID, applySigmoidCalibrator, calibratorArtifactDiagnostics,
    evaluatePolicySplit, fitSigmoidCalibrator
} = require('../../../services/ta/setupDecisionPolicy');

const PROTOCOL_PATH = 'data/ta/model-improvement/protocol-v2.json';
const FOLDS_PATH = 'data/ta/model-improvement/folds-v1.json';
const RUNS_PATH = 'data/ta/model-improvement/runs';
const SHA256_RE = /^[a-f0-9]{64}$/i;
const COST_KEYS = Object.freeze(['0', '5', '10']);
const OOS_ROLES = Object.freeze(['tune', 'calibration', 'policy', 'outer-validation']);
const OUTPUT_VERSION = 'private-short-term-calibration-policy-v1';
const DECISION_VERSION = 'short-term-outer-decision-v1';
const POLICY_DECISION_VERSION = 'short-term-policy-decision-v1';

function canonicalJson(value) {
    if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
    if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
    return JSON.stringify(value);
}

function hashBuffer(value) { return crypto.createHash('sha256').update(value).digest('hex'); }

async function sha256File(filePath) {
    const hash = crypto.createHash('sha256');
    for await (const chunk of fs.createReadStream(filePath)) hash.update(chunk);
    return hash.digest('hex');
}

function readJson(filePath) { return JSON.parse(fs.readFileSync(filePath, 'utf8')); }

function safeRunDirectory(root, runDirectory) {
    const rootAbsolute = path.resolve(root);
    const target = path.resolve(runDirectory);
    const expectedRuns = path.resolve(rootAbsolute, RUNS_PATH);
    const relativeRuns = path.relative(expectedRuns, target);
    if (!relativeRuns || relativeRuns === '..' || relativeRuns.startsWith(`..${path.sep}`) || path.isAbsolute(relativeRuns)
        || path.basename(target).endsWith('.building')) throw new Error('calibration requires a completed immutable run directory under the frozen runs path');
    const realRuns = fs.realpathSync(expectedRuns);
    const realTarget = fs.realpathSync(target);
    const normalized = (value) => process.platform === 'win32' ? path.resolve(value).toLowerCase() : path.resolve(value);
    if (normalized(path.dirname(realTarget)) !== normalized(realRuns) || normalized(realTarget) !== normalized(target)) {
        throw new Error('completed run directory must not be a symlink or junction');
    }
    return target;
}

function assertHash(value, label) {
    if (typeof value !== 'string' || !SHA256_RE.test(value)) throw new Error(`${label} must be a SHA-256 hash`);
    return value;
}

function assertOosIdentity(row, { foldId, candidateId, role, horizonMinutes } = {}, { ignoreOutcomeFields = false } = {}) {
    if (!row || typeof row !== 'object' || Array.isArray(row) || row.foldId !== foldId
        || row.candidateId !== candidateId || row.role !== role || row.horizonMinutes !== horizonMinutes
        || typeof row.eventId !== 'string' || !row.eventId || !/^[A-Z][A-Z0-9.-]{0,14}$/.test(row.symbol || '')
        || !/^\d{4}-\d{2}-\d{2}$/.test(row.sessionDate || '') || !Number.isFinite(Date.parse(row.signalAt || ''))
        || typeof row.setupId !== 'string' || !row.setupId || !['long', 'short'].includes(row.side)
        || !Number.isFinite(row.probability)
        || row.probability < 0 || row.probability > 1) throw new Error(`invalid OOS identity or probability in ${role}`);
    if (!ignoreOutcomeFields && !['executed', 'no_fill'].includes(row.status)) throw new Error(`invalid OOS outcome status in ${role}`);
    return true;
}

function validateOosOutcomes(row) {
    if (row.target !== 0 && row.target !== 1) throw new Error('OOS target must be binary');
    if (!row.netRByCost || !row.targetNetPositiveByCost) throw new Error('OOS row lacks the frozen 0/5/10 bps outcomes');
    for (const bps of COST_KEYS) {
        const netR = row.netRByCost[bps], target = row.targetNetPositiveByCost[bps];
        if (!Number.isFinite(netR) || target !== Number(netR > 0)) throw new Error(`OOS cost-${bps} target is inconsistent with netR`);
        if (row.status === 'no_fill' && (netR !== 0 || target !== 0)) throw new Error('OOS no-fill must have zero net-R and target at all costs');
    }
    if (row.netR !== row.netRByCost['5'] || row.target !== row.targetNetPositiveByCost['5']) {
        throw new Error('OOS top-level label aliases differ from the frozen 5 bps outcome');
    }
    if (row.status === 'executed') {
        const signal = Date.parse(row.signalAt), exit = Date.parse(row.exitAt || ''), labelEnd = Date.parse(row.labelEndAt || '');
        if (!Number.isFinite(exit) || !Number.isFinite(labelEnd) || exit < signal || labelEnd < exit) {
            throw new Error('executed OOS outcomes require valid exitAt and labelEndAt timestamps');
        }
    } else if (row.exitAt != null && row.exitAt !== '') throw new Error('no-fill outcomes cannot occupy a position');
}

async function forEachVerifiedGzipJsonl({ filePath, expectedSha256, expectedCount, onRecord } = {}) {
    assertHash(expectedSha256, 'OOS artifact SHA-256');
    if (!Number.isSafeInteger(expectedCount) || expectedCount < 0 || typeof onRecord !== 'function') {
        throw new TypeError('verified OOS reader requires the declared record count and a record handler');
    }
    const hash = crypto.createHash('sha256');
    const hasher = new Transform({ transform(chunk, encoding, callback) { hash.update(chunk); callback(null, chunk); } });
    const source = fs.createReadStream(filePath);
    const gunzip = zlib.createGunzip();
    const pump = pipeline(source, hasher, gunzip);
    const lines = readline.createInterface({ input: gunzip, crlfDelay: Infinity });
    let count = 0;
    try {
        for await (const line of lines) {
            if (!line) throw new Error(`blank row in immutable OOS artifact: ${path.basename(filePath)}`);
            let record;
            try { record = JSON.parse(line); }
            catch { throw new Error(`invalid JSONL row in immutable OOS artifact: ${path.basename(filePath)}`); }
            await onRecord(record, count);
            count++;
        }
        await pump;
    } catch (error) {
        source.destroy(error);
        gunzip.destroy(error);
        lines.close();
        await pump.catch(() => {});
        throw error;
    }
    const observedSha256 = hash.digest('hex');
    if (observedSha256 !== expectedSha256) throw new Error(`OOS artifact SHA-256 mismatch: ${path.basename(filePath)}`);
    if (count !== expectedCount) throw new Error(`OOS artifact row count mismatch: ${path.basename(filePath)} (${count}/${expectedCount})`);
    return { sha256: observedSha256, recordCount: count };
}

function artifactForRole(candidateCheckpoint, role, foldId, candidateId) {
    const artifacts = candidateCheckpoint.predictionArtifacts;
    const expectedName = `oos-${candidateId}-${foldId.replace(/[^A-Za-z0-9._-]/g, '-')}-${role}.jsonl.gz`;
    const artifact = artifacts.find((item) => item.role === role);
    if (!artifact || artifact.fileName !== expectedName || !SHA256_RE.test(artifact.sha256 || '')
        || !Number.isSafeInteger(artifact.recordCount) || artifact.recordCount < 0
        || candidateCheckpoint.ledger?.predictions?.expectedRows?.[role] !== artifact.recordCount
        || candidateCheckpoint.ledger?.predictions?.observedRows?.[role] !== artifact.recordCount) {
        throw new Error(`candidate ${candidateId}/${foldId} has invalid ${role} OOS artifact metadata`);
    }
    return artifact;
}

async function readOosRows(runDirectory, artifact, identity, { useOutcomes = true, retainRows = true } = {}) {
    const filePath = path.join(runDirectory, artifact.fileName);
    const rows = [];
    const ids = new Set();
    const audit = await forEachVerifiedGzipJsonl({ filePath, expectedSha256: artifact.sha256,
        expectedCount: artifact.recordCount, onRecord(row) {
            assertOosIdentity(row, identity);
            if (ids.has(row.eventId)) throw new Error(`duplicate OOS eventId in ${identity.role}: ${row.eventId}`);
            ids.add(row.eventId);
            if (useOutcomes) validateOosOutcomes(row);
            if (retainRows) {
                if (useOutcomes) rows.push(row);
                else rows.push({ foldId: row.foldId, candidateId: row.candidateId, role: row.role,
                    horizonMinutes: row.horizonMinutes, eventId: row.eventId, symbol: row.symbol,
                    sessionDate: row.sessionDate, signalAt: row.signalAt, setupId: row.setupId,
                    side: row.side, status: row.status, probability: row.probability });
            }
        } });
    return { rows, artifact: { role: identity.role, fileName: artifact.fileName,
        sha256: audit.sha256, recordCount: audit.recordCount } };
}

function brierFromRows(rows) {
    if (!rows.length) return null;
    return rows.reduce((sum, row) => sum + (row.probability - row.target) ** 2, 0) / rows.length;
}

function compareCandidateTieOrder(a, b) {
    const modelOrder = (model) => model === 'logistic' ? 0 : model === 'small_gbm' ? 1 : 9;
    const packOrder = (pack) => ({ F0: 0, F1: 1, F2: 2, F3: 3 })[pack] ?? 4;
    const historyOrder = (history) => ({ expanding: 0, rolling_2y: 1, rolling_5y: 2 })[history] ?? 9;
    return modelOrder(a.model) - modelOrder(b.model) || packOrder(a.featurePack) - packOrder(b.featurePack)
        || historyOrder(a.history) - historyOrder(b.history) || a.id.localeCompare(b.id);
}

function chooseCandidateByTuneBrier(candidateScores, { epsilon = 1e-12 } = {}) {
    const available = candidateScores.filter((item) => item.status === 'complete' && Number.isFinite(item.tuneBrier)
        && item.tuneRows > 0);
    if (!available.length) return { status: 'no_candidate', reasonCode: 'no_complete_candidate_with_tune_rows' };
    const globalMinimum = Math.min(...available.map((item) => item.tuneBrier));
    const ties = available.filter((item) => item.tuneBrier - globalMinimum <= epsilon).sort(compareCandidateTieOrder);
    return { status: 'selected', candidate: ties[0], globalMinimumTuneBrier: globalMinimum,
        tieEpsilon: epsilon, tieCandidates: ties.map((item) => item.id), tieRule: 'global_minimum_then_protocol_model_pack_history_candidate_order' };
}

function groupSupportForPolicy(policyResult, field) {
    const key = field === 'side' ? 'bySide' : 'bySetup';
    return new Map(policyResult.groupDiagnostics[key].map((item) => [item.value, item.supported]));
}

function buildOuterDecisionRecord(row, { candidateId, foldId, horizonMinutes, calibrator, threshold,
    supportedSides, supportedSetups } = {}) {
    assertOosIdentity(row, { candidateId, foldId, role: 'outer-validation', horizonMinutes }, { ignoreOutcomeFields: true });
    const calibratedProbability = applySigmoidCalibrator(row.probability, calibrator);
    let actionReason = 'threshold_pass';
    if (threshold == null) actionReason = 'policy_no_trade';
    else if (calibratedProbability < threshold) actionReason = 'below_threshold';
    else if (!supportedSides.get(row.side)) actionReason = 'unsupported_side';
    else if (!supportedSetups.get(row.setupId)) actionReason = 'unsupported_setup';
    return { schemaVersion: DECISION_VERSION, foldId, candidateId, horizonMinutes,
        eventId: row.eventId, symbol: row.symbol, sessionDate: row.sessionDate, signalAt: row.signalAt,
        setupId: row.setupId, side: row.side, rawProbability: row.probability,
        calibratedProbability, calibrated: calibrator.status === 'calibrated', threshold,
        action: actionReason === 'threshold_pass' ? 'take' : 'no_trade', actionReason };
}

async function writeVerifiedDecisionGzip({ runDirectory, fileName, artifact, identity, transformRecord,
    useOutcomes = true } = {}) {
    const outputPath = path.join(runDirectory, fileName);
    const temporaryPath = `${outputPath}.tmp`;
    if (fs.existsSync(outputPath) || fs.existsSync(temporaryPath)) throw new Error(`immutable T27 output already exists: ${fileName}`);
    const file = fs.createWriteStream(temporaryPath, { flags: 'wx' });
    const gzip = zlib.createGzip({ level: 9, mtime: 0 });
    const hash = crypto.createHash('sha256');
    const hashTransform = new Transform({ transform(chunk, encoding, callback) { hash.update(chunk); callback(null, chunk); } });
    const writePipeline = pipeline(gzip, hashTransform, file);
    let count = 0;
    const ids = new Set();
    try {
        await forEachVerifiedGzipJsonl({ filePath: path.join(runDirectory, artifact.fileName),
            expectedSha256: artifact.sha256, expectedCount: artifact.recordCount, async onRecord(row) {
                assertOosIdentity(row, identity, { ignoreOutcomeFields: !useOutcomes });
                if (ids.has(row.eventId)) throw new Error(`duplicate OOS eventId in ${identity.role}: ${row.eventId}`);
                ids.add(row.eventId);
                if (useOutcomes) validateOosOutcomes(row);
                const output = transformRecord(row);
                const line = `${JSON.stringify(output)}\n`;
                if (!gzip.write(line)) await new Promise((resolve, reject) => {
                    gzip.once('drain', resolve); gzip.once('error', reject);
                });
                count++;
            } });
        gzip.end();
        await writePipeline;
        const sha256 = hash.digest('hex');
        await fsp.rename(temporaryPath, outputPath);
        return { fileName, sha256, recordCount: count };
    } catch (error) {
        gzip.destroy(error);
        file.destroy(error);
        await writePipeline.catch(() => {});
        await fsp.rm(temporaryPath, { force: true });
        throw error;
    }
}

function policyDecisionRecord(decision, { foldId, candidateId, horizonMinutes, calibrated } = {}) {
    return { schemaVersion: POLICY_DECISION_VERSION, foldId, candidateId, horizonMinutes,
        eventId: decision.eventId, symbol: decision.symbol, sessionDate: decision.sessionDate,
        signalAt: decision.signalAt, setupId: decision.setupId, side: decision.side,
        status: decision.status, rawProbability: decision.rawProbability,
        calibratedProbability: decision.calibratedProbability, calibrated,
        threshold: decision.threshold, action: decision.action, actionReason: decision.actionReason };
}

function candidateFromFrozenRoster(protocol, candidateId, featurePack) {
    const candidate = protocol?.training?.candidates?.find((item) => item.id === candidateId);
    if (!candidate) throw new Error(`candidate ${candidateId} is absent from the frozen protocol roster`);
    return { ...candidate, featurePack: featurePack || candidate.featurePack };
}

function validatePrivateRun(root, runDirectory) {
    const runPath = safeRunDirectory(root, runDirectory);
    const completePath = path.join(runPath, 'run-complete.json');
    const manifestPath = path.join(runPath, 'run-manifest.json');
    const complete = readJson(completePath), manifest = readJson(manifestPath);
    if (complete.schemaVersion !== 'private-short-term-run-complete-v2'
        || complete.modelPersistence !== 'in_memory_only_no_serialization'
        || complete.rights?.externalSharing !== false || complete.rights?.modelWeightsRetained !== false
        || complete.rights?.appForecastApproved !== false || !Array.isArray(complete.foldIds)
        || complete.foldIds.length !== complete.foldCheckpoints?.length) throw new Error('completed run or rights contract is invalid');
    for (const hash of Object.values(complete.inputHashes || {})) assertHash(hash, 'completed run input hash');
    const protocolPath = path.resolve(root, PROTOCOL_PATH);
    const protocolBytes = fs.readFileSync(protocolPath);
    const protocol = JSON.parse(protocolBytes.toString('utf8'));
    const protocolHash = hashBuffer(protocolBytes);
    if (complete.inputHashes.protocol !== protocolHash || manifest.protocolSha256 !== protocolHash
        || manifest.schemaVersion !== 'private-short-term-model-run-v2'
        || typeof manifest.runId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(manifest.runId)
        || canonicalJson(manifest.inputHashes) !== canonicalJson(complete.inputHashes)
        || manifest.protocolVersion !== 'us-setup-net-outcome-pilot-v2'
        || manifest.modelPersistence !== 'in_memory_only_no_serialization'
        || manifest.rights?.externalSharing !== false || manifest.rights?.modelWeightsRetained !== false
        || manifest.rights?.appForecastApproved !== false
        || protocol.protocolVersion !== 'us-setup-net-outcome-pilot-v2'
        || protocol.status !== 'frozen_pretraining_overlay_before_candidate_training'
        || protocol.dataRights?.modelWeightsRetained !== false || protocol.dataRights?.appForecastApproved !== false) {
        throw new Error('run manifest/protocol provenance or rights do not match the frozen input');
    }
    return { runPath, complete, manifest, protocol, protocolHash };
}

async function verifiedFoldCheckpoints({ runPath, complete } = {}) {
    const byFold = new Map();
    for (let index = 0; index < complete.foldIds.length; index++) {
        const foldId = complete.foldIds[index], reference = complete.foldCheckpoints[index];
        if (reference.foldId !== foldId || reference.fileName !== `fold-${foldId}-checkpoint.json`
            || !SHA256_RE.test(reference.sha256 || ''))
            throw new Error('run-complete fold checkpoint roster is invalid');
        const filePath = path.join(runPath, reference.fileName);
        if (await sha256File(filePath) !== reference.sha256) throw new Error(`fold checkpoint hash mismatch: ${reference.fileName}`);
        const fold = readJson(filePath);
        if (fold.schemaVersion !== 'private-short-term-fold-checkpoint-v2' || fold.foldId !== foldId
            || canonicalJson(fold.inputHashes) !== canonicalJson(complete.inputHashes)
            || !Array.isArray(fold.candidates) || fold.candidates.length !== 12
            || canonicalJson(fold.candidates.map((candidate) => candidate.candidateId))
                !== canonicalJson(Array.from({ length: 12 }, (_, index) => `C${String(index + 1).padStart(2, '0')}`))) {
            throw new Error(`fold checkpoint schema/provenance is invalid: ${foldId}`);
        }
        const candidateById = new Map();
        for (const candidateRef of fold.candidates) {
            const expectedCandidateFile = `candidate-${foldId}-${candidateRef.candidateId}.json`;
            const expectedReferenceFile = `candidate-${foldId}-${candidateRef.candidateId}-ref.json`;
            if (candidateRef.fileName !== expectedCandidateFile || candidateRef.referenceFileName !== expectedReferenceFile
                || !SHA256_RE.test(candidateRef.sha256 || '') || !SHA256_RE.test(candidateRef.referenceSha256 || '')) {
                throw new Error(`candidate checkpoint filename/hash reference is invalid: ${foldId}/${candidateRef.candidateId}`);
            }
            const candidatePath = path.join(runPath, candidateRef.fileName);
            const referencePath = path.join(runPath, candidateRef.referenceFileName);
            if (await sha256File(candidatePath) !== candidateRef.sha256
                || await sha256File(referencePath) !== candidateRef.referenceSha256) throw new Error(`candidate checkpoint reference hash mismatch: ${foldId}/${candidateRef.candidateId}`);
            const checkpoint = readJson(candidatePath), candidateRefRecord = readJson(referencePath);
            if (candidateRefRecord.schemaVersion !== 'private-short-term-candidate-checkpoint-reference-v2'
                || candidateRefRecord.foldId !== foldId || candidateRefRecord.candidateId !== candidateRef.candidateId
                || candidateRefRecord.checkpointFileName !== candidateRef.fileName
                || candidateRefRecord.checkpointSha256 !== candidateRef.sha256
                || canonicalJson(candidateRefRecord.inputHashes) !== canonicalJson(complete.inputHashes)
                || checkpoint.schemaVersion !== 'private-short-term-candidate-checkpoint-v2'
                || checkpoint.foldId !== foldId || checkpoint.candidateId !== candidateRef.candidateId
                || canonicalJson(checkpoint.inputHashes) !== canonicalJson(complete.inputHashes)
                || !['complete', 'unavailable'].includes(checkpoint.status)) throw new Error(`candidate checkpoint provenance mismatch: ${foldId}/${candidateRef.candidateId}`);
            if (!Array.isArray(checkpoint.predictionArtifacts) || checkpoint.status === 'complete' && checkpoint.predictionArtifacts.length !== 4
                || checkpoint.status === 'unavailable' && checkpoint.predictionArtifacts.length !== 0) throw new Error(`candidate OOS artifact roster is invalid: ${foldId}/${candidateRef.candidateId}`);
            if (canonicalJson(checkpoint.predictionArtifacts) !== canonicalJson(checkpoint.ledger?.predictions?.artifacts || [])) {
                throw new Error(`candidate OOS artifacts differ from the candidate ledger: ${foldId}/${candidateRef.candidateId}`);
            }
            candidateById.set(candidateRef.candidateId, checkpoint);
        }
        byFold.set(foldId, { fold, candidateById, sha256: reference.sha256 });
    }
    return byFold;
}

async function writeManifestOnce(runPath, artifact) {
    const outputPath = path.join(runPath, 'calibration-policy-v1.json');
    const temporaryPath = `${outputPath}.tmp`;
    if (fs.existsSync(outputPath) || fs.existsSync(temporaryPath)) throw new Error('calibration-policy-v1.json already exists; T27 outputs are immutable');
    const handle = await fsp.open(temporaryPath, 'wx');
    try {
        await handle.writeFile(`${JSON.stringify(artifact, null, 2)}\n`, 'utf8');
        await handle.sync();
    } finally { await handle.close(); }
    await fsp.rename(temporaryPath, outputPath);
    return outputPath;
}

async function runCalibrationPolicy({ root = path.resolve(__dirname, '../../..'), runDirectory,
    bootstrapResamples = 2000 } = {}) {
    if (!runDirectory) throw new TypeError('a completed private run directory is required');
    const validated = validatePrivateRun(root, runDirectory);
    const { runPath, complete, protocol, protocolHash } = validated;
    const folds = readJson(path.resolve(root, FOLDS_PATH));
    if (await sha256File(path.resolve(root, FOLDS_PATH)) !== complete.inputHashes.folds
        || !Array.isArray(folds.folds) || canonicalJson(complete.foldIds) !== canonicalJson(folds.folds.map((fold) => fold.id))) {
        throw new Error('frozen fold schedule does not match the training run');
    }
    const foldCheckpoints = await verifiedFoldCheckpoints({ runPath, complete });
    const results = [];
    for (const fold of folds.folds) {
        const checkpoint = foldCheckpoints.get(fold.id);
        if (!checkpoint) throw new Error(`completed run is missing fold ${fold.id}`);
        const horizons = [...new Set(protocol.training.candidates.map((candidate) => candidate.horizonMinutes))].sort((a, b) => a - b);
        const horizonResults = [];
        for (const horizonMinutes of horizons) {
            const candidates = protocol.training.candidates.filter((candidate) => candidate.horizonMinutes === horizonMinutes);
            const scored = [];
            for (const frozenCandidate of candidates) {
                const candidateCheckpoint = checkpoint.candidateById.get(frozenCandidate.id);
                if (!candidateCheckpoint || candidateCheckpoint.status !== 'complete') {
                    scored.push({ ...frozenCandidate, status: 'unavailable', tuneBrier: null, tuneRows: 0 });
                    continue;
                }
                const tuneArtifact = artifactForRole(candidateCheckpoint, 'tune', fold.id, frozenCandidate.id);
                let rows = 0, sum = 0;
                const identity = { foldId: fold.id, candidateId: frozenCandidate.id, role: 'tune', horizonMinutes };
                const audit = await forEachVerifiedGzipJsonl({ filePath: path.join(runPath, tuneArtifact.fileName),
                    expectedSha256: tuneArtifact.sha256, expectedCount: tuneArtifact.recordCount, onRecord(row) {
                        assertOosIdentity(row, identity);
                        validateOosOutcomes(row);
                        sum += (row.probability - row.target) ** 2;
                        rows++;
                    } });
                if (rows !== audit.recordCount) throw new Error('tune Brier row count does not match its verified artifact');
                scored.push({ ...frozenCandidate, featurePack: candidateCheckpoint.ledger.featurePack,
                    status: 'complete', tuneBrier: rows ? sum / rows : null, tuneRows: rows,
                    tuneArtifact: { role: 'tune', fileName: tuneArtifact.fileName, sha256: audit.sha256, recordCount: rows } });
            }
            const epsilon = protocol.training.foldLocalSelection?.tieEpsilonAbsolute;
            const selection = chooseCandidateByTuneBrier(scored, { epsilon });
            if (selection.status !== 'selected') {
                horizonResults.push({ horizonMinutes, status: 'no_candidate', selection,
                    calibrator: { status: 'not_fitted', reasonCode: 'no_selected_candidate' },
                    policy: { status: 'no_trade', threshold: null, reasonCode: 'no_selected_candidate' },
                    outerDecisions: null });
                continue;
            }
            const chosen = selection.candidate;
            const candidateCheckpoint = checkpoint.candidateById.get(chosen.id);
            const selectedCandidate = candidateFromFrozenRoster(protocol, chosen.id, candidateCheckpoint.ledger.featurePack);
            const roleInputs = Object.create(null);
            for (const role of ['calibration', 'policy']) {
                const item = artifactForRole(candidateCheckpoint, role, fold.id, chosen.id);
                roleInputs[role] = await readOosRows(runPath, item,
                    { foldId: fold.id, candidateId: chosen.id, role, horizonMinutes });
            }
            const calibrationRows = roleInputs.calibration.rows;
            const calibrator = fitSigmoidCalibrator(calibrationRows.map((row) => ({ probability: row.probability, target: row.target })));
            const policy = evaluatePolicySplit(roleInputs.policy.rows, calibrator, {
                thresholdGrid: DEFAULT_THRESHOLD_GRID,
                minGroupEvents: 100, minGroupSessions: 20,
                minSelectedExecutedTrades: 100, minSelectedSessions: 20,
                blockSessions: protocol.metrics?.bootstrap?.blockSessions ?? 20,
                bootstrapResamples, seed: protocol.metrics?.bootstrap?.seed ?? 20261005
            });
            const policyArtifact = artifactForRole(candidateCheckpoint, 'policy', fold.id, chosen.id);
            const outerArtifact = artifactForRole(candidateCheckpoint, 'outer-validation', fold.id, chosen.id);
            const outerIdentity = { foldId: fold.id, candidateId: chosen.id, role: 'outer-validation', horizonMinutes };
            const supportedSides = groupSupportForPolicy(policy, 'side');
            const supportedSetups = groupSupportForPolicy(policy, 'setupId');
            const safeFold = fold.id.replace(/[^A-Za-z0-9._-]/g, '-');
            const outerFile = `outer-decisions-${chosen.id}-${safeFold}.jsonl.gz`;
            const outerDecisions = await writeVerifiedDecisionGzip({ runDirectory: runPath, fileName: outerFile,
                artifact: outerArtifact, identity: outerIdentity, useOutcomes: false,
                transformRecord(row) { return buildOuterDecisionRecord(row, { candidateId: chosen.id, foldId: fold.id,
                    horizonMinutes, calibrator, threshold: policy.threshold, supportedSides, supportedSetups }); } });
            const policyFile = `policy-decisions-${chosen.id}-${safeFold}.jsonl.gz`;
            const policyDecisionRows = policy.decisions.map((decision) => policyDecisionRecord(decision, {
                foldId: fold.id, candidateId: chosen.id, horizonMinutes, calibrated: calibrator.status === 'calibrated'
            }));
            const policyDecisionMeta = await writeDecisionRows(runPath, policyFile, policyDecisionRows);
            const tuneScoreArtifact = scored.find((item) => item.id === chosen.id).tuneArtifact;
            horizonResults.push({ foldId: fold.id, horizonMinutes, status: 'complete',
                selection: { method: 'tune_brier', sourceRole: 'tune', candidateId: chosen.id,
                    candidate: selectedCandidate, globalMinimumTuneBrier: selection.globalMinimumTuneBrier,
                    tuneBrier: chosen.tuneBrier, tuneRows: chosen.tuneRows, tieEpsilon: selection.tieEpsilon,
                    tieCandidates: selection.tieCandidates, tieRule: selection.tieRule,
                    inputArtifact: tuneScoreArtifact },
                candidateTuneScores: scored.map((item) => ({ candidateId: item.id, status: item.status,
                    model: item.model, featurePack: item.featurePack, history: item.history,
                    tuneRows: item.tuneRows, tuneBrier: item.tuneBrier,
                    ...(item.tuneArtifact ? { inputArtifact: item.tuneArtifact } : {}) })),
                calibrator: { ...calibratorArtifactDiagnostics(calibrator), sourceArtifact: roleInputs.calibration.artifact },
                policy: { ...policy, decisions: undefined, inputArtifact: roleInputs.policy.artifact,
                    selectedEventArtifact: policyDecisionMeta },
                outerSourceArtifact: { role: 'outer-validation', fileName: outerArtifact.fileName,
                    sha256: outerArtifact.sha256, recordCount: outerArtifact.recordCount },
                outerDecisions: { ...outerDecisions, sourceOuterOosSha256: outerArtifact.sha256 } });
        }
        results.push({ foldId: fold.id, horizons: horizonResults });
    }
    const artifact = { schemaVersion: OUTPUT_VERSION, protocolVersion: protocol.protocolVersion,
        createdAt: new Date().toISOString(), status: 'private_local_policy_research_not_release_approved',
        runId: validated.manifest.runId, runCompleteSha256: await sha256File(path.join(runPath, 'run-complete.json')),
        protocolSha256: protocolHash, foldsSha256: complete.inputHashes.folds,
        inputRunHashes: complete.inputHashes,
        costSelectionBps: 5, costScenariosBps: [0, 5, 10], thresholdGrid: DEFAULT_THRESHOLD_GRID,
        candidateSelection: { metric: 'tune_brier', role: 'tune', globalMinimumTieComparison: true,
            tieEpsilonAbsolute: protocol.training.foldLocalSelection.tieEpsilonAbsolute,
            tieOrder: 'logistic_then_shorter_feature_pack_then_expanding_then_rolling_2y_then_rolling_5y_then_candidate_id' },
        scheduler: { policy: 'one_open_position_per_symbol_per_horizon_until_exitAt',
            tieOrder: 'signalAt,symbol,eventId', noFillOccupiesPosition: false },
        bootstrap: { unit: protocol.metrics.bootstrap.unit, blockSessions: protocol.metrics.bootstrap.blockSessions,
            resamples: bootstrapResamples, seedBase: protocol.metrics.bootstrap.seed },
        codeHashes: { script: await sha256File(__filename), decisionPolicyService: await sha256File(path.resolve(root, 'services/ta/setupDecisionPolicy.js')) },
        rights: { externalSharing: false, modelWeightsRetained: false, appForecastApproved: false,
            calibratorCoefficientsPersisted: false, outerOutcomesUsed: false },
        folds: results };
    await writeManifestOnce(runPath, artifact);
    return { status: artifact.status, runDirectory: runPath, output: path.join(runPath, 'calibration-policy-v1.json'),
        folds: results.length, foldHorizons: results.reduce((sum, fold) => sum + fold.horizons.length, 0),
        selectedCandidates: results.reduce((sum, fold) => sum + fold.horizons.filter((item) => item.status === 'complete').length, 0),
        rights: artifact.rights };
}

async function writeDecisionRows(runDirectory, fileName, rows) {
    const outputPath = path.join(runDirectory, fileName), temporaryPath = `${outputPath}.tmp`;
    if (fs.existsSync(outputPath) || fs.existsSync(temporaryPath)) throw new Error(`immutable T27 output already exists: ${fileName}`);
    const file = fs.createWriteStream(temporaryPath, { flags: 'wx' });
    const gzip = zlib.createGzip({ level: 9, mtime: 0 });
    const hash = crypto.createHash('sha256');
    const hashTransform = new Transform({ transform(chunk, encoding, callback) { hash.update(chunk); callback(null, chunk); } });
    const writePipeline = pipeline(gzip, hashTransform, file);
    try {
        for (const row of rows) {
            if (!row.eventId || !['take', 'no_trade'].includes(row.action)) throw new Error('T27 decision output row is invalid');
            const line = `${JSON.stringify(row)}\n`;
            if (!gzip.write(line)) await new Promise((resolve, reject) => {
                gzip.once('drain', resolve); gzip.once('error', reject);
            });
        }
        gzip.end();
        await writePipeline;
        const sha256 = hash.digest('hex');
        await fsp.rename(temporaryPath, outputPath);
        return { fileName, sha256, recordCount: rows.length };
    } catch (error) {
        gzip.destroy(error); file.destroy(error); await writePipeline.catch(() => {});
        await fsp.rm(temporaryPath, { force: true }); throw error;
    }
}

async function main(argv = process.argv.slice(2)) {
    const rootIndex = argv.indexOf('--root'), runIndex = argv.indexOf('--run-dir');
    const root = rootIndex >= 0 ? path.resolve(argv[rootIndex + 1] || '') : path.resolve(__dirname, '../../..');
    if (runIndex < 0 || !argv[runIndex + 1] || argv[runIndex + 1].startsWith('--')) {
        throw new Error('usage: node scripts/ta-data/model-improvement/calibrate-policy.js --run-dir <completed-run-directory> [--root <project-root>]');
    }
    const runDirectoryArg = argv[runIndex + 1];
    const bootstrapResamples = 2000;
    const result = await runCalibrationPolicy({ root, runDirectory: path.isAbsolute(runDirectoryArg)
        ? runDirectoryArg : path.resolve(root, runDirectoryArg), bootstrapResamples });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

if (require.main === module) {
    main().catch((error) => {
        process.stderr.write(`${error.stack || error.message || String(error)}\n`);
        process.exitCode = 1;
    });
}

module.exports = { DECISION_VERSION, OUTPUT_VERSION, POLICY_DECISION_VERSION,
    artifactForRole, assertOosIdentity, brierFromRows, buildOuterDecisionRecord,
    chooseCandidateByTuneBrier, compareCandidateTieOrder, forEachVerifiedGzipJsonl,
    main, readOosRows, runCalibrationPolicy, safeRunDirectory, validateOosOutcomes, writeVerifiedDecisionGzip,
    validatePrivateRun, verifiedFoldCheckpoints };
