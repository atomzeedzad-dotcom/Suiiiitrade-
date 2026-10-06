'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const swing = require('../services/swingTrade');

function timestampAt(index) {
    return new Date(Date.UTC(2024, 0, 2, 14, 30) + index * 5 * 60 * 1000).toISOString();
}

function barsWithLongBreakoutRetest() {
    const bars = Array.from({ length: 30 }, (_, i) => ({
        date: timestampAt(i), interval: '5m',
        open: 100, high: 101, low: 99, close: 100
    }));
    bars.push(
        { date: timestampAt(30), interval: '5m', open: 101, high: 101.6, low: 100.8, close: 101.3 },
        { date: timestampAt(31), interval: '5m', open: 101.2, high: 101.6, low: 101.05, close: 101.15 }
    );
    return bars;
}

function flatBars(count, { close = 100, high = close + 1, low = close - 1 } = {}) {
    return Array.from({ length: count }, (_, i) => ({
        date: timestampAt(i), interval: '5m',
        open: close, high, low, close
    }));
}

function barsWithBreakoutRetest(side) {
    const bars = flatBars(30);
    if (side === 'long') {
        bars.push(
            { date: timestampAt(30), interval: '5m', open: 101, high: 101.6, low: 100.8, close: 101.3 },
            { date: timestampAt(31), interval: '5m', open: 101.2, high: 101.6, low: 101.05, close: 101.15 }
        );
    } else {
        bars.push(
            { date: timestampAt(30), interval: '5m', open: 98.9, high: 99.2, low: 98.5, close: 98.7 },
            { date: timestampAt(31), interval: '5m', open: 98.7, high: 98.95, low: 98.4, close: 98.8 }
        );
    }
    return bars;
}

function barsWithPullback(side, touchIndex = 77) {
    const bars = Array.from({ length: 80 }, (_, i) => {
        const close = side === 'long' ? 100 + 0.08 * i : 120 - 0.08 * i;
        return {
            date: timestampAt(i), interval: '5m',
            open: side === 'long' ? close - 0.04 : close + 0.04,
            high: close + 0.25, low: close - 0.25, close
        };
    });
    const ema20 = swing.ema(bars.map((bar) => bar.close), 20);
    if (side === 'long') {
        bars[touchIndex].low = ema20[touchIndex];
        bars[79].close = bars[78].high + 0.1;
        bars[79].open = bars[79].close - 0.04;
        bars[79].high = bars[79].close + 0.25;
        bars[79].low = bars[79].close - 0.25;
    } else {
        bars[touchIndex].high = ema20[touchIndex];
        bars[79].close = bars[78].low - 0.1;
        bars[79].open = bars[79].close + 0.04;
        bars[79].high = bars[79].close + 0.25;
        bars[79].low = bars[79].close - 0.25;
    }
    return { bars, touchIndex };
}

function barsWithPivotRejection(side, count = 27) {
    const bars = flatBars(count);
    bars[20] = side === 'long'
        ? { ...bars[20], low: 97 }
        : { ...bars[20], high: 103 };
    const signal = side === 'long'
        ? { ...bars[26], open: 99, high: 99.5, low: 97.2, close: 99.2 }
        : { ...bars[26], open: 101, high: 102.8, low: 100.5, close: 100.8 };
    bars[26] = signal;
    return bars;
}

function callShortTermSetups(input) {
    let api;
    try {
        api = require('../services/ta/shortTermSetups');
    } catch (error) {
        if (error.code === 'MODULE_NOT_FOUND') assert.fail('shortTermSetups module is not implemented yet');
        throw error;
    }
    assert.equal(typeof api.buildShortTermSetups, 'function');
    return api.buildShortTermSetups(input);
}

function buildShortTermSetups(input) {
    return callShortTermSetups({ interval: '5m', ...input });
}

function closeTime(timestamp) {
    return new Date(Date.parse(timestamp) + 5 * 60 * 1000).toISOString();
}

