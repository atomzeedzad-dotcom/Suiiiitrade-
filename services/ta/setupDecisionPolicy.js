'use strict';

const DEFAULT_THRESHOLD_GRID = Object.freeze([0.50, 0.55, 0.60, 0.65, 0.70, 0.75, 0.80, 0.85, 0.90]);
const DEFAULT_MIN_GROUP_EVENTS = 100;
const DEFAULT_MIN_GROUP_SESSIONS = 20;
const DEFAULT_MIN_SELECTED_EXECUTED = 100;
const DEFAULT_MIN_SELECTED_SESSIONS = 20;
const EPSILON = 1e-12;
const COST_SCENARIOS_BPS = Object.freeze([0, 5, 10]);

function finiteProbability(value, name = 'probability') {
    if (!Number.isFinite(value) || value < 0 || value > 1) throw new RangeError(`${name} must be finite and within [0, 1]`);
}

function logit(probability) {
    const p = Math.max(1e-12, Math.min(1 - 1e-12, probability));
    return Math.log(p / (1 - p));
}

function sigmoid(value) {
    if (value >= 35) return 1;
    if (value <= -35) return 0;
    return 1 / (1 + Math.exp(-value));
}

function stableLogLoss(probability, target) {
    const p = Math.max(1e-15, Math.min(1 - 1e-15, probability));
    return -(target ? Math.log(p) : Math.log1p(-p));
}

function calibrationObjective(rows, slope, intercept) {
    let loss = 0;
    for (const row of rows) loss += stableLogLoss(sigmoid(slope * logit(row.probability) + intercept), row.target);
    return loss / rows.length;
}

function validateProbabilityRows(rows, { requireIdentity = false } = {}) {
    if (!Array.isArray(rows)) throw new TypeError('probability rows must be an array');
    const ids = new Set();
    for (const row of rows) {
        if (!row || typeof row !== 'object') throw new TypeError('probability row must be an object');
        finiteProbability(row.probability);
        if (row.target !== 0 && row.target !== 1) throw new RangeError('probability target must be binary');
        if (requireIdentity) {
            if (typeof row.eventId !== 'string' || !row.eventId || ids.has(row.eventId)) throw new Error('eventId must be present and unique');
            ids.add(row.eventId);
        }
    }
    return true;
}

/** Fit a Platt-style sigmoid to calibration-role predictions only. Coefficients are transient. */
function fitSigmoidCalibrator(rows, { maxIterations = 100, tolerance = 1e-9 } = {}) {
    validateProbabilityRows(rows);
    if (!Number.isInteger(maxIterations) || maxIterations < 1 || !Number.isFinite(tolerance) || tolerance <= 0) {
        throw new RangeError('calibrator convergence settings are invalid');
    }
    const positives = rows.reduce((sum, row) => sum + row.target, 0);
    const negatives = rows.length - positives;
    const diagnostic = { method: 'sigmoid_platt', sourceRole: 'calibration', sampleCount: rows.length,
        positiveCount: positives, negativeCount: negatives, iterations: 0, status: 'uncalibrated',
        reasonCode: null, rawLogLoss: rows.length ? calibrationObjective(rows, 1, 0) : null,
        calibratedLogLoss: null };
    const fallback = (reasonCode) => ({ ...diagnostic, status: 'uncalibrated', reasonCode,
        slope: 1, intercept: 0, calibratedLogLoss: diagnostic.rawLogLoss });
    if (positives === 0 || negatives === 0) return fallback('calibration_split_missing_class');
    if (rows.length < 3) return fallback('calibration_split_too_small');

    let slope = 1, intercept = 0;
    let loss = calibrationObjective(rows, slope, intercept);
    for (let iteration = 1; iteration <= maxIterations; iteration++) {
        let gSlope = 0, gIntercept = 0, hSlope = 0, hCross = 0, hIntercept = 0;
        for (const row of rows) {
            const x = logit(row.probability);
            const p = sigmoid(slope * x + intercept);
            const residual = p - row.target;
            const variance = Math.max(1e-15, p * (1 - p));
            gSlope += residual * x;
            gIntercept += residual;
            hSlope += variance * x * x;
            hCross += variance * x;
            hIntercept += variance;
        }
        const determinant = hSlope * hIntercept - hCross * hCross;
        if (!Number.isFinite(determinant) || determinant <= 1e-18) return fallback('calibration_hessian_singular');
        const deltaSlope = (hIntercept * gSlope - hCross * gIntercept) / determinant;
        const deltaIntercept = (hSlope * gIntercept - hCross * gSlope) / determinant;
        if (!Number.isFinite(deltaSlope) || !Number.isFinite(deltaIntercept)) return fallback('calibration_non_finite_step');
        if (Math.max(Math.abs(deltaSlope), Math.abs(deltaIntercept)) <= tolerance) {
            diagnostic.iterations = iteration - 1;
            return { ...diagnostic, status: 'calibrated', reasonCode: null, slope, intercept,
                calibratedLogLoss: loss };
        }

        let scale = 1, accepted = false;
        while (scale >= 1 / 1024) {
            const candidateSlope = slope - scale * deltaSlope;
            const candidateIntercept = intercept - scale * deltaIntercept;
            if (Math.abs(candidateSlope) <= 100 && Math.abs(candidateIntercept) <= 100) {
                const candidateLoss = calibrationObjective(rows, candidateSlope, candidateIntercept);
                if (Number.isFinite(candidateLoss) && candidateLoss < loss - 1e-15) {
                    slope = candidateSlope;
                    intercept = candidateIntercept;
                    loss = candidateLoss;
                    accepted = true;
                    break;
                }
            }
            scale /= 2;
        }
        if (!accepted) {
            const gradientNorm = Math.max(Math.abs(gSlope), Math.abs(gIntercept)) / rows.length;
            if (gradientNorm <= tolerance) {
                diagnostic.iterations = iteration - 1;
                return { ...diagnostic, status: 'calibrated', reasonCode: null, slope, intercept,
                    calibratedLogLoss: loss };
            }
            return fallback('calibration_optimizer_stalled');
        }
        diagnostic.iterations = iteration;
        if (Math.max(Math.abs(scale * deltaSlope), Math.abs(scale * deltaIntercept)) <= tolerance) {
            return { ...diagnostic, status: 'calibrated', reasonCode: null, slope, intercept,
                calibratedLogLoss: loss };
        }
    }
    return fallback('calibration_max_iterations');
}

