'use strict';
const { findConfirmedPivots } = require('./patterns');
// Candidate search for current presentation, independent of the historical research detector.
function enumerateTradeLineCandidates(bars, { pivotWidth = 5, lookback = 180, maxPivots = 20, minSpan = 8, closedEndIndex = bars.length - 1 } = {}) {
    const end = Math.min(bars.length - 1, closedEndIndex), pivots = findConfirmedPivots(bars.slice(0, end + 1), pivotWidth), result = [];
    for (const side of ['support', 'resistance']) {
        const points = pivots[side === 'support' ? 'low' : 'high'].filter((p) => p && p.index >= end - lookback).slice(-maxPivots);
        for (let i = 0; i < points.length; i++) for (let j = i + 1; j < points.length; j++) {
            const first = points[i], second = points[j];
            if (second.index - first.index < minSpan || (side === 'support' ? second.price <= first.price : second.price >= first.price)) continue;
            result.push({ id: side, side, type: 'trendline_' + side, th: side === 'support' ? 'เส้นแนวรับขาขึ้น' : 'เส้นแนวต้านขาลง',
                anchors: [first, second].map((p) => ({ time: bars[p.index].time, price: p.price, confirmedAt: bars[p.confirmedAt].time })),
                scale: 'log', repaintRisk: true });
        }
    }
    return result;
}
module.exports = { enumerateTradeLineCandidates };
