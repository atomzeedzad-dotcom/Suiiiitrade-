'use strict';

const { findConfirmedPivots } = require('./patterns');
const { buildPivotLevels } = require('./catalog/period-pivots');

function fibonacciFromConfirmedSwings(bars, { pivotWidth = 3, retracements = [0.236, 0.382, 0.5, 0.618, 0.786], extensions = [1.272, 1.618, 2.0] } = {}) {
    const pivots = findConfirmedPivots(bars, pivotWidth);
    const points = [...pivots.high.filter(Boolean).map((point) => ({ ...point, type: 'high' })), ...pivots.low.filter(Boolean).map((point) => ({ ...point, type: 'low' }))]
        .sort((a, b) => a.index - b.index);
    let a = null, b = null;
    for (let i = points.length - 1; i > 0; i--) {
        if (points[i].type !== points[i - 1].type) { a = points[i - 1]; b = points[i]; break; }
    }
    if (!a || !b || a.type === b.type || a.confirmedAt > bars.length - 1 || b.confirmedAt > bars.length - 1) return { status: 'insufficient_confirmed_swings', anchor: null, retracement: null, extension: null };
    const low = a.type === 'low' ? a : b, high = a.type === 'high' ? a : b;
    const upward = low.index < high.index;
    const range = high.price - low.price;
    if (range <= 0) return { status: 'invalid_swing_range', anchor: null, retracement: null, extension: null };
    const retracement = Object.fromEntries(retracements.map((ratio) => [ratio, upward ? high.price - range * ratio : low.price + range * ratio]));
    const extension = Object.fromEntries(extensions.map((ratio) => [ratio, upward ? low.price + range * ratio : high.price - range * ratio]));
    return { status: 'available', anchor: { low, high, direction: upward ? 'up' : 'down', usableAt: Math.max(low.confirmedAt, high.confirmedAt) }, retracement, extension };
}

function pivotFamilies(bars) {
    const names = ['classic', 'camarilla', 'woodie', 'fibonacci', 'demark'];
    const output = Object.fromEntries(names.map((name) => [name, new Array(bars.length).fill(null)]));
    for (let i = 1; i < bars.length; i++) {
        const prior = bars[i - 1], previous = {
            open: Number(prior.open), high: Number(prior.high), low: Number(prior.low), close: Number(prior.close),
            sourcePeriodStartDate: prior.date, sourcePeriodEndDate: prior.date, confirmedAtDate: prior.date
        };
        for (const family of names) {
            const levels = buildPivotLevels(previous, family, { currentOpen: Number(bars[i].open) });
            output[family][i] = { ...levels.levels, pivot: levels.pivot, open: Number(bars[i].open), confirmedAtDate: bars[i].date };
        }
    }
    return output;
}

function localPivots(values, width) {
    const high = [], low = [];
    for (let i = width; i < values.length - width; i++) {
        if (values[i] == null || !Number.isFinite(Number(values[i]))) continue;
        const window = values.slice(i - width, i + width + 1).map(Number);
        if (!window.every(Number.isFinite)) continue;
        if (window.every((value, j) => j === width || Number(values[i]) > value)) high.push({ index: i, confirmedAt: i + width, value: Number(values[i]) });
        if (window.every((value, j) => j === width || Number(values[i]) < value)) low.push({ index: i, confirmedAt: i + width, value: Number(values[i]) });
    }
    return { high, low };
}

function matchPivotDivergence(bars, oscillator, { pivotWidth = 3, maxPairDistance = 5 } = {}) {
    if (bars.length !== oscillator.length) throw new RangeError('bars and oscillator must be aligned');
    const price = findConfirmedPivots(bars, pivotWidth), osc = localPivots(oscillator, pivotWidth), events = [];
    for (const side of ['high', 'low']) {
        const pricePoints = price[side].filter(Boolean), oscPoints = osc[side];
        const matched = pricePoints.map((point) => {
            let nearest = null;
            let left = 0, right = oscPoints.length;
            while (left < right) { const mid = (left + right) >> 1; if (oscPoints[mid].index < point.index - maxPairDistance) left = mid + 1; else right = mid; }
            for (let i = left; i < oscPoints.length; i++) {
                const candidate = oscPoints[i];
                if (candidate.index > point.index + maxPairDistance) break;
                if (!nearest || Math.abs(candidate.index - point.index) < Math.abs(nearest.index - point.index)) nearest = candidate;
            }
            return nearest ? { price: point, oscillator: nearest, confirmedAt: Math.max(point.confirmedAt, nearest.confirmedAt) } : null;
        }).filter(Boolean);
        for (let i = 1; i < matched.length; i++) {
            const a = matched[i - 1], b = matched[i];
            const priceUp = b.price.price > a.price.price, oscUp = b.oscillator.value > a.oscillator.value;
            let type = null;
            if (side === 'low' && !priceUp && oscUp) type = 'regular_bullish';
            else if (side === 'low' && priceUp && !oscUp) type = 'hidden_bullish';
            else if (side === 'high' && priceUp && !oscUp) type = 'regular_bearish';
            else if (side === 'high' && !priceUp && oscUp) type = 'hidden_bearish';
            if (type) events.push({ type, firstPricePivot: a.price.index, secondPricePivot: b.price.index, firstOscillatorPivot: a.oscillator.index, secondOscillatorPivot: b.oscillator.index, confirmedAt: Math.max(a.confirmedAt, b.confirmedAt) });
        }
    }
    return events.sort((a, b) => a.confirmedAt - b.confirmedAt);
}

function aggregateCompletedWeeks(dailyBars, { isCompleteWeek } = {}) {
    const weeks = new Map();
    for (const bar of dailyBars) {
        const date = new Date(`${bar.date}T00:00:00Z`);
        const weekday = (date.getUTCDay() + 6) % 7;
        date.setUTCDate(date.getUTCDate() - weekday);
        const key = date.toISOString().slice(0, 10);
        if (!weeks.has(key)) weeks.set(key, []);
        weeks.get(key).push(bar);
    }
    return [...weeks.entries()].filter(([weekStart, bars], index, entries) => {
        if (typeof isCompleteWeek === 'function') return isCompleteWeek(weekStart, bars.at(-1).date);
        const lastWeek = index === entries.length - 1;
        return !lastWeek || new Date(`${bars.at(-1).date}T00:00:00Z`).getUTCDay() === 5;
    }).map(([weekStart, bars]) => ({
        weekStart, date: bars.at(-1).date, open: Number(bars[0].open), high: Math.max(...bars.map((bar) => Number(bar.high))),
        low: Math.min(...bars.map((bar) => Number(bar.low))), close: Number(bars.at(-1).close),
        adjClose: bars.at(-1).adjClose == null ? null : Number(bars.at(-1).adjClose), volume: bars.every((bar) => Number.isFinite(Number(bar.volume))) ? bars.reduce((sum, bar) => sum + Number(bar.volume), 0) : null
    }));
}

function dailyVolumeProfile() {
    return { status: 'unavailable_daily_ohlcv', reason: 'Daily OHLCV has no intraday volume-at-price observations; POC and value area cannot be reconstructed faithfully.' };
}

module.exports = { aggregateCompletedWeeks, dailyVolumeProfile, fibonacciFromConfirmedSwings, matchPivotDivergence, pivotFamilies };
