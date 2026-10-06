'use strict';
// Descriptive technical-analysis payload for /api/technical.
// Everything here is derived from one validated daily OHLCV series. No score, no buy/sell language:
// the Phase 2 study (docs/ta-training.md) found no predictive combined score.
const { normalizeBars } = require('../stockChart');
const ind = require('./indicators');
const { detectCandles, findConfirmedPivots } = require('./patterns');
const { buildPatternLayer, catalogRef } = require('./patternLayer');
const { fibonacciFromConfirmedSwings, matchPivotDivergence } = require('./structure');
const baseRatesFile = require('./baseRates.json');
const { buildTradeLines } = require('./tradeLinesPrototype');
const { assessTradeLineDisplay } = require('./tradeLineDisplay');
const { buildShortTermForecastStatus } = require('./shortTermForecast');

const tf = require('./timeframes');
const RANGE_DAYS = tf.RANGES;
const MAX_OUT_BARS = 3500;
const cmpDesc = (a, b) => (a === b ? 0 : a < b ? 1 : -1);
const CAVEAT = 'ผลย้อนหลัง ไม่รับประกันอนาคต';
const RECENT_BARS = 60;

const finite = (v) => v !== null && v !== undefined && Number.isFinite(Number(v));
const round = (v, d = 4) => (finite(v) ? Number(Number(v).toFixed(d)) : null);
const last = (arr) => (arr.length ? arr[arr.length - 1] : null);

const CANDLE_TH = {
    doji: ['โดจิ', 'neutral'], dragonflyDoji: ['Dragonfly Doji', 'neutral'], gravestoneDoji: ['Gravestone Doji', 'neutral'],
    hammer: ['Hammer (ค้อน)', 'bullish'], hangingMan: ['Hanging Man', 'bearish'], shootingStar: ['Shooting Star', 'bearish'],
    bullishEngulfing: ['Bullish Engulfing', 'bullish'], bearishEngulfing: ['Bearish Engulfing', 'bearish'],
    morningStar: ['Morning Star', 'bullish'], eveningStar: ['Evening Star', 'bearish'],
    insideBar: ['Inside Bar', 'neutral'], outsideBar: ['Outside Bar', 'neutral'],
    bullishPinBar: ['Pin Bar ขาขึ้น', 'bullish'], bearishPinBar: ['Pin Bar ขาลง', 'bearish']
};
const NEUTRAL_WINDOW = 10;
// Candle detectors from services/ta/patterns.js detectCandles (74). Direction and role follow Nison's usage:
// reversal patterns need the opposite prior trend, continuation patterns need the same prior trend, neutral ones need none.
const CANDLE_NEUTRAL = new Set(['doji', 'longLeggedDoji', 'dragonflyDoji', 'gravestoneDoji', 'spinningTop', 'highWave', 'insideBar', 'outsideBar', 'marubozu']);
const CANDLE_CONT_BULL = new Set(['risingThreeMethods', 'matHoldBullish', 'upsideGapThreeMethods', 'separatingLinesBullish', 'sideBySideGapBullish', 'threeLineStrikeBullish', 'bullishMarubozu']);
const CANDLE_CONT_BEAR = new Set(['fallingThreeMethods', 'matHoldBearish', 'downsideGapThreeMethods', 'separatingLinesBearish', 'sideBySideGapBearish', 'downsideGapTasuki', 'onNeck', 'inNeck', 'thrusting', 'threeLineStrikeBearish', 'bearishMarubozu']);
const CANDLE_BEAR_REV = new Set(['hangingMan', 'shootingStar', 'bearishEngulfing', 'bearishHarami', 'haramiCrossBearish', 'darkCloudCover', 'tweezerTop', 'kickingBearish', 'counterattackBearish', 'meetingLinesBearish', 'bearishPinBar', 'upsideGapTwoCrows', 'eveningStar', 'eveningDojiStar', 'abandonedBabyBearish', 'threeBlackCrows', 'advanceBlock', 'deliberation', 'stalledPattern', 'threeInsideDown', 'threeOutsideDown', 'identicalThreeCrows', 'beltHoldBearish']);
function candleRole(key) {
    if (CANDLE_NEUTRAL.has(key)) return { dir: 'neutral', role: 'neutral' };
    if (CANDLE_CONT_BULL.has(key)) return { dir: 'bullish', role: 'continuation' };
    if (CANDLE_CONT_BEAR.has(key)) return { dir: 'bearish', role: 'continuation' };
    if (CANDLE_BEAR_REV.has(key)) return { dir: 'bearish', role: 'reversal' };
    return { dir: 'bullish', role: 'reversal' };
}

