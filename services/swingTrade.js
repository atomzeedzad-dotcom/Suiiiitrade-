'use strict';
// Swing-trade plan from daily bars: EMA 20/50/100 trend, RSI 14, ATR 14, MACD 12/26/9, volume.
// Independent of the long-term valuation. Never produces levels from missing data.

const MIN_BARS = 120;
const round = (v, d = 2) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);

function ema(values, period) {
    const out = new Array(values.length).fill(null);
    if (values.length < period) return out;
    let prev = values.slice(0, period).reduce((s, v) => s + v, 0) / period;
    out[period - 1] = prev;
    const k = 2 / (period + 1);
    for (let i = period; i < values.length; i++) {
        prev = values[i] * k + prev * (1 - k);
        out[i] = prev;
    }
    return out;
}

// Wilder's RSI
function rsi(closes, period = 14) {
    const out = new Array(closes.length).fill(null);
    if (closes.length <= period) return out;
    let gain = 0, loss = 0;
    for (let i = 1; i <= period; i++) {
        const d = closes[i] - closes[i - 1];
        if (d > 0) gain += d; else loss -= d;
    }
    gain /= period; loss /= period;
    const value = () => (gain === 0 && loss === 0 ? 50 : loss === 0 ? 100 : 100 - 100 / (1 + gain / loss));
    out[period] = value();
    for (let i = period + 1; i < closes.length; i++) {
        const d = closes[i] - closes[i - 1];
        gain = (gain * (period - 1) + Math.max(d, 0)) / period;
        loss = (loss * (period - 1) + Math.max(-d, 0)) / period;
        out[i] = value();
    }
    return out;
}

// Wilder's ATR on true range
function atr(bars, period = 14) {
    const tr = bars.map((b, i) => (i === 0
        ? b.high - b.low
        : Math.max(b.high - b.low, Math.abs(b.high - bars[i - 1].close), Math.abs(b.low - bars[i - 1].close))));
    const out = new Array(bars.length).fill(null);
    if (bars.length < period) return out;
    // first ATR uses the true ranges that have a previous close
    const start = period === 1 ? 1 : period;
    if (bars.length <= start - (period === 1 ? 0 : 1)) return out;
    if (period === 1) {
        for (let i = 1; i < bars.length; i++) out[i] = tr[i];
        return out;
    }
    let prev = tr.slice(1, period + 1).reduce((s, v) => s + v, 0) / period;
    out[period] = prev;
    for (let i = period + 1; i < bars.length; i++) {
        prev = (prev * (period - 1) + tr[i]) / period;
        out[i] = prev;
    }
    return out;
}

function macd(closes) {
    const fast = ema(closes, 12), slow = ema(closes, 26);
    const line = closes.map((_, i) => (fast[i] != null && slow[i] != null ? fast[i] - slow[i] : null));
    const firstIdx = line.findIndex((v) => v != null);
    const signalPart = firstIdx < 0 ? [] : ema(line.slice(firstIdx), 9);
    const signal = line.map((_, i) => (i < firstIdx ? null : signalPart[i - firstIdx]));
    const hist = line.map((v, i) => (v != null && signal[i] != null ? v - signal[i] : null));
    return { line, signal, hist };
}

function cleanBars(raw) {
    return (Array.isArray(raw) ? raw : [])
        .filter((b) => b && [b.high, b.low, b.close].every((v) => Number.isFinite(Number(v)) && Number(v) > 0))
        .map((b) => ({ date: b.date, open: Number(b.open), high: Number(b.high), low: Number(b.low), close: Number(b.close), volume: b.volume == null ? null : Number(b.volume) }));
}

function insufficient(reason, bars) {
    return {
        status: 'insufficient-data',
        asOf: bars.length ? bars.at(-1).date : null,
        bars: bars.length,
        trend: { state: 'unknown', ema20: null, ema50: null, ema100: null },
        indicators: {},
        setup: { type: 'none', signal: 'insufficient-data' },
        plan: null,
        checks: [],
        reasons: [reason]
    };
}

