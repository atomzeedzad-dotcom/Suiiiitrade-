'use strict';

const { evaluateValuation } = require('./valuationEngine');

const number = (value) => typeof value === 'number' && Number.isFinite(value) ? value : null;
const first = (...values) => values.find((value) => number(value) !== null) ?? null;
const daysBetween = (a, b) => (Date.parse(a) - Date.parse(b)) / 864e5;
const field = (statement, section, key) => (statement?.[section] || []).find((row) => row.key === key)?.values || [];

function quarterDates(statement, count = 4) {
    const dates = (statement?.periods || []).slice(0, count).map((period) => period.end);
    if (dates.length !== count || dates.some((date) =>
        !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)))) return false;
    if (dates.some((date, index) => index > 0 && (daysBetween(dates[index - 1], date) < 70 || daysBetween(dates[index - 1], date) > 115))) return false;
    return true;
}

function ttm(statement, section, key, offset = 0) {
    const periods = { ...statement, periods: (statement?.periods || []).slice(offset) };
    if (!quarterDates(periods)) return null;
    const values = field(statement, section, key).slice(offset, offset + 4);
    if (values.length !== 4 || values.some((value) => number(value) === null)) return null;
    return values.reduce((sum, value) => sum + value, 0);
}

function latest(statement, section, key) {
    return number(field(statement, section, key)[0]);
}

function selectFutureEstimate(rows, latestAnnualEnd) {
    if (!Array.isArray(rows) || !latestAnnualEnd) return null;
    return rows.filter((row) =>
        row && /^\d{4}-\d{2}-\d{2}$/.test(row.date) &&
        row.date > latestAnnualEnd &&
        daysBetween(row.date, latestAnnualEnd) <= 750 &&
        [row.revenueAvg, row.epsAvg, row.ebitdaAvg].some((value) => number(value) !== null)
    ).sort((a, b) => a.date.localeCompare(b.date))[0] || null;
}

