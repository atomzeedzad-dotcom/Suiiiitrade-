'use strict';

const swingTrade = require('../swingTrade');

const { ema, rsi, atr, macd } = swingTrade;
const EMPTY = () => null;

function sma(values, period) {
    const out = new Array(values.length).fill(null);
    if (!Number.isInteger(period) || period < 1) throw new RangeError('period must be a positive integer');
    let sum = 0;
    for (let i = 0; i < values.length; i++) {
        sum += Number(values[i]);
        if (i >= period) sum -= Number(values[i - period]);
        if (i >= period - 1) out[i] = sum / period;
    }
    return out;
}

function rolling(values, period, fn) {
    const out = new Array(values.length).fill(null);
    if (!Number.isInteger(period) || period < 1) throw new RangeError('period must be a positive integer');
    for (let i = period - 1; i < values.length; i++) out[i] = fn(values.slice(i - period + 1, i + 1), i);
    return out;
}

function rollingHighLow(bars, period) {
    const high = new Array(bars.length).fill(null), low = new Array(bars.length).fill(null);
    for (let i = period - 1; i < bars.length; i++) {
        const window = bars.slice(i - period + 1, i + 1);
        high[i] = Math.max(...window.map((bar) => Number(bar.high)));
        low[i] = Math.min(...window.map((bar) => Number(bar.low)));
    }
    return { high, low };
}

function stochastic(bars, { period = 14, smoothK = 3, smoothD = 3 } = {}) {
    const { high, low } = rollingHighLow(bars, period);
    const rawK = bars.map((bar, i) => high[i] == null || high[i] === low[i] ? null : 100 * (Number(bar.close) - low[i]) / (high[i] - low[i]));
    const k = sma(rawK.map((value) => value == null ? 0 : value), smoothK).map((value, i) => rawK.slice(Math.max(0, i - smoothK + 1), i + 1).some((v) => v == null) ? null : value);
    const d = sma(k.map((value) => value == null ? 0 : value), smoothD).map((value, i) => k.slice(Math.max(0, i - smoothD + 1), i + 1).some((v) => v == null) ? null : value);
    return { rawK, k, d };
}

function cci(bars, period = 20) {
    const typical = bars.map((bar) => (Number(bar.high) + Number(bar.low) + Number(bar.close)) / 3);
    return rolling(typical, period, (window) => {
        const mean = window.reduce((sum, value) => sum + value, 0) / period;
        const meanDeviation = window.reduce((sum, value) => sum + Math.abs(value - mean), 0) / period;
        return meanDeviation === 0 ? 0 : (window.at(-1) - mean) / (0.015 * meanDeviation);
    });
}

function williamsR(bars, period = 14) {
    const { high, low } = rollingHighLow(bars, period);
    return bars.map((bar, i) => high[i] == null || high[i] === low[i] ? null : -100 * (high[i] - Number(bar.close)) / (high[i] - low[i]));
}

function obv(bars) {
    const out = new Array(bars.length).fill(0);
    for (let i = 1; i < bars.length; i++) {
        const volume = Number(bars[i].volume);
        out[i] = out[i - 1] + (Number(bars[i].close) > Number(bars[i - 1].close) ? volume : Number(bars[i].close) < Number(bars[i - 1].close) ? -volume : 0);
    }
    return out;
}

function mfi(bars, period = 14) {
    const typical = bars.map((bar) => (Number(bar.high) + Number(bar.low) + Number(bar.close)) / 3);
    const positive = new Array(bars.length).fill(0), negative = new Array(bars.length).fill(0);
    for (let i = 1; i < bars.length; i++) {
        const flow = typical[i] * Number(bars[i].volume);
        if (typical[i] > typical[i - 1]) positive[i] = flow;
        else if (typical[i] < typical[i - 1]) negative[i] = flow;
    }
    const out = new Array(bars.length).fill(null);
    for (let i = period; i < bars.length; i++) {
        const pos = positive.slice(i - period + 1, i + 1).reduce((sum, value) => sum + value, 0);
        const neg = negative.slice(i - period + 1, i + 1).reduce((sum, value) => sum + value, 0);
        out[i] = neg === 0 ? (pos === 0 ? 50 : 100) : 100 - 100 / (1 + pos / neg);
    }
    return out;
}

