'use strict';

const fs = require('node:fs');
const path = require('node:path');
const ta = require('../../services/ta/indicators');
const { generateRuleSignals } = require('../../services/ta/signals');
const { adjustedPrice, chronologicalSplit, runRuleBacktest, summarizeTrades, tradeReturn } = require('../../services/ta/backtest');
const { fileNameForSymbol } = require('./lib');

const ROOT = path.resolve(__dirname, '../..');
const DATA = path.join(ROOT, 'data/ta');
const HOLDING = 10;
const RULES_WITHOUT_AUTO_SIGNALS = ['vwap_intraday', 'volume_profile', 'sector_rotation', 'breadth_regime', 'elliott_wave', 'wyckoff_vsa'];
const marketIsSet = (symbol) => String(symbol).endsWith('.BK');

function cleanRows(rawBars) {
    const out = [], reasons = {};
    const seen = new Set();
    for (let i = 0; i < rawBars.length; i++) {
        const b = rawBars[i];
        const priceOk = b && ['open', 'high', 'low', 'close'].every((key) => Number.isFinite(Number(b[key])) && Number(b[key]) > 0);
        const ohlcOk = priceOk && Number(b.high) >= Number(b.low) && Number(b.open) <= Number(b.high) && Number(b.open) >= Number(b.low) && Number(b.close) <= Number(b.high) && Number(b.close) >= Number(b.low);
        const dateOk = b && typeof b.date === 'string' && /^\d{4}-\d\d-\d\d$/.test(b.date) && Number.isFinite(Date.parse(`${b.date}T00:00:00Z`));
        let reason = !dateOk ? 'invalid_date' : !priceOk ? 'invalid_or_nonpositive_price' : !ohlcOk ? 'invalid_ohlc_range' : seen.has(b.date) ? 'duplicate_date' : null;
        if (!reason && out.length && b.date <= out.at(-1).date) reason = 'non_monotonic_date';
        if (reason) { reasons[reason] = (reasons[reason] || 0) + 1; continue; }
        seen.add(b.date);
        out.push({ ...b, open: Number(b.open), high: Number(b.high), low: Number(b.low), close: Number(b.close), adjClose: b.adjClose == null ? null : Number(b.adjClose), volume: b.volume == null ? null : Number(b.volume) });
    }
    return { bars: out, reasons };
}

function seededRandom(seed) {
    let state = seed >>> 0;
    return () => { state = (1664525 * state + 1013904223) >>> 0; return state / 4294967296; };
}

function randomSignals(n, start, end, count, seed) {
    const candidates = [];
        for (let i = start; i < end; i++) candidates.push(i);
    const rand = seededRandom(seed), selected = [];
    while (candidates.length && selected.length < count) {
        const idx = Math.floor(rand() * candidates.length);
        const candidate = candidates.splice(idx, 1)[0];
        if (selected.every((prior) => Math.abs(candidate - prior) > HOLDING + 1)) selected.push(candidate);
    }
    const signals = new Array(n).fill(false);
    for (const idx of selected.sort((a, b) => a - b)) signals[idx] = true;
    return signals;
}

function regimeArrays(bars) {
    const dmi = ta.dmi(bars, 14), atr = ta.atr(bars, 14), closes = bars.map((bar) => bar.close), sma200 = ta.sma(closes, 200), rv = ta.realizedVolatility(closes, 20);
    const volMedian = new Array(bars.length).fill(null);
    for (let i = 119; i < bars.length; i++) {
        const values = rv.slice(Math.max(1, i - 119), i + 1).filter(Number.isFinite).sort((a, b) => a - b);
        if (values.length) volMedian[i] = values[Math.floor((values.length - 1) / 2)];
    }
    return bars.map((bar, i) => ({
        trend: dmi.adx[i] == null ? 'unknown' : dmi.adx[i] >= 25 ? 'trending' : 'ranging',
        volatility: rv[i] == null || volMedian[i] == null ? 'unknown' : rv[i] > volMedian[i] ? 'high_volatility' : 'low_volatility',
        market: sma200[i] == null ? 'unknown' : closes[i] > sma200[i] ? 'bull' : 'bear',
        atrPercentile: atr[i] == null ? null : atr[i] / closes[i]
    }));
}

