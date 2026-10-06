const test = require('node:test');
const assert = require('node:assert/strict');
const {
    ttm, selectFutureEstimate, normalizeValuationInputs, loadValuationSnapshot
} = require('../services/valuationSnapshot');

const dates = ['2026-06-30', '2026-03-31', '2025-12-31', '2025-09-30',
    '2025-06-30', '2025-03-31', '2024-12-31', '2024-09-30'];
const row = (key, values) => ({ key, values });
function statements(currency = 'USD') {
    return {
        currency, priceCurrency: 'USD', periods: dates.map((end) => ({ end })),
        income: [
            row('revenue', [30, 29, 28, 27, 25, 24, 23, 22]),
            row('ebitda', [8, 8, 7, 7, 6, 6, 5, 5]),
            row('operatingIncome', [7, 7, 6, 6]),
            row('grossProfit', [15, 15, 14, 14])
        ],
        cashflow: [
            row('operatingCF', [10, 9, 8, 7]),
            row('capex', [-2, -2, -2, -2])
        ],
        balance: [row('cash', [20]), row('totalDebt', [10])]
    };
}
const quote = {
    regularMarketPrice: 100, marketCap: 1_000, sharesOutstanding: 10,
    currency: 'USD', epsTrailingTwelveMonths: 5, epsForward: 6
};
const profile = {
    summaryProfile: { sector: 'Technology', industry: 'Software' },
    financialData: { currentRatio: 2, returnOnEquity: 0.2 },
    defaultKeyStatistics: { beta: 1.1 }
};
const args = (overrides = {}) => ({
    symbol: 'TEST', quote, profile, quarterly: statements(),
    annual: { periods: [{ end: '2025-12-31' }], income: [row('revenue', [100])] },
    riskFree: { value: 0.04, source: 'FRED DGS10' }, peers: [{}, {}, {}],
    estimates: [{ date: '2026-12-31', revenueAvg: 120, epsAvg: 7 }],
    ...overrides
});

test('TTM needs four consecutive quarters and four real values', () => {
    assert.equal(ttm(statements(), 'income', 'revenue'), 114);
    const missing = statements();
    missing.income[0].values[2] = null;
    assert.equal(ttm(missing, 'income', 'revenue'), null);
    const gap = statements();
    gap.periods[2].end = '2025-10-01';
    assert.equal(ttm(gap, 'income', 'revenue'), null);
});

test('free cash flow uses observed operating cash flow and absolute CapEx', () => {
    const result = normalizeValuationInputs(args());
    assert.equal(result.input.ocfPerShare, 3.4);
    assert.equal(result.input.capexPerShare, 0.8);
    assert.equal(result.input.fcfPerShare, 2.6);
    assert.equal(result.input.fcfReliable, true);
    assert.equal(result.input.revenueGrowth, 114 / 94 - 1);
    assert.equal(result.sources.freeCashFlowTTM, 'Yahoo Finance quarterly fundamentals');
});

test('missing CapEx is null rather than an assumed percentage', () => {
    const quarterly = statements();
    quarterly.cashflow = quarterly.cashflow.filter((entry) => entry.key !== 'capex');
    const result = normalizeValuationInputs(args({ quarterly }));
    assert.equal(result.input.fcfPerShare, null);
    assert.equal(result.input.fcfReliable, false);
    assert.ok(result.issues.includes('verified_free_cash_flow_unavailable'));
});

test('currency mismatch requires a real FX quote before statement money is used', () => {
    const quarterly = statements('TWD');
    const missing = normalizeValuationInputs(args({ quarterly }));
    assert.equal(missing.input.revenuePerShare, null);
    assert.equal(missing.input.fcfPerShare, null);
    assert.ok(missing.issues.includes('statement_fx_unavailable'));
    const converted = normalizeValuationInputs(args({ quarterly, fxRate: 0.03 }));
    assert.equal(converted.input.revenuePerShare, 114 * 0.03 / 10);
    assert.equal(converted.input.forwardEps, 6);
});