function applySigmoidCalibrator(probability, calibrator) {
    finiteProbability(probability);
    if (!calibrator || calibrator.status !== 'calibrated') return probability;
    if (!Number.isFinite(calibrator.slope) || !Number.isFinite(calibrator.intercept)) throw new TypeError('calibrator parameters are invalid');
    return sigmoid(calibrator.slope * logit(probability) + calibrator.intercept);
}

function probabilityMetrics(rows, probabilityFor = (row) => row.probability) {
    if (!rows.length) return { count: 0, brier: null, logLoss: null, reliabilityBins: [] };
    let brier = 0, logLoss = 0;
    const bins = Array.from({ length: 10 }, (_, index) => ({ index, lowerInclusive: index / 10,
        upperExclusive: (index + 1) / 10, count: 0, positives: 0, probabilitySum: 0 }));
    for (const row of rows) {
        const probability = probabilityFor(row);
        finiteProbability(probability, 'calibrated probability');
        brier += (probability - row.target) ** 2;
        logLoss += stableLogLoss(probability, row.target);
        const binIndex = Math.min(9, Math.floor(probability * 10));
        const bin = bins[binIndex];
        bin.count++;
        bin.positives += row.target;
        bin.probabilitySum += probability;
    }
    return { count: rows.length, brier: brier / rows.length, logLoss: logLoss / rows.length,
        reliabilityBins: bins.map((bin) => ({ ...bin, meanPredictedProbability: bin.count ? bin.probabilitySum / bin.count : null,
            observedPositiveRate: bin.count ? bin.positives / bin.count : null })) };
}

function groupSupport(rows, field, { minEvents = DEFAULT_MIN_GROUP_EVENTS, minSessions = DEFAULT_MIN_GROUP_SESSIONS } = {}) {
    const groups = new Map();
    for (const row of rows) {
        const value = row[field];
        if (typeof value !== 'string' || !value) throw new Error(`policy row is missing ${field}`);
        if (!groups.has(value)) groups.set(value, { value, eventIds: [], sessions: new Set() });
        const group = groups.get(value);
        group.eventIds.push(row.eventId);
        group.sessions.add(row.sessionDate);
    }
    return new Map([...groups].map(([value, group]) => [value, {
        value, events: group.eventIds.length, sessions: group.sessions.size,
        supported: group.eventIds.length >= minEvents && group.sessions.size >= minSessions,
        minEvents, minSessions
    }]));
}