test('long breakout signals only at retest confirmation and derives signal-time risk levels', () => {
    const bars = barsWithLongBreakoutRetest();
    const result = buildShortTermSetups({ bars, closedBarCount: bars.length });
    const event = result.events.find((item) => item.type === 'breakout_retest' && item.side === 'long');
    const atr = swing.atr(bars, 14).at(-1);

    assert.ok(event);
    assert.equal(event.breakoutIndex, 30);
    assert.equal(event.confirmationIndex, 31);
    assert.equal(event.confirmationBarStartTimestamp, bars[31].date);
    assert.equal(event.confirmationTimestamp, closeTime(bars[31].date));
    assert.equal(event.breakoutBarStartTimestamp, bars[30].date);
    assert.equal(event.breakoutConfirmationTimestamp, closeTime(bars[30].date));
    assert.equal(event.plannedEntry, bars[31].close);
    assert.equal(event.stop, 100.8 - 0.1 * atr);
    assert.equal(event.initialRisk, event.plannedEntry - event.stop);
    assert.equal(event.target, event.plannedEntry + 1.5 * event.initialRisk);
});

test('breakout/retest contracts are symmetric for shorts', () => {
    const bars = barsWithBreakoutRetest('short');
    const result = buildShortTermSetups({ bars, closedBarCount: bars.length });
    const event = result.events.find((item) => item.type === 'breakout_retest' && item.side === 'short');
    const atr = swing.atr(bars, 14).at(-1);

    assert.ok(event);
    assert.equal(event.breakoutIndex, 30);
    assert.equal(event.confirmationIndex, 31);
    assert.equal(event.plannedEntry, bars[31].close);
    assert.equal(event.stop, 99.2 + 0.1 * atr);
    assert.equal(event.initialRisk, event.stop - event.plannedEntry);
    assert.equal(event.target, event.plannedEntry - 1.5 * event.initialRisk);
});

test('trend pullback uses prior touch and recovery close for both directions', () => {
    for (const side of ['long', 'short']) {
        const { bars, touchIndex } = barsWithPullback(side);
        const result = buildShortTermSetups({ bars, closedBarCount: bars.length });
        const event = result.events.find((item) => item.type === 'trend_pullback' && item.side === side);
        const atr = swing.atr(bars, 14).at(-1);
        const window = bars.slice(76, 80);
        const extreme = side === 'long'
            ? Math.min(...window.map((bar) => bar.low))
            : Math.max(...window.map((bar) => bar.high));
        const expectedStop = extreme + (side === 'long' ? -1 : 1) * 0.1 * atr;

        assert.ok(event, `${side} pullback should signal`);
        assert.equal(event.anchorIndex, touchIndex);
        assert.equal(event.confirmationIndex, 79);
        assert.equal(event.plannedEntry, bars[79].close);
        assert.equal(event.stop, expectedStop);
        assert.equal(event.initialRisk, Math.abs(event.plannedEntry - expectedStop));
        assert.equal(event.target, event.plannedEntry + (side === 'long' ? 1 : -1) * 1.5 * event.initialRisk);
    }
});

test('trend pullback suppresses the same anchor while it remains active', () => {
    const { bars, touchIndex } = barsWithPullback('long', 78);
    const followup = bars[79];
    bars.push({
        date: timestampAt(80), interval: '5m',
        open: followup.close + 0.02, high: followup.high + 0.15,
        low: followup.close + 0.01, close: followup.high + 0.1
    });
    const result = buildShortTermSetups({ bars, closedBarCount: bars.length });
    const events = result.events.filter((item) => item.type === 'trend_pullback' && item.side === 'long' && item.anchorIndex === touchIndex);

    assert.deepEqual(events.map((item) => item.confirmationIndex), [79]);
});

test('trend pullback re-arms its anchor after an invalidating close', () => {
    const { bars, touchIndex } = barsWithPullback('long', 78);
    const first = bars[79];
    const ema = swing.ema(bars.map((bar) => bar.close), 20);
    const anchoredLevel = ema[touchIndex];
    bars.push(
        {
            date: timestampAt(80), interval: '5m',
            open: anchoredLevel - 0.45, high: anchoredLevel - 0.3,
            low: anchoredLevel - 0.7, close: anchoredLevel - 0.5
        },
        {
            date: timestampAt(81), interval: '5m',
            open: first.close - 0.1, high: first.close + 0.15,
            low: first.close - 0.15, close: first.close + 0.1
        }
    );
    const result = buildShortTermSetups({ bars, closedBarCount: bars.length });
    const events = result.events.filter((item) => item.type === 'trend_pullback' && item.side === 'long' && item.anchorIndex === touchIndex);

    assert.deepEqual(events.map((item) => item.confirmationIndex), [79, 81]);
    assert.equal(events[0].rearmKey, events[1].rearmKey);
});