test('reported shares inconsistent with market cap and price are labeled as derived', () => {
    const result = normalizeValuationInputs(args({ quote: { ...quote, sharesOutstanding: 100 } }));
    assert.equal(result.input.sharesOutstanding, 10);
    assert.equal(result.sources.sharesOutstanding, 'derived: market cap / price');
    assert.ok(result.issues.includes('reported_shares_market_cap_mismatch'));
});

test('analyst estimate selects nearest future fiscal period and never fabricates revisions', () => {
    const rows = [
        { date: '2028-12-31', revenueAvg: 160 },
        { date: '2026-12-31', revenueAvg: 120, epsAvg: 7 },
        { date: '2025-12-31', revenueAvg: 100 }
    ];
    assert.equal(selectFutureEstimate(rows, '2025-12-31').date, '2026-12-31');
    const result = normalizeValuationInputs(args({ estimates: rows }));
    assert.ok(Math.abs(result.input.analystGrowth - 0.2) < 1e-12);
    assert.equal(result.input.earningsRevision, null);
    assert.equal(result.estimate.fiscalEnd, '2026-12-31');
});

test('snapshot does not invoke the valuation engine without a currency-matched rate', async () => {
    const deps = {
        fetchQuote: async () => ({ quote: { ...quote, currency: 'THB' }, profile }),
        fetchStatements: async (_, period) => period === 'quarterly' ? statements('THB') : args().annual,
        loadHistory: async () => [], loadPeers: async () => [],
        getRiskFree: async () => ({ value: 0.04, source: 'FRED DGS10' }),
        getRealYield: async () => null, getEstimates: async () => [],
        fetchFx: async () => null
    };
    const result = await loadValuationSnapshot('TEST.BK', deps);
    assert.equal(result.status, 'unavailable');
    assert.equal(result.valuation, null);
    assert.ok(result.issues.includes('currency_risk_free_rate_unavailable'));
});

test('snapshot declines valuation when four consecutive quarterly periods are unavailable', async () => {
    const incomplete = statements();
    incomplete.periods = incomplete.periods.slice(0, 3);
    const result = await loadValuationSnapshot('TEST', {
        fetchQuote: async () => ({ quote, profile }),
        fetchStatements: async (_, period) => period === 'quarterly' ? incomplete : args().annual,
        loadHistory: async () => [], loadPeers: async () => [],
        getRiskFree: async () => ({ value: 0.04, source: 'FRED DGS10' }),
        getRealYield: async () => null, getEstimates: async () => [],
        fetchFx: async () => null
    });
    assert.equal(result.status, 'unavailable');
    assert.equal(result.valuation, null);
    assert.ok(result.issues.includes('four_consecutive_quarters_unavailable'));
});

test('a missing quote price is a source error instead of a fabricated valuation', async () => {
    await assert.rejects(loadValuationSnapshot('TEST', {
        fetchQuote: async () => ({ quote: { currency: 'USD' } }),
        fetchStatements: async () => statements(), loadHistory: async () => [],
        loadPeers: async () => [], getRiskFree: async () => null,
        getRealYield: async () => null, getEstimates: async () => [],
        fetchFx: async () => null
    }), { status: 502 });
});

test('optional estimate failure does not prevent a source-backed valuation snapshot', async () => {
    const result = await loadValuationSnapshot('TEST', {
        fetchQuote: async () => ({ quote, profile }),
        fetchStatements: async (_, period) => period === 'quarterly' ? statements() : args().annual,
        loadHistory: async () => [], loadPeers: async () => [],
        getRiskFree: async () => ({ value: 0.04, source: 'FRED DGS10' }),
        getRealYield: async () => null,
        getEstimates: async () => { throw new Error('FMP unavailable'); },
        fetchFx: async () => null
    });
    assert.equal(result.inputs.analystGrowth, null);
    assert.equal(result.estimate, null);
    assert.ok(result.issues.includes('analyst_estimate_unavailable'));
    assert.equal(result.sources.riskFreeRate, 'FRED DGS10');
    assert.ok(['available', 'single-model', 'unavailable'].includes(result.status));
});