function selectedExecutedGroupSupport(rows, field, { minExecutedTrades = DEFAULT_MIN_GROUP_EVENTS,
    minSessions = DEFAULT_MIN_GROUP_SESSIONS } = {}) {
    const support = groupSupport(rows.filter((row) => row.status === 'executed'), field,
        { minEvents: minExecutedTrades, minSessions });
    const values = [...new Set(rows.map((row) => row[field]))];
    return new Map(values.map((value) => [value, support.get(value) || {
        value, events: 0, sessions: 0, supported: false, minEvents: minExecutedTrades, minSessions
    }]));
}

function validatePolicyRows(rows, { expectedHorizonMinutes } = {}) {
    validateProbabilityRows(rows, { requireIdentity: true });
    const ids = new Set();
    for (const row of rows) {
        if (!/^[A-Z][A-Z0-9.-]{0,14}$/.test(row.symbol || '') || !/^\d{4}-\d{2}-\d{2}$/.test(row.sessionDate || '')
            || !Number.isFinite(Date.parse(row.signalAt || '')) || !row.setupId || !['long', 'short'].includes(row.side)
            || !['executed', 'no_fill'].includes(row.status) || !Number.isInteger(row.horizonMinutes)
            || expectedHorizonMinutes !== undefined && row.horizonMinutes !== expectedHorizonMinutes) {
            throw new Error('policy row identity or setup fields are invalid');
        }
        if (ids.has(row.eventId)) throw new Error(`duplicate policy event: ${row.eventId}`);
        ids.add(row.eventId);
        if (!row.netRByCost || !row.targetNetPositiveByCost) throw new Error('policy row is missing frozen cost outcomes');
        for (const bps of COST_SCENARIOS_BPS) {
            const netR = row.netRByCost[String(bps)];
            const target = row.targetNetPositiveByCost[String(bps)];
            if (!Number.isFinite(netR) || target !== Number(netR > 0)) throw new Error(`policy row cost-${bps} outcome is invalid`);
            if (row.status === 'no_fill' && (netR !== 0 || target !== 0)) throw new Error('no-fill policy outcome must be zero at all declared costs');
        }
        if (row.status === 'executed') {
            const exitAt = Date.parse(row.exitAt || ''), labelEndAt = Date.parse(row.labelEndAt || ''), signalAt = Date.parse(row.signalAt);
            if (!Number.isFinite(exitAt) || !Number.isFinite(labelEndAt) || exitAt < signalAt || labelEndAt < exitAt) {
                throw new Error('executed policy row requires valid exitAt and labelEndAt for position scheduling');
            }
        } else if (row.exitAt != null && row.exitAt !== '') throw new Error('no-fill row must not occupy a position');
    }
    return true;
}

function xorshift32(seed) {
    let state = seed >>> 0;
    if (state === 0) state = 0x9e3779b9;
    return () => {
        state ^= state << 13;
        state ^= state >>> 17;
        state ^= state << 5;
        return (state >>> 0) / 0x100000000;
    };
}

function quantile(values, probability) {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const index = (sorted.length - 1) * probability;
    const lower = Math.floor(index), upper = Math.ceil(index);
    return sorted[lower] + (sorted[upper] - sorted[lower]) * (index - lower);
}

function blockBootstrapLower95(selectedRows, { blockSessions = 20, resamples = 2000, seed = 20261005,
    sessionDates = null } = {}) {
    if (!Number.isInteger(blockSessions) || blockSessions < 1 || !Number.isInteger(resamples) || resamples < 1
        || !Number.isSafeInteger(seed) || seed < 0) throw new RangeError('block bootstrap configuration is invalid');
    if (!selectedRows.length) return { lower95: null, upper95: null, pointEstimate: null,
        sessions: 0, blockSessions, resamples, seed };
    const bySession = new Map();
    for (const row of selectedRows) {
        if (!bySession.has(row.sessionDate)) bySession.set(row.sessionDate, []);
        bySession.get(row.sessionDate).push(row.netRByCost['5']);
    }
    const sessions = [...new Set(sessionDates || bySession.keys())].sort();
    const pointEstimate = selectedRows.reduce((sum, row) => sum + row.netRByCost['5'], 0) / selectedRows.length;
    if (sessions.length < blockSessions * 2) return { lower95: null, upper95: null, pointEstimate,
        sessions: sessions.length, blockSessions, resamples, seed, reasonCode: 'fewer_than_two_complete_blocks' };
    const random = xorshift32(seed);
    const distribution = new Array(resamples);
    for (let sample = 0; sample < resamples; sample++) {
        let sum = 0, sampledSessions = 0, eventCount = 0;
        while (sampledSessions < sessions.length) {
            const start = Math.floor(random() * (sessions.length - blockSessions + 1));
            for (let index = 0; index < blockSessions && sampledSessions < sessions.length; index++, sampledSessions++) {
                const values = bySession.get(sessions[start + index]) || [];
                for (const netR of values) sum += netR;
                eventCount += values.length;
            }
        }
        distribution[sample] = eventCount ? sum / eventCount : 0;
    }
    return { lower95: quantile(distribution, 0.025), upper95: quantile(distribution, 0.975), pointEstimate,
        sessions: sessions.length, blockSessions, resamples, seed };
}

