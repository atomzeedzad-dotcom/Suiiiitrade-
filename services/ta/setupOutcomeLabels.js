'use strict';

const { calculateNetR } = require('./setupExecutionCosts');

const BAR_INTERVAL_MS = 5 * 60 * 1000;
const HORIZON_BARS = Object.freeze([3, 6]);
const COST_SCENARIOS_BPS = Object.freeze([0, 5, 10]);

function finite(value) {
    return typeof value === 'number' && Number.isFinite(value);
}

function timestampMs(bar) {
    const value = bar?.timestamp ?? bar?.date ?? bar?.time;
    if (typeof value === 'number') return Number.isSafeInteger(value) ? value : NaN;
    if (typeof value !== 'string' || !/(?:Z|[+-]\d{2}:\d{2})$/i.test(value)) return NaN;
    const parsed = Date.parse(value);
    return Number.isSafeInteger(parsed) ? parsed : NaN;
}

function iso(ms) {
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function validateTradePlan(event) {
    if (!event || !['long', 'short'].includes(event.side)) throw new TypeError('event side must be long or short');
    for (const key of ['plannedEntry', 'stop', 'target', 'initialRisk']) {
        if (!finite(event[key]) || event[key] <= 0) throw new RangeError(`event ${key} must be finite and positive`);
    }
    const expectedRisk = Math.abs(event.plannedEntry - event.stop);
    const tolerance = Number.EPSILON * Math.max(1, Math.abs(event.plannedEntry), Math.abs(event.stop)) * 8;
    if (Math.abs(expectedRisk - event.initialRisk) > tolerance || expectedRisk <= 0) {
        throw new RangeError('event initial risk must equal the planned entry-to-stop distance');
    }
    if (event.side === 'long' ? !(event.stop < event.plannedEntry && event.target > event.plannedEntry)
        : !(event.target < event.plannedEntry && event.stop > event.plannedEntry)) {
        throw new RangeError('event stop and target must be on the correct side of the planned entry');
    }
    const index = event.confirmationIndex ?? event.signalIndex;
    if (!Number.isInteger(index) || index < 0) throw new RangeError('event confirmation index is invalid');
    return index;
}

function validateBar(bar, index, previousTimestamp = null) {
    const timestamp = timestampMs(bar);
    if (!bar || !Number.isSafeInteger(timestamp) || timestamp % BAR_INTERVAL_MS !== 0) {
        throw new RangeError(`bar ${index} timestamp must be five-minute aligned`);
    }
    if (previousTimestamp != null && timestamp <= previousTimestamp) {
        throw new RangeError(`bar ${index} timestamp must be strictly chronological`);
    }
    const { open, high, low, close } = bar;
    if (![open, high, low, close].every(finite) || Math.min(open, high, low, close) <= 0
        || high < Math.max(open, close) || low > Math.min(open, close) || high < low) {
        throw new RangeError(`bar ${index} has invalid OHLC`);
    }
    if (typeof bar.sessionDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(bar.sessionDate)) {
        throw new RangeError(`bar ${index} needs an exchange session date`);
    }
    return timestamp;
}

function validateBars(bars, event, signalIndex, sessionLastIndex) {
    if (!Array.isArray(bars) || signalIndex >= bars.length) throw new RangeError('bars must include the signal bar');
    const signalBar = bars[signalIndex], signalTimestamp = validateBar(signalBar, signalIndex);
    const confirmationTimestamp = event.confirmationTimestamp == null ? signalTimestamp + BAR_INTERVAL_MS : Date.parse(event.confirmationTimestamp);
    if (!Number.isSafeInteger(confirmationTimestamp) || confirmationTimestamp !== signalTimestamp + BAR_INTERVAL_MS) {
        throw new RangeError('event confirmation timestamp must equal signal bar start plus five minutes');
    }
    if (sessionLastIndex != null && (!Number.isInteger(sessionLastIndex) || sessionLastIndex < signalIndex
        || sessionLastIndex >= bars.length || bars[sessionLastIndex].sessionDate !== signalBar.sessionDate)) {
        throw new RangeError('sessionLastIndex must identify a bar on the signal session at or after the signal');
    }
    return { signalBar, signalTimestamp, signalCloseTimestamp: confirmationTimestamp, sessionDate: signalBar.sessionDate };
}

function noFill(horizonBars, outcomeReason, labelEndAt) {
    return {
        status: 'no_fill', executed: false, horizonBars, horizonMinutes: horizonBars * 5,
        scheduledEntryAt: null, entryAt: null, actualEntry: null, exitAt: null, exitBarStartAt: null,
        exitBarIndex: null, exitPrice: null, labelEndAt,
        outcomeReason, grossR: 0, netRByCost: { '0': 0, '5': 0, '10': 0 },
        targetNetPositiveByCost: { '0': false, '5': false, '10': false }, targetNetPositive: false,
        targetBeforeStop: null, maeR: null, mfeR: null, includeInExecutedWinRate: false,
        costAppliedOnce: false, costSource: 'no_fill_zero_outcome'
    };
}

function censored(horizonBars, outcomeReason, labelEndAt, fields = {}) {
    return {
        status: 'censored', executed: fields.executed === true, horizonBars, horizonMinutes: horizonBars * 5,
        scheduledEntryAt: fields.scheduledEntryAt ?? null, entryAt: fields.entryAt ?? null,
        actualEntry: fields.actualEntry ?? null, exitAt: null, exitBarStartAt: null, exitBarIndex: null, exitPrice: null,
        labelEndAt, outcomeReason, grossR: null, netRByCost: { '0': null, '5': null, '10': null },
        targetNetPositiveByCost: { '0': null, '5': null, '10': null }, targetNetPositive: null,
        targetBeforeStop: null, maeR: null, mfeR: null, includeInExecutedWinRate: false,
        costAppliedOnce: false, costSource: 'unknown_censored_outcome'
    };
}

function isStopTouched(side, bar, stop) { return side === 'long' ? bar.low <= stop : bar.high >= stop; }
function isTargetTouched(side, bar, target) { return side === 'long' ? bar.high >= target : bar.low <= target; }
function stopGapped(side, open, stop) { return side === 'long' ? open <= stop : open >= stop; }
function targetGapped(side, open, target) { return side === 'long' ? open >= target : open <= target; }

function labelSetupOutcome({ bars, event, horizonBars, sessionLastIndex = null } = {}) {
    if (!HORIZON_BARS.includes(horizonBars)) throw new RangeError('horizonBars must be 3 or 6 (15 or 30 minutes)');
    const signalIndex = validateTradePlan(event);
    const { signalBar, signalTimestamp, signalCloseTimestamp, sessionDate } = validateBars(bars, event, signalIndex, sessionLastIndex);
    const nextIndex = signalIndex + 1;

    if (sessionLastIndex === signalIndex) return noFill(horizonBars, 'no_fill_session_end_before_entry', iso(signalCloseTimestamp));
    if (nextIndex >= bars.length) {
        return censored(horizonBars, 'censored_missing_next_bar_unknown', iso(signalCloseTimestamp));
    }
    const entryBar = bars[nextIndex], entryStart = validateBar(entryBar, nextIndex, signalTimestamp);
    if (entryBar.sessionDate !== sessionDate) {
        return sessionLastIndex === signalIndex
            ? noFill(horizonBars, 'no_fill_session_end_before_entry', iso(signalCloseTimestamp))
            : censored(horizonBars, 'censored_session_close_bar_missing', iso(signalCloseTimestamp));
    }
    if (entryStart !== signalCloseTimestamp) {
        return noFill(horizonBars, 'no_fill_next_bar_gap', iso(entryStart));
    }
    const scheduledEntryAt = iso(entryStart);
    const { side, plannedEntry, stop, target, initialRisk } = event;
    const actualEntry = entryBar.open;
    if (stopGapped(side, actualEntry, stop)) {
        return noFill(horizonBars, 'no_fill_entry_gap_through_stop', scheduledEntryAt);
    }
    if (targetGapped(side, actualEntry, target)) {
        return noFill(horizonBars, 'no_fill_entry_gap_through_target', scheduledEntryAt);
    }

    const desiredExitIndex = nextIndex + horizonBars - 1;
    let exitIndex = desiredExitIndex, outcomeReason = 'timeout';
    if (sessionLastIndex != null && desiredExitIndex > sessionLastIndex) {
        exitIndex = sessionLastIndex;
        outcomeReason = 'session_close';
    } else if (desiredExitIndex >= bars.length) {
        exitIndex = bars.length - 1;
    }

    let exitPrice = null, outcomeEndIndex = null, targetBeforeStop = false;
    let maximumAdverse = 0, maximumFavorable = 0;
    let previousTimestamp = signalTimestamp;
    for (let index = nextIndex; index <= exitIndex; index++) {
        const bar = bars[index], timestamp = validateBar(bar, index, previousTimestamp);
        if (bar.sessionDate !== sessionDate) {
            return censored(horizonBars, 'censored_session_close_bar_missing', iso(previousTimestamp + BAR_INTERVAL_MS), {
                executed: true, scheduledEntryAt, entryAt: scheduledEntryAt, actualEntry
            });
        }
        if (index > nextIndex && timestamp !== previousTimestamp + BAR_INTERVAL_MS) {
            return censored(horizonBars, 'censored_data_gap', iso(previousTimestamp + BAR_INTERVAL_MS), {
                executed: true, scheduledEntryAt, entryAt: scheduledEntryAt, actualEntry
            });
        }
        previousTimestamp = timestamp;
        const adverse = side === 'long' ? Math.max(0, actualEntry - bar.low) : Math.max(0, bar.high - actualEntry);
        const favorable = side === 'long' ? Math.max(0, bar.high - actualEntry) : Math.max(0, actualEntry - bar.low);
        maximumAdverse = Math.max(maximumAdverse, adverse);
        maximumFavorable = Math.max(maximumFavorable, favorable);

        if (stopGapped(side, bar.open, stop)) {
            exitPrice = bar.open;
            outcomeReason = index === nextIndex ? 'stop_gap_after_entry' : 'stop_gap';
            outcomeEndIndex = index;
            break;
        }
        const touchedStop = isStopTouched(side, bar, stop), touchedTarget = isTargetTouched(side, bar, target);
        if (touchedStop && touchedTarget) {
            exitPrice = stop;
            outcomeReason = 'stop_and_target_same_bar_stop_first';
            outcomeEndIndex = index;
            break;
        }
        if (touchedStop) {
            exitPrice = stop;
            outcomeReason = 'stop_hit';
            outcomeEndIndex = index;
            break;
        }
        if (touchedTarget) {
            exitPrice = target;
            outcomeReason = 'target_hit';
            targetBeforeStop = true;
            outcomeEndIndex = index;
            break;
        }
    }

    if (outcomeEndIndex == null && exitIndex < desiredExitIndex && outcomeReason === 'timeout') {
        return censored(horizonBars, 'censored_insufficient_future_bars', iso(previousTimestamp + BAR_INTERVAL_MS), {
            executed: true, scheduledEntryAt, entryAt: scheduledEntryAt, actualEntry
        });
    }
    if (outcomeEndIndex == null) outcomeEndIndex = exitIndex;
    if (exitPrice == null) exitPrice = bars[outcomeEndIndex].close;
    const netRByCost = {}, targetNetPositiveByCost = {};
    for (const bps of COST_SCENARIOS_BPS) {
        const costResult = calculateNetR({ side, entryPrice: actualEntry, exitPrice, initialRiskPerShare: initialRisk, roundTripBps: bps });
        netRByCost[String(bps)] = costResult.netR;
        targetNetPositiveByCost[String(bps)] = costResult.netR > 0;
    }
    const exitBar = bars[outcomeEndIndex], exitAt = iso(timestampMs(exitBar) + BAR_INTERVAL_MS);
    return {
        status: 'executed', executed: true, horizonBars, horizonMinutes: horizonBars * 5,
        scheduledEntryAt, entryAt: scheduledEntryAt, actualEntry,
        exitAt, exitBarStartAt: iso(timestampMs(exitBar)), exitBarIndex: outcomeEndIndex, exitPrice,
        labelEndAt: exitAt, outcomeReason, grossR: Number((((side === 'long' ? 1 : -1) * (exitPrice - actualEntry)) / initialRisk).toFixed(12)),
        netRByCost, targetNetPositiveByCost, targetNetPositive: targetNetPositiveByCost['5'],
        targetBeforeStop, maeR: Number((maximumAdverse / initialRisk).toFixed(12)), mfeR: Number((maximumFavorable / initialRisk).toFixed(12)),
        includeInExecutedWinRate: true, costAppliedOnce: true, costSource: 'declared_all_in_round_trip_scenario',
        excursionMethod: 'full_ohlc_exit_bar_envelope'
    };
}

module.exports = { BAR_INTERVAL_MS, COST_SCENARIOS_BPS, HORIZON_BARS, labelSetupOutcome };
