'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { sha256File } = require('./freeze-protocol');

const BASE_DIRECTORY = 'data/ta/incoming/alpaca-sip-multiasset/2026-10-04T14-27-58-250Z';
const EXPERIMENT_REPORT = 'data/ta/us-model-exploratory/researched-context-report.json';
const CUTOFF_EXCLUSIVE = '2026-05-12T00:00:00.000Z';
const TIMEZONE = 'America/New_York';
const ROLES = Object.freeze(['fit', 'tune', 'calibration', 'policy']);
const ZONED_PARTS = new Intl.DateTimeFormat('en-US', {
    timeZone: TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
});
const NY_DATE_PARTS = new Intl.DateTimeFormat('en-US', {
    timeZone: TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit'
});

function utcEpochForZonedWallTime(date, clock, timeZone = TIMEZONE) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || !/^\d{2}:\d{2}$/.test(clock || '')) {
        throw new TypeError('Expected an ISO session date and HH:mm wall-clock time');
    }
    const [year, month, day] = date.split('-').map(Number);
    const [hour, minute] = clock.split(':').map(Number);
    if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) {
        throw new RangeError('Session boundary is outside the calendar');
    }
    const desiredWallEpoch = Date.UTC(year, month - 1, day, hour, minute);
    let candidate = desiredWallEpoch;
    const formatter = timeZone === TIMEZONE ? ZONED_PARTS : new Intl.DateTimeFormat('en-US', {
        timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
    });
    for (let attempt = 0; attempt < 3; attempt += 1) {
        const parts = Object.fromEntries(formatter.formatToParts(new Date(candidate)).map((part) => [part.type, part.value]));
        const renderedWallEpoch = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day),
            Number(parts.hour), Number(parts.minute), Number(parts.second));
        const delta = renderedWallEpoch - candidate;
        if (delta === 0) break;
        candidate = desiredWallEpoch - delta;
    }
    const verified = Object.fromEntries(formatter.formatToParts(new Date(candidate)).map((part) => [part.type, part.value]));
    if (Number(verified.year) !== year || Number(verified.month) !== month || Number(verified.day) !== day
        || Number(verified.hour) !== hour || Number(verified.minute) !== minute) {
        throw new Error('Requested local session time does not exist in the configured time zone');
    }
    return candidate;
}

function sessionOpenEpoch(date) {
    return utcEpochForZonedWallTime(date, '09:30', TIMEZONE);
}

function buildSplitBlock(role, dates, { foldId, outer = false } = {}) {
    if (!dates.length) throw new Error('Chronological split cannot contain zero sessions: ' + role);
    const startDate = dates[0].date;
    const endDateExclusive = dates.at(-1).nextDate || null;
    return {
        id: `${foldId}-${role}`,
        foldId,
        role,
        outer,
        startDate,
        endDateExclusive,
        startTimestamp: new Date(sessionOpenEpoch(startDate)).toISOString(),
        endTimestampExclusive: endDateExclusive ? new Date(sessionOpenEpoch(endDateExclusive)).toISOString() : null,
        sessionCount: dates.length,
        eventRowCount: null,
        eventRowCountStatus: 'pending_event_generation'
    };
}

