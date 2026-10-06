'use strict';

function mean(values) { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null; }

function summarizePortfolio(equityCurve) {
    const curve = equityCurve.filter((row) => Number.isFinite(row.equity) && row.equity > 0);
    if (!curve.length) return { observations: 0, cagr: null, volatility: null, sharpe: null, maxDrawdown: null };
    const returns = curve.slice(1).map((row, i) => row.equity / curve[i].equity - 1).filter(Number.isFinite);
    const avg = mean(returns) ?? 0, variance = returns.length > 1 ? returns.reduce((sum, value) => sum + (value - avg) ** 2, 0) / (returns.length - 1) : 0;
    const volatility = Math.sqrt(variance * 252), durationYears = Math.max(1 / 252, (Date.parse(curve.at(-1).date) - Date.parse(curve[0].date)) / (365.25 * 864e5));
    let peak = curve[0].equity, maxDrawdown = 0;
    for (const row of curve) { peak = Math.max(peak, row.equity); maxDrawdown = Math.max(maxDrawdown, (peak - row.equity) / peak); }
    return { observations: curve.length, startEquity: curve[0].equity, endEquity: curve.at(-1).equity, cagr: (curve.at(-1).equity / curve[0].equity) ** (1 / durationYears) - 1, volatility, sharpe: volatility > 0 ? avg * 252 / volatility : null, maxDrawdown };
}

function simulateLongPortfolio(rows, options = {}) {
    const {
        initialCapital = 100000, maxPositions = 20, riskFraction = 0.01, grossLimit = 1,
        cooldownSessions = 10, holdingPeriod = 20, stopAtr = 1, targetAtr = 2,
        costPerSide = 0.001, topFraction = 0.1
    } = options;
    const costFor = (row) => typeof costPerSide === 'number' ? costPerSide : Number(costPerSide[row?.market] ?? costPerSide.default ?? 0);
    if (!(initialCapital > 0) || !(maxPositions > 0) || !(grossLimit > 0) || !(topFraction > 0 && topFraction <= 1)) throw new RangeError('Invalid portfolio configuration');
    const byDate = new Map(), rowBySymbolDate = new Map();
    for (const row of rows) {
        if (!byDate.has(row.date)) byDate.set(row.date, []);
        byDate.get(row.date).push(row);
        rowBySymbolDate.set(`${row.symbol}|${row.date}`, row);
    }
    const dates = [...byDate.keys()].sort(), dateIndex = new Map(dates.map((date, index) => [date, index]));
    const positions = new Map(), lastExitIndex = new Map(), trades = [], equityCurve = [];
    let cash = initialCapital, turnover = 0, maxGrossExposure = 0, exposureTotal = 0, exposureDays = 0, totalRiskFraction = 0;
    const marketValue = (position, row) => Number(position.shares) * Number(row?.close ?? position.lastMark);
    for (const date of dates) {
        const todayIndex = dateIndex.get(date), todayRows = byDate.get(date), todayBySymbol = new Map(todayRows.map((row) => [row.symbol, row]));
        for (const [symbol, position] of [...positions]) {
            const row = todayBySymbol.get(symbol);
            if (!row) continue;
            const open = Number(row.open), high = Number(row.high), low = Number(row.low), close = Number(row.close);
            let exitPrice = null, exitReason = null;
            const stopHit = low <= position.stop, targetHit = high >= position.target;
            if (stopHit) { exitPrice = open < position.stop ? open : position.stop; exitReason = 'stop'; }
            else if (targetHit) { exitPrice = open > position.target ? open : position.target; exitReason = 'target'; }
            else if (todayIndex - position.entryIndex >= holdingPeriod) { exitPrice = close; exitReason = 'time'; }
            if (exitPrice != null) {
                const exitNotional = position.shares * exitPrice, fee = exitNotional * costFor(row);
                cash += exitNotional - fee; turnover += exitNotional;
                trades.push({ symbol, signalDate: position.signalDate, entryDate: position.entryDate, exitDate: date, entryPrice: position.entryPrice, exitPrice, shares: position.shares, exitReason, grossReturn: exitPrice / position.entryPrice - 1, netPnl: position.shares * (exitPrice - position.entryPrice) - position.entryFee - fee, riskFraction: position.riskFraction });
                positions.delete(symbol); lastExitIndex.set(symbol, todayIndex);
            } else position.lastMark = close;
        }
        let gross = [...positions.values()].reduce((sum, position) => sum + position.shares * position.lastMark, 0);
        let nav = cash + gross;
        const priorDate = todayIndex > 0 ? dates[todayIndex - 1] : null;
        if (priorDate && positions.size < maxPositions && nav > 0) {
            const priorRows = byDate.get(priorDate).filter((row) => Number.isFinite(Number(row.score))).sort((a, b) => Number(b.score) - Number(a.score) || String(a.symbol).localeCompare(String(b.symbol)));
            const pickCount = Math.max(1, Math.ceil(priorRows.length * topFraction));
            for (const signal of priorRows.slice(0, pickCount)) {
                if (positions.size >= maxPositions) break;
                if (positions.has(signal.symbol) || todayBySymbol.has(signal.symbol) === false) continue;
                const exitIdx = lastExitIndex.get(signal.symbol);
                if (exitIdx != null && todayIndex - exitIdx <= cooldownSessions) continue;
                const row = todayBySymbol.get(signal.symbol), entry = Number(row.open), atr = Number(signal.atr);
                if (!(entry > 0) || !(atr > 0) || !Number.isFinite(Number(signal.score))) continue;
                gross = [...positions.values()].reduce((sum, position) => sum + position.shares * position.lastMark, 0);
                nav = cash + gross;
                const riskDistance = atr * stopAtr, desiredShares = nav * riskFraction / riskDistance;
                const exposureCapacity = Math.max(0, nav * grossLimit - gross), cashCapacity = Math.max(0, cash / (1 + costFor(row)));
                const shares = Math.min(desiredShares, exposureCapacity / entry, cashCapacity / entry);
                if (!(shares > 0)) continue;
                const notional = shares * entry, entryFee = notional * costFor(row), actualRisk = shares * riskDistance, actualRiskFraction = actualRisk / nav;
                cash -= notional + entryFee; turnover += notional; totalRiskFraction += actualRiskFraction;
                positions.set(signal.symbol, { signalDate: signal.date, entryDate: date, entryIndex: todayIndex, entryPrice: entry, entryFee, shares, stop: entry - riskDistance, target: entry + atr * targetAtr, lastMark: entry, riskFraction: actualRiskFraction });
                const high = Number(row.high), low = Number(row.low), close = Number(row.close);
                const stopHit = low <= entry - riskDistance, targetHit = high >= entry + atr * targetAtr;
                const immediatePrice = stopHit ? Number(row.open) < entry - riskDistance ? Number(row.open) : entry - riskDistance : targetHit ? Number(row.open) > entry + atr * targetAtr ? Number(row.open) : entry + atr * targetAtr : null;
                if (immediatePrice != null) {
                    const exitFee = shares * immediatePrice * costFor(row), exitNotional = shares * immediatePrice;
                    cash += exitNotional - exitFee; turnover += exitNotional;
                    trades.push({ symbol: signal.symbol, signalDate: signal.date, entryDate: date, exitDate: date, entryPrice: entry, exitPrice: immediatePrice, shares, exitReason: stopHit ? 'stop' : 'target', grossReturn: immediatePrice / entry - 1, netPnl: shares * (immediatePrice - entry) - entryFee - exitFee, riskFraction: actualRiskFraction });
                    positions.delete(signal.symbol); lastExitIndex.set(signal.symbol, todayIndex);
                } else positions.get(signal.symbol).lastMark = close;
                nav = cash + [...positions.values()].reduce((sum, position) => sum + position.shares * position.lastMark, 0);
            }
        }
        gross = [...positions.values()].reduce((sum, position) => sum + position.shares * position.lastMark, 0);
        nav = cash + gross;
        const exposure = nav > 0 ? gross / nav : 0;
        maxGrossExposure = Math.max(maxGrossExposure, exposure); exposureTotal += exposure; exposureDays++;
        equityCurve.push({ date, equity: nav, grossExposure: exposure, openPositions: positions.size });
    }
    if (positions.size) {
        const lastDate = dates.at(-1), lastRows = byDate.get(lastDate), lastBySymbol = new Map(lastRows.map((row) => [row.symbol, row]));
        for (const [symbol, position] of positions) {
            const finalRow = lastBySymbol.get(symbol), price = Number(finalRow?.close ?? position.lastMark), exitFee = position.shares * price * costFor(finalRow);
            cash += position.shares * price - exitFee; turnover += position.shares * price;
            trades.push({ symbol, signalDate: position.signalDate, entryDate: position.entryDate, exitDate: lastDate, entryPrice: position.entryPrice, exitPrice: price, shares: position.shares, exitReason: 'end_of_data', grossReturn: price / position.entryPrice - 1, netPnl: position.shares * (price - position.entryPrice) - position.entryFee - exitFee, riskFraction: position.riskFraction });
        }
        positions.clear();
        if (equityCurve.length) { equityCurve.at(-1).equity = cash; equityCurve.at(-1).grossExposure = 0; equityCurve.at(-1).openPositions = 0; }
    }
    const metrics = summarizePortfolio(equityCurve);
    const averageEquity = mean(equityCurve.map((row) => row.equity)) || initialCapital;
    Object.assign(metrics, { trades: trades.length, turnover: turnover / averageEquity, averageExposure: exposureDays ? exposureTotal / exposureDays : 0, maxGrossExposure, averageRiskPerTrade: trades.length ? totalRiskFraction / trades.length : 0, targetRiskFraction: riskFraction, maxPositions, cooldownSessions, grossLimit });
    return { trades, equityCurve, metrics };
}

