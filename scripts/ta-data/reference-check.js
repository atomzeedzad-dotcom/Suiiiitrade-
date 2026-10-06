'use strict';

const ta = require('../../services/ta/indicators');

function referenceEma(values, period) {
    const out = new Array(values.length).fill(null);
    if (values.length < period) return out;
    let prior = values.slice(0, period).reduce((sum, value) => sum + value, 0) / period;
    out[period - 1] = prior;
    const alpha = 2 / (period + 1);
    for (let i = period; i < values.length; i++) out[i] = prior = alpha * values[i] + (1 - alpha) * prior;
    return out;
}

function referenceRsi(values, period) {
    const out = new Array(values.length).fill(null);
    if (values.length <= period) return out;
    let up = 0, down = 0;
    for (let i = 1; i <= period; i++) { const d = values[i] - values[i - 1]; up += Math.max(d, 0); down += Math.max(-d, 0); }
    up /= period; down /= period;
    const value = () => up === 0 && down === 0 ? 50 : down === 0 ? 100 : up === 0 ? 0 : 100 - 100 / (1 + up / down);
    out[period] = value();
    for (let i = period + 1; i < values.length; i++) {
        const d = values[i] - values[i - 1];
        up = (up * (period - 1) + Math.max(d, 0)) / period;
        down = (down * (period - 1) + Math.max(-d, 0)) / period;
        out[i] = value();
    }
    return out;
}

function referenceAtr(bars, period) {
    const out = new Array(bars.length).fill(null), ranges = bars.map((bar, i) => i === 0 ? bar.high - bar.low : Math.max(bar.high - bar.low, Math.abs(bar.high - bars[i - 1].close), Math.abs(bar.low - bars[i - 1].close)));
    if (bars.length <= period) return out;
    let prior = ranges.slice(1, period + 1).reduce((sum, value) => sum + value, 0) / period;
    out[period] = prior;
    for (let i = period + 1; i < bars.length; i++) out[i] = prior = (prior * (period - 1) + ranges[i]) / period;
    return out;
}

function maxDeviation(actual, expected) {
    let max = 0;
    for (let i = 0; i < actual.length; i++) {
        if (actual[i] == null && expected[i] == null) continue;
        if (!Number.isFinite(actual[i]) || !Number.isFinite(expected[i])) return Infinity;
        max = Math.max(max, Math.abs(actual[i] - expected[i]));
    }
    return max;
}

function verifyReferences() {
    const closes = Array.from({ length: 301 }, (_, i) => 80 + 0.04 * i + Math.sin(i / 4) * 2 + Math.cos(i / 17));
    const bars = closes.map((close, i) => ({ open: close - Math.sin(i) * 0.3, high: close + 0.7 + i % 4 * 0.1, low: close - 0.6 - i % 3 * 0.1, close }));
    const referenceFast = referenceEma(closes, 12), referenceSlow = referenceEma(closes, 26);
    const macdLine = referenceFast.map((value, i) => value == null || referenceSlow[i] == null ? null : value - referenceSlow[i]);
    const first = macdLine.findIndex((value) => value != null);
    const signalTail = referenceEma(macdLine.slice(first), 9);
    const signal = macdLine.map((_, i) => i < first ? null : signalTail[i - first]);
    const macdHist = macdLine.map((value, i) => value == null || signal[i] == null ? null : value - signal[i]);
    const actualMacd = ta.macd(closes);
    return {
        fixture: '301 deterministic daily bars: linear drift + sine/cosine; independent SMA-seeded EMA and Wilder RSI/ATR implementations',
        maximumAbsoluteDeviation: {
            ema20: maxDeviation(ta.ema(closes, 20), referenceEma(closes, 20)),
            rsi14: maxDeviation(ta.rsi(closes, 14), referenceRsi(closes, 14)),
            atr14: maxDeviation(ta.atr(bars, 14), referenceAtr(bars, 14)),
            macdLine: maxDeviation(actualMacd.line, macdLine),
            macdSignal: maxDeviation(actualMacd.signal, signal),
            macdHistogram: maxDeviation(actualMacd.hist, macdHist)
        }
    };
}

if (require.main === module) process.stdout.write(`${JSON.stringify(verifyReferences(), null, 2)}\n`);
module.exports = { verifyReferences };
