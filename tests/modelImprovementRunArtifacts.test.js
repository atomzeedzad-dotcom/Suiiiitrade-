'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { createRunDirectory, writeRunArtifact } = require('../scripts/ta-data/model-improvement/run-artifacts');

function setup(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'model-run-artifacts-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const protocolDirectory = path.join(root, 'data/ta/model-improvement');
    fs.mkdirSync(protocolDirectory, { recursive: true });
    fs.writeFileSync(path.join(protocolDirectory, 'protocol-v1.json'), JSON.stringify({ protocolVersion: 'pilot-v1' }));
    return root;
}

test('run directories bind a unique run id to the frozen protocol and artifacts cannot be overwritten', (t) => {
    const root = setup(t);
    const runId = 'pilot-2026-10-05T12-00-00Z-a1';

    const run = createRunDirectory({ root, runId, createdAt: '2026-10-05T12:00:00.000Z' });
    const file = writeRunArtifact({ root, runId, fileName: 'fold-01.json', value: { foldId: 'fold-01', rows: 3 } });
    const manifest = JSON.parse(fs.readFileSync(path.join(run.directory, 'run-manifest.json'), 'utf8'));

    assert.equal(manifest.runId, runId);
    assert.equal(manifest.protocolVersion, 'pilot-v1');
    assert.match(manifest.protocolSha256, /^[a-f0-9]{64}$/);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { foldId: 'fold-01', rows: 3 });
    assert.throws(() => writeRunArtifact({ root, runId, fileName: 'fold-01.json', value: { changed: true } }), /already exists/i);
    assert.throws(() => createRunDirectory({ root, runId }), /already exists/i);
});

test('run artifact paths reject traversal, separators, and unregistered runs', (t) => {
    const root = setup(t);
    assert.throws(() => createRunDirectory({ root, runId: '../outside' }), /run id/i);
    assert.throws(() => createRunDirectory({ root, runId: 'bad/name' }), /run id/i);
    assert.throws(() => writeRunArtifact({ root, runId: 'missing-run', fileName: 'result.json', value: {} }), /run directory/i);
    createRunDirectory({ root, runId: 'valid-run' });
    assert.throws(() => writeRunArtifact({ root, runId: 'valid-run', fileName: '../outside.json', value: {} }), /filename/i);
    assert.throws(() => writeRunArtifact({ root, runId: 'valid-run', fileName: 'subdir/result.json', value: {} }), /filename/i);
});