test('level rejection uses a confirmed wing-five pivot and is symmetric', () => {
    for (const side of ['long', 'short']) {
        const bars = barsWithPivotRejection(side);
        const result = buildShortTermSetups({ bars, closedBarCount: bars.length });
        const event = result.events.find((item) => item.type === 'level_rejection' && item.side === side);
        const atr = swing.atr(bars, 14).at(26);
        const window = bars.slice(20, 27);
        const extreme = side === 'long'
            ? Math.min(...window.map((bar) => bar.low))
            : Math.max(...window.map((bar) => bar.high));
        const expectedStop = extreme + (side === 'long' ? -1 : 1) * 0.1 * atr;

        assert.ok(event, `${side} rejection should signal`);
        assert.equal(event.anchorIndex, 20);
        assert.equal(event.anchorConfirmationIndex, 25);
        assert.equal(event.confirmationIndex, 26);
        assert.equal(event.anchorBarStartTimestamp, bars[20].date);
        assert.equal(event.anchorConfirmationTimestamp, closeTime(bars[25].date));
        assert.equal(event.confirmationBarStartTimestamp, bars[26].date);
        assert.equal(event.confirmationTimestamp, closeTime(bars[26].date));
        assert.equal(event.stop, expectedStop);
        assert.equal(event.initialRisk, Math.abs(event.plannedEntry - expectedStop));
        assert.equal(event.target, event.plannedEntry + (side === 'long' ? 1 : -1) * 1.5 * event.initialRisk);
        assert.equal(event.formulas.initialRisk, 'abs(plannedEntry - stop)');
        assert.ok(event.rearmKey);
        assert.ok(event.invalidationRule);
    }
});

test('rejection level cannot emit twice until invalidation rearms its anchor', () => {
    const bars = barsWithPivotRejection('long', 29);
    bars[27] = { ...bars[27], open: 99, high: 99.5, low: 97.2, close: 99.2 };
    bars[28] = { ...bars[28], open: 99, high: 99.5, low: 97.2, close: 99.2 };
    const beforeInvalidation = buildShortTermSetups({ bars: bars.slice(0, 28), closedBarCount: 28 });
    assert.equal(beforeInvalidation.events.filter((item) => item.type === 'level_rejection' && item.side === 'long').length, 1);

    bars[27] = { ...bars[27], open: 97, high: 97.5, low: 95.5, close: 96 };
    const afterInvalidation = buildShortTermSetups({ bars, closedBarCount: bars.length });
    const events = afterInvalidation.events.filter((item) => item.type === 'level_rejection' && item.side === 'long');
    assert.deepEqual(events.map((item) => item.confirmationIndex), [26, 28]);
    assert.equal(events[0].rearmKey, events[1].rearmKey);
});

test('short rejection rearm clears when the close invalidates the anchored high', () => {
    const bars = barsWithPivotRejection('short', 29);
    bars[27] = { ...bars[26], date: bars[27].date };
    const beforeInvalidation = buildShortTermSetups({ bars: bars.slice(0, 28), closedBarCount: 28 });
    assert.equal(beforeInvalidation.events.filter((item) => item.type === 'level_rejection' && item.side === 'short').length, 1);

    bars[27] = { ...bars[27], open: 104, high: 104.5, low: 103.5, close: 104.2 };
    bars[28] = { ...bars[28], open: 101, high: 102.8, low: 100.5, close: 100.8 };
    const afterInvalidation = buildShortTermSetups({ bars, closedBarCount: bars.length });
    const events = afterInvalidation.events.filter((item) => item.type === 'level_rejection' && item.side === 'short');

    assert.deepEqual(events.map((item) => item.confirmationIndex), [26, 28]);
    assert.equal(events[0].rearmKey, events[1].rearmKey);
});

test('a new confirmed pivot anchor permits a new setup at the same level and side', () => {
    const bars = flatBars(42);
    bars[20].low = 97;
    bars[35].low = 97;
    bars[26] = { ...bars[26], open: 99, high: 99.5, low: 97.2, close: 99.2 };
    bars[41] = { ...bars[41], open: 99, high: 99.5, low: 97.2, close: 99.2 };
    const result = buildShortTermSetups({ bars, closedBarCount: bars.length });
    const events = result.events.filter((item) => item.type === 'level_rejection' && item.side === 'long');

    assert.deepEqual(events.map((item) => [item.confirmationIndex, item.anchorIndex]), [[26, 20], [41, 35]]);
});

