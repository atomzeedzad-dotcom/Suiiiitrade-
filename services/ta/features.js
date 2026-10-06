'use strict';

const swing = require('../swingTrade');
const ta = require('./indicators');
const { pivotFamilies } = require('./structure');

const FEATURE_MANIFEST = [
    ...[20, 50, 100, 200].flatMap((period) => [
        { family: 'trend', name: `ema${period}_slope20`, definition: `EMA${period}[t]/EMA${period}[t-20]-1`, lookback: period + 20, nanPolicy: 'null_until_full_lookback', type: 'continuous' },
        { family: 'trend', name: `close_ema${period}_atr`, definition: `(adjustedClose[t]-EMA${period}[t])/ATR14[t]`, lookback: period, nanPolicy: 'null_until_full_lookback', type: 'continuous' }
    ]),
    { family: 'trend', name: 'adx14', definition: 'Wilder ADX14 from adjusted high/low/close', lookback: 28, nanPolicy: 'null_until_full_lookback', type: 'continuous' },
    { family: 'trend', name: 'plus_di14', definition: '+DI14', lookback: 14, nanPolicy: 'null_until_full_lookback', type: 'continuous' },
    { family: 'trend', name: 'minus_di14', definition: '-DI14', lookback: 14, nanPolicy: 'null_until_full_lookback', type: 'continuous' },
    { family: 'trend', name: 'ema50_ema200_distance_atr', definition: '(EMA50[t]-EMA200[t])/ATR14[t]', lookback: 200, nanPolicy: 'null_until_full_lookback', type: 'continuous' },
    { family: 'momentum', name: 'rsi14', definition: 'Wilder RSI14 of adjusted close', lookback: 15, nanPolicy: 'null_until_full_lookback', type: 'continuous' },
    { family: 'momentum', name: 'macd_hist_atr', definition: 'MACD(12,26,9) histogram / ATR14', lookback: 34, nanPolicy: 'null_until_full_lookback', type: 'continuous' },
    ...[21, 63, 126].map((period) => ({ family: 'momentum', name: `roc${period}`, definition: `adjustedClose[t]/adjustedClose[t-${period}]-1`, lookback: period, nanPolicy: 'null_until_full_lookback', type: 'continuous' })),
    { family: 'momentum', name: 'stochastic_k14', definition: 'Stochastic %K(14), raw close location in rolling range', lookback: 14, nanPolicy: 'null_until_full_lookback', type: 'continuous' },
    { family: 'volatility', name: 'atr14_pct', definition: 'ATR14 / adjusted close', lookback: 14, nanPolicy: 'null_until_full_lookback', type: 'continuous' },
    { family: 'volatility', name: 'bb_width20', definition: 'Bollinger bandwidth20 with 2 standard deviations', lookback: 20, nanPolicy: 'null_until_full_lookback', type: 'continuous' },
    { family: 'volatility', name: 'bb_percent_b20', definition: 'Bollinger %B20', lookback: 20, nanPolicy: 'null_until_full_lookback', type: 'continuous' },
    { family: 'volatility', name: 'squeeze20', definition: 'BB width20 below its trailing 120-bar 20th percentile', lookback: 139, nanPolicy: 'null_until_full_lookback', type: 'binary' },
    { family: 'volatility', name: 'atr_percentile252', definition: 'Current ATR% percentile rank in trailing 252 observations', lookback: 252, nanPolicy: 'null_until_full_lookback', type: 'continuous' },
    { family: 'volume', name: 'volume_ratio20', definition: 'volume[t] / mean(volume[t-19..t])', lookback: 20, nanPolicy: 'null_if_any_volume_missing_or_nonpositive', type: 'continuous' },
    { family: 'volume', name: 'obv_slope20', definition: 'OBV change over 20 bars / (20 * mean volume20)', lookback: 40, nanPolicy: 'null_if_any_volume_missing_or_nonpositive', type: 'continuous' },
    { family: 'volume', name: 'cmf20', definition: 'Chaikin Money Flow20', lookback: 20, nanPolicy: 'null_if_any_volume_missing_or_nonpositive', type: 'continuous' },
    ...[20, 60, 252].flatMap((period) => [
        { family: 'structure', name: `distance_high${period}_atr`, definition: `(adjustedClose[t]-rollingHigh${period}[t])/ATR14[t]`, lookback: period, nanPolicy: 'null_until_full_lookback', type: 'continuous' },
        { family: 'structure', name: `distance_low${period}_atr`, definition: `(adjustedClose[t]-rollingLow${period}[t])/ATR14[t]`, lookback: period, nanPolicy: 'null_until_full_lookback', type: 'continuous' }
    ]),
    { family: 'structure', name: 'breakout20', definition: 'adjusted close[t] > highest adjusted high[t-20..t-1]', lookback: 21, nanPolicy: 'null_until_full_lookback', type: 'binary' },
    { family: 'structure', name: 'breakdown20', definition: 'adjusted close[t] < lowest adjusted low[t-20..t-1]', lookback: 21, nanPolicy: 'null_until_full_lookback', type: 'binary' },
    { family: 'structure', name: 'pivot_distance_atr', definition: '(adjusted close[t]-prior-day classic pivot)/ATR14[t]', lookback: 15, nanPolicy: 'null_until_full_lookback', type: 'continuous' },
    ...[21, 63, 126].map((period) => ({ family: 'relative_strength', name: `rs${period}`, definition: `asset adjusted return over ${period} bars minus same-date benchmark adjusted return`, lookback: period + 1, nanPolicy: 'null_if_benchmark_missing', type: 'continuous' })),
    { family: 'regime', name: 'adx_bucket', definition: '0 if ADX<20, 1 if 20<=ADX<25, 2 if ADX>=25', lookback: 28, nanPolicy: 'null_until_full_lookback', type: 'ordinal' },
    { family: 'regime', name: 'atr_percentile_bucket', definition: '0 low (<33rd), 1 middle, 2 high (>=67th) trailing ATR% rank', lookback: 252, nanPolicy: 'null_until_full_lookback', type: 'ordinal' },
    { family: 'regime', name: 'spy_above_ema200', definition: 'SPY adjusted close above SPY EMA200 on the same date', lookback: 200, nanPolicy: 'null_if_spy_missing', type: 'binary' }
];

