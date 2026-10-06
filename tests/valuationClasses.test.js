const test = require('node:test');
const assert = require('node:assert/strict');
const { evaluateValuation, classifyCompany, historyStats, peerStats } = require('../services/valuationEngine');

// Four fiscal years, oldest first, as returned by services/valuationData.js
const years = (rows) => rows.map((r, i) => ({ year: 2022 + i, ...r }));
const matureHistory = years([
    { price: 150, eps: 6.0, revenue: 380e9, ebitda: 130e9, operatingIncome: 115e9, netIncome: 99e9, fcf: 110e9, equity: 50e9, debt: 110e9, cash: 48e9, shares: 16.3e9, dps: 0.90, da: 11e9, grossProfit: 170e9, interestExpense: 3e9 },
    { price: 190, eps: 6.1, revenue: 383e9, ebitda: 125e9, operatingIncome: 114e9, netIncome: 97e9, fcf: 100e9, equity: 62e9, debt: 105e9, cash: 61e9, shares: 15.8e9, dps: 0.94, da: 11.5e9, grossProfit: 169e9, interestExpense: 3.9e9 },
    { price: 230, eps: 6.1, revenue: 391e9, ebitda: 134e9, operatingIncome: 123e9, netIncome: 94e9, fcf: 108e9, equity: 57e9, debt: 107e9, cash: 65e9, shares: 15.4e9, dps: 0.98, da: 11.4e9, grossProfit: 180e9, interestExpense: 3.5e9 },
    { price: 250, eps: 7.4, revenue: 416e9, ebitda: 145e9, operatingIncome: 133e9, netIncome: 112e9, fcf: 99e9, equity: 74e9, debt: 99e9, cash: 55e9, shares: 15.0e9, dps: 1.02, da: 11.7e9, grossProfit: 195e9, interestExpense: 3.2e9 }
]);
const techPeers = [
    { symbol: 'P1', sector: 'Technology', industry: 'Consumer Electronics', forwardPE: 26, trailingPE: 30, evEbitda: 20, evSales: 7, pb: 12, fcfYield: 0.03 },
    { symbol: 'P2', sector: 'Technology', industry: 'Software', forwardPE: 30, trailingPE: 34, evEbitda: 24, evSales: 9, pb: 10, fcfYield: 0.028 },
    { symbol: 'P3', sector: 'Technology', industry: 'Semiconductors', forwardPE: 22, trailingPE: 25, evEbitda: 18, evSales: 6, pb: 8, fcfYield: 0.035 },
    { symbol: 'X1', sector: 'Consumer Defensive', industry: 'Discount Stores', forwardPE: 40, trailingPE: 45, evEbitda: 25, evSales: 1, pb: 9, fcfYield: 0.02 }
];
const base = (o = {}) => ({
    symbol: 'TEST', price: 250, currency: 'USD', sector: 'Technology', industry: 'Consumer Electronics',
    marketCap: 3.75e12, sharesOutstanding: 15e9, epsTTM: 7.4, forwardEps: 8.2, fcfPerShare: 6.6, ocfPerShare: 7.4, capexPerShare: 0.8,
    revenuePerShare: 27.7, ebitdaTTM: 145e9, netDebt: 44e9, netCashPerShare: -2.9, cash: 55e9, debt: 99e9,
    analystGrowth: 0.10, historicalGrowth: 0.07, sustainableGrowth: 0.12, revenueGrowth: 0.064,
    operatingMargin: 0.32, grossMargin: 0.47, returnOnEquity: 1.5, returnOnInvestedCapital: 0.5,
    currentRatio: 0.9, debtToEquity: 1.3, interestCoverage: 40, beta: 1.1, riskFreeRate: 0.042, equityRiskPremium: 0.055,
    dividendYield: 0.004, dividendRate: 1.02, bookValuePerShare: 4.9,
    history: matureHistory, peers: techPeers, ...o
});
const model = (r, key) => r.models.find((m) => m.key === key);