function portfolioCurve(trades, symbols, ranges) {
    const bySymbol = new Map();
    for (const trade of trades) {
        if (!bySymbol.has(trade.symbol)) bySymbol.set(trade.symbol, []);
        bySymbol.get(trade.symbol).push(trade);
    }
    const valuesByDate = new Map();
    for (const { symbol, bars } of symbols) {
        const [start, end] = ranges.get(symbol);
        const entries = new Map((bySymbol.get(symbol) || []).map((trade) => [trade.entryIndex, trade]));
        let equity = 1, position = null;
        for (let i = start; i <= end; i++) {
            if (!position && entries.has(i)) {
                const trade = entries.get(i);
                const entryMark = adjustedPrice(bars[i], trade.entry), capital = equity;
                equity -= capital * trade.costPerSide;
                position = { trade, priorMark: entryMark, entryMark, quantity: capital / entryMark, direction: trade.side === 'short' ? -1 : 1 };
            }
            if (position) {
                const { trade } = position;
                const mark = adjustedPrice(bars[i], i === trade.exitIndex ? trade.exit : Number(bars[i].close));
                equity += position.direction * position.quantity * (mark - position.priorMark);
                if (i === trade.exitIndex) { equity -= trade.costPerSide * position.quantity * mark; position = null; }
                else position.priorMark = mark;
            }
            if (!valuesByDate.has(bars[i].date)) valuesByDate.set(bars[i].date, new Map());
            valuesByDate.get(bars[i].date).set(symbol, equity);
        }
    }
    const lastBySymbol = new Map(symbols.map(({ symbol }) => [symbol, 1]));
    const count = Math.max(symbols.length, 1);
    let peak = 1, maxDrawdown = 0, finalEquity = 1;
    for (const date of [...valuesByDate.keys()].sort()) {
        for (const [symbol, value] of valuesByDate.get(date)) lastBySymbol.set(symbol, value);
        const portfolioEquity = [...lastBySymbol.values()].reduce((sum, value) => sum + value, 0) / count;
        peak = Math.max(peak, portfolioEquity);
        maxDrawdown = Math.max(maxDrawdown, (peak - portfolioEquity) / peak);
        finalEquity = portfolioEquity;
    }
    return { equityReturn: finalEquity - 1, maxDrawdown };
}

function safeRead(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }

