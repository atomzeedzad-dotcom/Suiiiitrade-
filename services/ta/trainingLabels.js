'use strict';

const { labelForwardReturns } = require('./labels');
const swing = require('../swingTrade');

const LABELS = [
    ...[5, 10, 20].map((horizon) => ({ id: `forward_${horizon}`, kind: 'forward', horizon })),
    { id: 'barrier_2_1', kind: 'barrier', targetAtr: 2, stopAtr: 1, horizon: 20 },
    { id: 'barrier_3_1_5', kind: 'barrier', targetAtr: 3, stopAtr: 1.5, horizon: 20 }
];

function adjustedBars(bars) {
    return bars.map((bar) => {
        const rawClose = Number(bar.close), close = Number(bar.adjClose ?? bar.close), factor = rawClose > 0 ? close / rawClose : 1;
        return { ...bar, open: Number(bar.open) * factor, high: Number(bar.high) * factor, low: Number(bar.low) * factor, close, adjClose: close };
    });
}

function buildTrainingLabels(bars, { costPerSide = 0.001, endDateExclusive = null } = {}) {
    const n = bars.length, normalized = adjustedBars(bars), atr = swing.atr(normalized, 14);
    const cutoffIndex = endDateExclusive == null ? n : Math.max(0, normalized.findIndex((bar) => bar.date >= endDateExclusive) < 0 ? n : normalized.findIndex((bar) => bar.date >= endDateExclusive));
    const labelBars = normalized.slice(0, cutoffIndex);
    const forward = labelForwardReturns(labelBars, undefined, [5, 10, 20]);
    const labels = {};
    for (const spec of LABELS) {
        const forwardReturn = new Float64Array(n).fill(NaN), atrReturn = new Float64Array(n).fill(NaN), netReturn = new Float64Array(n).fill(NaN);
        const target = new Int8Array(n).fill(-1), outcome = new Int8Array(n).fill(0), endIndex = new Int32Array(n).fill(-1), valid = new Uint8Array(n);
        const endDate = new Array(n).fill(null), exitPrice = new Float64Array(n).fill(NaN), exitReason = new Array(n).fill(null);
        for (let i = 0; i < n; i++) {
            const origin = Number(normalized[i].close);
            if (!Number.isFinite(origin) || origin <= 0 || !Number.isFinite(atr[i]) || atr[i] <= 0) continue;
            let exit, end, reason = 'time', labelReturn;
            if (spec.kind === 'forward') {
                if (i >= cutoffIndex) continue;
                const item = forward[i][spec.horizon];
                if (!item) continue;
                exit = Number(normalized[i + spec.horizon].close);
                end = i + spec.horizon;
                reason = 'time';
                labelReturn = item.forwardReturn;
            } else {
                const upper = origin + spec.targetAtr * atr[i], lower = origin - spec.stopAtr * atr[i];
                const limit = Math.min(cutoffIndex - 1, i + spec.horizon);
                let hit = false;
                for (let j = i + 1; j <= limit; j++) {
                    const bar = normalized[j], open = Number(bar.open), high = Number(bar.high), low = Number(bar.low);
                    const stopHit = low <= lower, targetHit = high >= upper;
                    if (stopHit) { exit = open < lower ? open : lower; end = j; reason = 'stop'; hit = true; break; }
                    if (targetHit) { exit = open > upper ? open : upper; end = j; reason = 'target'; hit = true; break; }
                }
                if (!hit) {
                    if (i + spec.horizon >= cutoffIndex) continue;
                    end = i + spec.horizon; exit = Number(normalized[end].close); reason = 'time';
                }
                labelReturn = exit / origin - 1;
            }
            if (!Number.isFinite(exit) || exit <= 0 || !Number.isInteger(end) || end >= n) continue;
            const fees = costPerSide * (1 + exit / origin), net = labelReturn - fees;
            forwardReturn[i] = labelReturn; atrReturn[i] = labelReturn * origin / atr[i]; netReturn[i] = net;
            target[i] = Number(net > 0); outcome[i] = spec.kind === 'barrier' ? reason === 'target' ? 1 : reason === 'stop' ? -1 : Math.sign(net) : Math.sign(net);
            endIndex[i] = end; endDate[i] = normalized[end].date; exitPrice[i] = exit; exitReason[i] = reason; valid[i] = 1;
        }
        labels[spec.id] = { spec, forwardReturn, atrReturn, netReturn, target, outcome, endIndex, endDate, exitPrice, exitReason, valid };
    }
    return labels;
}

module.exports = { LABELS, buildTrainingLabels };