const featureNames = FEATURE_MANIFEST.map((row) => row.name);
const lagged = (values, i, period) => i >= period && Number.isFinite(values[i]) && Number.isFinite(values[i - period]) && values[i - period] !== 0 ? values[i] / values[i - period] - 1 : NaN;
const finite = (value) => value == null || !Number.isFinite(Number(value)) ? NaN : Number(value);

function adjustedBars(bars) {
    return bars.map((bar) => {
        const close = Number(bar.close), adjustedClose = Number(bar.adjClose ?? bar.close);
        const factor = close > 0 && Number.isFinite(adjustedClose) ? adjustedClose / close : 1;
        return { ...bar, open: Number(bar.open) * factor, high: Number(bar.high) * factor, low: Number(bar.low) * factor, close: adjustedClose, adjClose: adjustedClose };
    });
}

function rollingPercentileRank(values, period = 252) {
    const out = new Float64Array(values.length).fill(NaN);
    const unique = [...new Set(values.filter(Number.isFinite))].sort((a, b) => a - b), index = new Map(unique.map((value, i) => [value, i + 1]));
    const tree = new Int32Array(unique.length + 1), window = new Int32Array(values.length);
    const add = (position, delta) => { for (let i = position; i < tree.length; i += i & -i) tree[i] += delta; };
    const sum = (position) => { let total = 0; for (let i = position; i > 0; i -= i & -i) total += tree[i]; return total; };
    for (let i = 0; i < values.length; i++) {
        if (Number.isFinite(values[i])) { window[i] = index.get(values[i]); add(window[i], 1); }
        if (i >= period) { const expired = window[i - period]; if (expired) add(expired, -1); }
        if (i >= period - 1 && Number.isFinite(values[i])) {
            const position = window[i], less = sum(position - 1), equal = sum(position) - less;
            out[i] = (less + (equal - 1) / 2) / Math.max(1, period - 1);
        }
    }
    return out;
}

function rollingQuantile(values, period, fraction) {
    const out = new Float64Array(values.length).fill(NaN), unique = [...new Set(values.filter(Number.isFinite))].sort((a, b) => a - b);
    const index = new Map(unique.map((value, i) => [value, i + 1])), tree = new Int32Array(unique.length + 1), window = new Int32Array(values.length);
    const add = (position, delta) => { for (let i = position; i < tree.length; i += i & -i) tree[i] += delta; };
    const select = (rank) => {
        let indexAt = 0, bit = 1;
        while ((bit << 1) < tree.length) bit <<= 1;
        for (; bit; bit >>= 1) { const next = indexAt + bit; if (next < tree.length && tree[next] < rank) { indexAt = next; rank -= tree[next]; } }
        return unique[indexAt];
    };
    let validCount = 0;
    for (let i = 0; i < values.length; i++) {
        if (Number.isFinite(values[i])) { window[i] = index.get(values[i]); add(window[i], 1); validCount++; }
        if (i >= period) { const expired = window[i - period]; if (expired) { add(expired, -1); validCount--; } }
        if (i >= period - 1 && validCount === period) out[i] = select(Math.max(1, Math.ceil(fraction * period)));
    }
    return out;
}