function marketOf(symbol) {
    const s = String(symbol || '').toUpperCase();
    if (s.endsWith('.BK')) return 'SET';
    if (/[\^=]|-USD$|\.[A-Z]{1,2}$/.test(s)) return 'OTHER';
    return 'US';
}

function atrSeries(bars, period = 14) {
    const tr = bars.map((b, i) => (i === 0 ? b.high - b.low : Math.max(b.high - b.low, Math.abs(b.high - bars[i - 1].close), Math.abs(b.low - bars[i - 1].close))));
    const out = new Array(bars.length).fill(null);
    if (bars.length <= period) return out;
    let prev = tr.slice(1, period + 1).reduce((a, b) => a + b, 0) / period;
    out[period] = prev;
    for (let i = period + 1; i < bars.length; i++) { prev = (prev * (period - 1) + tr[i]) / period; out[i] = prev; }
    return out;
}

// Cluster confirmed swing pivots into zones (tolerance = 0.5 ATR). A zone's strength is how many pivots fall in it.
function swingZones(bars, atrLast) {
    if (!finite(atrLast) || atrLast <= 0) return { support: [], resistance: [] };
    const piv = findConfirmedPivots(bars, 4);
    const window = bars.length - 252;
    const pts = [];
    for (const side of ['high', 'low']) piv[side].forEach((p) => { if (p && p.confirmedAt < bars.length && p.index >= window) pts.push({ price: p.price, index: p.index }); });
    pts.sort((a, b) => a.price - b.price);
    const zones = [];
    for (const p of pts) {
        const z = zones[zones.length - 1];
        if (z && p.price - z.sum / z.n <= 0.5 * atrLast) { z.sum += p.price; z.n += 1; z.lastIndex = Math.max(z.lastIndex, p.index); } else zones.push({ sum: p.price, n: 1, lastIndex: p.index });
    }
    const close = bars[bars.length - 1].close;
    const rows = zones.filter((z) => z.n >= 2).map((z) => ({ price: round(z.sum / z.n, 4), touches: z.n, kind: 'swing', lastIndex: z.lastIndex }));
    const rank = (a, b) => b.touches - a.touches || b.lastIndex - a.lastIndex;
    const strip = ({ lastIndex, ...rest }) => ({ ...rest, lastTouch: bars[lastIndex].time });
    return {
        support: rows.filter((r) => r.price < close).sort(rank).slice(0, 5).map(strip),
        resistance: rows.filter((r) => r.price >= close).sort(rank).slice(0, 5).map(strip)
    };
}

function pivotLevels(bars) {
    const b = last(bars);
    if (!b) return null;
    const p = (b.high + b.low + b.close) / 3, range = b.high - b.low;
    return { p: round(p), r1: round(2 * p - b.low), r2: round(p + range), s1: round(2 * p - b.high), s2: round(p - range), basis: b.time };
}

function percentRank(values, i, period = 252) {
    const v = values[i];
    if (!finite(v)) return null;
    const win = values.slice(Math.max(0, i - period + 1), i + 1).filter(finite);
    if (win.length < 60) return null;
    return win.filter((x) => x <= v).length / win.length;
}