test('classification covers every company type', () => {
    assert.equal(classifyCompany(base()), 'quality-growth');
    assert.equal(classifyCompany(base({ sector: 'Real Estate', industry: 'REIT - Retail' })), 'reit');
    assert.equal(classifyCompany(base({ sector: 'Financial Services', industry: 'Banks - Diversified' })), 'financial');
    assert.equal(classifyCompany(base({ sector: 'Industrials', industry: 'Conglomerates' })), 'conglomerate');
    assert.equal(classifyCompany(base({ sector: 'Energy', industry: 'Oil & Gas Integrated' })), 'cyclical');
    assert.equal(classifyCompany(base({ epsTTM: -1.2, forwardEps: -0.5, fcfPerShare: -0.8 })), 'pre-profit');
    assert.equal(classifyCompany(base({ revenueGrowth: 0.45, analystGrowth: 0.4, historicalGrowth: 0.4, sustainableGrowth: 0.4 })), 'hyper-growth');
    // noisy one-period EPS jumps without real revenue growth are not hyper-growth
    assert.notEqual(classifyCompany(base({ revenueGrowth: 0.16, analystGrowth: 0.29, historicalGrowth: 0.31, sustainableGrowth: 0.4 })), 'hyper-growth');
    assert.equal(classifyCompany(base({ epsTTM: -1, forwardEps: 2, fcfPerShare: 1, revenueGrowth: 0.28 })), 'pre-profit');
    assert.equal(classifyCompany(base({ dividendYield: 0.045, dividendRate: 4.5, epsTTM: 7, analystGrowth: 0.03, historicalGrowth: 0.02, sustainableGrowth: 0.03, revenueGrowth: 0.02, returnOnInvestedCapital: 0.08, returnOnEquity: 0.10, operatingMargin: 0.12, grossMargin: 0.3 })), 'dividend');
    assert.equal(classifyCompany(base({ analystGrowth: 0.04, historicalGrowth: 0.03, sustainableGrowth: 0.05, revenueGrowth: 0.03, returnOnInvestedCapital: 0.09, returnOnEquity: 0.12, operatingMargin: 0.15, grossMargin: 0.35, dividendYield: 0.01 })), 'mature');
});

test('historical P/E needs at least 3 real years and uses their median', () => {
    const h = historyStats(matureHistory);
    assert.equal(h.pe.count, 4);
    const r = evaluateValuation(base());
    const hp = model(r, 'historicalPE');
    assert.ok(hp && hp.value > 0 && !hp.excluded);
    assert.ok(Math.abs(hp.value - 7.4 * h.pe.median) < 0.01, 'historical P/E is trailing, so it is applied to TTM EPS');
    const short = evaluateValuation(base({ history: matureHistory.slice(-2) }));
    assert.equal(model(short, 'historicalPE').excluded, true);
    assert.equal(model(short, 'historicalPE').exclusionReason, 'insufficient_history');
});

test('peer multiples use only real same-sector peers, and need at least 3', () => {
    const p = peerStats(techPeers, 'Technology', 'Consumer Electronics');
    assert.equal(p.forwardPE.count, 3); // the Consumer Defensive peer is ignored
    assert.equal(p.forwardPE.median, 26);
    const r = evaluateValuation(base());
    assert.ok(model(r, 'peerPE').value > 0);
    assert.ok(model(r, 'peerEvEbitda').value > 0);
    const few = evaluateValuation(base({ peers: techPeers.slice(0, 2) }));
    assert.equal(model(few, 'peerPE').exclusionReason, 'insufficient_peers');
    assert.equal(model(few, 'peerEvEbitda').exclusionReason, 'insufficient_peers');
});

test('PEG effective weight never exceeds 25%', () => {
    const r = evaluateValuation(base());
    const peg = model(r, 'peg');
    if (peg && !peg.excluded) assert.ok(peg.effectiveWeight <= 0.25 + 1e-9, `PEG weight ${peg.effectiveWeight}`);
});

test('FCF yield model is available with own history and peers', () => {
    const r = evaluateValuation(base());
    const f = model(r, 'fcfYield');
    assert.ok(f && f.value > 0 && !f.excluded);
});

test('financial institutions: residual income + P/B-ROE, never EV/EBITDA or industrial DCF', () => {
    const r = evaluateValuation(base({
        sector: 'Financial Services', industry: 'Banks - Diversified', price: 300, epsTTM: 20, forwardEps: 21,
        bookValuePerShare: 120, returnOnEquity: 0.16, dividendRate: 5, peers: [
            { symbol: 'B1', sector: 'Financial Services', industry: 'Banks - Diversified', forwardPE: 12, pb: 1.4 },
            { symbol: 'B2', sector: 'Financial Services', industry: 'Banks - Diversified', forwardPE: 11, pb: 1.1 },
            { symbol: 'B3', sector: 'Financial Services', industry: 'Banks - Regional', forwardPE: 10, pb: 1.2 }
        ]
    }));
    assert.equal(r.companyClass, 'financial');
    assert.ok(model(r, 'residualIncome').value > 0);
    assert.ok(model(r, 'excessReturn').value > 0);
    assert.ok(model(r, 'pbRoe').value > 0);
    assert.ok(model(r, 'peerPB').value > 0);
    assert.equal(model(r, 'peerEvEbitda').exclusionReason, 'not_applicable_to_financials');
    assert.equal(model(r, 'dcf').exclusionReason, 'not_applicable_to_financials');
});