function scheduleThresholdRows(rows, calibratedProbabilities, threshold, supportedSides, supportedSetups) {
    const ordered = rows.map((row, index) => ({ row, index, probability: calibratedProbabilities[index] }))
        .sort((a, b) => Date.parse(a.row.signalAt) - Date.parse(b.row.signalAt)
            || a.row.symbol.localeCompare(b.row.symbol) || a.row.eventId.localeCompare(b.row.eventId));
    const busyUntil = new Map();
    const selected = [], decisions = [];
    let suppressed = 0, unsupportedSide = 0, unsupportedSetup = 0, belowThreshold = 0;
    for (const item of ordered) {
        const { row, probability } = item;
        let actionReason = 'threshold_pass';
        if (threshold == null) actionReason = 'policy_no_trade';
        else if (probability < threshold) actionReason = 'below_threshold';
        else if (!supportedSides.get(row.side)?.supported) { actionReason = 'unsupported_side'; unsupportedSide++; }
        else if (!supportedSetups.get(row.setupId)?.supported) { actionReason = 'unsupported_setup'; unsupportedSetup++; }
        else if (row.status === 'executed' && (busyUntil.get(`${row.symbol}|${row.horizonMinutes}`) || -Infinity) > Date.parse(row.signalAt)) {
            actionReason = 'position_open';
            suppressed++;
        }
        if (actionReason === 'below_threshold') belowThreshold++;
        const take = actionReason === 'threshold_pass';
        const decision = { eventId: row.eventId, symbol: row.symbol, sessionDate: row.sessionDate,
            signalAt: row.signalAt, setupId: row.setupId, side: row.side, status: row.status,
            rawProbability: row.probability, calibratedProbability: probability, threshold,
            action: take ? 'take' : 'no_trade', actionReason };
        decisions.push(decision);
        if (!take) continue;
        selected.push(row);
        if (row.status === 'executed') busyUntil.set(`${row.symbol}|${row.horizonMinutes}`, Date.parse(row.exitAt));
    }
    return { selected, decisions, schedulerSuppressed: suppressed, unsupportedSide, unsupportedSetup, belowThreshold };
}

function scheduleThresholdWithGroupSupport(rows, calibratedProbabilities, threshold, {
    minGroupExecutedTrades = DEFAULT_MIN_GROUP_EVENTS, minGroupSessions = DEFAULT_MIN_GROUP_SESSIONS
} = {}) {
    let supportedSides = new Map([...new Set(rows.map((row) => row.side))].map((side) => [side, { supported: true }]));
    let supportedSetups = new Map([...new Set(rows.map((row) => row.setupId))].map((setupId) => [setupId, { supported: true }]));
    const maxIterations = supportedSides.size + supportedSetups.size + 2;
    let schedule = null, iterations = 0;
    for (; iterations < maxIterations; iterations++) {
        schedule = scheduleThresholdRows(rows, calibratedProbabilities, threshold, supportedSides, supportedSetups);
        const nextSides = selectedExecutedGroupSupport(schedule.selected, 'side', {
            minExecutedTrades: minGroupExecutedTrades, minSessions: minGroupSessions
        });
        const nextSetups = selectedExecutedGroupSupport(schedule.selected, 'setupId', {
            minExecutedTrades: minGroupExecutedTrades, minSessions: minGroupSessions
        });
        const changed = [...new Set([...supportedSides.keys(), ...nextSides.keys()])]
            .some((key) => supportedSides.get(key)?.supported !== nextSides.get(key)?.supported)
            || [...new Set([...supportedSetups.keys(), ...nextSetups.keys()])]
                .some((key) => supportedSetups.get(key)?.supported !== nextSetups.get(key)?.supported);
        supportedSides = nextSides;
        supportedSetups = nextSetups;
        if (!changed) {
            schedule = scheduleThresholdRows(rows, calibratedProbabilities, threshold, supportedSides, supportedSetups);
            return { ...schedule, supportedSides, supportedSetups, groupSupportIterations: iterations + 1 };
        }
    }
    throw new Error('policy group support did not converge; returning no policy decision');
}