test('breakout that does not retest within six completed bars is rejected deterministically', () => {
    const bars = barsWithBreakoutRetest('long').slice(0, 31);
    for (let i = 31; i <= 36; i++) bars.push({
        date: timestampAt(i), interval: '5m',
        open: 101.7, high: 102, low: 101.6, close: 101.7
    });
    const result = buildShortTermSetups({ bars, closedBarCount: bars.length });

    assert.ok(result.rejections.some((item) => item.reason === 'breakout_retest_timeout' && item.breakoutIndex === 30));
    assert.equal(result.events.some((item) => item.type === 'breakout_retest' && item.confirmationIndex > 30), false);
});

test('breakout can confirm on the sixth completed bar after the breakout', () => {
    const bars = barsWithBreakoutRetest('long').slice(0, 31);
    for (let i = 31; i <= 35; i++) bars.push({
        date: timestampAt(i), interval: '5m',
        open: 101.7, high: 102, low: 101.6, close: 101.7
    });
    bars.push({ date: timestampAt(36), interval: '5m', open: 101.2, high: 101.6, low: 101.05, close: 101.15 });
    const result = buildShortTermSetups({ bars, closedBarCount: bars.length });
    const event = result.events.find((item) => item.type === 'breakout_retest' && item.breakoutIndex === 30);

    assert.ok(event);
    assert.equal(event.confirmationIndex, 36);
    assert.equal(result.rejections.some((item) => item.reason === 'breakout_retest_timeout' && item.breakoutIndex === 30), false);
});

test('breakout retest pending state is cancelled by a close through the level', () => {
    const bars = barsWithBreakoutRetest('long').slice(0, 31);
    bars.push({ date: timestampAt(31), interval: '5m', open: 100.7, high: 101.1, low: 100.4, close: 100.8 });
    const result = buildShortTermSetups({ bars, closedBarCount: bars.length });

    assert.ok(result.rejections.some((item) => item.reason === 'breakout_retest_invalidated' && item.breakoutIndex === 30));
    assert.equal(result.events.some((item) => item.type === 'breakout_retest' && item.breakoutIndex === 30), false);
});

test('a later breakout after the rolling anchor changes has a distinct rearm key', () => {
    for (const side of ['long', 'short']) {
        const bars = barsWithBreakoutRetest(side);
        for (let index = 32; index <= 50; index++) bars.push({
            date: timestampAt(index), interval: '5m', open: 100, high: 100.5, low: 99.5, close: 100
        });
        if (side === 'long') {
            bars.push(
                { date: timestampAt(51), interval: '5m', open: 101.8, high: 102.2, low: 101.7, close: 102 },
                { date: timestampAt(52), interval: '5m', open: 101.8, high: 102.1, low: 101.55, close: 101.8 }
            );
        } else {
            bars.push(
                { date: timestampAt(51), interval: '5m', open: 98, high: 98.2, low: 97.4, close: 97.8 },
                { date: timestampAt(52), interval: '5m', open: 98, high: 98.45, low: 97.8, close: 98 }
            );
        }
        const result = buildShortTermSetups({ bars, closedBarCount: bars.length });
        const events = result.events.filter((item) => item.type === 'breakout_retest' && item.side === side);

        assert.deepEqual(events.map((item) => item.confirmationIndex), [31, 52], `${side} should confirm both breakouts`);
        assert.notEqual(events[0].rearmKey, events[1].rearmKey, `${side} breakout after the rolling anchor changes must have a new key`);
        assert.equal(events[1].anchorIndex, 31);
    }
});

test('zero-body rejection needs a verified tick size', () => {
    const bars = barsWithPivotRejection('long');
    bars[26] = { ...bars[26], open: 99.2, close: 99.2 };
    const missingTick = buildShortTermSetups({ bars, closedBarCount: bars.length });
    const verifiedTick = buildShortTermSetups({ bars, closedBarCount: bars.length, tickSize: 0.01 });

    assert.ok(missingTick.rejections.some((item) => item.reason === 'tick_size_required_for_zero_body'));
    assert.ok(verifiedTick.events.some((item) => item.type === 'level_rejection' && item.side === 'long'));
});

test('future mutations after the explicit closed prefix cannot change events or rejections', () => {
    const bars = barsWithPivotRejection('long', 35);
    const prefix = bars.slice(0, 27);
    const mutatedFuture = [...prefix, { date: 'not-a-date', open: NaN, high: -1, low: 99, close: null }, ...bars.slice(28)];
    const replay = buildShortTermSetups({ bars: prefix, closedBarCount: prefix.length });
    const full = buildShortTermSetups({ bars, closedBarCount: prefix.length });
    const changed = buildShortTermSetups({ bars: mutatedFuture, closedBarCount: prefix.length });

    assert.deepEqual(full, replay);
    assert.deepEqual(changed, replay);
    assert.equal(replay.events[0].confirmationIndex, 26);
});

