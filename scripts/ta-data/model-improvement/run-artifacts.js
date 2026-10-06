'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const RUNS_DIRECTORY = 'data/ta/model-improvement/runs';
const PROTOCOL_PATH = 'data/ta/model-improvement/protocol-v1.json';

function resolveInside(root, relativePath) {
    const absoluteRoot = path.resolve(root);
    const absolutePath = path.resolve(absoluteRoot, relativePath);
    if (absolutePath === absoluteRoot || !absolutePath.startsWith(absoluteRoot + path.sep)) {
        throw new Error('Run artifact path must remain inside the project root');
    }
    return absolutePath;
}

function validateRunId(runId) {
    if (typeof runId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(runId) || runId === '.' || runId === '..') {
        throw new Error('Invalid run id; use 1-128 letters, digits, dots, underscores, or hyphens');
    }
    return runId;
}

function hashFile(filePath) {
    return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function createRunDirectory({ root = path.resolve(__dirname, '../../..'), runId, createdAt = new Date().toISOString() } = {}) {
    validateRunId(runId);
    const absoluteRoot = path.resolve(root);
    const protocolFile = resolveInside(absoluteRoot, PROTOCOL_PATH);
    if (!fs.existsSync(protocolFile)) throw new Error('Frozen model-improvement protocol is missing');
    const protocol = JSON.parse(fs.readFileSync(protocolFile, 'utf8'));
    if (!protocol || typeof protocol.protocolVersion !== 'string' || !protocol.protocolVersion) {
        throw new Error('Frozen model-improvement protocol version is invalid');
    }
    if (!Number.isFinite(Date.parse(createdAt))) throw new Error('Run creation time must be a valid timestamp');
    const runsRoot = resolveInside(absoluteRoot, RUNS_DIRECTORY);
    fs.mkdirSync(runsRoot, { recursive: true });
    const directory = resolveInside(absoluteRoot, path.posix.join(RUNS_DIRECTORY, runId));
    fs.mkdirSync(directory, { recursive: false });
    const manifest = {
        schemaVersion: 'private-short-term-model-run-v1',
        runId,
        createdAt,
        protocolVersion: protocol.protocolVersion,
        protocolPath: PROTOCOL_PATH,
        protocolSha256: hashFile(protocolFile),
        immutableOutputs: true
    };
    const manifestPath = path.join(directory, 'run-manifest.json');
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
    return { runId, directory, manifestPath, manifest };
}

function writeRunArtifact({ root = path.resolve(__dirname, '../../..'), runId, fileName, value } = {}) {
    validateRunId(runId);
    if (typeof fileName !== 'string' || !fileName || path.basename(fileName) !== fileName
        || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(fileName) || fileName === 'run-manifest.json') {
        throw new Error('Invalid run artifact filename');
    }
    const absoluteRoot = path.resolve(root);
    const directory = resolveInside(absoluteRoot, path.posix.join(RUNS_DIRECTORY, runId));
    if (!fs.existsSync(directory) || !fs.statSync(directory).isDirectory()
        || !fs.existsSync(path.join(directory, 'run-manifest.json'))) {
        throw new Error('Run directory has no immutable manifest');
    }
    const filePath = resolveInside(absoluteRoot, path.posix.join(RUNS_DIRECTORY, runId, fileName));
    const serialized = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
    if (typeof serialized !== 'string') throw new Error('Run artifact value cannot be serialized');
    fs.writeFileSync(filePath, serialized.endsWith('\n') ? serialized : serialized + '\n', { flag: 'wx' });
    return filePath;
}

module.exports = { createRunDirectory, validateRunId, writeRunArtifact };
