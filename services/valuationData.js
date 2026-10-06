'use strict';
// Real inputs for the valuation and swing engines, fetched server-side from Yahoo Finance:
// fiscal-year history (with the share price at each fiscal year end), same-sector peers,
// and daily bars. Nothing is filled in when Yahoo has no value.

const peerGroups = require('./peerGroups');
const HISTORY_TTL = 12 * 3600e3;
const PEERS_TTL = 12 * 3600e3;
const BARS_TTL = 10 * 60e3;
const cache = new Map();
const inflight = new Map();

function cached(key, ttl, fn) {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.t < ttl) return Promise.resolve(hit.v);
    if (inflight.has(key)) return inflight.get(key);
    const p = Promise.resolve().then(fn).then((v) => {
        cache.set(key, { t: Date.now(), v });
        if (cache.size > 1500) cache.delete(cache.keys().next().value);
        return v;
    }).finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const pick = (row, ...keys) => { for (const k of keys) if (num(row[k]) !== null) return row[k]; return null; };

async function mapLimit(items, limit, fn) {
    const out = new Array(items.length);
    let next = 0;
    const worker = async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); } };
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
    return out;
}

async function loadHistory(yf, symbol) {
    return cached('hist:' + symbol, HISTORY_TTL, async () => {
        const [ts, chart] = await Promise.all([
            yf.fundamentalsTimeSeries(symbol, { period1: new Date(Date.now() - 7 * 365 * 864e5), type: 'annual', module: 'all' }, { validateResult: false }),
            yf.chart(symbol, { period1: new Date(Date.now() - 7 * 365 * 864e5), interval: '1mo', events: 'div' }, { validateResult: false })
        ]);
        const months = (chart.quotes || []).filter((q) => num(q.close) !== null && q.date).map((q) => ({ t: new Date(q.date).getTime(), close: q.close }));
        const divs = (chart.events && chart.events.dividends ? chart.events.dividends : [])
            .map((d) => ({ t: new Date(d.date).getTime(), amount: num(d.amount) })).filter((d) => d.amount !== null);
        const rows = (ts || []).filter((r) => r && r.date && (num(r.totalRevenue) !== null || num(r.dilutedEPS) !== null))
            .sort((a, b) => new Date(a.date) - new Date(b.date));
        let prevEnd = null;
        const years = rows.map((r) => {
            const end = new Date(r.date).getTime();
            // month bar containing (or just before) the fiscal year end
            const bar = months.filter((m) => m.t <= end + 20 * 864e5).pop();
            const priceAtEnd = bar && Math.abs(end - bar.t) < 45 * 864e5 ? bar.close : null;
            const yearDivs = divs.filter((d) => d.t <= end && (prevEnd === null ? d.t > end - 365 * 864e5 : d.t > prevEnd));
            prevEnd = end;
            const da = pick(r, 'reconciledDepreciation', 'depreciationAndAmortization');
            return {
                year: new Date(r.date).getUTCFullYear(),
                fiscalYearEnd: new Date(r.date).toISOString().slice(0, 10),
                price: priceAtEnd,
                eps: pick(r, 'dilutedEPS', 'basicEPS'),
                revenue: pick(r, 'totalRevenue', 'operatingRevenue'),
                grossProfit: pick(r, 'grossProfit'),
                operatingIncome: pick(r, 'operatingIncome'),
                ebitda: pick(r, 'EBITDA', 'normalizedEBITDA'),
                netIncome: pick(r, 'netIncomeCommonStockholders', 'netIncome'),
                interestExpense: pick(r, 'interestExpense'),
                da,
                fcf: pick(r, 'freeCashFlow'),
                equity: pick(r, 'stockholdersEquity', 'commonStockEquity'),
                debt: pick(r, 'totalDebt'),
                cash: pick(r, 'cashCashEquivalentsAndShortTermInvestments', 'cashAndCashEquivalents'),
                shares: pick(r, 'dilutedAverageShares', 'basicAverageShares', 'ordinarySharesNumber'),
                dps: yearDivs.length ? yearDivs.reduce((s, d) => s + d.amount, 0) : null
            };
        }).filter((y) => y.price !== null);
        return years.slice(-6);
    });
}

async function describePeer(yf, symbol) {
    return cached('peer:' + symbol, PEERS_TTL, async () => {
        const q = await yf.quoteSummary(symbol, { modules: ['price', 'summaryProfile', 'defaultKeyStatistics', 'summaryDetail', 'financialData'] }, { validateResult: false }).catch(() => null);
        if (!q) return null;
        const ks = q.defaultKeyStatistics || {}, sd = q.summaryDetail || {}, fd = q.financialData || {}, pr = q.price || {};
        const marketCap = num(pr.marketCap) ?? num(sd.marketCap);
        const price = num(pr.regularMarketPrice);
        const book = num(ks.bookValue);
        // Yahoo's priceToBook can use another share class's price (BRK-B); trust it only if it matches price/book.
        const pb = num(ks.priceToBook) !== null && price && book > 0 && Math.abs(ks.priceToBook / (price / book) - 1) < 0.25 ? ks.priceToBook : null;
        return {
            symbol,
            name: pr.shortName || pr.longName || symbol,
            sector: (q.summaryProfile && q.summaryProfile.sector) || null,
            industry: (q.summaryProfile && q.summaryProfile.industry) || null,
            marketCap,
            forwardPE: num(sd.forwardPE) ?? num(ks.forwardPE),
            trailingPE: num(sd.trailingPE),
            evEbitda: num(ks.enterpriseToEbitda),
            evSales: num(ks.enterpriseToRevenue),
            pb,
            fcfYield: num(fd.freeCashflow) !== null && marketCap > 0 ? fd.freeCashflow / marketCap : null,
            dividendYield: num(sd.dividendYield)
        };
    });
}