function buildNestedFoldSchedule({ sessionDates, outerWindows, ratios = { fit: 0.6, tune: 0.2, calibration: 0.1, policy: 0.1 },
    cutoffExclusive = CUTOFF_EXCLUSIVE, createdAt = new Date().toISOString() } = {}) {
    if (!Array.isArray(sessionDates) || !sessionDates.length || !Array.isArray(outerWindows) || !outerWindows.length) {
        throw new Error('Session dates and outer windows are required');
    }
    if (!Number.isFinite(Date.parse(createdAt)) || !Number.isFinite(Date.parse(cutoffExclusive))) throw new Error('Schedule timestamps are invalid');
    const orderedDates = [...sessionDates];
    if (orderedDates.some((date, index) => !/^\d{4}-\d{2}-\d{2}$/.test(date || '')
        || (index > 0 && date <= orderedDates[index - 1]))) throw new Error('Session dates must be unique, ISO-formatted, and ordered');
    const cutoffDate = new Date(Date.parse(cutoffExclusive)).toISOString().slice(0, 10);
    const developmentDates = orderedDates.filter((date) => date < cutoffDate);
    const dateSet = new Set(developmentDates);
    const ratioSum = ROLES.reduce((sum, role) => sum + Number(ratios?.[role]), 0);
    if (ROLES.some((role) => !Number.isFinite(Number(ratios?.[role])) || Number(ratios[role]) < 0) || Math.abs(ratioSum - 1) > 1e-9) {
        throw new Error('Inner chronological split ratios must be nonnegative and sum to one');
    }
    const ids = new Set();
    const folds = outerWindows.map((window, index) => {
        const foldId = window.id || `fold-${index + 1}`;
        if (ids.has(foldId)) throw new Error('Duplicate outer fold id: ' + foldId);
        ids.add(foldId);
        const startDate = window.startDate || window.validationStartDate;
        const endDateExclusive = window.endDateExclusive || window.validationEndDateExclusive;
        if (!dateSet.has(startDate) || !dateSet.has(endDateExclusive) || endDateExclusive <= startDate) {
            throw new Error('Outer fold boundaries must be regular-session dates before the frozen cutoff: ' + foldId);
        }
        const preOuter = developmentDates.filter((date) => date < startDate);
        const tuneCount = Math.floor(preOuter.length * ratios.tune);
        const calibrationCount = Math.floor(preOuter.length * ratios.calibration);
        const policyCount = Math.floor(preOuter.length * ratios.policy);
        const fitCount = preOuter.length - tuneCount - calibrationCount - policyCount;
        const counts = { fit: fitCount, tune: tuneCount, calibration: calibrationCount, policy: policyCount };
        if (ROLES.some((role) => counts[role] < 1)) throw new Error('Insufficient pre-outer sessions for nested split: ' + foldId);
        const splitRanges = [];
        let offset = 0;
        for (const role of ROLES) {
            const count = counts[role];
            const slice = preOuter.slice(offset, offset + count);
            const endBoundary = preOuter[offset + count] || startDate;
            const withEnd = slice.map((date) => ({ date, nextDate: null }));
            if (withEnd.length) withEnd[withEnd.length - 1].nextDate = endBoundary;
            splitRanges.push(buildSplitBlock(role, withEnd, { foldId }));
            offset += count;
        }
        const outerDates = developmentDates.filter((date) => date >= startDate && date < endDateExclusive);
        if (!outerDates.length) throw new Error('Outer fold has no calendar sessions: ' + foldId);
        const outerRows = outerDates.map((date) => ({ date, nextDate: null }));
        outerRows[outerRows.length - 1].nextDate = endDateExclusive;
        return {
            id: foldId,
            historicalWindowStatus: 'reused_prior_report_period',
            outerUsedForNewSelection: false,
            innerSplits: splitRanges,
            modelSelectionRoles: {
                tune: 'candidate and configuration selection only',
                calibration: 'probability calibration only; not base-model fitting',
                policy: 'trade policy/threshold selection only; not base-model fitting',
                refit: 'fit plus tune may be refit after selection; calibration, policy, and outer roles stay excluded'
            },
            outerValidation: buildSplitBlock('outer-validation', outerRows, { foldId, outer: true })
        };
    });
    const boundaries = folds.flatMap((fold) => [...fold.innerSplits, fold.outerValidation]).map((block) => ({
        foldId: block.foldId, splitId: block.id, role: block.role,
        nextSplitStart: block.endTimestampExclusive,
        purgeRule: 'labelEndAt < nextSplitStart (strict); equality is purged'
    }));
    return {
        schemaVersion: 'private-short-term-nested-fold-schedule-v1',
        createdAt,
        status: 'calendar_schedule_ready_event_level_purge_pending',
        timezone: TIMEZONE,
        sessionBoundary: '09:30 America/New_York; date ranges are start-inclusive/end-exclusive complete sessions',
        developmentCutoffExclusive: cutoffExclusive,
        innerSessionRatios: ratios,
        remainderAllocation: 'floor tune/calibration/policy session counts; assign all rounding remainder to fit',
        sharedCalendarBoundariesAcrossSymbols: true,
        featureRule: 'featureCutoffAt <= signalAt; event generator must reject future-derived or incomplete features',
        purgeRule: 'labelEndAt must be strictly earlier than the next split start; signals with outcomes crossing a split or session/data gap are excluded with a reason',
        boundaries,
        outerUsedForNewSelection: false,
        outerMetricsAllowedFor: 'procedure evaluation only; never select a candidate/configuration',
        historicalOuterWindowsAlreadySeen: true,
        futureEvaluationStart: {
            status: 'pending_candidate_freeze',
            rule: 'freeze at the first unseen completed Alpaca SIP 5-minute bar after candidate artifact freeze; do not reuse the historical May 2026 holdout'
        },
        folds
    };
}

function assessEventForBlock(event, block) {
    const signal = Date.parse(event?.signalAt || '');
    const featureCutoff = Date.parse(event?.featureCutoffAt || '');
    const labelEnd = Date.parse(event?.labelEndAt || '');
    const start = Date.parse(block?.startTimestamp || '');
    const end = Date.parse(block?.endTimestampExclusive || '');
    if (![signal, featureCutoff, labelEnd, start, end].every(Number.isFinite)) return { eligible: false, reasonCode: 'timestamp_missing_or_invalid' };
    if (signal < start || signal >= end) return { eligible: false, reasonCode: 'signal_outside_split' };
    if (featureCutoff > signal) return { eligible: false, reasonCode: 'feature_after_signal' };
    if (labelEnd < signal) return { eligible: false, reasonCode: 'label_end_before_signal' };
    if (labelEnd >= end) return { eligible: false, reasonCode: 'label_crosses_split_boundary' };
    const sessionDate = (timestamp) => {
        const parts = Object.fromEntries(NY_DATE_PARTS.formatToParts(new Date(timestamp)).map((part) => [part.type, part.value]));
        return `${parts.year}-${parts.month}-${parts.day}`;
    };
    if (sessionDate(signal) !== sessionDate(labelEnd)) return { eligible: false, reasonCode: 'label_crosses_session' };
    if (event.contiguousBars === undefined) return { eligible: false, reasonCode: 'contiguity_status_missing' };
    if (event.contiguousBars !== true) return { eligible: false, reasonCode: 'incomplete_or_gapped_bars' };
    return { eligible: true, reasonCode: null };
}

