'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { reconcileTrialLedger, sha256File } = require('../scripts/ta-data/model-improvement/reconcile-trial-ledger');

function makeRoot(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'trial-ledger-reconcile-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    fs.mkdirSync(path.join(root, 'data/ta/us-model-exploratory'), { recursive: true });
    fs.mkdirSync(path.join(root, 'data/ta/model-improvement'), { recursive: true });
    return root;
}

test('reconciliation appends every prior report once with a byte hash and bounded metadata', (t) => {
    const root = makeRoot(t);
    const reports = path.join(root, 'data/ta/us-model-exploratory');
    const ledger = path.join(root, 'data/ta/model-improvement/trial-ledger.jsonl');
    const existingReport = path.join(reports, 'already-recorded.json');
    const prior = path.join(reports, 'old-daily-candidate.json');
    const newReport = path.join(reports, 'old-intraday-candidate.json');
    fs.writeFileSync(existingReport, JSON.stringify({ schemaVersion: 'prior-v1' }));
    fs.writeFileSync(prior, JSON.stringify({
        schemaVersion: 'legacy-daily-v1', createdAt: '2024-01-02T00:00:00.000Z',
        study: 'daily directional prototype', source: { provider: 'Yahoo', timeframe: '1d' },
        status: 'development_only', finalHoldout2024OnwardRead: true
    }));
    fs.writeFileSync(newReport, JSON.stringify({
        schemaVersion: 'intraday-v1', createdAt: '2026-10-04T00:00:00.000Z',
        objective: '15-minute direction', protocol: { validation: 'chronological folds' },
        source: { provider: 'Alpaca', feed: 'sip', timeframe: '5Min' }
    }));
    fs.writeFileSync(ledger, JSON.stringify({ id: 'already-recorded', report: 'data/ta/us-model-exploratory/already-recorded.json' }) + '\n');

    const result = reconcileTrialLedger({ root });

    assert.equal(result.appendedTrials, 2);
    assert.equal(result.integrityRecords, 1);
    const rows = fs.readFileSync(ledger, 'utf8').trim().split(/\r?\n/).map((line) => JSON.parse(line));
    const byReport = new Map(rows.filter((row) => row.report).map((row) => [row.report, row]));
    assert.equal(byReport.get('data/ta/us-model-exploratory/old-daily-candidate.json').sha256, sha256File(prior));
    assert.equal(byReport.get('data/ta/us-model-exploratory/old-intraday-candidate.json').sha256, sha256File(newReport));
    assert.equal(byReport.get('data/ta/us-model-exploratory/old-daily-candidate.json').scope, 'legacy_daily');
    assert.equal(byReport.get('data/ta/us-model-exploratory/old-daily-candidate.json').holdoutStatus, 'prior_holdout_read');
    assert.equal(byReport.get('data/ta/us-model-exploratory/old-intraday-candidate.json').scope, 'intraday');
    assert.equal(rows.filter((row) => row.kind === 'trial-report-integrity').length, 1);

    const second = reconcileTrialLedger({ root });
    assert.equal(second.appendedTrials, 0);
    assert.equal(second.integrityRecords, 0);
    assert.equal(fs.readFileSync(ledger, 'utf8').trim().split(/\r?\n/).length, rows.length);
});

test('reconciliation refuses malformed ledgers and report references outside the project', (t) => {
    const root = makeRoot(t);
    const reports = path.join(root, 'data/ta/us-model-exploratory');
    const ledger = path.join(root, 'data/ta/model-improvement/trial-ledger.jsonl');
    fs.writeFileSync(path.join(reports, 'one.json'), '{"schemaVersion":"v1"}');
    fs.writeFileSync(ledger, '{not json}\n');
    assert.throws(() => reconcileTrialLedger({ root }), /invalid trial ledger/i);

    fs.writeFileSync(ledger, JSON.stringify({ id: 'bad-path', report: '../private.json' }) + '\n');
    assert.throws(() => reconcileTrialLedger({ root }), /outside.*exploratory/i);
});
