const test = require('node:test');
const assert = require('node:assert/strict');

const {
    assessDataQuality,
    buildGrowthPath,
    blendModels,
    buildDecision,
    evaluateValuation
} = require('../services/valuationEngine');

const completeInput = (overrides = {}) => ({
    symbol: 'TEST',
    price: 100,
    sector: 'Technology',
    currency: 'USD',
    marketCap: 100e9,
    sharesOutstanding: 1e9,
    epsTTM: 4,
    forwardEps: 5,
    fcfPerShare: 4.5,
    ocfPerShare: 6,
    capexPerShare: 1.5,
    revenuePerShare: 25,
    ebitdaTTM: 15e9,
    netDebt: -5e9,
    netCashPerShare: 5,
    cash: 8e9,
    debt: 3e9,
    growthEstimates: [0.18, 0.16, 0.14],
    analystGrowth: 0.18,
    historicalGrowth: 0.16,
    sustainableGrowth: 0.14,
    revenueGrowth: 0.16,
    operatingMargin: 0.24,
    grossMargin: 0.55,
    returnOnEquity: 0.24,
    returnOnInvestedCapital: 0.18,
    currentRatio: 1.8,
    debtToEquity: 0.3,
    interestCoverage: 14,
    netDebtToEbitda: -0.33,
    beta: 1.1,
    riskFreeRate: 0.042,
    equityRiskPremium: 0.055,
    terminalGrowth: 0.025,
    peerPE: 24,
    historicalPE: 22,
    peerEvEbitda: 16,
    priceTrend: 0.08,
    drawdown: -0.12,
    sharesGrowth: 0.01,
    ...overrides
});

test('PEG outlier cannot dominate the central fair value', () => {
    const result = blendModels([
        { key: 'dcf', value: 187, requestedWeight: 0.5, applicability: 1, dataCoverage: 1, scenarioWidth: 0.25 },
        { key: 'peg', value: 627, requestedWeight: 0.25, applicability: 0.9, dataCoverage: 0.8, scenarioWidth: 0.45 },
        { key: 'comparable', value: 215, requestedWeight: 0.25, applicability: 1, dataCoverage: 1, scenarioWidth: 0.25 }
    ], 225);

    assert.ok(result.central < 300, `central value was ${result.central}`);
    const peg = result.models.find((model) => model.key === 'peg');
    assert.ok(peg.excluded || peg.effectiveWeight <= 0.1);
});

test('usable low-confidence models retain a cautious valuation candidate', () => {
    const result = blendModels([
        { key: 'peg', value: 466.56, requestedWeight: 0.25, applicability: 0.55, dataCoverage: 0.65, scenarioWidth: 0.48 },
        { key: 'historicalPE', value: 430.43, requestedWeight: 0.25, applicability: 0.55, dataCoverage: 0.70, scenarioWidth: 0.42 },
        { key: 'peerPE', value: 416.42, requestedWeight: 0.25, applicability: 0.55, dataCoverage: 0.70, scenarioWidth: 0.42 },
        { key: 'peerEvEbitda', value: 319.73, requestedWeight: 0.25, applicability: 0.55, dataCoverage: 0.70, scenarioWidth: 0.42 }
    ], 225);

    assert.equal(result.usableModelCount, 3);
    assert.ok(result.central > 0);
    assert.equal(result.reliableModelCount, 0);
});

test('multiple usable models return a low-confidence value instead of unavailable', () => {
    const history = [15, 28, 50, 65].map((pe, index) => ({
        price: pe * (5 + index * 3), eps: 5 + index * 3,
        ebitda: (80 + index * 30) * 1e9, shares: 24e9,
        debt: 6e9, cash: 20e9, fcf: (30 + index * 20) * 1e9,
        revenue: (80 + index * 40) * 1e9
    }));
    const peers = [15, 28, 50, 65].map((multiple, index) => ({
        symbol: 'P' + index, basis: 'theme', groupLabel: 'Semiconductors',
        forwardPE: multiple, evEbitda: multiple, sector: 'Technology'
    }));
    const result = evaluateValuation(completeInput({
        price: 225, marketCap: 5.4e12, sharesOutstanding: 24e9,
        epsTTM: 15, forwardEps: 16, fcfPerShare: 5,
        ocfPerShare: 6, capexPerShare: 1, revenuePerShare: 10,
        ebitdaTTM: 230e9, netDebt: -24e9, netCashPerShare: 1,
        cash: 30e9, debt: 6e9, analystGrowth: 0.25,
        historicalGrowth: 0.25, sustainableGrowth: null,
        revenueGrowth: 0.25, beta: 2.2, riskFreeRate: 0.05,
        history, peers
    }));

    assert.equal(result.status, 'single-model');
    assert.ok(result.valuationRange.base > 0);
    assert.equal(result.confidence.reliableModelCount, 0);
    assert.ok(result.confidence.score <= 45);
    assert.notEqual(result.decision.longTerm.action, 'accumulate');
});

test('missing EBITDA cannot create a misleading accumulate signal', () => {
    const result = evaluateValuation(completeInput({
        ebitdaTTM: 0,
        peerEvEbitda: 0,
        forwardEps: 0,
        peerPE: 0,
        historicalPE: 0,
        growthEstimates: [0.2],
        analystGrowth: null,
        historicalGrowth: null,
        sustainableGrowth: 0.2
    }));

    assert.notEqual(result.decision.longTerm.action, 'accumulate');
    assert.ok(result.confidence.score < 60);
});

