'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const REPORT_DIRECTORY = 'data/ta/us-model-exploratory';
const LEDGER_PATH = 'data/ta/model-improvement/trial-ledger.jsonl';

function sha256File(filePath) {
    return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function inside(root, relativePath) {
    const absoluteRoot = path.resolve(root);
    const absolutePath = path.resolve(absoluteRoot, relativePath);
    return absolutePath !== absoluteRoot && absolutePath.startsWith(absoluteRoot + path.sep);
}

function normalizeReportPath(value, root) {
    if (typeof value !== 'string' || !value.trim()) throw new Error('Trial report path is missing');
    const normalized = value.replaceAll('\\', '/');
    if (!normalized.startsWith(REPORT_DIRECTORY + '/')) {
        throw new Error('Trial report path is outside the exploratory report directory: ' + normalized);
    }
    const absolute = path.resolve(root, normalized);
    if (!inside(root, normalized) || path.dirname(absolute) !== path.resolve(root, REPORT_DIRECTORY)) {
        throw new Error('Trial report path is outside the direct exploratory report directory: ' + normalized);
    }
    return normalized;
}

function readLedger(ledgerPath, root) {
    const rows = [];
    const seenIds = new Set();
    const seenReportHashes = new Map();
    const seenTrialReports = new Set();
    const content = fs.readFileSync(ledgerPath, 'utf8');
    for (const [index, line] of content.split(/\r?\n/).entries()) {
        if (!line.trim()) continue;
        let row;
        try {
            row = JSON.parse(line);
        } catch (error) {
            throw new Error('Invalid trial ledger JSON at line ' + (index + 1) + ': ' + error.message);
        }
        if (!row || typeof row !== 'object' || Array.isArray(row) || typeof row.id !== 'string' || !row.id) {
            throw new Error('Invalid trial ledger row at line ' + (index + 1));
        }
        if (seenIds.has(row.id)) throw new Error('Duplicate trial ledger id: ' + row.id);
        seenIds.add(row.id);
        if (row.report !== undefined) {
            row.report = normalizeReportPath(row.report, root);
            if (row.kind !== 'trial-report-integrity') {
                if (seenTrialReports.has(row.report)) throw new Error('Duplicate trial ledger report: ' + row.report);
                seenTrialReports.add(row.report);
            }
            if (row.sha256 !== undefined) {
                if (!/^[a-f0-9]{64}$/i.test(row.sha256)) throw new Error('Invalid report SHA-256 in ledger: ' + row.report);
                const previous = seenReportHashes.get(row.report);
                if (previous && previous !== row.sha256.toLowerCase()) throw new Error('Conflicting report hashes in ledger: ' + row.report);
                seenReportHashes.set(row.report, row.sha256.toLowerCase());
            }
        }
        rows.push(row);
    }
    return { rows, seenIds, seenReportHashes, seenTrialReports };
}

function scalarText(value, limit = 600) {
    if (typeof value === 'string') return value.slice(0, limit);
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    if (Array.isArray(value)) return value.map((item) => scalarText(item, 150)).filter(Boolean).join(' / ').slice(0, limit);
    return '';
}

function makeTrialRecord({ reportPath, report, sha256 }) {
    const source = report.source || report.protocol?.source || {};
    const target = report.target;
    const interval = source.timeframe || source.interval || target?.interval || report.timeframe || '';
    const scope = /^(1d|1day|day|daily)$/i.test(String(interval)) || /daily/i.test(String(report.study || report.experiment?.name || ''))
        ? 'legacy_daily'
        : (/5\s*min|5m|intraday/i.test(String(interval)) || /short.term|intraday|multiasset/i.test(String(report.schemaVersion || ''))
            ? 'intraday'
            : 'unknown');
    const objective = scalarText(report.objective)
        || scalarText(report.study)
        || scalarText(report.protocol?.target)
        || scalarText(report.protocol?.setup)
        || scalarText(target?.name)
        || scalarText(report.schemaVersion)
        || 'Prior forecast experiment; objective not represented in the report.';
    const validation = scalarText(report.protocol?.validation)
        || scalarText(report.validation?.kind ? report.validation.kind + '; ' + (report.validation.foldCount || '') + ' folds' : report.validation)
        || scalarText(report.protocol?.evaluationData)
        || '';
    const explicitHoldoutRead = report.finalHoldout2024OnwardRead === true
        || /final.holdout/i.test(report.schemaVersion || '')
        || /final.holdout/i.test(path.basename(reportPath));
    return {
        id: 'prior-report-' + path.basename(reportPath, '.json').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
        kind: 'prior-trial-report',
        report: reportPath,
        sha256,
        schemaVersion: scalarText(report.schemaVersion) || 'unspecified',
        createdAt: scalarText(report.createdAt || report.generatedAt) || null,
        scope,
        objective,
        provider: scalarText(source.provider) || null,
        feed: scalarText(source.feed) || null,
        timeframe: scalarText(interval) || null,
        validation: validation || null,
        priorStatus: scalarText(report.status || report.forecastStatus) || 'prior_result_report',
        holdoutStatus: explicitHoldoutRead ? 'prior_holdout_read' : 'previously_reported; not a new untouched holdout',
        useForNewFit: false,
        useForNewCalibration: false,
        useForNewSelection: false,
        note: 'Historical report discovered during the pre-training ledger audit. Its results are prior evidence, not independent evidence for the frozen pilot.'
    };
}

function reconcileTrialLedger({ root = path.resolve(__dirname, '../../..'), dryRun = false } = {}) {
    const absoluteRoot = path.resolve(root);
    const reportDirectory = path.resolve(absoluteRoot, REPORT_DIRECTORY);
    const ledgerFile = path.resolve(absoluteRoot, LEDGER_PATH);
    if (!inside(absoluteRoot, REPORT_DIRECTORY) || !fs.statSync(reportDirectory).isDirectory()) {
        throw new Error('Exploratory report directory is missing');
    }
    if (!inside(absoluteRoot, LEDGER_PATH) || !fs.existsSync(ledgerFile)) throw new Error('Trial ledger is missing');
    const existing = readLedger(ledgerFile, absoluteRoot);
    const reportFiles = fs.readdirSync(reportDirectory)
        .filter((name) => name.toLowerCase().endsWith('.json'))
        .sort();
    const additions = [];
    let integrityRecords = 0;
    for (const name of reportFiles) {
        const reportPath = REPORT_DIRECTORY + '/' + name;
        const absoluteReportPath = path.join(reportDirectory, name);
        const digest = sha256File(absoluteReportPath);
        const knownDigest = existing.seenReportHashes.get(reportPath);
        if (knownDigest && knownDigest !== digest) throw new Error('Report bytes changed after a ledger hash was recorded: ' + reportPath);
        if (existing.seenTrialReports.has(reportPath)) {
            if (!knownDigest) {
                const linked = existing.rows.find((row) => row.report === reportPath && row.kind !== 'trial-report-integrity');
                const id = 'integrity-' + (linked?.id || path.basename(name, '.json'));
                if (existing.seenIds.has(id)) throw new Error('Trial report integrity id already exists without a matching hash: ' + reportPath);
                additions.push({ id, kind: 'trial-report-integrity', report: reportPath, sha256: digest,
                    linkedTrialId: linked?.id || null,
                    note: 'Append-only digest record for a prior ledger entry created before per-report hashes were included.' });
                integrityRecords += 1;
            }
            continue;
        }
        let report;
        try {
            report = JSON.parse(fs.readFileSync(absoluteReportPath, 'utf8'));
        } catch (error) {
            throw new Error('Prior report is invalid JSON: ' + reportPath + ': ' + error.message);
        }
        if (!report || typeof report !== 'object' || Array.isArray(report)) throw new Error('Prior report must be a JSON object: ' + reportPath);
        const record = makeTrialRecord({ reportPath, report, sha256: digest });
        if (existing.seenIds.has(record.id) || additions.some((row) => row.id === record.id)) {
            throw new Error('Prior report id collision: ' + record.id);
        }
        additions.push(record);
    }
    if (!dryRun && additions.length) fs.appendFileSync(ledgerFile, additions.map((row) => JSON.stringify(row)).join('\n') + '\n', 'utf8');
    return {
        status: dryRun ? 'dry_run' : 'reconciled',
        discoveredReports: reportFiles.length,
        existingTrialEntries: existing.seenTrialReports.size,
        appendedTrials: additions.filter((row) => row.kind === 'prior-trial-report').length,
        integrityRecords,
        additions
    };
}

if (require.main === module) {
    try {
        const result = reconcileTrialLedger({ dryRun: process.argv.includes('--dry-run') });
        process.stdout.write(JSON.stringify({ ...result, additions: result.additions.map(({ id, report, sha256, scope, holdoutStatus }) => ({ id, report, sha256, scope, holdoutStatus })) }, null, 2) + '\n');
    } catch (error) {
        process.stderr.write((error.stack || error.message || String(error)) + '\n');
        process.exitCode = 1;
    }
}

module.exports = { makeTrialRecord, reconcileTrialLedger, sha256File };