function cmf(bars, period = 20) {
    const multipliers = bars.map((bar) => {
        const high = Number(bar.high), low = Number(bar.low), close = Number(bar.close);
        return high === low ? 0 : ((close - low) - (high - close)) / (high - low);
    });
    return rolling(bars, period, (_window, i) => {
        const start = i - period + 1;
        const volume = bars.slice(start, i + 1).reduce((sum, bar) => sum + Number(bar.volume), 0);
        if (volume === 0) return null;
        return bars.slice(start, i + 1).reduce((sum, bar, offset) => sum + multipliers[start + offset] * Number(bar.volume), 0) / volume;
    });
}

function dmi(bars, period = 14) {
    const length = bars.length;
    const tr = new Array(length).fill(null), plusDm = new Array(length).fill(0), minusDm = new Array(length).fill(0);
    for (let i = 1; i < length; i++) {
        const current = bars[i], previous = bars[i - 1];
        tr[i] = Math.max(Number(current.high) - Number(current.low), Math.abs(Number(current.high) - Number(previous.close)), Math.abs(Number(current.low) - Number(previous.close)));
        const up = Number(current.high) - Number(previous.high), down = Number(previous.low) - Number(current.low);
        if (up > down && up > 0) plusDm[i] = up;
        if (down > up && down > 0) minusDm[i] = down;
    }
    const plusDi = new Array(length).fill(null), minusDi = new Array(length).fill(null), dx = new Array(length).fill(null), adx = new Array(length).fill(null);
    if (length <= period) return { plusDi, minusDi, dx, adx };
    let trSum = tr.slice(1, period + 1).reduce((sum, value) => sum + value, 0);
    let plusSum = plusDm.slice(1, period + 1).reduce((sum, value) => sum + value, 0);
    let minusSum = minusDm.slice(1, period + 1).reduce((sum, value) => sum + value, 0);
    const calcDi = (i) => {
        plusDi[i] = trSum === 0 ? 0 : 100 * plusSum / trSum;
        minusDi[i] = trSum === 0 ? 0 : 100 * minusSum / trSum;
        const total = plusDi[i] + minusDi[i];
        dx[i] = total === 0 ? 0 : 100 * Math.abs(plusDi[i] - minusDi[i]) / total;
    };
    calcDi(period);
    for (let i = period + 1; i < length; i++) {
        trSum = trSum - trSum / period + tr[i];
        plusSum = plusSum - plusSum / period + plusDm[i];
        minusSum = minusSum - minusSum / period + minusDm[i];
        calcDi(i);
    }
    const firstAdx = period * 2 - 1;
    if (length > firstAdx) {
        let currentAdx = dx.slice(period, firstAdx + 1).reduce((sum, value) => sum + value, 0) / period;
        adx[firstAdx] = currentAdx;
        for (let i = firstAdx + 1; i < length; i++) {
            currentAdx = (currentAdx * (period - 1) + dx[i]) / period;
            adx[i] = currentAdx;
        }
    }
    return { plusDi, minusDi, dx, adx };
}

function parabolicSar(bars, step = 0.02, maxStep = 0.2) {
    const out = new Array(bars.length).fill(null);
    if (bars.length < 2) return out;
    let rising = Number(bars[1].close) >= Number(bars[0].close);
    let sar = rising ? Math.min(Number(bars[0].low), Number(bars[1].low)) : Math.max(Number(bars[0].high), Number(bars[1].high));
    let extreme = rising ? Math.max(Number(bars[0].high), Number(bars[1].high)) : Math.min(Number(bars[0].low), Number(bars[1].low));
    let acceleration = step;
    out[1] = sar;
    for (let i = 2; i < bars.length; i++) {
        sar += acceleration * (extreme - sar);
        if (rising) sar = Math.min(sar, Number(bars[i - 1].low), Number(bars[i - 2].low));
        else sar = Math.max(sar, Number(bars[i - 1].high), Number(bars[i - 2].high));
        const reversal = rising ? Number(bars[i].low) < sar : Number(bars[i].high) > sar;
        if (reversal) {
            rising = !rising;
            sar = extreme;
            extreme = rising ? Number(bars[i].high) : Number(bars[i].low);
            acceleration = step;
        } else {
            const currentExtreme = rising ? Number(bars[i].high) : Number(bars[i].low);
            if (rising ? currentExtreme > extreme : currentExtreme < extreme) {
                extreme = currentExtreme;
                acceleration = Math.min(maxStep, acceleration + step);
            }
        }
        out[i] = sar;
    }
    return out;
}