function rollingExtremes(values, period, mode) {
    const out = new Float64Array(values.length).fill(NaN), deque = new Int32Array(values.length);
    let head = 0, tail = 0;
    for (let i = 0; i < values.length; i++) {
        while (head < tail && deque[head] <= i - period) head++;
        while (head < tail && (mode === 'max' ? values[deque[tail - 1]] <= values[i] : values[deque[tail - 1]] >= values[i])) tail--;
        deque[tail++] = i;
        if (i >= period - 1) out[i] = values[deque[head]];
    }
    return out;
}

function buildFeatureSeries({ symbol, market = String(symbol).endsWith('.BK') ? 'SET' : 'US', bars, benchmarkBars = null, spyBars = null }) {
    if (!Array.isArray(bars)) throw new TypeError('bars must be an array');
    const n = bars.length, adjusted = adjustedBars(bars), closes = adjusted.map((bar) => bar.close), atr = swing.atr(adjusted, 14);
    const features = Object.fromEntries(featureNames.map((name) => [name, new Float32Array(n).fill(NaN)]));
    const setFeature = (name, i, value) => { const parsed = finite(value); if (Number.isFinite(parsed)) features[name][i] = parsed; };
    const emas = Object.fromEntries([20, 50, 100, 200].map((period) => [period, swing.ema(closes, period)]));
    for (const period of [20, 50, 100, 200]) {
        const key = `ema${period}`;
        for (let i = 0; i < n; i++) {
            const e = emas[period][i];
            setFeature(`${key}_slope20`, i, lagged(emas[period], i, 20));
            setFeature(`close_${key}_atr`, i, e != null && atr[i] > 0 ? (closes[i] - e) / atr[i] : NaN);
        }
    }
    const dmi = ta.dmi(adjusted, 14), rsi = swing.rsi(closes, 14), macd = swing.macd(closes), stoch = ta.stochastic(adjusted);
    const bands = ta.bollingerBands(closes, 20, 2), percentB = ta.percentB(closes, bands);
    const atrPct = closes.map((close, i) => atr[i] > 0 ? atr[i] / close : NaN), atrPercentile = rollingPercentileRank(atrPct, 252);
    const width = ta.bandWidthPercent(bands), squeezeThreshold = rollingQuantile(width.map(finite), 120, 0.2);
    const squeeze = width.map((value, i) => Number.isFinite(value) && Number.isFinite(squeezeThreshold[i]) ? Number(value <= squeezeThreshold[i]) : NaN);
    const vr = ta.volumeRatio(bars, 20), obv = ta.obv(bars), cmf = ta.cmf(bars, 20), volumeSeries = bars.map((bar) => Number(bar.volume));
    const averageVolume20 = ta.sma(volumeSeries, 20), validVolume = bars.map((bar) => Number.isFinite(Number(bar.volume)) && Number(bar.volume) > 0 ? 1 : 0);
    const rollingValidVolume = new Int16Array(n); let validSum = 0;
    for (let i = 0; i < n; i++) { validSum += validVolume[i]; if (i >= 20) validSum -= validVolume[i - 20]; rollingValidVolume[i] = validSum; }
    const highs = Object.fromEntries([20, 60, 252].map((period) => [period, { upper: rollingExtremes(adjusted.map((bar) => bar.high), period, 'max'), lower: rollingExtremes(adjusted.map((bar) => bar.low), period, 'min') }]));
    const classic = ta.classicPivots(adjusted), volumeValid = (i, period) => i >= period - 1 && rollingValidVolume[i] === period;
    for (let i = 0; i < n; i++) {
        setFeature('ema50_ema200_distance_atr', i, atr[i] > 0 && emas[50][i] != null && emas[200][i] != null ? (emas[50][i] - emas[200][i]) / atr[i] : NaN);
        setFeature('adx14', i, dmi.adx[i]); setFeature('plus_di14', i, dmi.plusDi[i]); setFeature('minus_di14', i, dmi.minusDi[i]);
        setFeature('rsi14', i, rsi[i]); setFeature('macd_hist_atr', i, atr[i] > 0 ? macd.hist[i] / atr[i] : NaN);
        for (const period of [21, 63, 126]) setFeature(`roc${period}`, i, lagged(closes, i, period));
        setFeature('stochastic_k14', i, stoch.k[i]); setFeature('atr14_pct', i, atrPct[i]);
        setFeature('bb_width20', i, width[i]); setFeature('bb_percent_b20', i, percentB[i]); setFeature('squeeze20', i, squeeze[i]);
        setFeature('atr_percentile252', i, atrPercentile[i]);
        if (volumeValid(i, 20)) {
            setFeature('volume_ratio20', i, vr[i]);
            const averageVolume = averageVolume20[i];
            setFeature('obv_slope20', i, averageVolume > 0 && Number.isFinite(obv[i]) && Number.isFinite(obv[i - 20]) ? (obv[i] - obv[i - 20]) / (20 * averageVolume) : NaN);
            setFeature('cmf20', i, cmf[i]);
        }
        for (const period of [20, 60, 252]) {
            const row = highs[period];
            setFeature(`distance_high${period}_atr`, i, atr[i] > 0 && row.upper[i] != null ? (closes[i] - row.upper[i]) / atr[i] : NaN);
            setFeature(`distance_low${period}_atr`, i, atr[i] > 0 && row.lower[i] != null ? (closes[i] - row.lower[i]) / atr[i] : NaN);
        }
        const priorHigh = i >= 20 ? highs[20].upper[i - 1] : NaN;
        const priorLow = i >= 20 ? highs[20].lower[i - 1] : NaN;
        setFeature('breakout20', i, Number.isFinite(priorHigh) ? Number(closes[i] > priorHigh) : NaN);
        setFeature('breakdown20', i, Number.isFinite(priorLow) ? Number(closes[i] < priorLow) : NaN);
        setFeature('pivot_distance_atr', i, atr[i] > 0 && classic.pivot[i] != null ? (closes[i] - classic.pivot[i]) / atr[i] : NaN);
        setFeature('ema200_slope20', i, lagged(emas[200], i, 20));
        setFeature('adx_bucket', i, dmi.adx[i] == null ? NaN : dmi.adx[i] < 20 ? 0 : dmi.adx[i] < 25 ? 1 : 2);
        setFeature('atr_percentile_bucket', i, Number.isFinite(atrPercentile[i]) ? atrPercentile[i] < 1 / 3 ? 0 : atrPercentile[i] >= 2 / 3 ? 2 : 1 : NaN);
    }
    const benchmarkByDate = new Map((benchmarkBars || []).map((bar) => [bar.date, Number(bar.adjClose ?? bar.close)]));
    const benchmarkIndexes = new Map((benchmarkBars || []).map((bar, i) => [bar.date, i]));
    if (benchmarkBars) for (let i = 0; i < n; i++) {
        const benchmarkIndex = benchmarkIndexes.get(bars[i].date), currentBenchmark = benchmarkByDate.get(bars[i].date);
        if (benchmarkIndex == null || !Number.isFinite(currentBenchmark)) continue;
        for (const period of [21, 63, 126]) {
            const priorIndex = benchmarkIndex - period, priorAsset = closes[i - period], priorBenchmark = priorIndex >= 0 ? Number(benchmarkBars[priorIndex].adjClose ?? benchmarkBars[priorIndex].close) : NaN;
            const currentAsset = closes[i];
            const rs = i >= period && priorAsset > 0 && priorBenchmark > 0 ? (currentAsset / priorAsset) / (currentBenchmark / priorBenchmark) - 1 : NaN;
            setFeature(`rs${period}`, i, rs);
        }
    }
    const spyByDate = new Map((spyBars || []).map((bar) => [bar.date, Number(bar.adjClose ?? bar.close)]));
    const spyCloses = (spyBars || []).map((bar) => Number(bar.adjClose ?? bar.close)), spyEma = swing.ema(spyCloses, 200);
    const spyIndexByDate = new Map((spyBars || []).map((bar, i) => [bar.date, i]));
    for (let i = 0; i < n; i++) {
        const j = spyIndexByDate.get(bars[i].date), spyClose = spyByDate.get(bars[i].date);
        if (j != null && spyEma[j] != null && Number.isFinite(spyClose)) setFeature('spy_above_ema200', i, Number(spyClose > spyEma[j]));
    }
    const conditions = {
        trend: new Uint8Array(n).fill(255), relativeStrength: new Uint8Array(n).fill(255), momentum: new Uint8Array(n).fill(255), volume: new Uint8Array(n).fill(255), structure: new Uint8Array(n).fill(255)
    };
    for (let i = 0; i < n; i++) {
        if (Number.isFinite(features.close_ema50_atr[i]) && Number.isFinite(features.ema50_ema200_distance_atr[i])) conditions.trend[i] = Number(closes[i] > emas[50][i] && emas[50][i] > emas[200][i]);
        if (Number.isFinite(features.rs63[i])) conditions.relativeStrength[i] = Number(features.rs63[i] > 0);
        if (Number.isFinite(features.rsi14[i])) conditions.momentum[i] = Number(features.rsi14[i] >= 50 && features.rsi14[i] <= 70);
        if (Number.isFinite(features.volume_ratio20[i])) conditions.volume[i] = Number(features.volume_ratio20[i] >= 1.2);
        if (Number.isFinite(features.breakout20[i])) conditions.structure[i] = Number(features.breakout20[i] === 1);
    }
    const statuses = { relative_strength: benchmarkBars ? 'available' : 'benchmark_unavailable', set_benchmark: market === 'SET' && !benchmarkBars ? 'benchmark_unavailable' : 'available' };
    return { symbol, market, dates: bars.map((bar) => bar.date), features, conditions, atr: Float32Array.from(atr, finite), adjustedBars: adjusted, statuses };
}