function normalizeValuationInputs({ symbol, quote, profile = {}, quarterly, annual, history = [], peers = [],
    riskFree = null, realBondYield = null, estimates = [], fxRate = null }) {
    const issues = [];
    const sources = {};
    const record = (key, value, source) => {
        sources[key] = value === null ? null : source;
        return value;
    };
    const price = number(quote?.regularMarketPrice);
    const priceCurrency = quote?.currency || quarterly?.priceCurrency || null;
    const financialCurrency = quarterly?.currency || priceCurrency;
    const fiscalEnd = quarterly?.periods?.[0]?.end || null;
    const statementAge = fiscalEnd ? daysBetween(new Date().toISOString().slice(0, 10), fiscalEnd) : Infinity;
    if (!quarterDates(quarterly)) issues.push('four_consecutive_quarters_unavailable');
    if (statementAge > 240 || statementAge < 0) issues.push('financial_statements_stale_or_missing');
    if (!price || !priceCurrency) issues.push('quote_unavailable');
    if (priceCurrency !== 'USD') issues.push('currency_risk_free_rate_unavailable');

    let conversion = 1;
    if (financialCurrency !== priceCurrency) {
        conversion = number(fxRate) && fxRate > 0 ? fxRate : null;
        if (conversion === null) issues.push('statement_fx_unavailable');
    }
    const money = (value) => number(value) !== null && conversion !== null ? value * conversion : null;
    const marketCap = record('marketCap', first(quote?.marketCap, profile.summaryDetail?.marketCap), 'Yahoo Finance quote');
    const reportedShares = first(quote?.sharesOutstanding, profile.defaultKeyStatistics?.sharesOutstanding);
    const impliedShares = marketCap > 0 && price > 0 ? marketCap / price : null;
    const disagreement = reportedShares > 0 && impliedShares > 0 &&
        Math.abs(reportedShares - impliedShares) / impliedShares > 0.2;
    const shares = disagreement || !(reportedShares > 0) ? impliedShares : reportedShares;
    if (disagreement) issues.push('reported_shares_market_cap_mismatch');
    if (!(shares > 0)) issues.push('shares_unavailable');
    record('sharesOutstanding', shares, disagreement || !(reportedShares > 0) ? 'derived: market cap / price' : 'Yahoo Finance quote');

    const revenue = money(ttm(quarterly, 'income', 'revenue'));
    const previousRevenue = money(ttm(quarterly, 'income', 'revenue', 4));
    const ebitda = money(ttm(quarterly, 'income', 'ebitda'));
    const operatingIncome = money(ttm(quarterly, 'income', 'operatingIncome'));
    const grossProfit = money(ttm(quarterly, 'income', 'grossProfit'));
    const netIncome = money(ttm(quarterly, 'income', 'netIncome'));
    const interestExpense = money(ttm(quarterly, 'income', 'interestExpense'));
    const pretaxIncome = money(ttm(quarterly, 'income', 'pretaxIncome'));
    const taxProvision = money(ttm(quarterly, 'income', 'tax'));
    const ocf = money(ttm(quarterly, 'cashflow', 'operatingCF'));
    const rawCapex = money(ttm(quarterly, 'cashflow', 'capex'));
    const capex = rawCapex === null ? null : Math.abs(rawCapex);
    const fcf = ocf !== null && capex !== null ? ocf - capex : null;
    const cash = money(latest(quarterly, 'balance', 'cash'));
    const debt = money(latest(quarterly, 'balance', 'totalDebt'));
    const equity = money(latest(quarterly, 'balance', 'equity'));
    if (fcf === null) issues.push('verified_free_cash_flow_unavailable');
    const statementSource = 'Yahoo Finance quarterly fundamentals';
    for (const [key, value] of Object.entries({ revenueTTM: revenue, ebitdaTTM: ebitda,
        operatingCashFlowTTM: ocf, capexTTM: capex, freeCashFlowTTM: fcf, cash, debt, equity })) {
        record(key, value, statementSource);
    }
    if (conversion !== null && financialCurrency !== priceCurrency) record('fxRate', conversion, 'Yahoo Finance FX quote');

    const estimate = selectFutureEstimate(estimates, annual?.periods?.[0]?.end);
    const annualRevenue = latest(annual, 'income', 'revenue');
    const analystGrowth = estimate && annualRevenue > 0 && number(estimate.revenueAvg) !== null
        ? estimate.revenueAvg / annualRevenue - 1 : null;
    if (!estimate) issues.push('analyst_estimate_unavailable');
    record('analystGrowth', number(analystGrowth), 'FMP annual analyst estimate / Yahoo annual revenue');
    const riskFreeRate = number(riskFree?.value);
    if (riskFreeRate === null || riskFreeRate <= 0 || riskFreeRate >= 0.2) issues.push('risk_free_rate_unavailable');
    record('riskFreeRate', riskFreeRate, riskFree?.source || null);
    if (!Array.isArray(peers) || peers.length < 3) issues.push('peer_coverage_low');

    const quoteForwardEps = first(quote?.epsForward, profile.defaultKeyStatistics?.forwardEps);
    const estimateForwardEps = financialCurrency === priceCurrency && estimate ? number(estimate.epsAvg) : null;
    const forwardEps = first(quoteForwardEps, estimateForwardEps);
    record('forwardEps', forwardEps, quoteForwardEps !== null ? 'Yahoo Finance quote' : 'FMP annual analyst estimate');
    const historicalGrowth = revenue > 0 && previousRevenue > 0 ? revenue / previousRevenue - 1 : null;
    record('historicalGrowth', historicalGrowth, statementSource);
    const taxRate = pretaxIncome > 0 && taxProvision !== null
        ? Math.min(0.5, Math.max(0, taxProvision / pretaxIncome)) : null;
    const investedCapital = debt !== null && equity !== null && cash !== null ? debt + equity - cash : null;
    const roic = operatingIncome !== null && taxRate !== null && investedCapital > 0
        ? operatingIncome * (1 - taxRate) / investedCapital : null;
    const interestCoverage = operatingIncome !== null && interestExpense !== null && interestExpense !== 0
        ? operatingIncome / Math.abs(interestExpense) : null;
    record('returnOnInvestedCapital', roic, statementSource);
    record('interestCoverage', interestCoverage, statementSource);

    const input = {
        symbol, price, currency: priceCurrency, asOf: fiscalEnd, sector: profile.summaryProfile?.sector || null,
        industry: profile.summaryProfile?.industry || null, marketCap, sharesOutstanding: shares,
        epsTTM: first(quote?.epsTrailingTwelveMonths, profile.defaultKeyStatistics?.trailingEps),
        forwardEps, revenuePerShare: revenue !== null && shares > 0 ? revenue / shares : null,
        ebitdaTTM: ebitda, ocfPerShare: ocf !== null && shares > 0 ? ocf / shares : null,
        capexPerShare: capex !== null && shares > 0 ? capex / shares : null,
        fcfPerShare: fcf !== null && shares > 0 ? fcf / shares : null, fcfReliable: fcf !== null,
        cash, debt, netDebt: cash !== null && debt !== null ? debt - cash : null,
        netCashPerShare: cash !== null && debt !== null && shares > 0 ? (cash - debt) / shares : null,
        analystGrowth: number(analystGrowth), historicalGrowth, sustainableGrowth: null,
        revenueGrowth: historicalGrowth,
        grossMargin: grossProfit !== null && revenue > 0 ? grossProfit / revenue : null,
        operatingMargin: operatingIncome !== null && revenue > 0 ? operatingIncome / revenue : null,
        returnOnEquity: netIncome !== null && equity > 0 ? netIncome / equity : number(profile.financialData?.returnOnEquity),
        returnOnInvestedCapital: roic, interestCoverage,
        currentRatio: number(profile.financialData?.currentRatio),
        debtToEquity: number(profile.financialData?.debtToEquity) !== null ? profile.financialData.debtToEquity / 100 : null,
        beta: first(profile.defaultKeyStatistics?.beta, profile.summaryDetail?.beta),
        riskFreeRate, realBondYield: number(realBondYield),
        bookValuePerShare: first(quote?.bookValue, profile.defaultKeyStatistics?.bookValue),
        dividendYield: number(profile.summaryDetail?.dividendYield),
        history, peers, earningsRevision: null,
        netDebtToEbitda: cash !== null && debt !== null && ebitda > 0 ? (debt - cash) / ebitda : null
    };
    for (const [key, value] of Object.entries({
        price, epsTTM: input.epsTTM, beta: input.beta, bookValuePerShare: input.bookValuePerShare,
        marketCap, sharesOutstanding: shares
    })) record(key, value, key === 'sharesOutstanding' ? sources.sharesOutstanding : 'Yahoo Finance quote');
    for (const key of ['revenuePerShare', 'fcfPerShare', 'ocfPerShare', 'capexPerShare',
        'grossMargin', 'operatingMargin', 'netDebt', 'netCashPerShare', 'netDebtToEbitda']) {
        record(key, input[key], statementSource);
    }
    if (financialCurrency !== priceCurrency && conversion === null) {
        input.analystGrowth = null;
        input.forwardEps = quoteForwardEps;
        sources.analystGrowth = null;
        sources.forwardEps = quoteForwardEps !== null ? 'Yahoo Finance quote' : null;
    }
    return { input, sources, issues, estimate: estimate ? {
        fiscalEnd: estimate.date, revenueAvg: number(estimate.revenueAvg),
        epsAvg: number(estimate.epsAvg), ebitdaAvg: number(estimate.ebitdaAvg)
    } : null, currencies: { quote: priceCurrency, financial: financialCurrency }, fxRate: conversion };
}

