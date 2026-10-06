const test = require('node:test');
const assert = require('node:assert/strict');
const { GROUPS, primaryGroup, groupsFor, peersFor, NOT_FINANCIAL_GROUPS } = require('../services/peerGroups');
const { peerStats, classifyCompany, evaluateValuation } = require('../services/valuationEngine');

test('the requested cloud group is present and complete (ALPD is written APLD on Yahoo)', () => {
    const cloud = GROUPS.find((g) => g.id === 'cloud-ai-infra');
    for (const s of ['AMZN', 'MSFT', 'GOOG', 'CRWV', 'NBIS', 'IREN', 'APLD', 'ORCL']) assert.ok(cloud.members.includes(s), s);
    assert.ok(!cloud.members.includes('ALPD'), 'ALPD does not exist on Yahoo');
});

test('requested themes exist: quantum, 3D printing, healthcare, banks', () => {
    const ids = GROUPS.map((g) => g.id);
    for (const id of ['quantum', '3d-printing', 'us-big-pharma', 'biotech', 'medtech', 'managed-care', 'th-healthcare', 'us-big-banks', 'us-regional-banks', 'th-banks']) assert.ok(ids.includes(id), id);
    assert.deepEqual(GROUPS.find((g) => g.id === 'quantum').members.sort(), ['IONQ', 'QBTS', 'QUBT', 'RGTI']);
    assert.ok(!GROUPS.find((g) => g.id === 'quantum').members.includes('QMCO'), 'Quantum Corp is a storage company, not quantum computing');
});

test('every group has at least 3 members and no duplicates', () => {
    for (const g of GROUPS) {
        assert.ok(g.members.length >= 3 || g.id === 'th-telecom', `${g.id} has ${g.members.length}`);
        assert.equal(new Set(g.members).size, g.members.length, `${g.id} has duplicates`);
        assert.ok(g.members.every((m) => /^[A-Z0-9^][A-Z0-9.=^-]{0,19}$/.test(m)), `${g.id} bad symbol`);
    }
});

test('primary group is the most specific one', () => {
    assert.equal(primaryGroup('NVDA').id, 'semiconductors');
    assert.equal(primaryGroup('AMZN').id, 'cloud-ai-infra');
    assert.equal(primaryGroup('IREN').id, 'cloud-ai-infra');
    assert.equal(primaryGroup('AAPL').id, 'megacap-tech');
    assert.equal(primaryGroup('KBANK.BK').id, 'th-banks');
});

test('share classes resolve to the same group and a symbol is never its own peer', () => {
    assert.equal(primaryGroup('GOOGL').id, 'cloud-ai-infra');
    const peers = peersFor('MSFT')[0].peers;
    assert.ok(!peers.includes('MSFT'));
    assert.ok(peers.includes('AMZN') && peers.includes('CRWV'));
    assert.deepEqual(peersFor('ZZZZ'), []);
});

test('themed peers are used across Yahoo sector labels; unthemed peers still need the same sector', () => {
    const themed = [
        { symbol: 'AMZN', sector: 'Consumer Cyclical', basis: 'theme', forwardPE: 30, evEbitda: 15 },
        { symbol: 'GOOG', sector: 'Communication Services', basis: 'theme', forwardPE: 24, evEbitda: 16 },
        { symbol: 'ORCL', sector: 'Technology', basis: 'theme', forwardPE: 28, evEbitda: 20 }
    ];
    const s = peerStats(themed, 'Technology', 'Software - Infrastructure');
    assert.equal(s.forwardPE.count, 3);
    assert.equal(s.forwardPE.median, 28);
    const plain = themed.map((p) => ({ ...p, basis: 'sector' }));
    assert.equal(peerStats(plain, 'Technology', 'Software - Infrastructure').forwardPE.count, 1);
});

test('crypto miners and AI clouds filed as Financial Services are not valued like banks', () => {
    for (const id of ['cloud-ai-infra', 'crypto-miners', 'payments']) assert.ok(NOT_FINANCIAL_GROUPS.has(id));
    const iren = { sector: 'Financial Services', industry: 'Capital Markets', themeId: 'cloud-ai-infra', epsTTM: 0.5, fcfPerShare: 0.2, forwardEps: 0.6, revenueGrowth: 0.4, analystGrowth: 0.5 };
    assert.notEqual(classifyCompany(iren), 'financial');
    assert.equal(classifyCompany({ ...iren, themeId: null }), 'financial');
    assert.equal(classifyCompany({ ...iren, themeId: 'us-big-banks' }), 'financial');
});