function buyAndHoldBenchmark(bars, { costPerSide = 0.001 } = {}) {
    if (!bars || bars.length < 2) return { status: 'unavailable', reason: 'benchmark_history_missing', metrics: null, equityCurve: [] };
    const normalized = bars.map((bar) => {
        const close = Number(bar.adjClose ?? bar.close), raw = Number(bar.close), factor = raw > 0 ? close / raw : 1;
        return { date: bar.date, open: Number(bar.open) * factor, high: Number(bar.high) * factor, low: Number(bar.low) * factor, close };
    });
    const entry = normalized[0].open, exit = normalized.at(-1).close;
    if (!(entry > 0) || !(exit > 0)) return { status: 'unavailable', reason: 'invalid_benchmark_prices', metrics: null, equityCurve: [] };
    const shares = 1 / (entry * (1 + costPerSide));
    const equityCurve = [{ date: normalized[0].date, equity: 1 }];
    for (let i = 0; i < normalized.length; i++) {
        const bar = normalized[i], liquidationCost = i === normalized.length - 1 ? costPerSide : 0;
        equityCurve.push({ date: bar.date, equity: shares * bar.close * (1 - liquidationCost) });
    }
    const metrics = summarizePortfolio(equityCurve);
    Object.assign(metrics, { trades: 1, turnover: 2, averageExposure: 1, maxGrossExposure: 1, costPerSide });
    return { status: 'available', metrics, equityCurve, grossReturn: exit / entry - 1, netReturn: shares * exit * (1 - costPerSide) - 1 };
}

module.exports = { buyAndHoldBenchmark, simulateLongPortfolio, summarizePortfolio };