const MAX_THEME_PEERS = 10;
const MIN_USABLE_PEERS = 3;

// Peers from the curated theme groups (services/peerGroups.js). The symbol's groups are tried in order
// (most specific first) until one yields at least 3 stocks Yahoo can describe. When there are more than 10
// members, the ones closest in market cap are kept so a micro-cap is not compared with a $4T company.
async function loadThemePeers(yf, symbol) {
    for (const g of peerGroups.peersFor(symbol)) {
        const described = (await mapLimit(g.peers, 5, (s) => describePeer(yf, s))).filter(Boolean);
        if (described.length < MIN_USABLE_PEERS) continue;
        const self = await describePeer(yf, symbol).catch(() => null);
        const ref = self && self.marketCap > 0 ? Math.log(self.marketCap) : null;
        const ranked = ref === null ? described : described.slice().sort((a, b) => Math.abs(Math.log(a.marketCap || 1) - ref) - Math.abs(Math.log(b.marketCap || 1) - ref));
        return ranked.slice(0, MAX_THEME_PEERS).map((p) => ({ ...p, basis: 'theme', groupId: g.id, groupLabel: g.label }));
    }
    return null;
}

// Themed peers first; Yahoo's "people also watch" list (filtered to the same sector, with a second hop)
// only for symbols that belong to no group.
async function loadPeers(yf, symbol, sector) {
    return cached('peers2:' + symbol + ':' + (sector || ''), PEERS_TTL, async () => {
        const themed = await loadThemePeers(yf, symbol).catch(() => null);
        if (themed && themed.length) return themed;
        if (!sector) return [];
        const base = symbol.replace(/-[A-Z]$/, '');
        const seen = new Set([symbol]);
        const accept = (s) => s && !seen.has(s) && s.replace(/-[A-Z]$/, '') !== base;
        const recs = async (s) => ((await yf.recommendationsBySymbol(s).catch(() => null)) || {}).recommendedSymbols || [];
        let candidates = (await recs(symbol)).map((r) => r.symbol).filter(accept);
        candidates.forEach((s) => seen.add(s));
        let described = (await mapLimit(candidates.slice(0, 8), 4, (s) => describePeer(yf, s))).filter(Boolean);
        let same = described.filter((p) => p.sector === sector);
        if (same.length < 5) {
            const hop = (await Promise.all(same.slice(0, 5).map((p) => recs(p.symbol)))).flat().map((r) => r.symbol).filter(accept);
            const extra = [...new Set(hop)].slice(0, 12);
            extra.forEach((s) => seen.add(s));
            const more = (await mapLimit(extra, 4, (s) => describePeer(yf, s))).filter(Boolean);
            same = [...same, ...more.filter((p) => p.sector === sector)];
        }
        return same.slice(0, 10).map((p) => ({ ...p, basis: 'sector' }));
    });
}

async function loadDailyBars(yf, symbol, options = {}) {
    const period1 = options.period1 instanceof Date ? options.period1 : new Date(Date.now() - 420 * 864e5);
    const includeMeta = options.includeMeta === true;
    const cacheKey = `bars:${symbol}:${period1.toISOString()}:${includeMeta ? 'actions' : 'bars'}`;
    return cached(cacheKey, BARS_TTL, async () => {
        const request = { period1, interval: '1d' };
        if (includeMeta) request.events = 'div,splits';
        const c = await yf.chart(symbol, request, { validateResult: false });
        const quotes = c.quotes || [];
        const normalizeQuote = (q) => {
            const date = q.date ? new Date(q.date) : null;
            const validDate = date && Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : (q.date == null ? null : String(q.date));
            return {
                date: validDate, open: num(q.open), high: num(q.high), low: num(q.low), close: num(q.close),
                adjClose: num(q.adjclose), volume: num(q.volume)
            };
        };
        const bars = includeMeta
            ? quotes.map(normalizeQuote)
            : quotes.filter((q) => q.date && num(q.close) !== null).map(normalizeQuote);
        if (!includeMeta) return bars;
        const ordered = (items, map) => Object.values(items || {}).map(map).filter(Boolean).sort((a, b) => a.date.localeCompare(b.date));
        const events = c.events || {};
        return {
            bars,
            events: {
                dividends: ordered(events.dividends, (event) => event && event.date && num(event.amount) !== null
                    ? { date: new Date(event.date).toISOString().slice(0, 10), amount: num(event.amount) } : null),
                splits: ordered(events.splits, (event) => event && event.date && num(event.numerator) !== null && num(event.denominator) !== null
                    ? { date: new Date(event.date).toISOString().slice(0, 10), numerator: num(event.numerator), denominator: num(event.denominator) } : null)
            }
        };
    });
}

module.exports = { loadHistory, loadPeers, loadThemePeers, loadDailyBars, describePeer };