test('a themed group with fewer than 3 usable peers gives insufficient_peers, never a made-up multiple', () => {
    const r = evaluateValuation({
        symbol: 'X', price: 50, currency: 'USD', sector: 'Technology', industry: 'Computer Hardware', themeId: 'quantum',
        marketCap: 1e9, sharesOutstanding: 2e7, epsTTM: 1, forwardEps: 1.2, fcfPerShare: 0.8, ocfPerShare: 1, capexPerShare: 0.2,
        revenuePerShare: 10, ebitdaTTM: 3e7, netDebt: 0, netCashPerShare: 0, cash: 1e7, debt: 1e7,
        analystGrowth: 0.1, historicalGrowth: 0.08, sustainableGrowth: 0.09, peers: [
            { symbol: 'A', sector: 'Technology', basis: 'theme', forwardPE: 20 }, { symbol: 'B', sector: 'Technology', basis: 'theme', forwardPE: 22 }
        ]
    });
    assert.equal(r.models.find((m) => m.key === 'peerPE').exclusionReason, 'insufficient_peers');
});

test('the result names the peer group that was used', () => {
    const peers = ['P1', 'P2', 'P3'].map((s, i) => ({ symbol: s, sector: 'Technology', basis: 'theme', groupLabel: 'Quantum Computing', forwardPE: 20 + i, evEbitda: 15 + i, evSales: 5 + i, pb: 3, fcfYield: 0.03 }));
    const r = evaluateValuation({
        symbol: 'X', price: 50, currency: 'USD', sector: 'Technology', industry: 'Computer Hardware',
        marketCap: 1e9, sharesOutstanding: 2e7, epsTTM: 1, forwardEps: 1.2, fcfPerShare: 0.8, ocfPerShare: 1, capexPerShare: 0.2,
        revenuePerShare: 10, ebitdaTTM: 3e7, netDebt: 0, netCashPerShare: 0, cash: 1e7, debt: 1e7,
        analystGrowth: 0.1, historicalGrowth: 0.08, sustainableGrowth: 0.09, peers
    });
    assert.equal(r.peerBasis.basis, 'theme');
    assert.equal(r.peerBasis.groupLabel, 'Quantum Computing');
    assert.equal(r.peerBasis.count, 3);
});

test('a book value that belongs to another share class is replaced from the annual report or dropped', () => {
    const hist = [
        { year: 2022, price: 300, eps: 20, revenue: 3e11, equity: 4.5e11, shares: 2.2e9, netIncome: 4e10 },
        { year: 2023, price: 350, eps: 30, revenue: 3.6e11, equity: 5.6e11, shares: 2.19e9, netIncome: 9.6e10 },
        { year: 2024, price: 450, eps: 40, revenue: 3.7e11, equity: 6.3e11, shares: 2.16e9, netIncome: 8.9e10 },
        { year: 2025, price: 480, eps: 35, revenue: 3.8e11, equity: 6.5e11, shares: 2.16e9, netIncome: 8.0e10 }
    ];
    const base = { symbol: 'BRK-B', price: 480, currency: 'USD', sector: 'Financial Services', industry: 'Insurance - Diversified', epsTTM: 35, forwardEps: 36, returnOnEquity: 0.12, marketCap: 1.0e12, sharesOutstanding: 2.16e9, history: hist, peers: [] };
    const bad = evaluateValuation({ ...base, bookValuePerShare: 700000 });
    const ri = bad.models.find((m) => m.key === 'residualIncome');
    assert.ok(!ri.value || ri.value < 5000, `value ${ri.value} must not be built on a 700,000 book value`);
    assert.ok(bad.dataQuality.issues.some((i) => /book_value/.test(i)));
    const none = evaluateValuation({ ...base, bookValuePerShare: 700000, history: [] });
    assert.equal(none.models.find((m) => m.key === 'residualIncome').exclusionReason, 'inconsistent_book_value');
});
