// Daily chart data and technical overlays derived from one validated OHLCV series.
const { ema, rsi, macd } = require('./swingTrade');

const RANGE_DAYS = Object.freeze({ '1mo': 31, '3mo': 93, '6mo': 186, '1y': 365 });
const toNumber = (value) => value === null || value === undefined || value === '' ? null : Number(value);
const finitePositive = (value) => Number.isFinite(value) && value > 0;

function normalizeBars(rawBars) {
    const byDate = new Map();
    for (const row of Array.isArray(rawBars) ? rawBars : []) {
        const time = typeof row?.date === 'string' ? row.date.slice(0, 10) : '';
        if (!/^\d{4}-\d{2}-\d{2}$/.test(time) || !Number.isFinite(Date.parse(time + 'T00:00:00Z'))) continue;
        const open = toNumber(row.open), high = toNumber(row.high);
        const low = toNumber(row.low), close = toNumber(row.close);
        if (![open, high, low, close].every(finitePositive)) continue;
        if (high < Math.max(open, close) || low > Math.min(open, close) || low > high) continue;
        const volume = toNumber(row.volume);
        byDate.set(time, {
            time, open, high, low, close,
            volume: Number.isFinite(volume) && volume >= 0 ? volume : null
        });
    }
    return [...byDate.values()].sort((a, b) => a.time.localeCompare(b.time));
}

function buildChartAnalysis(rawBars, { symbol, range = '3mo', currency = null } = {}) {
    if (!Object.prototype.hasOwnProperty.call(RANGE_DAYS, range)) {
        throw new RangeError('Unsupported chart range');
    }
    const bars = normalizeBars(rawBars);
    const asOf = bars.at(-1)?.time || null;
    const base = {
        status: bars.length ? 'available' : 'unavailable',
        symbol: String(symbol || '').toUpperCase(),
        currency,
        source: 'Yahoo Finance',
        interval: '1d',
        asOf,
        range,
        bars: [],
        levels: { support20: null, resistance20: null, window: 'previous_20_daily_bars' },
        indicators: { rsi14: null, macd: null, macdSignal: null, macdHist: null, volume20: null, volumeRatio: null },
        issues: []
    };
    if (!bars.length) return { ...base, issues: ['price_history_unavailable'] };

    const closes = bars.map((bar) => bar.close);
    const e20 = ema(closes, 20), e50 = ema(closes, 50), e100 = ema(closes, 100);
    const rsi14 = rsi(closes, 14);
    const m = macd(closes);
    const last = bars.length - 1;
    const cutoff = Date.parse(asOf + 'T00:00:00Z') - RANGE_DAYS[range] * 86400000;
    const visible = bars.map((bar, index) => ({
        ...bar,
        ema20: e20[index],
        ema50: e50[index],
        ema100: e100[index]
    })).filter((bar) => Date.parse(bar.time + 'T00:00:00Z') >= cutoff);

    if (bars.length >= 21) {
        const prior = bars.slice(-21, -1);
        base.levels.support20 = Math.min(...prior.map((bar) => bar.low));
        base.levels.resistance20 = Math.max(...prior.map((bar) => bar.high));
    } else {
        base.issues.push('insufficient_history_levels');
    }
    if (bars.length < 100) base.issues.push('insufficient_history_ema100');
    if (Date.now() - Date.parse(asOf + 'T23:59:59Z') > 7 * 86400000) {
        base.issues.push('stale_last_bar');
    }
    const recentVolumes = bars.slice(-20).map((bar) => bar.volume);
    const volume20 = recentVolumes.length === 20 && recentVolumes.every((v) => Number.isFinite(v))
        ? recentVolumes.reduce((sum, value) => sum + value, 0) / 20 : null;
    const lastVolume = bars[last].volume;
    return {
        ...base,
        bars: visible,
        indicators: {
            rsi14: rsi14[last],
            macd: m.line[last],
            macdSignal: m.signal[last],
            macdHist: m.hist[last],
            volume20,
            volumeRatio: volume20 > 0 && Number.isFinite(lastVolume) ? lastVolume / volume20 : null
        }
    };
}

module.exports = { RANGE_DAYS, normalizeBars, buildChartAnalysis };

