'use strict';

const swingTrade = require('../swingTrade');
const { findConfirmedPivots } = require('./patterns');

const ATR_PERIOD = 14;
const BAR_INTERVAL_MS = 5 * 60 * 1000;
const BREAKOUT_LOOKBACK = 20;
const BREAKOUT_DISTANCE_ATR = 0.1;
const RETEST_MAX_BARS = 6;
const RETEST_DISTANCE_ATR = 0.25;
const EMA_PULLBACK_DISTANCE_ATR = 0.25;
const PULLBACK_LOOKBACK = 3;
const REJECTION_PIVOT_WIDTH = 5;
const REJECTION_MAX_PIVOT_AGE = 50;
const STOP_BUFFER_ATR = 0.1;
const TARGET_R_MULTIPLE = 1.5;
const ZONED_ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/i;
const UNZONED_ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?)?$/;
const STRICT_ZONED_ISO_TIMESTAMP = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|([+-])(\d{2}):(\d{2}))$/i;
const MAX_DATE_MILLIS = 8.64e15;

const SETUP_ORDER = { breakout_retest: 0, trend_pullback: 1, level_rejection: 2 };

function asFinitePrice(value) {
    if ((typeof value !== 'number' && typeof value !== 'string') || String(value).trim() === '') return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
}

function getTimestamp(bar) {
    return bar.timestamp ?? bar.date ?? bar.time ?? null;
}

function timestampMillis(value) {
    if (typeof value === 'number' && Number.isSafeInteger(value) && Math.abs(value) <= MAX_DATE_MILLIS - BAR_INTERVAL_MS) return value;
    if (typeof value !== 'string' || !value.trim()) return null;
    if (!ZONED_ISO_TIMESTAMP.test(value)) return null;
    const parts = STRICT_ZONED_ISO_TIMESTAMP.exec(value);
    if (!parts) return null;
    const [, yearText, monthText, dayText, hourText, minuteText, secondText, fractionText, zone, , offsetHourText, offsetMinuteText] = parts;
    const year = Number(yearText), month = Number(monthText), day = Number(dayText);
    const hour = Number(hourText), minute = Number(minuteText), second = Number(secondText || 0);
    const offsetHour = Number(offsetHourText || 0), offsetMinute = Number(offsetMinuteText || 0);
    const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    if (month < 1 || month > 12 || day < 1 || day > daysInMonth[month - 1] || hour > 23 || minute > 59 || second > 59 ||
        (fractionText && fractionText.length > 3 && /[1-9]/.test(fractionText.slice(3))) ||
        (zone.toUpperCase() !== 'Z' && (offsetHour > 23 || offsetMinute > 59))) return null;
    const parsed = Date.parse(value);
    return Number.isSafeInteger(parsed) && Math.abs(parsed) <= MAX_DATE_MILLIS - BAR_INTERVAL_MS ? parsed : null;
}

function timestampFailureReason(value) {
    return typeof value === 'string' && UNZONED_ISO_TIMESTAMP.test(value) ? 'timestamp_timezone_required' : 'invalid_timestamp';
}

function closeTimestamp(value) {
    const timestamp = timestampMillis(value);
    return timestamp == null ? null : new Date(timestamp + BAR_INTERVAL_MS).toISOString();
}

function makeResult(events, rejections, closedBarCount) {
    const byTime = (item) => item.confirmationIndex ?? item.timeoutIndex ?? item.index ?? -1;
    events.sort((a, b) => byTime(a) - byTime(b) || SETUP_ORDER[a.type] - SETUP_ORDER[b.type] || a.side.localeCompare(b.side));
    rejections.sort((a, b) => byTime(a) - byTime(b) || String(a.reason).localeCompare(String(b.reason)) || String(a.side || '').localeCompare(String(b.side || '')));
    const eventsByType = {}, rejectionsByReason = {};
    for (const event of events) eventsByType[event.type] = (eventsByType[event.type] || 0) + 1;
    for (const rejection of rejections) rejectionsByReason[rejection.reason] = (rejectionsByReason[rejection.reason] || 0) + 1;
    return {
        events,
        rejections,
        stats: {
            closedBarCount,
            analyzedBarCount: closedBarCount,
            eventCount: events.length,
            rejectionCount: rejections.length,
            eventsByType,
            rejectionsByReason
        }
    };
}