test('unconfirmed pivots never appear in signals before their wing closes', () => {
    const bars = barsWithPivotRejection('long').slice(0, 25);
    const result = buildShortTermSetups({ bars, closedBarCount: bars.length });
    assert.equal(result.events.some((item) => item.type === 'level_rejection' && item.anchorIndex === 20), false);
});

test('rejection pivot age includes 50 bars and excludes 51 bars', () => {
    const at50 = flatBars(71);
    at50[20].low = 97;
    at50[70] = { ...at50[70], open: 99, high: 99.5, low: 97.2, close: 99.2 };
    const at51 = flatBars(72);
    at51[20].low = 97;
    at51[71] = { ...at51[71], open: 99, high: 99.5, low: 97.2, close: 99.2 };
    const result50 = buildShortTermSetups({ bars: at50, closedBarCount: at50.length });
    const result51 = buildShortTermSetups({ bars: at51, closedBarCount: at51.length });

    assert.ok(result50.events.some((item) => item.type === 'level_rejection' && item.anchorIndex === 20 && item.confirmationIndex === 70));
    assert.equal(result51.events.some((item) => item.type === 'level_rejection' && item.anchorIndex === 20), false);
});

test('pivot confirmed on the signal close is usable at that same close', () => {
    const bars = barsWithPivotRejection('long').slice(0, 26);
    bars[25] = { ...bars[25], open: 99, high: 99.5, low: 97.2, close: 99.2 };
    const result = buildShortTermSetups({ bars, closedBarCount: bars.length });
    const event = result.events.find((item) => item.type === 'level_rejection' && item.side === 'long');

    assert.ok(event);
    assert.equal(event.anchorIndex, 20);
    assert.equal(event.anchorConfirmationIndex, 25);
    assert.equal(event.confirmationIndex, 25);
    assert.equal(event.anchorConfirmationTimestamp, event.confirmationTimestamp);
});

test('signal is rejected when floating-point precision collapses initial risk to zero', () => {
    const base = 1e16;
    const bars = Array.from({ length: 30 }, (_, i) => ({
        date: timestampAt(i), interval: '5m',
        open: base, high: base + 4, low: base - 6, close: base
    }));
    bars.push(
        { date: timestampAt(30), interval: '5m', open: base + 6, high: base + 8, low: base + 6, close: base + 6 },
        { date: timestampAt(31), interval: '5m', open: base + 6, high: base + 8, low: base + 6, close: base + 6 }
    );
    const result = buildShortTermSetups({ bars, closedBarCount: bars.length });

    assert.ok(result.rejections.some((item) => item.reason === 'nonpositive_initial_risk'));
    assert.equal(result.events.some((item) => item.confirmationIndex === 31), false);
});

test('malformed and incomplete closed prefixes are rejected with stable reasons', () => {
    const malformed = flatBars(20);
    malformed[19].high = 98;
    const incomplete = flatBars(20);
    incomplete[19].complete = false;
    const wrongInterval = flatBars(20);
    wrongInterval[19].interval = '1d';

    assert.equal(buildShortTermSetups({ bars: malformed, closedBarCount: 20 }).rejections[0].reason, 'invalid_ohlc');
    assert.equal(buildShortTermSetups({ bars: incomplete, closedBarCount: 20 }).rejections[0].reason, 'incomplete_closed_bar');
    assert.equal(buildShortTermSetups({ bars: wrongInterval, closedBarCount: 20 }).rejections[0].reason, 'unsupported_interval');
    assert.equal(buildShortTermSetups({ bars: flatBars(20) }).rejections[0].reason, 'closed_bar_count_required');
    assert.equal(buildShortTermSetups({ bars: flatBars(20), closedBarCount: 0 }).rejections[0].reason, 'invalid_closed_bar_count');
    assert.equal(buildShortTermSetups({ bars: flatBars(20), closedBarCount: 21 }).rejections[0].reason, 'invalid_closed_bar_count');
    for (const tickSize of [0, -0.01, NaN, '0.01']) {
        assert.equal(buildShortTermSetups({ bars: flatBars(20), closedBarCount: 20, tickSize }).rejections[0].reason, 'invalid_tick_size');
    }
});