function bollingerBands(closes, period = 20, multiplier = 2) {
    const middle = sma(closes, period);
    const deviation = rolling(closes, period, (window) => {
        const mean = window.reduce((sum, value) => sum + Number(value), 0) / period;
        return Math.sqrt(window.reduce((sum, value) => sum + (Number(value) - mean) ** 2, 0) / period);
    });
    return {
        middle,
        upper: middle.map((value, i) => value == null ? null : value + multiplier * deviation[i]),
        lower: middle.map((value, i) => value == null ? null : value - multiplier * deviation[i])
    };
}

function donchian(bars, period = 20) {
    const { high, low } = rollingHighLow(bars, period);
    return { upper: high, middle: high.map((value, i) => value == null ? null : (value + low[i]) / 2), lower: low };
}

function keltner(bars, { emaPeriod = 20, atrPeriod = 10, multiplier = 2 } = {}) {
    const middle = ema(bars.map((bar) => Number(bar.close)), emaPeriod);
    const range = atr(bars, atrPeriod);
    return {
        middle,
        upper: middle.map((value, i) => value == null || range[i] == null ? null : value + multiplier * range[i]),
        lower: middle.map((value, i) => value == null || range[i] == null ? null : value - multiplier * range[i])
    };
}

function bandWidthPercent(bands) {
    return bands.middle.map((middle, i) => middle == null || middle === 0 ? null : 100 * (bands.upper[i] - bands.lower[i]) / middle);
}

function percentB(closes, bands) {
    return closes.map((close, i) => bands.upper[i] == null || bands.upper[i] === bands.lower[i] ? null : (Number(close) - bands.lower[i]) / (bands.upper[i] - bands.lower[i]));
}

function percentile(values, period = 120, fraction = 0.2) {
    return rolling(values, period, (window) => {
        const sorted = window.slice().sort((a, b) => a - b);
        return sorted[Math.max(0, Math.ceil(fraction * sorted.length) - 1)];
    });
}

function squeeze(bands, lookback = 120, quantile = 0.2) {
    const width = bandWidthPercent(bands);
    const threshold = percentile(width.map((value) => value == null ? NaN : value), lookback, quantile);
    return {
        width,
        threshold,
        on: width.map((value, i) => value == null || threshold[i] == null || !Number.isFinite(threshold[i]) ? null : value <= threshold[i])
    };
}

function supertrend(bars, period = 10, multiplier = 3) {
    const ranges = atr(bars, period);
    const upper = new Array(bars.length).fill(null), lower = new Array(bars.length).fill(null), line = new Array(bars.length).fill(null), direction = new Array(bars.length).fill(null);
    for (let i = 0; i < bars.length; i++) {
        if (ranges[i] == null) continue;
        const mid = (Number(bars[i].high) + Number(bars[i].low)) / 2;
        const basicUpper = mid + multiplier * ranges[i], basicLower = mid - multiplier * ranges[i];
        upper[i] = i === 0 || upper[i - 1] == null || basicUpper < upper[i - 1] || Number(bars[i - 1].close) > upper[i - 1] ? basicUpper : upper[i - 1];
        lower[i] = i === 0 || lower[i - 1] == null || basicLower > lower[i - 1] || Number(bars[i - 1].close) < lower[i - 1] ? basicLower : lower[i - 1];
        if (i === 0 || direction[i - 1] == null) direction[i] = 1;
        else if (direction[i - 1] === 1) direction[i] = Number(bars[i].close) < lower[i] ? -1 : 1;
        else direction[i] = Number(bars[i].close) > upper[i] ? 1 : -1;
        line[i] = direction[i] === 1 ? lower[i] : upper[i];
    }
    return { line, direction, upper, lower };
}

