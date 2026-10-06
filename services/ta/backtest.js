'use strict';

function chronologicalSplit(length) {
    if (!Number.isInteger(length) || length < 5) throw new RangeError('At least five rows are required for chronological splits');
    const trainEnd = Math.floor(length * 0.6) - 1;
    const validationEnd = Math.floor(length * 0.8) - 1;
    return { train: [0, trainEnd], validation: [trainEnd + 1, validationEnd], test: [validationEnd + 1, length - 1] };
}

function summarizeTrades(trades, { startDate, endDate } = {}) {
    const returns = trades.map((trade) => trade.netReturn), wins = returns.filter((value) => value > 0), losses = returns.filter((value) => value < 0);
    let equity = 1, peak = 1, maxDrawdown = 0;
    for (const value of returns) { equity *= 1 + value; peak = Math.max(peak, equity); maxDrawdown = Math.max(maxDrawdown, (peak - equity) / peak); }
    const grossProfit = wins.reduce((sum, value) => sum + value, 0), grossLoss = Math.abs(losses.reduce((sum, value) => sum + value, 0));
    const years = startDate && endDate ? Math.max(1 / 252, (Date.parse(endDate) - Date.parse(startDate)) / (365.25 * 864e5)) : null;
    return {
        signals: trades.length,
        hitRate: trades.length ? wins.length / trades.length : null,
        averageReturn: trades.length ? returns.reduce((sum, value) => sum + value, 0) / trades.length : null,
        averageR: trades.length ? trades.reduce((sum, trade) => sum + trade.rMultiple, 0) / trades.length : null,
        expectancy: trades.length ? returns.reduce((sum, value) => sum + value, 0) / trades.length : null,
        profitFactor: grossLoss === 0 ? (grossProfit > 0 ? Infinity : null) : grossProfit / grossLoss,
        maxDrawdown,
        signalsPerYear: years == null ? null : trades.length / years,
        equityReturn: equity - 1
    };
}

function adjustedPrice(bar, rawPrice) {
    const factor = bar && bar.adjClose != null && Number.isFinite(Number(bar.adjClose)) && Number(bar.close) > 0 ? Number(bar.adjClose) / Number(bar.close) : 1;
    return Number(rawPrice) * factor;
}

function tradeReturn({ adjustedEntry, adjustedExit, side = 'long', costPerSide = 0 }) {
    if (!(adjustedEntry > 0) || !(adjustedExit > 0)) return null;
    const direction = side === 'short' ? -1 : 1;
    const grossReturn = direction * (adjustedExit / adjustedEntry - 1);
    const netReturn = grossReturn - costPerSide * (1 + adjustedExit / adjustedEntry);
    return { grossReturn, netReturn };
}

function runRuleBacktest({ bars, signals, startIndex = 0, endIndex = bars.length - 1, holdingPeriod = 10, costPerSide = 0.001, side = 'long', stopAtr = null, atr = null }) {
    const trades = [];
    let i = Math.max(0, startIndex);
    const finalIndex = Math.min(endIndex, bars.length - 1);
    while (i < finalIndex) {
        if (signals[i] !== true || i + 1 + holdingPeriod > finalIndex) { i++; continue; }
        const entryIndex = i + 1, entry = Number(bars[entryIndex].open);
        if (!Number.isFinite(entry) || entry <= 0) { i++; continue; }
        const riskDistance = stopAtr && atr && Number.isFinite(atr[entryIndex]) ? stopAtr * atr[entryIndex] : entry * 0.02;
        const stop = side === 'long' ? entry - riskDistance : entry + riskDistance;
        const plannedExit = entryIndex + holdingPeriod;
        let exitIndex = plannedExit, exit = Number(bars[plannedExit].close), exitReason = 'time';
        for (let j = entryIndex; j <= plannedExit; j++) {
            const hit = side === 'long' ? Number(bars[j].low) <= stop : Number(bars[j].high) >= stop;
            if (hit) { exitIndex = j; const open = Number(bars[j].open); exit = side === 'long' ? Math.min(stop, open) : Math.max(stop, open); exitReason = 'stop'; break; }
        }
        const adjustedEntry = adjustedPrice(bars[entryIndex], entry), adjustedExit = adjustedPrice(bars[exitIndex], exit);
        const { grossReturn, netReturn } = tradeReturn({ adjustedEntry, adjustedExit, side, costPerSide });
        const rMultiple = riskDistance > 0 ? (netReturn * entry) / riskDistance : null;
        trades.push({ signalIndex: i, entryIndex, exitIndex, entry, exit, stop, side, grossReturn, netReturn, rMultiple, exitReason, costPerSide });
        i = exitIndex + 1;
    }
    return { trades, metrics: summarizeTrades(trades, { startDate: bars[startIndex]?.date, endDate: bars[finalIndex]?.date }) };
}

module.exports = { adjustedPrice, chronologicalSplit, runRuleBacktest, summarizeTrades, tradeReturn };