function summarizeSelected(selected, allRows, bootstrapOptions = {}) {
    const executed = selected.filter((row) => row.status === 'executed');
    const noFill = selected.filter((row) => row.status === 'no_fill');
    const sessions = new Set(selected.map((row) => row.sessionDate));
    const policySessions = new Set(allRows.map((row) => row.sessionDate));
    const ev = selected.length ? selected.reduce((sum, row) => sum + row.netRByCost['5'], 0) / selected.length : null;
    const ci = blockBootstrapLower95(selected, { ...bootstrapOptions,
        sessionDates: bootstrapOptions.sessionDates || allRows.map((row) => row.sessionDate) });
    const wins = executed.filter((row) => row.netRByCost['5'] > 0).length;
    return { selectedEvents: selected.length, selectedExecutedTrades: executed.length, selectedNoFill: noFill.length,
        selectedSessions: sessions.size, coverage: allRows.length ? selected.length / allRows.length : 0,
        policySessions: policySessions.size,
        executedTradesPerPolicySession: policySessions.size ? executed.length / policySessions.size : 0,
        winRateExecuted: executed.length ? wins / executed.length : null,
        noFillRateSelected: selected.length ? noFill.length / selected.length : null,
        netEvPerSelectedEventR: ev, lower95BlockCiNetEvR: ci.lower95, upper95BlockCiNetEvR: ci.upper95,
        blockBootstrap: ci, turnover: executed.length };
}

function groupDiagnostics(selected, field, allRows, { minEvents = DEFAULT_MIN_GROUP_EVENTS, minSessions = DEFAULT_MIN_GROUP_SESSIONS,
    bootstrap = {} } = {}) {
    const policyObservations = groupSupport(allRows, field, { minEvents: 1, minSessions: 1 });
    const groups = new Map();
    for (const row of selected) {
        if (!groups.has(row[field])) groups.set(row[field], []);
        groups.get(row[field]).push(row);
    }
    return [...policyObservations.values()].sort((a, b) => a.value.localeCompare(b.value)).map((item) => {
        const rows = groups.get(item.value) || [];
        const executed = rows.filter((row) => row.status === 'executed');
        const sessions = new Set(executed.map((row) => row.sessionDate)).size;
        const enough = executed.length >= minEvents && sessions >= minSessions;
        return { value: item.value, policyEventObservations: item.events, policySessionsObserved: item.sessions,
            minSelectedExecutedTrades: minEvents, minSelectedSessions: minSessions, supported: enough,
            selectedEvents: rows.length, selectedExecutedTrades: executed.length,
            selectedSessions: sessions, status: enough ? 'supported' : 'insufficient_support',
            netEvPerSelectedEventR: enough && rows.length ? rows.reduce((sum, row) => sum + row.netRByCost['5'], 0) / rows.length : null,
            lower95BlockCiNetEvR: enough ? blockBootstrapLower95(rows, { ...bootstrap,
                sessionDates: allRows.map((row) => row.sessionDate) }).lower95 : null };
    });
}