function classicPivots(bars) {
    const pivot = new Array(bars.length).fill(null), resistance1 = new Array(bars.length).fill(null), support1 = new Array(bars.length).fill(null);
    for (let i = 1; i < bars.length; i++) {
        const prev = bars[i - 1], p = (Number(prev.high) + Number(prev.low) + Number(prev.close)) / 3;
        pivot[i] = p;
        resistance1[i] = 2 * p - Number(prev.low);
        support1[i] = 2 * p - Number(prev.high);
    }
    return { pivot, resistance1, support1 };
}

function ichimoku(bars, { conversion = 9, base = 26, spanBPeriod = 52 } = {}) {
    const midRange = (period) => {
        const { high, low } = rollingHighLow(bars, period);
        return high.map((value, i) => value == null ? null : (value + low[i]) / 2);
    };
    const tenkan = midRange(conversion), kijun = midRange(base), spanB = midRange(spanBPeriod);
    const spanA = tenkan.map((value, i) => value == null || kijun[i] == null ? null : (value + kijun[i]) / 2);
    const lagging = bars.map((bar) => Number(bar.close));
    const cloudAAtCurrent = new Array(bars.length).fill(null), cloudBAtCurrent = new Array(bars.length).fill(null), chikouReferenceClose = new Array(bars.length).fill(null);
    for (let i = base; i < bars.length; i++) {
        cloudAAtCurrent[i] = spanA[i - base];
        cloudBAtCurrent[i] = spanB[i - base];
        chikouReferenceClose[i] = Number(bars[i - base].close);
    }
    return { tenkan, kijun, spanA, spanB, cloudAAtCurrent, cloudBAtCurrent, lagging, chikouReferenceClose, cloudDisplacement: base };
}

function heikinAshi(bars) {
    const out = [];
    for (let i = 0; i < bars.length; i++) {
        const bar = bars[i];
        const close = (Number(bar.open) + Number(bar.high) + Number(bar.low) + Number(bar.close)) / 4;
        const open = i === 0 ? (Number(bar.open) + Number(bar.close)) / 2 : (out[i - 1].open + out[i - 1].close) / 2;
        out.push({ date: bar.date, open, high: Math.max(Number(bar.high), open, close), low: Math.min(Number(bar.low), open, close), close });
    }
    return out;
}

function realizedVolatility(closes, period = 20, annualization = 252) {
    const returns = closes.map((value, i) => i === 0 || Number(value) <= 0 || Number(closes[i - 1]) <= 0 ? null : Math.log(Number(value) / Number(closes[i - 1])));
    return rolling(returns, period, (window) => {
        if (window.some((value) => value == null)) return null;
        const mean = window.reduce((sum, value) => sum + value, 0) / period;
        const variance = window.reduce((sum, value) => sum + (value - mean) ** 2, 0) / period;
        return Math.sqrt(variance * annualization);
    });
}

function relativeStrength(assetBars, benchmarkBars, priceField = 'adjClose') {
    const benchmarkByDate = new Map(benchmarkBars.map((bar) => [bar.date, Number(bar[priceField] ?? bar.close)]));
    const paired = assetBars.map((bar) => {
        const asset = Number(bar[priceField] ?? bar.close), benchmark = benchmarkByDate.get(bar.date);
        return { date: bar.date, value: Number.isFinite(asset) && Number.isFinite(benchmark) && benchmark !== 0 ? asset / benchmark : null };
    });
    const baseline = paired.find((row) => row.value != null)?.value;
    return paired.map((row) => ({ date: row.date, value: row.value == null || baseline == null ? null : 100 * row.value / baseline }));
}

function volumeRatio(bars, period = 20) {
    const average = sma(bars.map((bar) => Number(bar.volume)), period);
    return bars.map((bar, i) => average[i] == null || average[i] === 0 ? null : Number(bar.volume) / average[i]);
}

module.exports = {
    EMPTY, atr, bandWidthPercent, bollingerBands, cci, classicPivots, cmf, dmi, donchian, ema,
    heikinAshi, ichimoku, keltner, macd, mfi, obv, parabolicSar, percentB, percentile,
    realizedVolatility, relativeStrength, rsi, sma, squeeze, stochastic, supertrend,
    volumeRatio, williamsR
};
