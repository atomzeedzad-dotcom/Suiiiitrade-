'use strict';

const BAR_MS = 5 * 60 * 1000;
const HORIZON_BARS = 3;
const ATR_PERIOD = 14;
const { sessionDateKey } = require('./timeframes');

function finite(value) { return Number.isFinite(Number(value)); }

function atrSeries(bars, period = ATR_PERIOD) {
    const output = new Array(bars.length).fill(null);
    if (bars.length <= period) return output;
    const ranges = bars.map((bar, index) => index === 0 ? bar.high - bar.low : Math.max(
        bar.high - bar.low,
        Math.abs(bar.high - bars[index - 1].close),
        Math.abs(bar.low - bars[index - 1].close)
    ));
    let current = ranges.slice(1, period + 1).reduce((sum, value) => sum + value, 0) / period;
    output[period] = current;
    for (let index = period + 1; index < bars.length; index++) {
        current = (current * (period - 1) + ranges[index]) / period;
        output[index] = current;
    }
    return output;
}

function parseTime(bar) {
    const value = bar.timestamp ?? bar.time ?? bar.date;
    const parsed = typeof value === 'number' ? (value < 1e12 ? value * 1000 : value) : Date.parse(value);
    return Number.isFinite(parsed) ? parsed : NaN;
}

function buildShortTermLabels(bars, { roundTripCost, neutralAtrMultiplier = 0.5, atrPeriod = ATR_PERIOD } = {}) {
    if (!Array.isArray(bars)) throw new TypeError('bars must be an array');
    if (!finite(roundTripCost) || Number(roundTripCost) < 0) throw new RangeError('roundTripCost must be a non-negative evidenced fraction');
    if (!finite(neutralAtrMultiplier) || Number(neutralAtrMultiplier) < 0) throw new RangeError('neutralAtrMultiplier must be non-negative');
    if (!Number.isInteger(atrPeriod) || atrPeriod < 2) throw new RangeError('atrPeriod must be an integer greater than one');
    const normalized = bars.map((bar, index) => {
        const timestampMs = parseTime(bar);
        return { ...bar, _index: index, _timestampMs: timestampMs,
            open: Number(bar.open), high: Number(bar.high), low: Number(bar.low), close: Number(bar.close) };
    });
    for (let index = 0; index < normalized.length; index++) {
        const bar = normalized[index];
        if (!Number.isFinite(bar._timestampMs) || ![bar.open, bar.high, bar.low, bar.close].every((value) => Number.isFinite(value) && value > 0)
            || bar.high < Math.max(bar.open, bar.close) || bar.low > Math.min(bar.open, bar.close) || bar.high < bar.low) {
            throw new TypeError(`Invalid OHLC bar at index ${index}`);
        }
    }
    const atr = atrSeries(normalized, atrPeriod), output = [];
    for (let signalIndex = atrPeriod; signalIndex + HORIZON_BARS < normalized.length; signalIndex++) {
        const entryIndex = signalIndex + 1, exitIndex = signalIndex + HORIZON_BARS;
        const segment = normalized.slice(signalIndex, exitIndex + 1);
        if (segment.some((bar) => bar.isClosed === false) || !finite(atr[signalIndex]) || atr[signalIndex] <= 0) continue;
        const sessionDate = sessionDateKey(Math.floor(normalized[signalIndex]._timestampMs / 1000), 'America/New_York');
        const contiguous = segment.every((bar, offset) => offset === 0 || bar._timestampMs - segment[offset - 1]._timestampMs === BAR_MS);
        if (!contiguous || segment.some((bar) => sessionDateKey(Math.floor(bar._timestampMs / 1000), 'America/New_York') !== sessionDate)) continue;
        const entry = normalized[entryIndex].open, exit = normalized[exitIndex].close;
        const grossReturn = exit / entry - 1;
        const netReturn = grossReturn - Number(roundTripCost);
        const volatilityBand = Number(neutralAtrMultiplier) * atr[signalIndex] / normalized[signalIndex].close * Math.sqrt(HORIZON_BARS);
        const neutralBand = Math.max(Number(roundTripCost), volatilityBand);
        const target = grossReturn > neutralBand ? 'up' : grossReturn < -neutralBand ? 'down' : 'sideways';
        output.push({ symbol: normalized[signalIndex].symbol || null, signalIndex, entryIndex, exitIndex,
            signalBarStartTimestamp: new Date(normalized[signalIndex]._timestampMs).toISOString(),
            signalTimestamp: new Date(normalized[signalIndex]._timestampMs + BAR_MS).toISOString(),
            entryTimestamp: new Date(normalized[entryIndex]._timestampMs).toISOString(),
            labelEndTimestamp: new Date(normalized[exitIndex]._timestampMs + BAR_MS).toISOString(),
            entryPrice: entry, exitPrice: exit, grossReturn, netReturn, atrAtSignal: atr[signalIndex], neutralBand,
            target, targetId: target === 'down' ? 0 : target === 'sideways' ? 1 : 2, horizonBars: HORIZON_BARS, interval: '5m' });
    }
    return output;
}

module.exports = { ATR_PERIOD, BAR_MS, HORIZON_BARS, atrSeries, buildShortTermLabels };