async function loadValuationSnapshot(symbol, deps) {
    const [quoteResult, quarterResult, annualResult, historyResult, yieldResult, realYieldResult, estimatesResult] = await Promise.allSettled([
        deps.fetchQuote(symbol), deps.fetchStatements(symbol, 'quarterly'), deps.fetchStatements(symbol, 'annual'),
        deps.loadHistory(symbol), deps.getRiskFree(), deps.getRealYield(), deps.getEstimates(symbol)
    ]);
    if (quoteResult.status !== 'fulfilled') throw Object.assign(new Error('Quote source unavailable'), { status: 502 });
    const q = quoteResult.value;
    const quote = q?.quote;
    if (!(number(quote?.regularMarketPrice) > 0)) {
        throw Object.assign(new Error('Quote price unavailable'), { status: 502 });
    }
    const profile = q?.profile || {};
    const quarterly = quarterResult.status === 'fulfilled' ? quarterResult.value : null;
    const annual = annualResult.status === 'fulfilled' ? annualResult.value : null;
    const history = historyResult.status === 'fulfilled' ? historyResult.value : [];
    const peers = await deps.loadPeers(symbol, profile.summaryProfile?.sector || null).catch(() => []);
    const financialCurrency = quarterly?.currency;
    const priceCurrency = quote?.currency || quarterly?.priceCurrency;
    const fxRate = financialCurrency && priceCurrency && financialCurrency !== priceCurrency
        ? await deps.fetchFx(financialCurrency, priceCurrency).catch(() => null) : null;
    const normalized = normalizeValuationInputs({
        symbol, quote, profile, quarterly, annual, history, peers,
        riskFree: yieldResult.status === 'fulfilled' ? yieldResult.value : null,
        realBondYield: realYieldResult.status === 'fulfilled' ? realYieldResult.value : null,
        estimates: estimatesResult.status === 'fulfilled' ? estimatesResult.value : [], fxRate
    });
    const usable = normalized.input.price > 0 && normalized.input.currency === 'USD' &&
        normalized.input.riskFreeRate > 0 && quarterDates(quarterly) &&
        !normalized.issues.includes('financial_statements_stale_or_missing');
    const valuation = usable ? evaluateValuation(normalized.input) : null;
    return {
        symbol, status: valuation?.status || 'unavailable',
        valuation, inputs: { ...normalized.input, history: undefined, peers: undefined },
        sources: normalized.sources, issues: normalized.issues,
        estimate: normalized.estimate, peerCount: peers.length, historyYears: history.length,
        currencies: normalized.currencies, fxRate: normalized.fxRate,
        asOf: { quote: quote?.regularMarketTime || null, financials: normalized.input.asOf, requested: new Date().toISOString() }
    };
}

module.exports = { field, ttm, selectFutureEstimate, normalizeValuationInputs, loadValuationSnapshot };