function rankNormalizeCrossSection(rows, names) {
    const output = rows.map((row) => ({ ...row }));
    for (const name of names) {
        const finiteValues = rows.map((item) => Number(item[name])).filter(Number.isFinite).sort((a, b) => a - b);
        if (!finiteValues.length) { output.forEach((row) => { row[name] = NaN; }); continue; }
        const low = finiteValues[Math.floor((finiteValues.length - 1) * 0.01)], high = finiteValues[Math.ceil((finiteValues.length - 1) * 0.99)];
        for (let i = 0; i < rows.length; i++) {
            const value = Number(rows[i][name]);
            if (!Number.isFinite(value)) { output[i][name] = NaN; continue; }
            const clipped = Math.max(low, Math.min(high, value));
            let below = 0, equal = 0;
            for (const candidate of finiteValues) { if (candidate < clipped) below++; else if (candidate === clipped) equal++; else break; }
            output[i][name] = finiteValues.length === 1 ? 0 : 2 * (below + (equal - 1) / 2) / (finiteValues.length - 1) - 1;
        }
    }
    return output;
}

function pruneCorrelatedFeatures(rows, names, { threshold = 0.9 } = {}) {
    const kept = [], dropped = [];
    const correlation = (a, b) => {
        const pairs = rows.map((row) => [Number(row[a]), Number(row[b])]).filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
        if (pairs.length < 3) return NaN;
        const meanA = pairs.reduce((sum, pair) => sum + pair[0], 0) / pairs.length, meanB = pairs.reduce((sum, pair) => sum + pair[1], 0) / pairs.length;
        let cov = 0, varA = 0, varB = 0;
        for (const [x, y] of pairs) { cov += (x - meanA) * (y - meanB); varA += (x - meanA) ** 2; varB += (y - meanB) ** 2; }
        return varA && varB ? cov / Math.sqrt(varA * varB) : NaN;
    };
    for (const name of names) {
        let redundant = null;
        for (const retained of kept) {
            const value = correlation(name, retained);
            if (Number.isFinite(value) && Math.abs(value) > threshold) { redundant = { name, with: retained, correlation: value, reason: `|correlation| > ${threshold}; retained earlier feature ${retained}` }; break; }
        }
        if (redundant) dropped.push(redundant); else kept.push(name);
    }
    return { kept, dropped };
}

function featureRowAt(series, index) {
    return { symbol: series.symbol, market: series.market, date: series.dates[index], features: Object.fromEntries(featureNames.map((name) => [name, Number.isFinite(series.features[name][index]) ? series.features[name][index] : null])), conditions: Object.fromEntries(Object.entries(series.conditions).map(([name, values]) => [name, values[index] === 255 ? null : Boolean(values[index])])) };
}

module.exports = { FEATURE_MANIFEST, buildFeatureSeries, featureNames, featureRowAt, pruneCorrelatedFeatures, rankNormalizeCrossSection };