test('dividend model is refused when the dividend is not covered', () => {
    const covered = evaluateValuation(base({ dividendYield: 0.045, dividendRate: 4.5, epsTTM: 7, fcfPerShare: 7, analystGrowth: 0.03, historicalGrowth: 0.02, sustainableGrowth: 0.03, revenueGrowth: 0.02, returnOnInvestedCapital: 0.08, returnOnEquity: 0.10, operatingMargin: 0.12, grossMargin: 0.3 }));
    assert.equal(covered.companyClass, 'dividend');
    assert.ok(model(covered, 'ddm').value > 0);
    const weak = evaluateValuation(base({ dividendYield: 0.07, dividendRate: 7, epsTTM: 5, fcfPerShare: 4, analystGrowth: 0.02, historicalGrowth: 0.01, sustainableGrowth: 0.01, revenueGrowth: 0.01, returnOnInvestedCapital: 0.06, returnOnEquity: 0.08, operatingMargin: 0.1, grossMargin: 0.3 }));
    assert.equal(model(weak, 'ddm').excluded, true);
    assert.equal(model(weak, 'ddm').exclusionReason, 'dividend_not_covered');
});

test('REIT: FFO-based and yield-based models; EPS models not primary; AFFO/NAV reported unavailable', () => {
    const reitHistory = years([
        { price: 65, eps: 1.4, revenue: 3.3e9, netIncome: 0.87e9, da: 1.67e9, shares: 0.62e9, dps: 2.97, ebitda: 2.9e9, operatingIncome: 1.3e9, interestExpense: 0.47e9, equity: 30e9, debt: 18e9, cash: 0.2e9 },
        { price: 58, eps: 1.26, revenue: 4.1e9, netIncome: 0.87e9, da: 2.0e9, shares: 0.69e9, dps: 3.06, ebitda: 3.5e9, operatingIncome: 1.5e9, interestExpense: 0.73e9, equity: 33e9, debt: 21e9, cash: 0.1e9 },
        { price: 55, eps: 1.0, revenue: 5.3e9, netIncome: 0.86e9, da: 2.5e9, shares: 0.87e9, dps: 3.13, ebitda: 4.5e9, operatingIncome: 2.0e9, interestExpense: 1.0e9, equity: 39e9, debt: 26e9, cash: 0.4e9 },
        { price: 60, eps: 1.1, revenue: 5.6e9, netIncome: 0.98e9, da: 2.6e9, shares: 0.89e9, dps: 3.20, ebitda: 4.8e9, operatingIncome: 2.1e9, interestExpense: 1.1e9, equity: 39e9, debt: 27e9, cash: 0.3e9 }
    ]);
    const r = evaluateValuation(base({ sector: 'Real Estate', industry: 'REIT - Retail', price: 60, epsTTM: 1.1, forwardEps: 1.2, dividendRate: 3.2, dividendYield: 0.053, history: reitHistory, peers: [] }));
    assert.equal(r.companyClass, 'reit');
    assert.ok(model(r, 'pFFO').value > 0);
    assert.ok(model(r, 'reitYield').value > 0);
    assert.equal(model(r, 'pAFFO').exclusionReason, 'data_unavailable');
    assert.equal(model(r, 'nav').exclusionReason, 'data_unavailable');
    for (const k of ['peg', 'historicalPE', 'peerPE']) {
        const m = model(r, k);
        assert.ok(!m || m.excluded, `${k} must not drive a REIT valuation`);
    }
});