function evaluatePolicySplit(rows, calibrator, { thresholdGrid = DEFAULT_THRESHOLD_GRID,
    minGroupEvents = DEFAULT_MIN_GROUP_EVENTS, minGroupSessions = DEFAULT_MIN_GROUP_SESSIONS,
    minSelectedExecutedTrades = DEFAULT_MIN_SELECTED_EXECUTED,
    minSelectedSessions = DEFAULT_MIN_SELECTED_SESSIONS,
    blockSessions = 20, bootstrapResamples = 2000, seed = 20261005 } = {}) {
    validatePolicyRows(rows);
    if (!Array.isArray(thresholdGrid) || !thresholdGrid.length || thresholdGrid.some((value) => !Number.isFinite(value) || value < 0 || value > 1)) {
        throw new RangeError('threshold grid must contain finite probabilities');
    }
    const uniqueThresholds = [...new Set(thresholdGrid)].sort((a, b) => a - b);
    const calibrated = rows.map((row) => ({ ...row, calibratedProbability: applySigmoidCalibrator(row.probability, calibrator) }));
    const bootstrapBase = { blockSessions, resamples: bootstrapResamples, seed };
    const candidates = uniqueThresholds.map((threshold) => {
        const schedule = scheduleThresholdWithGroupSupport(calibrated, calibrated.map((row) => row.calibratedProbability), threshold,
            { minGroupExecutedTrades: minGroupEvents, minGroupSessions });
        const summary = summarizeSelected(schedule.selected, rows, bootstrapBase);
        const supportPass = summary.selectedExecutedTrades >= minSelectedExecutedTrades
            && summary.selectedSessions >= minSelectedSessions;
        const evPass = summary.lower95BlockCiNetEvR != null && summary.lower95BlockCiNetEvR > 0;
        return { threshold, status: supportPass && evPass ? 'eligible' : 'rejected',
            rejectionReasons: [...(!supportPass ? ['insufficient_selected_support'] : []),
                ...(!evPass ? [summary.lower95BlockCiNetEvR == null ? 'block_ci_unavailable' : 'net_ev_lower95_ci_not_positive'] : [])],
            summary, schedulerSuppressed: schedule.schedulerSuppressed, unsupportedSideRows: schedule.unsupportedSide,
            unsupportedSetupRows: schedule.unsupportedSetup, groupSupportIterations: schedule.groupSupportIterations };
    });
    const eligible = candidates.filter((candidate) => candidate.status === 'eligible')
        .sort((a, b) => b.summary.lower95BlockCiNetEvR - a.summary.lower95BlockCiNetEvR
            || a.summary.turnover - b.summary.turnover || a.threshold - b.threshold);
    const chosen = eligible[0] || null;
    const finalSchedule = scheduleThresholdWithGroupSupport(calibrated, calibrated.map((row) => row.calibratedProbability),
        chosen?.threshold ?? null, { minGroupExecutedTrades: minGroupEvents, minGroupSessions });
    const selectedSummary = summarizeSelected(finalSchedule.selected, rows, bootstrapBase);
    const policyStatus = chosen ? 'selected' : 'no_trade';
    const groupOptions = { minEvents: minGroupEvents, minSessions: minGroupSessions, bootstrap: bootstrapBase };
    return {
        status: policyStatus,
        threshold: chosen?.threshold ?? null,
        costBps: 5,
        thresholdGrid: uniqueThresholds,
        thresholdSelectionRule: 'highest_positive_lower95_block_ci; tie_lower_turnover_then_lower_threshold',
        thresholdMeaning: 'predicted calibrated probability; an 80% threshold is not an observed 80% win rate',
        supportRule: { minSelectedExecutedTrades, minSelectedSessions, minGroupSelectedExecutedTrades: minGroupEvents,
            minGroupSelectedSessions: minGroupSessions,
            groupSupportBasis: 'policy-role selections after calibrated threshold and one-position scheduler; executed trades and their distinct sessions',
            unsupportedGroupAction: 'no_trade' },
        inputRows: rows.length,
        probabilityMetrics: {
            raw: probabilityMetrics(rows),
            calibrated: probabilityMetrics(calibrated, (row) => row.calibratedProbability)
        },
        selected: selectedSummary,
        candidates,
        scheduler: { policy: 'one_open_position_per_symbol_per_horizon_until_frozen_exitAt',
            suppressedSignals: finalSchedule.schedulerSuppressed, belowThresholdSignals: finalSchedule.belowThreshold,
            unsupportedSideSignals: finalSchedule.unsupportedSide, unsupportedSetupSignals: finalSchedule.unsupportedSetup,
            tieOrder: 'signalAt,symbol,eventId', groupSupportIterations: finalSchedule.groupSupportIterations },
        groupDiagnostics: { bySide: groupDiagnostics(finalSchedule.selected, 'side', rows, groupOptions),
            bySetup: groupDiagnostics(finalSchedule.selected, 'setupId', rows, groupOptions) },
        decisions: finalSchedule.decisions
    };
}

function calibratorArtifactDiagnostics(calibrator) {
    if (!calibrator || typeof calibrator !== 'object') throw new TypeError('calibrator diagnostics are required');
    const { slope, intercept, ...diagnostics } = calibrator;
    return diagnostics;
}

module.exports = {
    DEFAULT_MIN_GROUP_EVENTS, DEFAULT_MIN_GROUP_SESSIONS, DEFAULT_MIN_SELECTED_EXECUTED,
    DEFAULT_MIN_SELECTED_SESSIONS, DEFAULT_THRESHOLD_GRID, applySigmoidCalibrator,
    blockBootstrapLower95, calibratorArtifactDiagnostics, evaluatePolicySplit,
    fitSigmoidCalibrator, groupSupport, probabilityMetrics, validatePolicyRows
};