test('a single valid model is labelled low confidence', () => {
    const result = evaluateValuation(completeInput({
        epsTTM: 0,
        forwardEps: 0,
        ebitdaTTM: 0,
        peerPE: 0,
        historicalPE: 0,
        peerEvEbitda: 0,
        revenuePerShare: 0,
        growthEstimates: []
    }));

    assert.equal(result.confidence.reliableModelCount, 1);
    assert.ok(result.confidence.score <= 45);
    assert.notEqual(result.decision.longTerm.action, 'accumulate');
});

test('hyper-growth fades toward terminal growth instead of staying above 100%', () => {
    const path = buildGrowthPath(1.059, 0.025, 7, 'hyper-growth');

    assert.equal(path.length, 7);
    assert.ok(path[0] <= 0.35);
    for (let index = 1; index < path.length; index += 1) {
        assert.ok(path[index] <= path[index - 1]);
    }
    assert.ok(path.at(-1) > 0.025 && path.at(-1) < 0.10);
});

test('financial companies never use EV/EBITDA', () => {
    const result = evaluateValuation(completeInput({ sector: 'Financial Services', bookValuePerShare: 38 }));
    const ev = result.models.find((model) => model.key === 'peerEvEbitda');
    const financial = result.models.find((model) => model.key === 'pbRoe');

    assert.ok(ev && ev.excluded);
    assert.ok(financial && financial.value > 0);
});

test('bear base and bull values are ordered', () => {
    const result = evaluateValuation(completeInput());
    assert.ok(result.valuationRange.bear <= result.valuationRange.base);
    assert.ok(result.valuationRange.base <= result.valuationRange.bull);
});

test('accumulate requires confidence, quality and acceptable financial risk', () => {
    const weak = buildDecision({
        price: 80,
        range: { bear: 90, base: 120, bull: 150 },
        confidence: 42,
        reliableModelCount: 1,
        scores: { valuation: 85, quality: 80, financialRisk: 20, market: 70 }
    });
    const strong = buildDecision({
        price: 80,
        range: { bear: 90, base: 120, bull: 150 },
        confidence: 78,
        reliableModelCount: 3,
        scores: { valuation: 85, quality: 80, financialRisk: 20, market: 70 }
    });

    assert.notEqual(weak.longTerm.action, 'accumulate');
    assert.equal(strong.longTerm.action, 'accumulate');
});

test('no eligible model returns unavailable instead of inventing a range around price', () => {
    const result = evaluateValuation({ symbol: 'EMPTY', price: 100, currency: 'USD' });

    assert.equal(result.status, 'unavailable');
    assert.equal(result.valuationRange.base, null);
    assert.equal(result.valuationRange.bear, null);
    assert.equal(result.valuationRange.bull, null);
    assert.equal(result.scores.quality, null);
});

test('null fundamentals are missing rather than available zeroes', () => {
    const quality = assessDataQuality({ price: 100, currency: 'USD', marketCap: null, sharesOutstanding: null, epsTTM: null });

    assert.equal(quality.fields.marketCap, 'missing');
    assert.equal(quality.fields.sharesOutstanding, 'missing');
    assert.ok(quality.score < 30);
});

test('DCF is excluded when free cash flow came from an unsupported proxy', () => {
    const result = evaluateValuation(completeInput({
        fcfReliable: false,
        forwardEps: 0,
        peerPE: 0,
        historicalPE: 0,
        peerEvEbitda: 0,
        ebitdaTTM: 0
    }));

    assert.equal(result.models.some((model) => model.key === 'dcf' && model.value > 0), false);
    assert.equal(result.status, 'unavailable');
});

test('supported contraction forecasts stay negative instead of becoming default growth', () => {
    const result = evaluateValuation(completeInput({
        analystGrowth: -0.20,
        historicalGrowth: -0.15,
        sustainableGrowth: -0.10,
        growthEstimates: [-0.20, -0.15, -0.10]
    }));

    assert.ok(result.assumptions.growthRate < 0);
    assert.ok(result.models.find((model) => model.key === 'dcf').meta.growthPath[0] < 0);
});

test('trading plan is invalid when the stop would be above entry', () => {
    const result = buildDecision({
        price: 100,
        range: { bear: 90, base: 120, bull: 150 },
        confidence: 80,
        reliableModelCount: 3,
        scores: { valuation: 70, quality: 70, financialRisk: 30, market: 70 },
        technical: { support: 120, atr: 5 }
    });

    assert.equal(result.trading.action, 'unavailable');
    assert.equal(result.trading.reason, 'price_below_invalidation');
});

test('trading plan reports actual stop distance without understating it', () => {
    const result = buildDecision({
        price: 120,
        range: { bear: 100, base: 140, bull: 170 },
        confidence: 80,
        reliableModelCount: 3,
        scores: { valuation: 70, quality: 70, financialRisk: 30, market: 70 },
        technical: { support: 110, atr: 5 }
    });

    assert.ok(result.trading.positionRiskPct > 5);
});

test('DCF is ineligible when net cash adjustment is unknown', () => {
    const result = evaluateValuation(completeInput({
        netCashPerShare: null,
        forwardEps: 0,
        peerPE: 0,
        historicalPE: 0,
        peerEvEbitda: 0,
        ebitdaTTM: 0
    }));

    assert.equal(result.status, 'unavailable');
    assert.ok(result.models.some((model) => model.key === 'dcf' && model.exclusionReason === 'missing_net_cash'));
});