function buildSwingPlan(rawBars) {
    const bars = cleanBars(rawBars);
    if (bars.length < MIN_BARS) return insufficient(`มีข้อมูลราคารายวัน ${bars.length} วัน ต้องมีอย่างน้อย ${MIN_BARS} วันสำหรับ EMA 100`, bars);
    const recent = bars.slice(-20);
    if (recent.some((b) => !Number.isFinite(b.volume) || b.volume <= 0)) return insufficient('ข้อมูลปริมาณซื้อขาย 20 วันล่าสุดไม่ครบ', bars);

    const closes = bars.map((b) => b.close);
    const e20 = ema(closes, 20), e50 = ema(closes, 50), e100 = ema(closes, 100);
    const r = rsi(closes, 14);
    const a = atr(bars, 14);
    const m = macd(closes);
    const n = bars.length - 1;
    const last = bars[n];
    const price = last.close;
    const ema20 = e20[n], ema50 = e50[n], ema100 = e100[n];
    const atr14 = a[n], rsi14 = r[n];
    const volume20 = recent.reduce((s, b) => s + b.volume, 0) / recent.length;
    const volumeRatio = last.volume / volume20;
    const slope50 = e50[n - 10] ? ema50 / e50[n - 10] - 1 : null;
    const prior20High = Math.max(...bars.slice(-21, -1).map((b) => b.high));
    const swingLow10 = Math.min(...bars.slice(-10).map((b) => b.low));
    const resistance60 = Math.max(...bars.slice(-60).map((b) => b.high));

    let trend = 'sideways';
    if (price > ema50 && ema20 > ema50 && ema50 > ema100 && slope50 > 0) trend = 'uptrend';
    else if (price < ema50 && ema20 < ema50 && ema50 < ema100 && slope50 < 0) trend = 'downtrend';

    const histRising = m.hist[n] != null && m.hist[n - 1] != null && m.hist[n] > m.hist[n - 1];
    const nearEma = last.low <= ema20 + 0.5 * atr14 && price >= ema50 - 0.5 * atr14;
    const pullbackTouched = bars.slice(-5).some((b) => b.low <= ema20 + 0.5 * atr14);
    const isBreakout = price > prior20High && volumeRatio >= 1.5 && ema20 > ema50;
    const overextended = rsi14 > 75 || price > ema20 + 2.5 * atr14;

    const checks = [
        { label: 'ราคาเหนือ EMA 50', pass: price > ema50 },
        { label: 'EMA 20 > EMA 50 > EMA 100', pass: ema20 > ema50 && ema50 > ema100 },
        { label: 'EMA 50 ชี้ขึ้น (10 วัน)', pass: slope50 > 0 },
        { label: `RSI 14 อยู่ในช่วง 40–70 (${round(rsi14, 1)})`, pass: rsi14 >= 40 && rsi14 <= 70 },
        { label: 'MACD Histogram เพิ่มขึ้น', pass: histRising },
        { label: `ปริมาณวันล่าสุด ${round(volumeRatio, 2)} เท่าของค่าเฉลี่ย 20 วัน`, pass: volumeRatio >= 1 }
    ];

    const reasons = [];
    let type = 'none', signal = 'wait', plan = null;
    let entry = null, stop = null;

    if (trend === 'downtrend') {
        signal = 'avoid';
        reasons.push('แนวโน้มขาลง: ราคาและ EMA 20 อยู่ต่ำกว่า EMA 50 และ EMA 100');
    } else if (overextended && !isBreakout) {
        reasons.push(`ราคาวิ่งไกลเกินไป (RSI ${round(rsi14, 1)} หรือห่าง EMA 20 เกิน 2.5 ATR) รอย่อก่อน`);
    } else if (isBreakout && rsi14 <= 80) {
        type = 'breakout';
        entry = price;
        stop = Math.max(prior20High - atr14, Math.min(swingLow10, ema20) - 0.5 * atr14);
        reasons.push(`ปิดเหนือจุดสูงสุด 20 วันด้วยปริมาณ ${round(volumeRatio, 2)} เท่าของค่าเฉลี่ย`);
    } else if (trend === 'uptrend' && pullbackTouched && nearEma && rsi14 >= 38 && rsi14 <= 62 && price > ema50) {
        type = 'pullback';
        entry = Math.max(price, last.high);
        stop = Math.min(swingLow10, ema50) - 0.5 * atr14;
        reasons.push('แนวโน้มขาขึ้นและราคาย่อมาใกล้ EMA 20/50 โดยยังยืนเหนือ EMA 50');
        if (!histRising) reasons.push('MACD ยังไม่กลับตัวขึ้น ควรรอแท่งยืนยัน');
    } else if (trend === 'uptrend') {
        reasons.push('แนวโน้มขาขึ้น แต่ยังไม่มีจังหวะย่อหรือเบรกเอาต์ที่ชัดเจน');
    } else {
        reasons.push('แนวโน้มยังไม่ชัด (EMA เรียงตัวไม่ครบ) ยังไม่มีจุดเข้า');
    }

    if (entry && stop && stop < entry) {
        const risk = entry - stop;
        const riskPct = risk / entry * 100;
        const byR = entry + 1.5 * risk;
        const target1 = resistance60 > byR ? Math.min(resistance60, entry + 2 * risk) : byR;
        const target2 = entry + 3 * risk;
        const rewardRisk = (target1 - entry) / risk;
        if (riskPct > 10) {
            reasons.push(`จุดตัดขาดทุนห่าง ${round(riskPct, 1)}% เกิน 10% ความเสี่ยงต่อครั้งสูงเกินไป`);
            type = type === 'none' ? 'none' : type;
        } else if (rewardRisk < 1.5) {
            reasons.push(`ผลตอบแทนต่อความเสี่ยง ${round(rewardRisk, 2)} ต่ำกว่า 1.5`);
        } else {
            signal = 'buy-setup';
            plan = {
                entry: round(entry), stop: round(stop), target1: round(target1), target2: round(target2),
                riskPct: round(riskPct), rewardRisk: round(rewardRisk),
                atrMultipleToStop: round(risk / atr14)
            };
        }
    }

    return {
        status: 'available',
        asOf: last.date,
        bars: bars.length,
        price: round(price),
        trend: { state: trend, ema20: round(ema20), ema50: round(ema50), ema100: round(ema100), slope50Pct: round(slope50 * 100) },
        indicators: {
            rsi14: round(rsi14, 1), atr14: round(atr14), atrPct: round(atr14 / price * 100),
            macd: round(m.line[n], 3), macdSignal: round(m.signal[n], 3), macdHist: round(m.hist[n], 3),
            volume20: Math.round(volume20), volumeRatio: round(volumeRatio), high20: round(prior20High),
            swingLow10: round(swingLow10), resistance60: round(resistance60)
        },
        setup: { type, signal },
        plan,
        checks,
        reasons
    };
}

module.exports = { ema, rsi, atr, macd, buildSwingPlan, MIN_BARS };