test('five-minute inputs require explicit timezone and UTC grid-aligned timestamps', () => {
    const dateOnly = flatBars(20).map((bar) => ({ ...bar, date: bar.date.slice(0, 10) }));
    const timezoneNaive = flatBars(20).map((bar) => ({ ...bar, date: bar.date.replace(/Z$/, '') }));
    const badTimestamp = flatBars(20);
    badTimestamp[10].date = 'not-a-timestamp';
    const impossibleDate = flatBars(20);
    impossibleDate[10].date = '2026-02-30T14:30:00.000Z';
    const subMillisecond = flatBars(20);
    subMillisecond[10].date = '2024-01-02T15:20:00.000000001Z';
    const misaligned = flatBars(20).map((bar) => ({ ...bar, date: new Date(Date.parse(bar.date) + 60 * 1000).toISOString() }));
    const offset = flatBars(20).map((bar) => ({
        ...bar,
        date: new Date(Date.parse(bar.date) - 5 * 60 * 60 * 1000).toISOString().replace('Z', '-05:00')
    }));

    assert.equal(buildShortTermSetups({ bars: dateOnly, closedBarCount: 20 }).rejections[0].reason, 'timestamp_timezone_required');
    assert.equal(buildShortTermSetups({ bars: timezoneNaive, closedBarCount: 20 }).rejections[0].reason, 'timestamp_timezone_required');
    assert.equal(buildShortTermSetups({ bars: badTimestamp, closedBarCount: 20 }).rejections[0].reason, 'invalid_timestamp');
    assert.equal(buildShortTermSetups({ bars: impossibleDate, closedBarCount: 20 }).rejections[0].reason, 'invalid_timestamp');
    assert.equal(buildShortTermSetups({ bars: subMillisecond, closedBarCount: 20 }).rejections[0].reason, 'invalid_timestamp');
    assert.equal(buildShortTermSetups({ bars: misaligned, closedBarCount: 20 }).rejections[0].reason, 'timestamp_not_interval_aligned');
    assert.deepEqual(buildShortTermSetups({ bars: offset, closedBarCount: 20 }).rejections, []);
});

test('caller must declare the five-minute series interval', () => {
    const bars = flatBars(20);
    assert.deepEqual(callShortTermSetups({ bars, closedBarCount: bars.length }).rejections.map((item) => item.reason), ['interval_required']);
    assert.deepEqual(callShortTermSetups({ interval: '1m', bars, closedBarCount: bars.length }).rejections.map((item) => item.reason), ['unsupported_interval']);
    assert.deepEqual(callShortTermSetups({ interval: '5m', bars, closedBarCount: bars.length }).rejections, []);
});

test('timestamps must be strictly chronological but missing five-minute bars are allowed', () => {
    const duplicate = flatBars(20);
    duplicate[10].date = duplicate[9].date;
    const withGap = flatBars(20);
    for (let i = 10; i < withGap.length; i++) withGap[i].date = timestampAt(i + 1);

    assert.equal(buildShortTermSetups({ bars: duplicate, closedBarCount: 20 }).rejections[0].reason, 'non_chronological_bars');
    assert.deepEqual(buildShortTermSetups({ bars: withGap, closedBarCount: 20 }).rejections, []);
});

test('pivot and active rearm state are not rescanned and sorted once per bar', () => {
    const bars = flatBars(600);
    for (let index = 15; index < bars.length - 5; index += 12) bars[index].low = 98 - index / 10000;
    const originalFilter = Array.prototype.filter;
    const originalSort = Array.prototype.sort;
    const originalMapIterator = Map.prototype[Symbol.iterator];
    let filterCalls = 0, sortCalls = 0, mapIterations = 0;
    let result;
    try {
        Array.prototype.filter = function (...args) { filterCalls++; return originalFilter.apply(this, args); };
        Array.prototype.sort = function (...args) { sortCalls++; return originalSort.apply(this, args); };
        Map.prototype[Symbol.iterator] = function () { mapIterations++; return originalMapIterator.call(this); };
        result = buildShortTermSetups({ bars, closedBarCount: bars.length });
    } finally {
        Array.prototype.filter = originalFilter;
        Array.prototype.sort = originalSort;
        Map.prototype[Symbol.iterator] = originalMapIterator;
    }

    assert.equal(result.stats.closedBarCount, bars.length);
    assert.equal(filterCalls, 0, 'pivot history should be consumed incrementally');
    assert.ok(sortCalls <= 2, 'only final event/rejection arrays may be sorted');
    assert.ok(mapIterations <= bars.length + 1, 'active rearm state should use threshold queues, not full-map scans');
});