function readJson(root, relativePath) {
    return JSON.parse(fs.readFileSync(path.resolve(root, relativePath), 'utf8'));
}

function buildScheduleFromFrozenInputs({ root = path.resolve(__dirname, '../../..'), createdAt = new Date().toISOString() } = {}) {
    const protocol = readJson(root, 'data/ta/model-improvement/protocol-v1.json');
    const snapshot = readJson(root, 'data/ta/model-improvement/source-snapshot.json');
    const audit = readJson(root, 'data/ta/model-improvement/dataset-audit-v3.json');
    const report = readJson(root, EXPERIMENT_REPORT);
    const calendar = readJson(root, BASE_DIRECTORY + '/calendar.json');
    if (protocol.source?.developmentCutoffExclusive !== CUTOFF_EXCLUSIVE || audit.status !== 'pass'
        || audit.developmentCutoffExclusive !== CUTOFF_EXCLUSIVE || !Array.isArray(report.results?.folds)
        || report.results.folds.length !== 6) throw new Error('Frozen protocol, T18 audit, or reviewed outer windows do not match');
    const snapshotFiles = new Map((snapshot.files || []).map((file) => [file.path, file]));
    for (const relativePath of [EXPERIMENT_REPORT, BASE_DIRECTORY + '/calendar.json']) {
        const frozen = snapshotFiles.get(relativePath);
        if (!frozen || sha256File(path.resolve(root, relativePath)) !== frozen.sha256) {
            throw new Error('Frozen split input hash mismatch: ' + relativePath);
        }
    }
    const windows = report.results.folds.map((fold, index) => ({
        id: `fold-${index + 1}`,
        startDate: fold.validationStartDate,
        endDateExclusive: fold.validationEndDateExclusive
    }));
    const schedule = buildNestedFoldSchedule({
        sessionDates: calendar.map((session) => session.date),
        outerWindows: windows,
        ratios: protocol.splits?.innerSessionFractions,
        cutoffExclusive: protocol.source.developmentCutoffExclusive,
        createdAt
    });
    schedule.protocolVersion = protocol.protocolVersion;
    schedule.sourceHashes = {
        protocolSha256: sha256File(path.resolve(root, 'data/ta/model-improvement/protocol-v1.json')),
        reviewedOuterBoundariesPath: EXPERIMENT_REPORT,
        reviewedOuterBoundariesSha256: snapshotFiles.get(EXPERIMENT_REPORT).sha256,
        exchangeCalendarPath: BASE_DIRECTORY + '/calendar.json',
        exchangeCalendarSha256: snapshotFiles.get(BASE_DIRECTORY + '/calendar.json').sha256
    };
    schedule.outerBoundaryMetricUse = 'Only validationStartDate/validationEndDateExclusive were read from the prior report; its metrics were ignored.';
    return schedule;
}

function writeSchedule(root, schedule) {
    const output = path.resolve(root, 'data/ta/model-improvement/folds-v1.json');
    fs.writeFileSync(output, JSON.stringify(schedule, null, 2) + '\n', { flag: 'wx' });
    return output;
}

function main(argv = process.argv.slice(2)) {
    const rootIndex = argv.indexOf('--root');
    const root = rootIndex >= 0 ? path.resolve(argv[rootIndex + 1] || '') : path.resolve(__dirname, '../../..');
    const schedule = buildScheduleFromFrozenInputs({ root });
    const output = writeSchedule(root, schedule);
    process.stdout.write(JSON.stringify({ status: schedule.status, outerFolds: schedule.folds.length,
        innerSessionCounts: schedule.folds.map((fold) => ({ id: fold.id, splits: fold.innerSplits.map((item) => ({ role: item.role, sessions: item.sessionCount })),
            outerSessions: fold.outerValidation.sessionCount })),
        futureEvaluationStart: schedule.futureEvaluationStart.status,
        output: path.relative(root, output).split(path.sep).join('/') }, null, 2) + '\n');
}

if (require.main === module) {
    try { main(); } catch (error) {
        process.stderr.write((error.stack || error.message || String(error)) + '\n');
        process.exitCode = 1;
    }
}

module.exports = { assessEventForBlock, buildNestedFoldSchedule, buildScheduleFromFrozenInputs, utcEpochForZonedWallTime };