test('cyclical: normalized earnings use average margins, not peak TTM', () => {
    const cyc = years([
        { price: 60, eps: 2.0, revenue: 100e9, netIncome: 5e9, ebitda: 12e9, operatingIncome: 7e9, shares: 2.5e9, fcf: 4e9, equity: 60e9, debt: 20e9, cash: 5e9, da: 5e9, interestExpense: 1e9 },
        { price: 70, eps: 3.2, revenue: 120e9, netIncome: 8e9, ebitda: 16e9, operatingIncome: 11e9, shares: 2.5e9, fcf: 7e9, equity: 62e9, debt: 20e9, cash: 6e9, da: 5e9, interestExpense: 1e9 },
        { price: 80, eps: 1.6, revenue: 90e9, netIncome: 4e9, ebitda: 10e9, operatingIncome: 5e9, shares: 2.5e9, fcf: 3e9, equity: 63e9, debt: 22e9, cash: 5e9, da: 5e9, interestExpense: 1.1e9 },
        { price: 90, eps: 8.0, revenue: 160e9, netIncome: 20e9, ebitda: 32e9, operatingIncome: 26e9, shares: 2.5e9, fcf: 16e9, equity: 70e9, debt: 20e9, cash: 9e9, da: 6e9, interestExpense: 1e9 }
    ]);
    const r = evaluateValuation(base({ sector: 'Energy', industry: 'Oil & Gas Integrated', price: 90, epsTTM: 8, forwardEps: 7.5, revenuePerShare: 64, ebitdaTTM: 32e9, sharesOutstanding: 2.5e9, marketCap: 225e9, netDebt: 11e9, netCashPerShare: -4.4, fcfPerShare: 6.4, history: cyc, peers: [] }));
    assert.equal(r.companyClass, 'cyclical');
    const ne = model(r, 'normalizedEarnings');
    assert.ok(ne && ne.value > 0);
    const ttmBased = 8 * historyStats(cyc).pe.median;
    assert.ok(ne.value < ttmBased, `normalized ${ne.value} should be below peak-TTM based ${ttmBased}`);
    assert.ok(model(r, 'midCycleEvEbitda').value > 0);
    assert.equal(model(r, 'peg').exclusionReason, 'not_applicable_to_cyclicals');
});

test('pre-profit: EV/Sales only is high uncertainty and never accumulate', () => {
    const r = evaluateValuation(base({
        sector: 'Technology', industry: 'Software - Application', price: 150, epsTTM: -3, forwardEps: -1, fcfPerShare: 1.5,
        revenuePerShare: 11, revenueGrowth: 0.30, grossMargin: 0.67, operatingMargin: -0.35, history: [],
        peers: [
            { symbol: 'S1', sector: 'Technology', industry: 'Software - Application', evSales: 15 },
            { symbol: 'S2', sector: 'Technology', industry: 'Software - Infrastructure', evSales: 20 },
            { symbol: 'S3', sector: 'Technology', industry: 'Software - Application', evSales: 12 }
        ]
    }));
    assert.equal(r.companyClass, 'pre-profit');
    assert.equal(r.highUncertainty, true);
    assert.ok(model(r, 'peerEvSales').value > 0);
    assert.notEqual(r.decision.longTerm.action, 'accumulate');
    assert.ok(r.growthProfile && Number.isFinite(r.growthProfile.ruleOf40));
});

test('conglomerate: SOTP reported unavailable and confidence capped', () => {
    const r = evaluateValuation(base({ sector: 'Industrials', industry: 'Conglomerates' }));
    assert.equal(r.companyClass, 'conglomerate');
    assert.equal(model(r, 'sotp').exclusionReason, 'segment_data_unavailable');
    assert.ok(r.confidence.score <= 50);
});

test('output contract: range, confidence with data quality, model states', () => {
    const r = evaluateValuation(base());
    assert.ok(['available', 'single-model', 'unavailable'].includes(r.status));
    for (const k of ['bear', 'base', 'bull', 'central']) assert.ok(k in r.valuationRange);
    assert.ok(Number.isFinite(r.confidence.dataQualityScore));
    for (const m of r.models) {
        for (const k of ['key', 'label', 'requestedWeight', 'effectiveWeight', 'reliability', 'excluded', 'state']) assert.ok(k in m, `${m.key} missing ${k}`);
        if (m.excluded) assert.ok(m.value === null || m.value === 0 || m.state === 'excluded');
    }
    const total = r.models.reduce((s, m) => s + (m.effectiveWeight || 0), 0);
    assert.ok(Math.abs(total - 1) < 1e-6, `weights sum ${total}`);
});

test('no single extreme model dominates the central value', () => {
    const r = evaluateValuation(base({ forwardEps: 30 })); // wildly inflated EPS pushes P/E models up
    const active = r.models.filter((m) => !m.excluded && m.effectiveWeight > 0);
    assert.ok(active.every((m) => m.effectiveWeight <= 0.5 + 1e-9), 'no model above 50%');
});

test('missing quote fields fall back to the latest annual report and are disclosed', () => {
    const r = evaluateValuation(base({ netDebt: null, netCashPerShare: null, cash: null, debt: null, revenuePerShare: null }));
    assert.ok(r.dataQuality.issues.some((i) => /filled_from_annual_report/.test(i)));
    assert.ok(model(r, 'dcf').value > 0, 'DCF can use net cash from the annual report');
});

test('historical growth uses the real multi-year CAGR from the annual history', () => {
    const r = evaluateValuation(base({ historicalGrowth: 0.9 }));
    // revenue 380->416 and EPS 6.0->7.4 over 3 years: single-digit CAGR, not 90%
    assert.ok(r.assumptions.growthCandidates.every((g) => g < 0.5));
});