function run() {
    const manifest = safeRead(path.join(DATA, 'manifest.json'));
    if (!manifest) throw new Error('data/ta/manifest.json is missing');
    const spyStored = safeRead(path.join(DATA, 'raw', fileNameForSymbol('SPY')));
    const spyBenchmarkBars = spyStored ? cleanRows(spyStored.bars || []).bars : null;
    const ruleAggregates = new Map(), perSymbol = [], excludedSymbols = [], exclusions = {}, regimeTrades = new Map(), baselines = { buyAndHold: [], buyAndHold10Bar: [], random: new Map() };
    const exposureYearsByPeriod = Object.fromEntries(['train', 'validation', 'test'].map((period) => [period, 0]));
    const rangesByPeriod = Object.fromEntries(['train', 'validation', 'test'].map((period) => [period, new Map()]));
    const loadedSymbols = [];
    for (const item of manifest.symbols) {
        if (item.status !== 'verified' || ['^SET', '^SET50', 'QUBT'].includes(item.symbol)) {
            excludedSymbols.push({ symbol: item.symbol, reason: item.symbol === 'QUBT' ? 'unadjusted_split_jumps_with_actions' : item.status !== 'verified' ? item.error || item.status : 'invalid_single_quote_or_index_series' });
            continue;
        }
        const stored = safeRead(path.join(DATA, 'raw', fileNameForSymbol(item.symbol)));
        if (!stored) { excludedSymbols.push({ symbol: item.symbol, reason: 'missing_raw_file' }); continue; }
        const { bars, reasons } = cleanRows(stored.bars || []);
        for (const [key, count] of Object.entries(reasons)) exclusions[key] = (exclusions[key] || 0) + count;
        if (bars.length < 252) { excludedSymbols.push({ symbol: item.symbol, reason: 'fewer_than_252_valid_bars', bars: bars.length }); continue; }
        loadedSymbols.push({ symbol: item.symbol, bars });
    }

    const addAggregate = (map, key, trades) => { if (!map.has(key)) map.set(key, []); map.get(key).push(...trades); };
    for (let s = 0; s < loadedSymbols.length; s++) {
        const { symbol, bars } = loadedSymbols[s];
        const split = chronologicalSplit(bars.length);
        for (const period of Object.keys(split)) {
            rangesByPeriod[period].set(symbol, split[period]);
            const [rangeStart, rangeEnd] = split[period];
            exposureYearsByPeriod[period] += Math.max(1 / 252, (Date.parse(bars[rangeEnd].date) - Date.parse(bars[rangeStart].date)) / (365.25 * 864e5));
        }
        const rules = generateRuleSignals(bars, { benchmarkBars: marketIsSet(symbol) ? null : spyBenchmarkBars }), regimes = regimeArrays(bars);
        const market = manifest.symbols.find((row) => row.symbol === symbol)?.market || (symbol.endsWith('.BK') ? 'SET' : 'US');
        const cost = market === 'SET' ? 0.0025 : 0.001;
        const symOut = { symbol, bars: bars.length, firstDate: bars[0].date, lastDate: bars.at(-1).date, rules: {} };
        for (const [ruleName, rule] of Object.entries(rules)) {
            if (rule.status) { symOut.rules[ruleName] = { status: rule.status }; continue; }
            const periods = {};
            for (const period of ['train', 'validation', 'test']) {
                const [start, end] = split[period];
                const backtest = runRuleBacktest({ bars, signals: rule.signals, startIndex: start, endIndex: end, holdingPeriod: HOLDING, costPerSide: cost, side: rule.side });
                periods[period] = { metrics: backtest.metrics, trades: backtest.trades };
                addAggregate(ruleAggregates, `${ruleName}:${period}`, backtest.trades.map((t) => ({ ...t, symbol })));
                if (period === 'test') {
                    for (const trade of backtest.trades) {
                        const keys = [`trend:${regimes[trade.signalIndex].trend}`, `volatility:${regimes[trade.signalIndex].volatility}`, `market:${regimes[trade.signalIndex].market}`];
                        for (const key of keys) { if (!regimeTrades.has(`${ruleName}:${key}`)) regimeTrades.set(`${ruleName}:${key}`, []); regimeTrades.get(`${ruleName}:${key}`).push({ ...trade, symbol }); }
                    }
                    const seed = [...`${symbol}|${ruleName}|${period}`].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 2166136261);
                    const randomized = randomSignals(bars.length, start, Math.max(start, end - HOLDING), backtest.trades.length, seed);
                    const randomResult = runRuleBacktest({ bars, signals: randomized, startIndex: start, endIndex: end, holdingPeriod: HOLDING, costPerSide: cost, side: rule.side });
                    addAggregate(baselines.random, ruleName, randomResult.trades.map((t) => ({ ...t, symbol })));
                    periods.randomTest = { metrics: randomResult.metrics, trades: randomResult.trades };
                }
            }
            symOut.rules[ruleName] = Object.fromEntries(Object.entries(periods).map(([period, value]) => [period, { metrics: value.metrics, ...(value.randomTest ? { randomTest: { metrics: value.randomTest.metrics } } : {}) }]));
        }
        const [testStart, testEnd] = split.test;
        if (testEnd > testStart) {
            const entryIndex = testStart + 1;
            if (entryIndex <= testEnd) {
                const entry = Number(bars[entryIndex].open), exit = Number(bars[testEnd].close);
                const adjustedEntry = adjustedPrice(bars[entryIndex], entry), adjustedExit = adjustedPrice(bars[testEnd], exit);
                const fullTest = tradeReturn({ adjustedEntry, adjustedExit, side: 'long', costPerSide: cost });
                baselines.buyAndHold.push({ symbol, signalIndex: testStart, entryIndex, exitIndex: testEnd, entry, exit, side: 'long', costPerSide: cost, netReturn: fullTest.netReturn, grossReturn: fullTest.grossReturn, rMultiple: fullTest.netReturn / 0.02 });
                const holdExit = entryIndex + HOLDING;
                if (holdExit <= testEnd) {
                    const holdPrice = Number(bars[holdExit].close), adjustedHoldPrice = adjustedPrice(bars[holdExit], holdPrice);
                    const hold = tradeReturn({ adjustedEntry, adjustedExit: adjustedHoldPrice, side: 'long', costPerSide: cost });
                    baselines.buyAndHold10Bar.push({ symbol, signalIndex: testStart, entryIndex, exitIndex: holdExit, entry, exit: holdPrice, side: 'long', costPerSide: cost, netReturn: hold.netReturn, grossReturn: hold.grossReturn, rMultiple: hold.netReturn / 0.02 });
                }
            }
        }
        perSymbol.push(symOut);
        if ((s + 1) % 25 === 0) process.stderr.write(`Processed ${s + 1}/${loadedSymbols.length} symbols\n`);
    }

    const rulesSummary = {};
    const firstDate = Math.min(...loadedSymbols.map((x) => Date.parse(x.bars[0].date))), lastDate = Math.max(...loadedSymbols.map((x) => Date.parse(x.bars.at(-1).date)));
    for (const ruleName of [...new Set(perSymbol.flatMap((symbol) => Object.keys(symbol.rules)))]) {
        rulesSummary[ruleName] = {};
        for (const period of ['train', 'validation', 'test']) {
            const trades = ruleAggregates.get(`${ruleName}:${period}`) || [];
            rulesSummary[ruleName][period] = summarizeTrades(trades, { startDate: new Date(firstDate).toISOString().slice(0, 10), endDate: new Date(lastDate).toISOString().slice(0, 10) });
            const curve = portfolioCurve(trades, loadedSymbols, rangesByPeriod[period]);
            rulesSummary[ruleName][period].maxDrawdown = curve.maxDrawdown;
            rulesSummary[ruleName][period].equityReturn = curve.equityReturn;
            rulesSummary[ruleName][period].signalsPerSymbolYear = exposureYearsByPeriod[period] ? trades.length / exposureYearsByPeriod[period] : null;
        }
        const randomTrades = baselines.random.get(ruleName) || [];
        rulesSummary[ruleName].randomTest = summarizeTrades(randomTrades, { startDate: new Date(firstDate).toISOString().slice(0, 10), endDate: new Date(lastDate).toISOString().slice(0, 10) });
        const randomCurve = portfolioCurve(randomTrades, loadedSymbols, rangesByPeriod.test);
        rulesSummary[ruleName].randomTest.maxDrawdown = randomCurve.maxDrawdown;
        rulesSummary[ruleName].randomTest.equityReturn = randomCurve.equityReturn;
    }
    const regimeSummary = {};
    for (const [key, trades] of regimeTrades) regimeSummary[key] = summarizeTrades(trades);
    const ruleCoverage = {};
    for (const symbol of perSymbol) {
        for (const [name, rule] of Object.entries(symbol.rules)) {
            if (!ruleCoverage[name]) ruleCoverage[name] = { testedSymbols: 0, unavailableSymbols: 0, statuses: {} };
            if (rule.status) {
                ruleCoverage[name].unavailableSymbols++;
                ruleCoverage[name].statuses[rule.status] = (ruleCoverage[name].statuses[rule.status] || 0) + 1;
            } else ruleCoverage[name].testedSymbols++;
        }
    }
    const output = {
        generatedAt: new Date().toISOString(), source: manifest.source, fetchedAt: manifest.fetched_at,
        method: { history: 'per-symbol chronological 60/20/20; fixed rules, no parameter tuning; final test evaluated once', holdingPeriodBars: HOLDING, execution: 'signal after close, entry at next open, exit after 10 holding bars at close; stop checked against daily high/low with conservative stop fill; no overlaps per symbol', costsPerSide: { US: 0.001, SET: 0.0025 }, rStop: 'fallback 2% entry risk when no ATR stop supplied', randomBaseline: 'seeded per symbol/rule, same signal count and holding period; finite sample, not an inferential test', regimes: 'ADX14 >=25 trending else ranging; realized volatility20 above trailing 120-observation median high else low; bull when close > SMA200 else bear' },
        dataset: { candidateSymbols: manifest.symbols.length, symbolsBacktested: loadedSymbols.length, barsBacktested: loadedSymbols.reduce((sum, item) => sum + item.bars.length, 0), excludedSymbols, exclusions },
        rulesWithoutAutoSignals: RULES_WITHOUT_AUTO_SIGNALS,
        rules: rulesSummary, ruleCoverage, regimes: regimeSummary, perSymbol
    };
    const buyHoldCurve = portfolioCurve(baselines.buyAndHold, loadedSymbols, rangesByPeriod.test);
    const buyHold10Curve = portfolioCurve(baselines.buyAndHold10Bar, loadedSymbols, rangesByPeriod.test);
    output.baselines = {
        buyAndHoldFullTest: { ...summarizeTrades(baselines.buyAndHold), ...buyHoldCurve },
        buyAndHold10Bar: { ...summarizeTrades(baselines.buyAndHold10Bar), ...buyHold10Curve },
        randomEntryByRule: Object.fromEntries([...baselines.random].map(([rule, trades]) => [rule, summarizeTrades(trades)]))
    };
    fs.writeFileSync(path.join(DATA, 'backtest-results.json'), JSON.stringify(output, null, 2));
    process.stdout.write(JSON.stringify({ dataset: output.dataset, symbolsBacktested: loadedSymbols.length, rules: Object.keys(rulesSummary).length, output: 'data/ta/backtest-results.json' }, null, 2) + '\n');
    return output;
}

if (require.main === module) run();
module.exports = { cleanRows, portfolioCurve, randomSignals, regimeArrays, run };