function validateClosedPrefix(bars, closedBarCount) {
    if (!Array.isArray(bars)) return { reason: 'bars_array_required' };
    if (!Number.isInteger(closedBarCount)) return { reason: 'closed_bar_count_required' };
    if (closedBarCount < 1 || closedBarCount > bars.length) return { reason: 'invalid_closed_bar_count' };

    let previousTimestamp = null;
    for (let index = 0; index < closedBarCount; index++) {
        const bar = bars[index];
        if (!bar || bar.complete === false || bar.isComplete === false || bar.closed === false) {
            return { reason: 'incomplete_closed_bar', index };
        }
        const declaredInterval = bar.interval ?? bar.timeframe;
        if (declaredInterval != null && !['5m', '5min'].includes(String(declaredInterval).trim().toLowerCase())) {
            return { reason: 'unsupported_interval', index };
        }
        const open = asFinitePrice(bar.open), high = asFinitePrice(bar.high), low = asFinitePrice(bar.low), close = asFinitePrice(bar.close);
        if ([open, high, low, close].some((value) => value == null) || Math.min(open, high, low, close) <= 0 ||
            high < Math.max(open, close) || low > Math.min(open, close) || high < low) {
            return { reason: 'invalid_ohlc', index };
        }
        const timestampValue = getTimestamp(bar);
        const timestamp = timestampMillis(timestampValue);
        if (timestamp == null) return { reason: timestampFailureReason(timestampValue), index };
        if (timestamp % BAR_INTERVAL_MS !== 0) return { reason: 'timestamp_not_interval_aligned', index };
        if (previousTimestamp != null && timestamp <= previousTimestamp) return { reason: 'non_chronological_bars', index };
        previousTimestamp = timestamp;
    }
    return null;
}

function levelKey(type, side, anchorIndex, level) {
    return `${type}:${side}:${anchorIndex}:${Number(level).toString()}`;
}

function invalidationRule(side) {
    return side === 'long' ? 'close_at_or_below_level' : 'close_at_or_above_level';
}

function crossesInvalidation(side, close, level) {
    return side === 'long' ? close <= level : close >= level;
}

function heapPush(heap, item, precedes) {
    let index = heap.length;
    heap.push(item);
    while (index > 0) {
        const parentIndex = (index - 1) >> 1;
        if (!precedes(item, heap[parentIndex])) break;
        heap[index] = heap[parentIndex];
        index = parentIndex;
    }
    heap[index] = item;
}

function heapPop(heap, precedes) {
    if (!heap.length) return null;
    const first = heap[0], last = heap.pop();
    if (heap.length) {
        let index = 0;
        while (true) {
            const left = index * 2 + 1, right = left + 1;
            if (left >= heap.length) break;
            let child = left;
            if (right < heap.length && precedes(heap[right], heap[left])) child = right;
            if (!precedes(heap[child], last)) break;
            heap[index] = heap[child];
            index = child;
        }
        heap[index] = last;
    }
    return first;
}

function invalidateRearms(side, close, heap, activeRearms, precedes) {
    while (heap.length) {
        const candidate = heap[0];
        const invalidated = side === 'long' ? close <= candidate.level : close >= candidate.level;
        if (!invalidated) break;
        heapPop(heap, precedes);
        const active = activeRearms.get(candidate.key);
        if (active && active.generation === candidate.generation) activeRearms.delete(candidate.key);
    }
}

