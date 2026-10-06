'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
    buildProtocol,
    buildTrialLedger,
    createSourceSnapshot,
    sha256File
} = require('../scripts/ta-data/model-improvement/freeze-protocol');

test('source snapshot hashes local bytes and checks a supplied manifest hash', (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'model-freeze-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    fs.writeFileSync(path.join(root, 'bars.jsonl'), '{"close":100}\n');

    const snapshot = createSourceSnapshot(root, [{ id: 'bars', path: 'bars.jsonl' }]);

    assert.equal(snapshot.files[0].id, 'bars');
    assert.equal(snapshot.files[0].sha256, sha256File(path.join(root, 'bars.jsonl')));
    assert.equal(snapshot.files[0].manifestSha256, null);
    assert.equal(snapshot.files[0].manifestHashMatches, null);
});

test('source snapshot refuses missing files and manifest hash mismatches', (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'model-freeze-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    fs.writeFileSync(path.join(root, 'bars.jsonl'), 'actual bytes');

    assert.throws(() => createSourceSnapshot(root, [{ id: 'missing', path: 'missing.jsonl' }]), /missing/i);
    assert.throws(() => createSourceSnapshot(root, [{ id: 'bars', path: 'bars.jsonl', expectedSha256: '0'.repeat(64) }]), /hash mismatch/i);
    assert.throws(() => createSourceSnapshot(root, [{ id: 'escape', path: '../outside.jsonl' }]), /inside the project root/i);
    assert.throws(() => createSourceSnapshot(root, [{ id: 'secret', path: '.env' }]), /credential or secret/i);
});

test('frozen protocol rejects candidates above its predeclared limit and holdout overlap', () => {
    const base = {
        protocolVersion: 'us-setup-net-outcome-pilot-v1',
        candidateLimit: 12,
        candidates: Array.from({ length: 12 }, (_, index) => `C${String(index + 1).padStart(2, '0')}`),
        dataCutoffExclusive: '2026-05-12T00:00:00.000Z',
        historicalHoldout: { start: '2026-05-12', endExclusive: '2026-10-03', previouslyEvaluated: true }
    };

    assert.equal(buildProtocol(base).candidateCount, 12);
    assert.throws(() => buildProtocol({ ...base, candidates: [...base.candidates, 'C13'] }), /candidate/i);
    assert.throws(() => buildProtocol({ ...base, dataCutoffExclusive: '2026-06-01T00:00:00.000Z' }), /holdout/i);
    assert.throws(() => buildProtocol({ ...base, historicalHoldout: { ...base.historicalHoldout, previouslyEvaluated: false } }), /previously evaluated/i);
    assert.equal(buildProtocol({ ...base, candidates: undefined, training: { candidates: base.candidates, candidateLimit: 12 } }).candidateCount, 12);
    assert.equal(buildProtocol({ ...base, dataCutoffExclusive: undefined, source: { developmentCutoffExclusive: base.dataCutoffExclusive } }).candidateCount, 12);
});

test('historical ledger preserves that the prior baseline already evaluated the named holdout', () => {
    const ledger = buildTrialLedger([{
        id: 'prior-expanded-final-holdout',
        evaluatedStart: '2026-05-12',
        evaluatedEndExclusive: '2026-10-03',
        model: 'previous two-stage baseline',
        usedForFit: false,
        usedForSelection: false
    }]);

    assert.equal(ledger[0].holdoutStatus, 'seen_by_prior_evaluation');
    assert.equal(ledger[0].usedForFit, false);
});