// Use the exchange date for both previous-session pivots and current-session filtering.
function sessionPivotLevels(bars, timezone) {
    const lastDay = tf.sessionDateKey(last(bars).time, timezone);
    let day = null, group = [];
    for (let i = bars.length - 1; i >= 0; i--) {
        const d = tf.sessionDateKey(bars[i].time, timezone);
        if (d >= lastDay) continue;
        if (day === null) day = d;
        if (d !== day) break;
        group.push(bars[i]);
    }
    if (!group.length) return null;
    const h = Math.max(...group.map((b) => b.high)), l = Math.min(...group.map((b) => b.low)), c = group[0].close;
    const p = (h + l + c) / 3, range = h - l;
    return { p: round(p), r1: round(2 * p - l), r2: round(p + range), s1: round(2 * p - h), s2: round(p - range), basis: day };
}

function buildTechnical(rawBars, { symbol, range = '6mo', interval = '1d', timezone = null, currency = null, exchange = null, spyBars = null, instrumentType = null,
    shortTermSourceApproved = false, shortTermForecastResult = null, now = Date.now() } = {}) {
    if (!Object.prototype.hasOwnProperty.call(RANGE_DAYS, range)) throw new RangeError('Unsupported range');
    const intervalConfig = tf.describeInterval(interval);
    if (!intervalConfig) throw new RangeError('Unsupported interval');
    const intraday = intervalConfig.intraday;
    const bars = intraday ? tf.normalizeIntraday(rawBars) : normalizeBars(rawBars);
    const completion = new Map(rawBars.map((row) => [intraday ? Math.floor(new Date(row.date).getTime() / 1000) : String(row.date).slice(0, 10), row.isClosed]));
    let closedEndIndex = bars.length - 1;
    while (closedEndIndex >= 0 && completion.get(bars[closedEndIndex].time) === false) closedEndIndex--;
    const market = marketOf(symbol);
    const lastObservedDate = !intraday && rawBars.length ? rawBars[rawBars.length - 1].lastObservedDate : null;
    const base = {
        status: bars.length ? 'available' : 'unavailable', symbol: String(symbol || '').toUpperCase(), market, currency, exchange,
        mode: 'descriptive_only', source: 'Yahoo Finance', interval, intraday, timezone: timezone || (market === 'SET' ? 'Asia/Bangkok' : market === 'US' ? 'America/New_York' : 'UTC'), range, asOf: bars.length ? lastObservedDate || last(bars).time : null,
        caveat: CAVEAT, issues: []
    };
    if (!bars.length) return { ...base, bars: [], issues: ['price_history_unavailable'] };
    if (bars.length < 60) base.issues.push('insufficient_history');
    const lastMs = intraday ? last(bars).time * 1000 : Date.parse(base.asOf + 'T23:59:59Z');
    if (now - lastMs > 7 * 86400000) base.issues.push('stale_last_bar');

    const closes = bars.map((b) => b.close);
    const n = bars.length - 1;
    const e20 = ind.ema(closes, 20), e50 = ind.ema(closes, 50), e100 = ind.ema(closes, 100), e200 = ind.ema(closes, 200);
    const bb = ind.bollingerBands(closes, 20, 2);
    const rsi14 = ind.rsi(closes, 14), macd = ind.macd(closes);
    const hasVol = bars.every((b) => finite(b.volume));
    const stoch = ind.stochastic(bars), dmi = ind.dmi(bars, 14);
    const cmfS = hasVol ? ind.cmf(bars, 20) : bars.map(() => null);
    const obvS = hasVol ? ind.obv(bars) : bars.map(() => null);
    const volR = hasVol ? ind.volumeRatio(bars, 20) : bars.map(() => null);
    const atr14 = atrSeries(bars, 14);
    const atrPctS = atr14.map((a, i) => (finite(a) ? a / closes[i] * 100 : null));

    let startIdx;
    if (intraday) {
        const lastT = last(bars).time;
        if (range === '1d') { const day = tf.sessionDateKey(lastT, base.timezone); startIdx = bars.findIndex((b) => tf.sessionDateKey(b.time, base.timezone) === day); }
        else { const cut = lastT - tf.rangeDays(range, lastT * 1000) * 86400; startIdx = bars.findIndex((b) => b.time >= cut); }
    } else {
        const asOfMs = Date.parse(base.asOf + 'T00:00:00Z');
        const cutoff = asOfMs - tf.rangeDays(range, asOfMs) * 86400000;
        startIdx = bars.findIndex((b) => Date.parse(b.time + 'T00:00:00Z') >= cutoff);
        if (intervalConfig.calendarUnit) {
            // Retain the period that overlaps the history boundary, including a long current bucket.
            startIdx = startIdx < 0 ? bars.length - 1 : Math.max(0, startIdx - 1);
        }
    }
    startIdx = Math.max(0, startIdx);
    if (bars.length - startIdx > MAX_OUT_BARS) { startIdx = bars.length - MAX_OUT_BARS; base.issues.push('showing_last_' + MAX_OUT_BARS + '_bars'); }
    const vis = bars.slice(startIdx);
    const outBars = vis.map((b, k) => {
        const i = startIdx + k;
        return {
            ...b, ema20: round(e20[i]), ema50: round(e50[i]), ema100: round(e100[i]), ema200: round(e200[i]),
            bbUpper: round(bb.upper[i]), bbMid: round(bb.middle[i]), bbLower: round(bb.lower[i])
        };
    });
    const series = (arr, mapper) => vis.map((b, k) => { const v = mapper(startIdx + k); return v ? { time: b.time, ...v } : null; }).filter(Boolean);
    const one = (arr) => series(arr, (i) => (finite(arr[i]) ? { value: round(arr[i], 4) } : null));
    const outSeries = {
        rsi14: one(rsi14),
        macd: series(null, (i) => (finite(macd.hist[i]) ? { macd: round(macd.line[i], 4), signal: round(macd.signal[i], 4), hist: round(macd.hist[i], 4) } : null)),
        stochK: one(stoch.k), stochD: one(stoch.d),
        adx: series(null, (i) => (finite(dmi.adx[i]) ? { adx: round(dmi.adx[i], 2), plusDi: round(dmi.plusDi[i], 2), minusDi: round(dmi.minusDi[i], 2) } : null)),
        obv: one(obvS), cmf: one(cmfS)
    };

    const close = closes[n];
    const zones = swingZones(bars, atr14[n]);
    let fib = null;
    try {
        const f = fibonacciFromConfirmedSwings(bars.slice(-252), { pivotWidth: 10 });
        if (f.status === 'available') {
            fib = {
                from: round(f.anchor.direction === 'up' ? f.anchor.low.price : f.anchor.high.price), to: round(f.anchor.direction === 'up' ? f.anchor.high.price : f.anchor.low.price),
                direction: f.anchor.direction, levels: Object.entries(f.retracement).map(([ratio, price]) => ({ ratio: Number(ratio), price: round(price) }))
            };
        }
    } catch (_) { /* optional */ }
    const levels = { support: zones.support, resistance: zones.resistance, pivot: intraday ? sessionPivotLevels(bars, base.timezone) : pivotLevels(bars), fib, window: 'confirmed_swings_252_bars' };

    // structure
    const hi20 = n >= 20 ? Math.max(...bars.slice(n - 20, n).map((b) => b.high)) : null;
    const lo20 = n >= 20 ? Math.min(...bars.slice(n - 20, n).map((b) => b.low)) : null;
    const win252 = bars.slice(-252);
    const hi252 = Math.max(...win252.map((b) => b.high)), lo252 = Math.min(...win252.map((b) => b.low));
    const slow = finite(e200[n]) ? e200[n] : finite(e100[n]) ? e100[n] : null;
    let trend = 'sideways';
    if (finite(e50[n]) && slow !== null) trend = close > e50[n] && e50[n] > slow ? 'up' : close < e50[n] && e50[n] < slow ? 'down' : 'sideways';
    const piv = findConfirmedPivots(bars, 4);
    const lastPiv = (side) => { const p = piv[side].filter((x) => x && x.confirmedAt <= n); return p.length ? p[p.length - 1] : null; };
    const sh = lastPiv('high'), sl = lastPiv('low');
    const structure = {
        trend, trendRule: 'close>EMA50>EMA200 (ขึ้น) / close<EMA50<EMA200 (ลง) มิฉะนั้นไซด์เวย์',
        swingHigh: sh ? { price: round(sh.price), time: bars[sh.index].time } : null, swingLow: sl ? { price: round(sl.price), time: bars[sl.index].time } : null,
        breakout20: hi20 !== null ? close > hi20 : false, breakdown20: lo20 !== null ? close < lo20 : false,
        distToHigh252Pct: round((close / hi252 - 1) * 100, 2), distToLow252Pct: round((close / lo252 - 1) * 100, 2)
    };

    // patterns (last RECENT_BARS bars), candle reversals only when the prior trend fits
    const from = Math.max(0, n - RECENT_BARS + 1);
    const patterns = [];
    const candles = detectCandles(bars);
    const priorTrend = (i) => { const j = i - 1; if (j < 0 || !finite(e50[j])) return null; return closes[j] < e50[j] ? 'down' : closes[j] > e50[j] ? 'up' : null; };
    for (let i = n; i >= from; i--) {
        for (const key of Object.keys(candles)) {
            if (!Array.isArray(candles[key]) || !candles[key][i]) continue;
            const { dir, role } = candleRole(key);
            const ref = catalogRef(key);
            const th = (CANDLE_TH[key] && CANDLE_TH[key][0]) || (ref && ref.th) || key;
            const pt = priorTrend(i);
            if (dir === 'neutral') { if (n - i >= NEUTRAL_WINDOW) continue; patterns.push({ id: key, th, date: bars[i].time, direction: 'neutral', role, kind: 'candle', note: 'แท่งเทียนรูปแบบเป็นกลาง ต้องดูบริบทและแท่งถัดไป' }); continue; }
            const want = role === 'continuation' ? (dir === 'bullish' ? 'up' : 'down') : (dir === 'bullish' ? 'down' : 'up');
            if (pt !== want) continue;
            patterns.push({ id: key, th, date: bars[i].time, direction: dir, role, kind: 'candle',
                note: role === 'continuation' ? 'รูปแบบต่อเนื่องที่เกิดในทิศเดียวกับเทรนด์เดิม (เทียบ EMA50) ยังไม่ใช่การยืนยัน' : (dir === 'bullish' ? 'เกิดหลังราคาอยู่ใต้ EMA50 ยังไม่ใช่การยืนยันกลับตัว' : 'เกิดหลังราคาอยู่เหนือ EMA50 ยังไม่ใช่การยืนยันกลับตัว') });
        }
    }
    const patternLayer = buildPatternLayer(bars, { startIdx });
    patternLayer.issues.forEach((x) => base.issues.push(x));
    patternLayer.patterns.forEach((p) => patterns.push(p));
    patterns.forEach((p) => { if (p.kind === 'candle') { const r = catalogRef(p.id); if (r) p.ref = r.id; } });
    patterns.sort((a, b) => cmpDesc(a.date, b.date));

    const divergences = [];
    try {
        matchPivotDivergence(bars, rsi14.map((v) => (finite(v) ? v : NaN))).filter((e) => e.confirmedAt >= from).forEach((e) => divergences.push({
            type: e.type.startsWith('hidden') ? 'hidden' : 'regular', direction: e.type.endsWith('bullish') ? 'bullish' : 'bearish', indicator: 'rsi',
            from: bars[e.firstPricePivot].time, to: bars[e.secondPricePivot].time
        }));
    } catch (_) { /* optional */ }

    // regime
    const atrRank = percentRank(atrPctS, n);
    let marketTrend = 'unavailable';
    if (market === 'US' && Array.isArray(spyBars) && spyBars.length) {
        const spy = normalizeBars(spyBars), sc = spy.map((b) => b.close), se = ind.ema(sc, 200);
        const lastE = se[spy.length - 1];
        if (finite(lastE)) marketTrend = sc[spy.length - 1] > lastE ? 'bull' : 'bear';
    }
    const adxNow = dmi.adx[n];
    const regime = {
        adx: finite(adxNow) ? (adxNow >= 25 ? 'trending' : 'ranging') : 'unavailable',
        volatility: atrRank === null ? 'unavailable' : atrRank >= 0.67 ? 'high' : atrRank >= 0.33 ? 'mid' : 'low',
        marketTrend, marketBasis: market === 'US' ? 'SPY ปิดเทียบ EMA200' : 'ไม่มีดัชนีอ้างอิงสำหรับตลาดนี้'
    };

    const indicators = {
        rsi14: round(rsi14[n], 2), macdHist: round(macd.hist[n], 4), adx14: round(adxNow, 2), atr14: round(atr14[n], 4), atrPct: round(atrPctS[n], 3),
        bbPercentB: finite(bb.upper[n]) && bb.upper[n] > bb.lower[n] ? round((close - bb.lower[n]) / (bb.upper[n] - bb.lower[n]), 4) : null,
        bbWidth: finite(bb.middle[n]) && bb.middle[n] > 0 ? round((bb.upper[n] - bb.lower[n]) / bb.middle[n] * 100, 3) : null,
        volumeRatio20: round(volR[n], 3), stochK: round(stoch.k[n], 2), cmf20: round(cmfS[n], 4),
        roc63: n >= 63 ? round((close / closes[n - 63] - 1) * 100, 2) : null
    };

    const conditions = [
        { id: 'trend', th: 'แนวโน้มราคา', state: { up: 'ขาขึ้น (ราคาเหนือ EMA50 และ EMA50 เหนือ EMA200)', down: 'ขาลง (ราคาใต้ EMA50 และ EMA50 ใต้ EMA200)', sideways: 'ไซด์เวย์ (เส้นเฉลี่ยไม่เรียงทิศเดียวกัน)' }[trend], value: trend, available: slow !== null },
        { id: 'momentum', th: 'โมเมนตัม RSI 14', state: !finite(indicators.rsi14) ? 'ข้อมูลไม่พอ' : indicators.rsi14 >= 70 ? 'สูงกว่า 70' : indicators.rsi14 <= 30 ? 'ต่ำกว่า 30' : indicators.rsi14 >= 50 ? 'ฝั่งบวก (50–70)' : 'ฝั่งลบ (30–50)', value: indicators.rsi14, available: finite(indicators.rsi14) },
        { id: 'volume', th: 'วอลุ่มเทียบค่าเฉลี่ย 20 แท่ง', state: !finite(indicators.volumeRatio20) ? 'ไม่มีข้อมูลวอลุ่ม' : indicators.volumeRatio20 >= 1.5 ? 'สูงกว่าปกติ' : indicators.volumeRatio20 <= 0.7 ? 'เบากว่าปกติ' : 'ใกล้ปกติ', value: indicators.volumeRatio20, available: finite(indicators.volumeRatio20) }
    ];

    let tradeLayer = { prototype: true, tradeLines: [], plans: [], tradeLineStats: null };
    try {
        const closedBars = bars.slice(0, closedEndIndex + 1);
        const closedZones = closedBars.length ? swingZones(closedBars, atr14[closedEndIndex]) : { support: [], resistance: [] };
        tradeLayer = assessTradeLineDisplay(bars, buildTradeLines(closedBars, { startIndex: startIdx, zones: closedZones }),
            { startIndex: startIdx, closedEndIndex, searchCandidates: true, zones: closedZones });
        tradeLayer.issues.forEach((x) => base.issues.push(x));
    } catch (_) { base.issues.push('trade_lines_unavailable'); }

    // the base rates come from the daily-bar study, so they are only attached to daily charts
    const baseRates = interval !== '1d' ? [] : (baseRatesFile.rates || []).map((r) => ({ ...r, source: baseRatesFile.source }));
    const closedAsOf = closedEndIndex >= 0 ? bars[closedEndIndex].time : null;
    const shortTermForecast = buildShortTermForecastStatus({
        symbol, market, instrumentType, interval, closedBarCount: closedEndIndex + 1,
        asOf: intraday && finite(closedAsOf) ? new Date((closedAsOf + intervalConfig.seconds) * 1000).toISOString() : closedAsOf,
        sourceApproved: shortTermSourceApproved, forecastResult: shortTermForecastResult, nowMs: now
    });

    return {
        ...base, bars: outBars, series: outSeries, levels, indicators, structure, shortTermForecast,
        patterns: [...patterns.filter((p) => p.kind === 'chart'), ...patterns.filter((p) => p.kind !== 'chart').slice(0, 20)].sort((a, b) => cmpDesc(a.date, b.date)), divergences: divergences.slice(-6), regime, conditions, baseRates,
        drawings: [...tradeLayer.tradeLines.filter((tl) => tl.points.length === 2).flatMap((tl) => [
            { id: 'trendline:' + tl.side, groupId: tl.id, type: tl.type, family: 'line', role: tl.displayRole, ref: 'trendline-log', points: tl.points, anchors: tl.anchors,
                status: tl.status, brokenAt: tl.brokenAt, style: tl.style, strength: tl.touches, repaintRisk: 'high', th: tl.th, howDrawn: tl.note,
                measured: { respectProbability: { value: null, calibrated: false }, sampleSize: null, ci95: null, modelVersion: null, verdict: 'descriptive_only', status_th: 'ยังไม่ผ่านการทดสอบล่วงหน้า' } },
            ...(tl.channel ? [{ id: 'channel:' + tl.side, groupId: tl.id, type: 'channel_parallel', family: 'channel', role: 'channel', displayRole: tl.displayRole,
                ref: 'parallel-channel', points: tl.channel, status: tl.status, brokenAt: tl.brokenAt, style: { lineStyle: 'solid', lineWidth: 1 }, channelMeta: tl.channelMeta,
                repaintRisk: 'high', th: 'ขอบกรอบคู่ขนานของ' + tl.th, howDrawn: 'ขอบขนานผ่านสวิงฝั่งตรงข้าม โดยมีอย่างน้อยสองจุดยืนยันภายใน ±0.5 ATR', measured: null }] : [])
        ]), ...patternLayer.drawings],
        tradeLines: tradeLayer.tradeLines, tradeLineDisplay: tradeLayer.tradeLineDisplay || null, plans: tradeLayer.plans, tradeLineStats: tradeLayer.tradeLineStats, tradeLinePrototype: true,
        prevClose: (() => { if (!intraday) return n >= 1 ? bars[n - 1].close : null; const day = tf.sessionDateKey(bars[n].time, base.timezone); for (let i = n; i >= 0; i--) if (tf.sessionDateKey(bars[i].time, base.timezone) < day) return bars[i].close; return null; })(),
        timeframeNotice: interval === '1d' ? null : 'ตัวตรวจจับแพตเทิร์นและเส้นเทรดถูกทดสอบกับกราฟรายวันเท่านั้น ยังไม่ได้ทดสอบบนกรอบ ' + intervalConfig.label + (intraday ? ' ข้อมูลอาจหน่วงตามแหล่งข้อมูล และสถิติย้อนหลังรายวันไม่นำมาใช้กับกรอบนี้' : ' สถิติย้อนหลังรายวันไม่นำมาใช้กับกรอบนี้'),
        score: null, bucket: null, historicalStats: null
    };
}

module.exports = { RANGE_DAYS, CAVEAT, buildTechnical, marketOf, swingZones };