function makeEvent({ type, side, bars, atr, anchor, confirmationIndex, level, windowStartIndex, windowEndIndex, breakoutIndex }) {
    const signalBar = bars[confirmationIndex];
    const signalAtr = atr[confirmationIndex];
    if (!Number.isFinite(signalAtr) || signalAtr <= 0) {
        return { rejection: { reason: 'signal_atr_unavailable', type, side, confirmationIndex } };
    }
    const window = bars.slice(windowStartIndex, windowEndIndex + 1);
    if (!window.length || window.length !== windowEndIndex - windowStartIndex + 1) {
        return { rejection: { reason: 'setup_window_incomplete', type, side, confirmationIndex } };
    }
    const extreme = side === 'long'
        ? Math.min(...window.map((bar) => Number(bar.low)))
        : Math.max(...window.map((bar) => Number(bar.high)));
    const stop = extreme + (side === 'long' ? -1 : 1) * STOP_BUFFER_ATR * signalAtr;
    const plannedEntry = Number(signalBar.close);
    const initialRisk = Math.abs(plannedEntry - stop);
    if (!Number.isFinite(initialRisk) || initialRisk <= 0 || (side === 'long' ? stop >= plannedEntry : stop <= plannedEntry)) {
        return {
            rejection: {
                reason: 'nonpositive_initial_risk', type, side, anchorIndex: anchor.index,
                confirmationIndex, level
            }
        };
    }
    const anchorTimestamp = getTimestamp(bars[anchor.index]);
    const confirmationTimestamp = getTimestamp(signalBar);
    const key = levelKey(type, side, anchor.index, level);
    const formulas = {
        stop: side === 'long'
            ? `min(low[${windowStartIndex}..${windowEndIndex}]) - ${STOP_BUFFER_ATR}*ATR${ATR_PERIOD}[${confirmationIndex}]`
            : `max(high[${windowStartIndex}..${windowEndIndex}]) + ${STOP_BUFFER_ATR}*ATR${ATR_PERIOD}[${confirmationIndex}]`,
        plannedEntry: `close[${confirmationIndex}]`,
        initialRisk: 'abs(plannedEntry - stop)',
        target: `plannedEntry ${side === 'long' ? '+' : '-'} ${TARGET_R_MULTIPLE}*initialRisk`
    };
    const event = {
        type,
        side,
        anchorIndex: anchor.index,
        anchorBarStartTimestamp: anchorTimestamp,
        anchorPrice: anchor.price,
        anchorConfirmationIndex: anchor.confirmedAt ?? anchor.index,
        anchorConfirmationTimestamp: closeTimestamp(getTimestamp(bars[anchor.confirmedAt ?? anchor.index])),
        level,
        confirmationIndex,
        confirmationBarStartTimestamp: confirmationTimestamp,
        confirmationTimestamp: closeTimestamp(confirmationTimestamp),
        signalIndex: confirmationIndex,
        signalBarStartTimestamp: confirmationTimestamp,
        signalTimestamp: closeTimestamp(confirmationTimestamp),
        setupWindowStartIndex: windowStartIndex,
        setupWindowEndIndex: windowEndIndex,
        plannedEntry,
        stop,
        initialRisk,
        target: plannedEntry + (side === 'long' ? 1 : -1) * TARGET_R_MULTIPLE * initialRisk,
        invalidationLevel: level,
        invalidationRule: invalidationRule(side),
        rearmKey: key,
        formulas
    };
    if (breakoutIndex != null) {
        event.breakoutIndex = breakoutIndex;
        event.breakoutBarStartTimestamp = getTimestamp(bars[breakoutIndex]);
        event.breakoutConfirmationTimestamp = closeTimestamp(getTimestamp(bars[breakoutIndex]));
    }
    return { event };
}

function buildShortTermSetups({ interval, bars, closedBarCount, tickSize } = {}) {
    const normalizedInterval = typeof interval === 'string' ? interval.trim().toLowerCase() : '';
    if (!normalizedInterval) {
        return makeResult([], [{ reason: 'interval_required' }], Number.isInteger(closedBarCount) ? closedBarCount : 0);
    }
    if (!['5m', '5min'].includes(normalizedInterval)) {
        return makeResult([], [{ reason: 'unsupported_interval' }], Number.isInteger(closedBarCount) ? closedBarCount : 0);
    }
    const invalidInput = validateClosedPrefix(bars, closedBarCount);
    if (invalidInput) return makeResult([], [{ reason: invalidInput.reason, ...(invalidInput.index == null ? {} : { index: invalidInput.index }) }], Number.isInteger(closedBarCount) ? closedBarCount : 0);
    if (tickSize != null && (!Number.isFinite(tickSize) || tickSize <= 0)) {
        return makeResult([], [{ reason: 'invalid_tick_size' }], closedBarCount);
    }

    const completedBars = bars.slice(0, closedBarCount).map((bar) => ({
        ...bar,
        open: Number(bar.open), high: Number(bar.high), low: Number(bar.low), close: Number(bar.close)
    }));
    const closes = completedBars.map((bar) => bar.close);
    const ema20 = swingTrade.ema(closes, 20);
    const ema50 = swingTrade.ema(closes, 50);
    const atr = swingTrade.atr(completedBars, ATR_PERIOD);
    const pivots = findConfirmedPivots(completedBars, REJECTION_PIVOT_WIDTH);
    const events = [], rejections = [], pendingBreakouts = new Map(), activeRearms = new Map();
    const longRearmHeap = [], shortRearmHeap = [];
    const longPrecedes = (a, b) => a.level > b.level || (a.level === b.level && a.generation < b.generation);
    const shortPrecedes = (a, b) => a.level < b.level || (a.level === b.level && a.generation < b.generation);
    let rearmGeneration = 0, nextPivotIndex = REJECTION_PIVOT_WIDTH;
    let latestConfirmedLow = null, latestConfirmedHigh = null;

    const emit = (spec) => {
        const result = makeEvent({ ...spec, bars: completedBars, atr });
        if (result.rejection) rejections.push(result.rejection);
        if (!result.event) return;
        events.push(result.event);
        const active = { side: result.event.side, level: result.event.invalidationLevel, generation: ++rearmGeneration };
        activeRearms.set(result.event.rearmKey, active);
        const heap = active.side === 'long' ? longRearmHeap : shortRearmHeap;
        heapPush(heap, { key: result.event.rearmKey, level: active.level, generation: active.generation }, active.side === 'long' ? longPrecedes : shortPrecedes);
    };

    for (let index = 0; index < completedBars.length; index++) {
        const close = completedBars[index].close;
        while (nextPivotIndex < completedBars.length && nextPivotIndex + REJECTION_PIVOT_WIDTH <= index) {
            if (pivots.low[nextPivotIndex]) latestConfirmedLow = pivots.low[nextPivotIndex];
            if (pivots.high[nextPivotIndex]) latestConfirmedHigh = pivots.high[nextPivotIndex];
            nextPivotIndex++;
        }
        invalidateRearms('long', close, longRearmHeap, activeRearms, longPrecedes);
        invalidateRearms('short', close, shortRearmHeap, activeRearms, shortPrecedes);

        for (const [key, pending] of pendingBreakouts) {
            if (index <= pending.breakoutIndex) continue;
            const age = index - pending.breakoutIndex;
            const bar = completedBars[index];
            const atrNow = atr[index];
            if (!Number.isFinite(atrNow) || atrNow <= 0) continue;
            const wickDistance = pending.side === 'long'
                ? Math.abs(bar.low - pending.level)
                : Math.abs(bar.high - pending.level);
            const nearLevel = wickDistance <= RETEST_DISTANCE_ATR * atrNow;
            const closesBackBeyond = pending.side === 'long' ? bar.close > pending.level : bar.close < pending.level;
            if (nearLevel && closesBackBeyond) {
                emit({
                    type: 'breakout_retest', side: pending.side, anchor: pending.anchor,
                    confirmationIndex: index, level: pending.level, windowStartIndex: pending.breakoutIndex,
                    windowEndIndex: index, breakoutIndex: pending.breakoutIndex
                });
                pendingBreakouts.delete(key);
                continue;
            }
            if (crossesInvalidation(pending.side, bar.close, pending.level)) {
                rejections.push({ reason: 'breakout_retest_invalidated', type: 'breakout_retest', side: pending.side,
                    anchorIndex: pending.anchor.index, breakoutIndex: pending.breakoutIndex, timeoutIndex: index, level: pending.level });
                pendingBreakouts.delete(key);
                continue;
            }
            if (age >= RETEST_MAX_BARS) {
                rejections.push({ reason: 'breakout_retest_timeout', type: 'breakout_retest', side: pending.side,
                    anchorIndex: pending.anchor.index, breakoutIndex: pending.breakoutIndex, timeoutIndex: index, level: pending.level });
                pendingBreakouts.delete(key);
            }
        }

        if (index >= BREAKOUT_LOOKBACK && Number.isFinite(atr[index]) && atr[index] > 0) {
            const prior = completedBars.slice(index - BREAKOUT_LOOKBACK, index);
            const highLevel = Math.max(...prior.map((bar) => bar.high));
            const lowLevel = Math.min(...prior.map((bar) => bar.low));
            const highAnchorIndex = index - BREAKOUT_LOOKBACK + prior.findIndex((bar) => bar.high === highLevel);
            const lowAnchorIndex = index - BREAKOUT_LOOKBACK + prior.findIndex((bar) => bar.low === lowLevel);
            const current = completedBars[index];
            const candidates = [
                { side: 'long', level: highLevel, anchorIndex: highAnchorIndex, triggered: current.close >= highLevel + BREAKOUT_DISTANCE_ATR * atr[index] },
                { side: 'short', level: lowLevel, anchorIndex: lowAnchorIndex, triggered: current.close <= lowLevel - BREAKOUT_DISTANCE_ATR * atr[index] }
            ];
            for (const candidate of candidates) {
                if (!candidate.triggered) continue;
                const key = levelKey('breakout_retest', candidate.side, candidate.anchorIndex, candidate.level);
                if (activeRearms.has(key) || pendingBreakouts.has(key)) continue;
                pendingBreakouts.set(key, {
                    side: candidate.side,
                    level: candidate.level,
                    breakoutIndex: index,
                    anchor: { index: candidate.anchorIndex, price: candidate.level, confirmedAt: candidate.anchorIndex }
                });
            }
        }

        if (Number.isFinite(ema20[index]) && Number.isFinite(ema50[index]) && Number.isFinite(ema20[index - PULLBACK_LOOKBACK])) {
            const current = completedBars[index], previous = completedBars[index - 1];
            const longTrend = ema20[index] > ema50[index] && ema20[index] - ema20[index - PULLBACK_LOOKBACK] > 0;
            const shortTrend = ema20[index] < ema50[index] && ema20[index] - ema20[index - PULLBACK_LOOKBACK] < 0;
            const sides = [
                { side: 'long', trend: longTrend, recovery: current.close > ema20[index] && current.close > previous.high },
                { side: 'short', trend: shortTrend, recovery: current.close < ema20[index] && current.close < previous.low }
            ];
            for (const candidate of sides) {
                if (!candidate.trend || !candidate.recovery) continue;
                const touches = [];
                for (let touchIndex = index - PULLBACK_LOOKBACK; touchIndex < index; touchIndex++) {
                    if (!Number.isFinite(ema20[touchIndex]) || !Number.isFinite(atr[touchIndex]) || atr[touchIndex] <= 0) continue;
                    const touchBar = completedBars[touchIndex];
                    const distance = touchBar.low > ema20[touchIndex]
                        ? touchBar.low - ema20[touchIndex]
                        : touchBar.high < ema20[touchIndex] ? ema20[touchIndex] - touchBar.high : 0;
                    if (distance <= EMA_PULLBACK_DISTANCE_ATR * atr[touchIndex]) touches.push(touchIndex);
                }
                if (!touches.length) continue;
                const touchIndex = touches.at(-1);
                const level = ema20[touchIndex];
                const key = levelKey('trend_pullback', candidate.side, touchIndex, level);
                if (activeRearms.has(key)) continue;
                emit({
                    type: 'trend_pullback', side: candidate.side,
                    anchor: { index: touchIndex, price: level, confirmedAt: touchIndex },
                    confirmationIndex: index, level, windowStartIndex: index - PULLBACK_LOOKBACK,
                    windowEndIndex: index
                });
            }
        }

        if (Number.isFinite(atr[index]) && atr[index] > 0) {
            const sides = [
                { side: 'long', point: latestConfirmedLow, wick: 'low' },
                { side: 'short', point: latestConfirmedHigh, wick: 'high' }
            ];
            for (const candidate of sides) {
                const point = candidate.point && index - candidate.point.index <= REJECTION_MAX_PIVOT_AGE ? candidate.point : null;
                if (!point) continue;
                const bar = completedBars[index];
                const wickDistance = Math.abs(bar[candidate.wick] - point.price);
                if (wickDistance > RETEST_DISTANCE_ATR * atr[index]) continue;
                const closesAway = candidate.side === 'long' ? bar.close > point.price : bar.close < point.price;
                if (!closesAway) continue;
                const body = Math.abs(bar.close - bar.open);
                const wick = candidate.side === 'long'
                    ? Math.min(bar.open, bar.close) - bar.low
                    : bar.high - Math.max(bar.open, bar.close);
                if (body === 0) {
                    if (tickSize == null) {
                        rejections.push({ reason: 'tick_size_required_for_zero_body', type: 'level_rejection', side: candidate.side,
                            anchorIndex: point.index, confirmationIndex: index, level: point.price });
                        continue;
                    }
                    if (wick < tickSize) continue;
                } else if (wick < body) continue;
                const key = levelKey('level_rejection', candidate.side, point.index, point.price);
                if (activeRearms.has(key)) continue;
                emit({
                    type: 'level_rejection', side: candidate.side,
                    anchor: { index: point.index, price: point.price, confirmedAt: point.confirmedAt },
                    confirmationIndex: index, level: point.price, windowStartIndex: point.index,
                    windowEndIndex: index
                });
            }
        }
    }

    return makeResult(events, rejections, closedBarCount);
}

module.exports = { buildShortTermSetups };
