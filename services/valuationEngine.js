'use strict';
const { NOT_FINANCIAL_GROUPS } = require('./peerGroups');

const clamp = (value, min, max) => Math.min(max, Math.max(min, Number(value)));
const finite = (value) => {
    if (value === null || value === undefined || value === '') return null;
    return Number.isFinite(Number(value)) ? Number(value) : null;
};
const positive = (value) => Number.isFinite(Number(value)) && Number(value) > 0;
const median = (values) => {
    const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
    if (!sorted.length) return null;
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const round = (value, digits = 2) => {
    const factor = 10 ** digits;
    return Math.round((Number(value) + Number.EPSILON) * factor) / factor;
};

const CLASS_LABELS = {
    mature: 'กิจการโตเต็มที่มีกำไร',
    'quality-growth': 'เติบโตคุณภาพสูง',
    'hyper-growth': 'เติบโตสูงมาก',
    'pre-profit': 'ยังขาดทุน / ก่อนมีกำไร',
    turnaround: 'ขาดทุนทางบัญชีแต่กระแสเงินสดเป็นบวก',
    financial: 'สถาบันการเงิน',
    dividend: 'หุ้นปันผล / รายได้',
    reit: 'REIT / กองทรัสต์อสังหาฯ',
    cyclical: 'ธุรกิจวัฏจักร',
    conglomerate: 'กลุ่มธุรกิจ / โฮลดิ้ง'
};

function assessDataQuality(input) {
    const fields = {};
    const issues = [];
    const required = [
        'price', 'marketCap', 'sharesOutstanding', 'epsTTM', 'forwardEps',
        'revenuePerShare', 'ebitdaTTM', 'ocfPerShare', 'capexPerShare', 'fcfPerShare', 'cash', 'debt'
    ];
    for (const key of required) fields[key] = finite(input[key]) === null ? 'missing' : 'available';

    if (positive(input.marketCap) && positive(input.price) && positive(input.sharesOutstanding)) {
        const impliedShares = Number(input.marketCap) / Number(input.price);
        const difference = Math.abs(Number(input.sharesOutstanding) - impliedShares) / impliedShares;
        if (difference > 0.20) {
            fields.sharesOutstanding = 'inconsistent';
            issues.push('shares_market_cap_mismatch');
        }
    }
    if (input.asOf && Date.now() - Date.parse(input.asOf) > 120 * 24 * 60 * 60 * 1000) {
        fields.asOf = 'stale';
        issues.push('financial_data_stale');
    }
    if (!input.currency) {
        fields.currency = 'missing';
        issues.push('currency_missing');
    } else fields.currency = 'available';
    if (input.fcfReliable === false && fields.fcfPerShare === 'available') {
        fields.fcfPerShare = 'assumed';
        issues.push('cash_flow_proxy_not_eligible');
    }

    const statuses = Object.values(fields);
    const availableCount = statuses.filter((status) => status === 'available').length;
    const penalty = statuses.filter((status) => status === 'inconsistent').length * 12 +
        statuses.filter((status) => status === 'stale').length * 10;
    return {
        score: clamp(Math.round((availableCount / statuses.length) * 100 - penalty), 0, 100),
        fields,
        issues
    };
}

function qualityScore(input) {
    const components = [];
    if (finite(input.returnOnInvestedCapital) !== null) components.push(clamp(Number(input.returnOnInvestedCapital) / 0.20, 0, 1));
    if (finite(input.returnOnEquity) !== null) components.push(clamp(Number(input.returnOnEquity) / 0.25, 0, 1));
    if (finite(input.operatingMargin) !== null) components.push(clamp(Number(input.operatingMargin) / 0.25, 0, 1));
    if (finite(input.grossMargin) !== null) components.push(clamp(Number(input.grossMargin) / 0.55, 0, 1));
    if (positive(input.ocfPerShare) && finite(input.fcfPerShare) !== null) components.push(clamp(Number(input.fcfPerShare) / Number(input.ocfPerShare), 0, 1));
    return components.length ? Math.round(100 * components.reduce((sum, value) => sum + value, 0) / components.length) : null;
}

function financialRiskScore(input) {
    const components = [];
    if (finite(input.netDebtToEbitda) !== null) components.push(clamp((Number(input.netDebtToEbitda) + 0.5) / 4.5, 0, 1));
    if (finite(input.debtToEquity) !== null) components.push(clamp(Number(input.debtToEquity) / 2, 0, 1));
    if (finite(input.interestCoverage) !== null) components.push(1 - clamp(Number(input.interestCoverage) / 10, 0, 1));
    if (finite(input.currentRatio) !== null) components.push(1 - clamp((Number(input.currentRatio) - 0.6) / 1.4, 0, 1));
    if (finite(input.sharesGrowth) !== null) components.push(clamp(Number(input.sharesGrowth) / 0.10, 0, 1));
    return components.length ? Math.round(100 * components.reduce((sum, value) => sum + value, 0) / components.length) : null;
}

function marketScore(input) {
    const parts = [];
    if (finite(input.priceTrend) !== null) parts.push(clamp(50 + Number(input.priceTrend) * 200, 0, 100));
    if (finite(input.drawdown) !== null) parts.push(clamp(100 + Number(input.drawdown) * 200, 0, 100));
    if (finite(input.earningsRevision) !== null) parts.push(clamp(50 + Number(input.earningsRevision) * 250, 0, 100));
    return parts.length ? Math.round(parts.reduce((sum, value) => sum + value, 0) / parts.length) : null;
}

const CYCLICAL_INDUSTRY = /oil|gas|coal|steel|aluminum|copper|metal|mining|gold|silver|chemical|paper|lumber|building materials|construction materials|shipping|marine|airline|auto manufacturers|auto parts|trucking|railroad|farm & heavy|agricultural inputs|semiconductor equipment/i;

function rawGrowth(input) {
    return conservativeGrowth(input, 'hyper-growth').rate;
}

function classifyCompany(input, scores = {}) {
    const sector = String(input.sector || '').toLowerCase();
    const industry = String(input.industry || '');
    if (/reit/i.test(industry)) return 'reit';
    const notFinancial = NOT_FINANCIAL_GROUPS.has(input.themeId);
    if (!notFinancial && (/financial|bank|insurance/.test(sector) || /^(banks|insurance|asset management|capital markets|credit services)/i.test(industry))) return 'financial';
    if (/conglomerate/i.test(industry)) return 'conglomerate';
    const eps = finite(input.epsTTM) ?? 0;
    const forward = finite(input.forwardEps);
    const fcf = finite(input.fcfPerShare) ?? 0;
    if (eps <= 0 && fcf <= 0) return 'pre-profit';
    if (eps < 0 && ((forward !== null && forward <= 0) || (finite(input.revenueGrowth) ?? 0) >= 0.15)) return 'pre-profit';
    if (eps <= 0 && fcf > 0) return 'turnaround';
    if (/energy|basic materials/.test(sector) || CYCLICAL_INDUSTRY.test(industry)) return 'cyclical';
    const growth = rawGrowth(input);
    const revenueGrowth = finite(input.revenueGrowth) ?? 0;
    const quality = scores.quality ?? qualityScore(input) ?? 0;
    if (revenueGrowth >= 0.25 && growth >= 0.15) return 'hyper-growth';
    if (Number(input.dividendYield) >= 0.03 && growth < 0.08) return 'dividend';
    if (growth >= 0.08 || (quality >= 70 && growth >= 0.05)) return 'quality-growth';
    return 'mature';
}

function conservativeGrowth(input, companyClass) {
    const named = [input.analystGrowth, input.historicalGrowth, input.sustainableGrowth]
        .map(finite).filter((value) => value !== null && value > -0.5 && value < 2);
    const fallback = (input.growthEstimates || []).map(finite).filter((value) => value !== null && value > -0.5 && value < 2);
    const candidates = named.length ? named : fallback;
    const supportedValues = candidates.sort((a, b) => a - b);
    const supported = supportedValues.length;
    const raw = supported >= 3 ? (supportedValues[0] + supportedValues[1]) / 2 : supported === 2 ? Math.min(...supportedValues) : supported === 1 ? supportedValues[0] : 0;
    const caps = { 'hyper-growth': 0.35, 'quality-growth': 0.25, mature: 0.12, dividend: 0.08, cyclical: 0.10, turnaround: 0.12, 'pre-profit': 0.25, financial: 0.10 };
    return { rate: clamp(raw, -0.20, caps[companyClass] || 0.12), checks: supported, candidates: supportedValues };
}

function buildGrowthPath(startGrowth, terminalGrowth = 0.025, years = 7, companyClass = 'mature') {
    const caps = { 'hyper-growth': 0.35, 'quality-growth': 0.25, mature: 0.12, dividend: 0.08, cyclical: 0.10, turnaround: 0.12, 'pre-profit': 0.25, financial: 0.10 };
    const start = clamp(startGrowth, -0.05, caps[companyClass] || 0.12);
    const terminal = clamp(terminalGrowth, 0, 0.035);
    const end = Math.max(terminal + 0.015, Math.min(start, terminal + 0.04));
    if (years <= 1) return [start];
    return Array.from({ length: years }, (_, index) => {
        const progress = index / (years - 1);
        return start + (end - start) * Math.pow(progress, 1.15);
    });
}

function calculateMultiStageDcf(input, growth, companyClass, scenario = 'base') {
    if (!positive(input.fcfPerShare)) return null;
    const beta = clamp(finite(input.beta) ?? 1, 0.5, 2.5);
    const riskFree = clamp(finite(input.riskFreeRate) ?? 0.042, 0.005, 0.10);
    const erp = clamp(finite(input.equityRiskPremium) ?? 0.055, 0.035, 0.10);
    const debtRatio = positive(input.marketCap) ? clamp((Number(input.debt) || 0) / (Number(input.marketCap) + (Number(input.debt) || 0)), 0, 0.45) : 0;
    const costOfEquity = riskFree + beta * erp;
    const afterTaxDebtCost = clamp(riskFree + 0.02, 0.03, 0.10) * 0.79;
    let wacc = clamp(costOfEquity * (1 - debtRatio) + afterTaxDebtCost * debtRatio, 0.07, 0.16);
    let terminalGrowth = clamp(finite(input.terminalGrowth) ?? Math.min(0.025, riskFree * 0.55), 0.01, 0.03);
    let scenarioGrowth = growth;
    if (scenario === 'bear') { wacc += 0.015; scenarioGrowth -= 0.04; terminalGrowth -= 0.004; }
    if (scenario === 'bull') { wacc -= 0.008; scenarioGrowth += 0.025; terminalGrowth += 0.002; }
    wacc = clamp(wacc, 0.065, 0.18);
    terminalGrowth = clamp(terminalGrowth, 0.008, Math.min(0.03, wacc - 0.02));
    const path = buildGrowthPath(scenarioGrowth, terminalGrowth, 7, companyClass);
    let fcf = Number(input.fcfPerShare);
    let pvCashFlows = 0;
    path.forEach((rate, index) => {
        fcf *= 1 + rate;
        pvCashFlows += fcf / ((1 + wacc) ** (index + 1));
    });
    const terminalValue = fcf * (1 + terminalGrowth) / (wacc - terminalGrowth);
    const pvTerminal = terminalValue / ((1 + wacc) ** path.length);
    const enterpriseValue = pvCashFlows + pvTerminal;
    const value = Math.max(0, enterpriseValue + (Number(input.netCashPerShare) || 0));
    const terminalShare = enterpriseValue > 0 ? pvTerminal / enterpriseValue : 1;
    return {
        value,
        growthPath: path,
        wacc,
        terminalGrowth,
        terminalShare,
        warning: terminalShare > 0.80 ? 'terminal_value_concentration' : null
    };
}

function calculateConservativePeg(input, growthInfo, companyClass, scores) {
    if (!positive(input.forwardEps) || !(growthInfo.rate > 0)) return null;
    const qualityAdjustment = scores.quality === null ? 0 : clamp((scores.quality - 60) / 200, -0.10, 0.15);
    const riskAdjustment = scores.financialRisk === null ? 0 : clamp((scores.financialRisk - 40) / 250, -0.04, 0.16);
    const targetPeg = clamp(1 + qualityAdjustment - riskAdjustment, 0.8, 1.35);
    const classCap = companyClass === 'hyper-growth' ? 45 : companyClass === 'quality-growth' ? 35 : 25;
    const referenceCaps = [input.peerPE, input.historicalPE].map(finite).filter((value) => value !== null && value > 0).map((value) => value * 1.20);
    const maximumPE = referenceCaps.length ? Math.min(classCap, ...referenceCaps) : classCap;
    const fairMultiple = clamp(growthInfo.rate * 100 * targetPeg, 8, maximumPE);
    const value = Number(input.forwardEps) * fairMultiple;
    if (!positive(value)) return null;
    return {
        key: 'peg',
        label: 'PEG',
        value,
        bear: value * 0.82,
        bull: value * 1.18,
        requestedWeight: growthInfo.checks >= 2 ? 0.25 : 0.10,
        applicability: growthInfo.checks >= 2 ? 0.85 : 0.45,
        dataCoverage: clamp(growthInfo.checks / 3, 0.3, 1),
        scenarioWidth: 0.36,
        meta: { targetPeg, fairMultiple, growthRate: growthInfo.rate, growthChecks: growthInfo.checks, maximumPE }
    };
}

function buildComparableModel(input, companyClass) {
    const isFinancial = companyClass === 'financial';
    if (isFinancial) {
        if (positive(input.bookValuePerShare) && positive(input.returnOnEquity)) {
            const targetPB = clamp(Number(input.returnOnEquity) / 0.10, 0.7, 2.8);
            const value = Number(input.bookValuePerShare) * targetPB;
            return { key: 'financial', label: 'P/B และ ROE', value, bear: value * 0.85, bull: value * 1.15, requestedWeight: 0.45, applicability: 0.95, dataCoverage: 0.9, scenarioWidth: 0.30, meta: { targetMultiple: targetPB, source: 'roe_adjusted_pb' } };
        }
        const pe = median([finite(input.peerPE), finite(input.historicalPE)].filter(positive));
        if (positive(input.forwardEps) && positive(pe)) {
            const value = Number(input.forwardEps) * pe;
            return { key: 'financial', label: 'P/E เปรียบเทียบ', value, bear: value * 0.85, bull: value * 1.15, requestedWeight: 0.45, applicability: 0.8, dataCoverage: 0.75, scenarioWidth: 0.30, meta: { targetMultiple: pe, source: 'peer_historical_pe' } };
        }
        return null;
    }
    if (positive(input.ebitdaTTM) && positive(input.sharesOutstanding) && positive(input.peerEvEbitda) && finite(input.netDebt) !== null) {
        const normalizedMultiple = clamp(Number(input.peerEvEbitda), 5, 30);
        const equityValue = Number(input.ebitdaTTM) * normalizedMultiple - (Number(input.netDebt) || 0);
        const value = equityValue / Number(input.sharesOutstanding);
        if (positive(value)) return { key: 'evEbitda', label: 'EV/EBITDA เปรียบเทียบ', value, bear: value * 0.85, bull: value * 1.15, requestedWeight: 0.30, applicability: 0.9, dataCoverage: 0.9, scenarioWidth: 0.30, meta: { targetMultiple: normalizedMultiple, source: 'peer_ev_ebitda' } };
    }
    const pe = median([finite(input.peerPE), finite(input.historicalPE)].filter(positive));
    if (positive(input.forwardEps) && positive(pe)) {
        const target = clamp(pe, 6, companyClass === 'hyper-growth' ? 45 : 35);
        const value = Number(input.forwardEps) * target;
        return { key: 'comparable', label: 'P/E เปรียบเทียบ', value, bear: value * 0.85, bull: value * 1.15, requestedWeight: 0.30, applicability: 0.8, dataCoverage: 0.75, scenarioWidth: 0.30, meta: { targetMultiple: target, source: 'peer_historical_pe' } };
    }
    return null;
}

// Normalises weights while respecting per-model caps (water-filling). PEG is always capped at 25%;
// with three or more active models no single model may exceed 50%.
function capWeights(entries) {
    const n = entries.length;
    if (!n) return [];
    const total = entries.reduce((s, e) => s + e.raw, 0);
    if (!(total > 0)) return entries.map(() => 0);
    const caps = entries.map((e) => (e.key === 'peg' ? 0.25 : n >= 3 ? 0.5 : 1));
    let weights = entries.map((e) => e.raw / total);
    for (let pass = 0; pass < n + 1; pass++) {
        const over = weights.map((w, i) => w > caps[i] + 1e-12);
        if (!over.some(Boolean)) break;
        const fixed = weights.reduce((s, w, i) => s + (over[i] ? caps[i] : 0), 0);
        const freeRaw = entries.reduce((s, e, i) => s + (over[i] ? 0 : e.raw), 0);
        if (!(freeRaw > 0)) { weights = weights.map((w, i) => (over[i] ? caps[i] : w)); break; }
        weights = weights.map((w, i) => (over[i] ? caps[i] : (entries[i].raw / freeRaw) * (1 - fixed)));
    }
    const sum = weights.reduce((s, w) => s + w, 0);
    return sum > 0 ? weights.map((w) => w / sum) : weights;
}

function blendModels(models, price) {
    const valid = (models || []).filter((model) => positive(model.value) && !model.excluded);
    if (!valid.length) return { central: null, confidence: 0, reliableModelCount: 0, usableModelCount: 0, models: [] };
    const center = median(valid.map((model) => Number(model.value)));
    const withReliability = valid.map((model) => {
        const ratio = Number(model.value) / center;
        const distance = Math.abs(Math.log(Math.max(ratio, 0.001)));
        const isOutlier = valid.length >= 3 && (ratio > 2 || ratio < 0.5);
        const distanceFactor = isOutlier ? 0 : clamp(1 - distance / Math.log(2), 0.2, 1);
        const widthFactor = clamp(1 - (Number(model.scenarioWidth) || 0.4) / 1.2, 0.45, 1);
        const reliability = isOutlier ? 0 : clamp((Number(model.applicability) || 0.5) * (Number(model.dataCoverage) || 0.5) * distanceFactor * widthFactor, 0, 1);
        return { ...model, reliability, excluded: isOutlier || reliability < 0.18, exclusionReason: isOutlier ? 'model_outlier' : reliability < 0.18 ? 'low_reliability' : null };
    });
    const usable = withReliability.filter((model) => !model.excluded);
    const entries = usable.map((model) => ({ key: model.key, raw: Math.min(model.key === 'peg' ? 0.25 : 1, Number(model.requestedWeight) || 0) * model.reliability }));
    const weights = capWeights(entries);
    const winsorLow = center * 0.65;
    const winsorHigh = center * 1.55;
    const central = weights.length && weights.some((w) => w > 0)
        ? usable.reduce((sum, model, i) => sum + clamp(model.value, winsorLow, winsorHigh) * weights[i], 0)
        : center;
    const normalized = withReliability.map((model) => {
        const index = usable.findIndex((entry) => entry.key === model.key);
        return { ...model, effectiveWeight: index >= 0 ? weights[index] : 0 };
    });
    const reliableModelCount = normalized.filter((model) => !model.excluded && model.reliability >= 0.35).length;
    const spread = valid.length > 1 ? (Math.max(...valid.map((model) => model.value)) - Math.min(...valid.map((model) => model.value))) / Math.max(center, 0.01) : 1;
    // agreement between models matters as much as how many there are; never above 90
    let confidence = Math.round(100 * clamp(0.20 + Math.min(reliableModelCount, 4) * 0.12 + (1 - clamp(spread, 0, 1)) * 0.30, 0, 0.90));
    if (reliableModelCount <= 1) confidence = Math.min(confidence, 45);
    return { central, confidence, reliableModelCount, usableModelCount: usable.length, models: normalized };
}

function buildDecision({ price, range, confidence, reliableModelCount, scores, technical = null }) {
    const risk = finite(scores.financialRisk);
    const quality = finite(scores.quality);
    const market = finite(scores.market);
    const riskForSizing = risk === null ? 60 : risk;
    const marginOfSafety = clamp(0.12 + riskForSizing / 400 + (100 - confidence) / 500, 0.12, 0.35);
    const buyZone = range.base * (1 - marginOfSafety);
    const addZone = range.base * (1 - Math.min(0.45, marginOfSafety + 0.12));
    let action = 'hold';
    if ((risk !== null && risk >= 70) || (quality !== null && quality < 40)) action = 'avoid';
    else if (confidence < 55 || reliableModelCount < 2) action = 'watch';
    else if (price <= buyZone && scores.valuation >= 65 && quality !== null && quality >= 55 && risk !== null && risk <= 55) action = 'accumulate';
    else if (price < range.base) action = 'watch';
    else if (price > range.bull) action = 'trim';

    let trading = { action: 'unavailable', reason: 'technical_data_missing', entry: null, invalidation: null, positionRiskPct: null };
    if (technical && positive(technical.support) && positive(technical.atr) && market !== null && market >= 55) {
        const entry = Math.min(price, Number(technical.support) + Number(technical.atr) * 0.5);
        const invalidation = Number(technical.support) - Number(technical.atr);
        trading = invalidation >= entry ? {
            action: 'unavailable', reason: 'price_below_invalidation', entry: null, invalidation: null, positionRiskPct: null
        } : {
            action: price <= range.base ? 'wait-confirmation' : 'avoid-chasing',
            reason: 'trend_and_volatility',
            entry,
            invalidation,
            positionRiskPct: invalidation > 0 ? round((entry - invalidation) / entry * 100, 2) : null
        };
    }
    return {
        longTerm: { action, buyZone, addZone, fairValue: range.base, trimZone: range.bull, marginOfSafety },
        trading
    };
}

// ---------- historical and peer statistics (real data only) ----------
const MIN_HISTORY_YEARS = 3;
const MIN_PEERS = 3;

function percentile(sorted, p) {
    if (!sorted.length) return null;
    const idx = (sorted.length - 1) * p;
    const lo = Math.floor(idx), hi = Math.ceil(idx);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

function describe(values) {
    const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
    return { count: v.length, median: v.length ? median(v) : null, p25: percentile(v, 0.25), p75: percentile(v, 0.75), mean: v.length ? v.reduce((s, x) => s + x, 0) / v.length : null, values: v };
}

function historyStats(history) {
    const rows = (Array.isArray(history) ? history : []).filter((r) => r && positive(r.price));
    const per = (fn) => describe(rows.map((r) => { try { return fn(r); } catch (_) { return null; } }).filter((x) => x !== null && Number.isFinite(x)));
    const ok = (...xs) => xs.every((x) => finite(x) !== null);
    return {
        years: rows.length,
        pe: per((r) => (positive(r.eps) && r.price / r.eps < 200 ? r.price / r.eps : null)),
        evEbitda: per((r) => (ok(r.shares, r.debt, r.cash) && positive(r.ebitda) ? (r.price * r.shares + r.debt - r.cash) / r.ebitda : null)),
        pFFO: per((r) => (ok(r.netIncome, r.da) && positive(r.shares) && r.netIncome + r.da > 0 ? r.price / ((r.netIncome + r.da) / r.shares) : null)),
        divYield: per((r) => (positive(r.dps) ? r.dps / r.price : null)),
        fcfYield: per((r) => (ok(r.fcf) && positive(r.shares) ? r.fcf / (r.price * r.shares) : null)),
        pb: per((r) => (positive(r.equity) && positive(r.shares) ? r.price / (r.equity / r.shares) : null)),
        netMargin: per((r) => (positive(r.revenue) && ok(r.netIncome) ? r.netIncome / r.revenue : null)),
        ebitdaMargin: per((r) => (positive(r.revenue) && ok(r.ebitda) ? r.ebitda / r.revenue : null)),
        fcfMargin: per((r) => (positive(r.revenue) && ok(r.fcf) ? r.fcf / r.revenue : null)),
        grossMarginSeries: rows.map((r) => (positive(r.revenue) && ok(r.grossProfit) ? r.grossProfit / r.revenue : null)),
        operatingMarginSeries: rows.map((r) => (positive(r.revenue) && ok(r.operatingIncome) ? r.operatingIncome / r.revenue : null)),
        fcfSeries: rows.map((r) => finite(r.fcf)),
        revenueSeries: rows.map((r) => finite(r.revenue)),
        dpsSeries: rows.map((r) => finite(r.dps)),
        interestCoverageSeries: rows.map((r) => (positive(r.interestExpense) && ok(r.operatingIncome) ? r.operatingIncome / r.interestExpense : null)),
        latest: rows[rows.length - 1] || null
    };
}

const PEER_BOUNDS = { forwardPE: [1, 150], evEbitda: [1, 80], evSales: [0.05, 100], pb: [0.05, 40], fcfYield: [-0.2, 0.4], dividendYield: [0, 0.25] };

function peerStats(peers, sector, industry) {
    const isReit = /reit/i.test(String(industry || ''));
    const list = (Array.isArray(peers) ? peers : []).filter(Boolean);
    // A curated theme group (cloud, quantum, banks...) is trusted as a whole: Yahoo's sector labels split
    // real competitors apart. Peers from Yahoo's recommendation list must share the sector.
    const themed = list.filter((p) => p.basis === 'theme');
    const same = themed.length ? themed : list.filter((p) => p.sector && String(p.sector) === String(sector || '') &&
        (!isReit || /reit/i.test(String(p.industry || ''))));
    const out = { symbols: same.map((p) => p.symbol), basis: themed.length ? 'theme' : 'sector', groupLabel: themed.length ? (themed[0].groupLabel || null) : null };
    for (const [key, [lo, hi]] of Object.entries(PEER_BOUNDS)) {
        out[key] = describe(same.map((p) => finite(p[key])).filter((x) => x !== null && x >= lo && x <= hi));
    }
    return out;
}

function cagr(series) {
    const v = series.filter((x) => positive(x));
    if (v.length < MIN_HISTORY_YEARS) return null;
    return Math.pow(v[v.length - 1] / v[0], 1 / (v.length - 1)) - 1;
}

// ---------- model builders ----------
const unavailable = (key, label, reason) => ({ key, label, value: null, bear: null, bull: null, excluded: true, exclusionReason: reason, state: reason.startsWith('not_applicable') || reason === 'eps_not_primary_for_reit' ? 'not-applicable' : 'unavailable', requestedWeight: 0, applicability: 0, dataCoverage: 0, scenarioWidth: 0 });
const made = (key, label, value, bear, bull, weight, extra = {}) => (positive(value)
    ? { key, label, value, bear: positive(bear) ? Math.min(bear, value) : value * 0.85, bull: positive(bull) ? Math.max(bull, value) : value * 1.15, requestedWeight: weight, applicability: 0.85, dataCoverage: 0.85, scenarioWidth: positive(bear) && positive(bull) ? (bull - bear) / value : 0.3, ...extra }
    : unavailable(key, label, 'non_positive_result'));

function earningsBase(input) {
    if (positive(input.forwardEps)) return { eps: Number(input.forwardEps), basis: 'forward' };
    if (positive(input.epsTTM)) return { eps: Number(input.epsTTM), basis: 'ttm' };
    return null;
}

function historicalPeModel(input, h, weight) {
    const label = 'P/E ย้อนหลังของบริษัท';
    if (h.pe.count < MIN_HISTORY_YEARS) return unavailable('historicalPE', label, 'insufficient_history');
    if (!positive(input.epsTTM)) return unavailable('historicalPE', label, 'no_positive_earnings');
    const e = { eps: Number(input.epsTTM), basis: 'ttm' };
    return made('historicalPE', label, e.eps * h.pe.median, e.eps * h.pe.p25, e.eps * h.pe.p75, weight, {
        dataCoverage: clamp(h.pe.count / 4, 0.6, 1),
        meta: { medianPE: h.pe.median, p25: h.pe.p25, p75: h.pe.p75, years: h.pe.count, epsBasis: e.basis }
    });
}

function peerPeModel(input, p, weight) {
    const label = 'P/E ล่วงหน้าเทียบหุ้นในกลุ่ม';
    if (p.forwardPE.count < MIN_PEERS) return unavailable('peerPE', label, 'insufficient_peers');
    const e = earningsBase(input);
    if (!e) return unavailable('peerPE', label, 'no_positive_earnings');
    return made('peerPE', label, e.eps * p.forwardPE.median, e.eps * p.forwardPE.p25, e.eps * p.forwardPE.p75, weight, {
        meta: { medianPE: p.forwardPE.median, peers: p.symbols, peerCount: p.forwardPE.count }
    });
}

function evToPerShare(ev, input) {
    if (!positive(input.sharesOutstanding) || finite(input.netDebt) === null) return null;
    return (ev - Number(input.netDebt)) / Number(input.sharesOutstanding);
}

function peerEvEbitdaModel(input, p, weight) {
    const label = 'EV/EBITDA เทียบหุ้นในกลุ่ม';
    if (p.evEbitda.count < MIN_PEERS) return unavailable('peerEvEbitda', label, 'insufficient_peers');
    if (!positive(input.ebitdaTTM)) return unavailable('peerEvEbitda', label, 'missing_ebitda');
    const v = (m) => evToPerShare(Number(input.ebitdaTTM) * m, input);
    if (v(p.evEbitda.median) === null) return unavailable('peerEvEbitda', label, 'missing_net_debt');
    return made('peerEvEbitda', label, v(p.evEbitda.median), v(p.evEbitda.p25), v(p.evEbitda.p75), weight, {
        meta: { medianMultiple: p.evEbitda.median, peers: p.symbols, peerCount: p.evEbitda.count }
    });
}

function peerEvSalesModel(input, p, weight) {
    const label = 'EV/Sales เทียบหุ้นในกลุ่ม';
    if (p.evSales.count < MIN_PEERS) return unavailable('peerEvSales', label, 'insufficient_peers');
    if (!positive(input.revenuePerShare) || !positive(input.sharesOutstanding)) return unavailable('peerEvSales', label, 'missing_revenue');
    const revenue = Number(input.revenuePerShare) * Number(input.sharesOutstanding);
    const v = (m) => evToPerShare(revenue * m, input);
    if (v(p.evSales.median) === null) return unavailable('peerEvSales', label, 'missing_net_debt');
    return made('peerEvSales', label, v(p.evSales.median), v(p.evSales.p25), v(p.evSales.p75), weight, {
        applicability: 0.6,
        meta: { medianMultiple: p.evSales.median, peers: p.symbols, peerCount: p.evSales.count }
    });
}

function peerPbModel(input, p, weight) {
    const label = 'P/B เทียบหุ้นในกลุ่ม';
    if (p.pb.count < MIN_PEERS) return unavailable('peerPB', label, 'insufficient_peers');
    if (!positive(input.bookValuePerShare)) return unavailable('peerPB', label, 'missing_book_value');
    const b = Number(input.bookValuePerShare);
    return made('peerPB', label, b * p.pb.median, b * p.pb.p25, b * p.pb.p75, weight, { meta: { medianPB: p.pb.median, peers: p.symbols, peerCount: p.pb.count } });
}

function fcfYieldModel(input, h, p, weight, fcfPerShareOverride = null) {
    const label = 'FCF Yield';
    const fcf = fcfPerShareOverride ?? finite(input.fcfPerShare);
    if (!positive(fcf) || input.fcfReliable === false) return unavailable('fcfYield', label, 'missing_free_cash_flow');
    const refs = [];
    if (h.fcfYield.count >= MIN_HISTORY_YEARS && h.fcfYield.median > 0) refs.push(h.fcfYield.median);
    if (p.fcfYield.count >= MIN_PEERS && p.fcfYield.median > 0) refs.push(p.fcfYield.median);
    if (!refs.length) return unavailable('fcfYield', label, 'no_reference_yield');
    let target = median(refs);
    const realBond = finite(input.realBondYield);
    const floored = realBond !== null && target < realBond;
    if (floored) target = realBond;
    const value = fcf / target;
    return made('fcfYield', label, value, fcf / (target * 1.2), fcf / (target * 0.85), weight, {
        meta: { targetYield: target, ownHistoryYield: h.fcfYield.median, peerYield: p.fcfYield.median, realBondYield: realBond, flooredAtRealBondYield: floored }
    });
}

function costOfEquity(input) {
    const beta = clamp(finite(input.beta) ?? 1, 0.6, 2);
    const rf = clamp(finite(input.riskFreeRate) ?? 0.042, 0.005, 0.10);
    const erp = clamp(finite(input.equityRiskPremium) ?? 0.055, 0.035, 0.10);
    return rf + beta * erp;
}

function payoutRatio(input) {
    return positive(input.epsTTM) && finite(input.dividendRate) !== null ? clamp(Number(input.dividendRate) / Number(input.epsTTM), 0, 1.5) : null;
}

function residualIncomeModels(input, weights) {
    const out = [];
    const bv = finite(input.bookValuePerShare), roe = finite(input.returnOnEquity);
    const ce = costOfEquity(input);
    if (!positive(bv) || roe === null) {
        for (const [key, label] of [['residualIncome', 'Residual Income'], ['excessReturn', 'Excess Return'], ['pbRoe', 'P/B ตาม ROE']]) out.push(unavailable(key, label, positive(bv) ? 'missing_roe' : 'missing_book_value'));
        return out;
    }
    const r0 = clamp(roe, -0.3, 0.40);
    const payout = clamp(payoutRatio(input) ?? 0.4, 0, 1);
    const ri = (roeStart, coe) => {
        let book = bv, pv = 0;
        for (let t = 1; t <= 10; t++) {
            const roeT = roeStart + (coe - roeStart) * (t / 10); // excess return fades to zero by year 10
            pv += ((roeT - coe) * book) / Math.pow(1 + coe, t);
            book *= 1 + roeT * (1 - payout);
        }
        return bv + pv;
    };
    out.push(made('residualIncome', 'Residual Income', ri(r0, ce), ri(r0 * 0.85, ce + 0.01), ri(r0 * 1.1, ce - 0.005), weights.residualIncome, { meta: { roe: r0, costOfEquity: ce, payout, fadeYears: 10 } }));
    const g = clamp(Math.min(r0 * (1 - payout), 0.04), 0, 0.04);
    const stableRoe = (r0 + ce) / 2; // conservative: only half of today's excess return is assumed permanent
    const er = (roeX, coe) => bv + ((roeX - coe) * bv) / (coe - g);
    out.push(made('excessReturn', 'Excess Return', er(stableRoe, ce), er(stableRoe * 0.9, ce + 0.01), er(stableRoe * 1.05, ce - 0.005), weights.excessReturn, { meta: { stableRoe, costOfEquity: ce, growth: g } }));
    const pbFair = (roeX, coe) => clamp((roeX - g) / (coe - g), 0.3, 4);
    out.push(made('pbRoe', 'P/B ตาม ROE', bv * pbFair(r0, ce), bv * pbFair(r0 * 0.85, ce + 0.01), bv * pbFair(r0 * 1.1, ce - 0.005), weights.pbRoe, { meta: { justifiedPB: pbFair(r0, ce), roe: r0, costOfEquity: ce, growth: g } }));
    return out;
}

function dividendChecks(input, h) {
    const dps = finite(input.dividendRate);
    const payout = payoutRatio(input);
    const fcfCoverage = positive(dps) && finite(input.fcfPerShare) !== null ? Number(input.fcfPerShare) / dps : null;
    const coverageSeries = h.interestCoverageSeries.filter((x) => x !== null);
    return {
        dividendPerShare: dps,
        payoutRatio: payout,
        fcfCoverage,
        dividendGrowth: cagr(h.dpsSeries),
        interestCoverage: finite(input.interestCoverage) ?? (coverageSeries.length ? coverageSeries[coverageSeries.length - 1] : null),
        netDebtToEbitda: finite(input.netDebtToEbitda),
        covered: positive(dps) && payout !== null && payout <= 0.9 && (fcfCoverage === null || fcfCoverage >= 1.1)
    };
}

function ddmModel(input, h, checks, weight) {
    const label = 'Dividend Discount Model';
    if (!positive(checks.dividendPerShare)) return unavailable('ddm', label, 'no_dividend');
    if (!checks.covered) return unavailable('ddm', label, 'dividend_not_covered');
    const ce = costOfEquity(input);
    const sustainable = finite(input.returnOnEquity) !== null && checks.payoutRatio !== null ? Number(input.returnOnEquity) * (1 - checks.payoutRatio) : null;
    const candidates = [checks.dividendGrowth, sustainable].filter((x) => x !== null);
    if (!candidates.length) return unavailable('ddm', label, 'insufficient_history');
    const gTerminal = clamp(Math.min(0.025, (finite(input.riskFreeRate) ?? 0.042) * 0.55), 0.005, 0.03);
    const value = (g1, coe) => {
        let d = checks.dividendPerShare, pv = 0;
        for (let t = 1; t <= 5; t++) { d *= 1 + g1 + (gTerminal - g1) * ((t - 1) / 5); pv += d / Math.pow(1 + coe, t); }
        return pv + (d * (1 + gTerminal)) / (coe - gTerminal) / Math.pow(1 + coe, 5);
    };
    const g1 = clamp(Math.min(...candidates), -0.05, 0.08);
    return made('ddm', label, value(g1, ce), value(g1 - 0.02, ce + 0.01), value(g1 + 0.01, ce - 0.005), weight, { meta: { growth: g1, terminalGrowth: gTerminal, costOfEquity: ce, payout: checks.payoutRatio } });
}

function reitModels(input, h, weights) {
    const out = [];
    const latest = h.latest;
    const ffoPS = latest && finite(latest.netIncome) !== null && finite(latest.da) !== null && positive(latest.shares) ? (latest.netIncome + latest.da) / latest.shares : null;
    if (h.pFFO.count < MIN_HISTORY_YEARS || !positive(ffoPS)) out.push(unavailable('pFFO', 'P/FFO ย้อนหลัง', 'insufficient_history'));
    else out.push(made('pFFO', 'P/FFO ย้อนหลัง', ffoPS * h.pFFO.median, ffoPS * h.pFFO.p25, ffoPS * h.pFFO.p75, weights.pFFO, {
        applicability: 0.8, meta: { ffoPerShare: ffoPS, medianPFFO: h.pFFO.median, ffoDefinition: 'net_income_plus_depreciation' }
    }));
    const dps = finite(input.dividendRate);
    if (h.divYield.count < MIN_HISTORY_YEARS || !positive(dps)) out.push(unavailable('reitYield', 'อัตราปันผลเทียบค่าเฉลี่ยในอดีต', 'insufficient_history'));
    else out.push(made('reitYield', 'อัตราปันผลเทียบค่าเฉลี่ยในอดีต', dps / h.divYield.median, dps / h.divYield.p75, dps / h.divYield.p25, weights.reitYield, {
        meta: { medianYield: h.divYield.median, currentYield: finite(input.dividendYield), bondYield: finite(input.riskFreeRate) }
    }));
    out.push(unavailable('pAFFO', 'P/AFFO', 'data_unavailable'));
    out.push(unavailable('nav', 'NAV ต่อหน่วย', 'data_unavailable'));
    return out;
}

function cyclicalModels(input, h, p, weights) {
    const out = [];
    const shares = finite(input.sharesOutstanding);
    const revenue = positive(input.revenuePerShare) && positive(shares) ? Number(input.revenuePerShare) * shares : null;
    if (h.netMargin.count < MIN_HISTORY_YEARS || h.pe.count < MIN_HISTORY_YEARS || !revenue) {
        out.push(unavailable('normalizedEarnings', 'กำไรปกติ (มาร์จินเฉลี่ย × P/E เฉลี่ย)', 'insufficient_history'));
    } else {
        const normEps = (h.netMargin.mean * revenue) / shares;
        out.push(made('normalizedEarnings', 'กำไรปกติ (มาร์จินเฉลี่ย × P/E เฉลี่ย)', normEps * h.pe.median, normEps * h.pe.p25, normEps * h.pe.p75, weights.normalizedEarnings, {
            meta: { averageNetMargin: h.netMargin.mean, normalizedEps: normEps, medianPE: h.pe.median, years: h.netMargin.count }
        }));
    }
    const multiple = h.evEbitda.count >= MIN_HISTORY_YEARS ? h.evEbitda : p.evEbitda.count >= MIN_PEERS ? p.evEbitda : null;
    if (h.ebitdaMargin.count < MIN_HISTORY_YEARS || !multiple || !revenue) {
        out.push(unavailable('midCycleEvEbitda', 'EV/EBITDA ช่วงกลางวัฏจักร', 'insufficient_history'));
    } else {
        const mid = h.ebitdaMargin.mean * revenue;
        const v = (m) => evToPerShare(mid * m, input);
        if (v(multiple.median) === null) out.push(unavailable('midCycleEvEbitda', 'EV/EBITDA ช่วงกลางวัฏจักร', 'missing_net_debt'));
        else out.push(made('midCycleEvEbitda', 'EV/EBITDA ช่วงกลางวัฏจักร', v(multiple.median), v(multiple.p25), v(multiple.p75), weights.midCycleEvEbitda, {
            meta: { midCycleEbitda: mid, averageEbitdaMargin: h.ebitdaMargin.mean, multiple: multiple.median, multipleSource: multiple === h.evEbitda ? 'own_history' : 'peers' }
        }));
    }
    return out;
}

function cyclicalStress(input, h) {
    const shares = finite(input.sharesOutstanding);
    const revenue = positive(input.revenuePerShare) && positive(shares) ? Number(input.revenuePerShare) * shares : null;
    const mid = h.ebitdaMargin.count >= MIN_HISTORY_YEARS && revenue ? h.ebitdaMargin.mean * revenue : null;
    const troughMargin = h.ebitdaMargin.count ? h.ebitdaMargin.values[0] : null;
    const coverage = h.interestCoverageSeries.filter((x) => x !== null);
    const netDebt = finite(input.netDebt);
    return {
        netDebtToMidCycleEbitda: mid && netDebt !== null ? netDebt / mid : null,
        netDebtToTroughEbitda: troughMargin > 0 && revenue && netDebt !== null ? netDebt / (troughMargin * revenue) : null,
        troughInterestCoverage: coverage.length ? Math.min(...coverage) : null,
        passes: mid && netDebt !== null ? netDebt / mid <= 3 && (!coverage.length || Math.min(...coverage) >= 2) : null
    };
}

function growthProfile(input, h) {
    const grossTrend = h.grossMarginSeries.filter((x) => x !== null);
    const opPath = h.operatingMarginSeries.filter((x) => x !== null);
    const fcf = h.fcfSeries.filter((x) => x !== null);
    const revenueGrowth = finite(input.revenueGrowth);
    const fcfMargin = positive(input.revenuePerShare) && finite(input.fcfPerShare) !== null ? Number(input.fcfPerShare) / Number(input.revenuePerShare) : null;
    let breakevenYears = null;
    if (fcf.length >= 2 && fcf[fcf.length - 1] < 0) {
        const step = fcf[fcf.length - 1] - fcf[fcf.length - 2];
        breakevenYears = step > 0 ? Math.ceil(-fcf[fcf.length - 1] / step) : null;
    }
    const software = /software|saas|internet|information technology services/i.test(String(input.industry || ''));
    return {
        revenueGrowth,
        grossMarginTrend: grossTrend.length >= 2 ? grossTrend[grossTrend.length - 1] - grossTrend[0] : null,
        grossMargin: finite(input.grossMargin),
        operatingMarginPath: opPath,
        operatingMargin: finite(input.operatingMargin),
        fcfMargin,
        cashBurnRising: fcf.length >= 2 ? fcf[fcf.length - 1] < 0 && fcf[fcf.length - 1] < fcf[fcf.length - 2] : null,
        fcfBreakevenYears: breakevenYears,
        ruleOf40: software && revenueGrowth !== null && fcfMargin !== null ? Math.round((revenueGrowth + fcfMargin) * 1000) / 10 : null,
        ruleOf40Applicable: software
    };
}

// Which models each company class uses, with requested weights (before reliability and caps).
const CLASS_WEIGHTS = {
    mature: { dcf: 0.30, peg: 0.15, historicalPE: 0.20, peerPE: 0.15, peerEvEbitda: 0.15, fcfYield: 0.15 },
    'quality-growth': { dcf: 0.30, peg: 0.15, historicalPE: 0.20, peerPE: 0.15, peerEvEbitda: 0.15, fcfYield: 0.15 },
    'hyper-growth': { dcf: 0.25, peg: 0.15, historicalPE: 0.10, peerPE: 0.15, peerEvEbitda: 0.10, peerEvSales: 0.20, fcfYield: 0.10 },
    turnaround: { dcf: 0.40, peerEvSales: 0.30, fcfYield: 0.30 },
    'pre-profit': { peerEvSales: 1 },
    financial: { residualIncome: 0.30, excessReturn: 0.15, pbRoe: 0.20, historicalPE: 0.15, peerPB: 0.10, peerPE: 0.10 },
    dividend: { ddm: 0.30, fcfYield: 0.25, historicalPE: 0.25, peerPE: 0.20 },
    reit: { pFFO: 0.55, reitYield: 0.45 },
    cyclical: { normalizedEarnings: 0.35, midCycleEvEbitda: 0.35, dcf: 0.30 },
    conglomerate: { historicalPE: 0.40, dcf: 0.35, fcfYield: 0.25 }
};

const NOT_APPLICABLE = {
    financial: [['peerEvEbitda', 'EV/EBITDA', 'not_applicable_to_financials'], ['dcf', 'กระแสเงินสดคิดลด', 'not_applicable_to_financials']],
    reit: [['peg', 'PEG', 'eps_not_primary_for_reit'], ['historicalPE', 'P/E ย้อนหลังของบริษัท', 'eps_not_primary_for_reit'], ['peerPE', 'P/E ล่วงหน้าเทียบหุ้นในกลุ่ม', 'eps_not_primary_for_reit']],
    cyclical: [['peg', 'PEG', 'not_applicable_to_cyclicals'], ['historicalPE', 'P/E บนกำไรปีล่าสุด', 'not_applicable_to_cyclicals']],
    'pre-profit': [['peg', 'PEG', 'not_applicable_loss_making'], ['historicalPE', 'P/E ย้อนหลังของบริษัท', 'not_applicable_loss_making']],
    turnaround: [['peg', 'PEG', 'not_applicable_loss_making']],
    conglomerate: [['sotp', 'Sum-of-the-Parts', 'segment_data_unavailable']]
};

// Missing quote-level fields are taken from the latest annual report (real, but older than TTM).
function withAnnualFallbacks(input) {
    const rows = (Array.isArray(input.history) ? input.history : []).filter((r) => r);
    const latest = rows[rows.length - 1];
    const filled = [];
    const out = { ...input };
    if (latest) {
        const shares = positive(out.sharesOutstanding) ? Number(out.sharesOutstanding) : positive(latest.shares) ? latest.shares : null;
        const set = (key, value) => { if (finite(out[key]) === null && finite(value) !== null) { out[key] = value; filled.push(key); } };
        if (!positive(out.sharesOutstanding) && positive(latest.shares)) { out.sharesOutstanding = latest.shares; filled.push('sharesOutstanding'); }
        if (shares) {
            if (!positive(out.revenuePerShare) && positive(latest.revenue)) { out.revenuePerShare = latest.revenue / shares; filled.push('revenuePerShare'); }
            if (finite(latest.debt) !== null && finite(latest.cash) !== null) {
                set('netDebt', latest.debt - latest.cash);
                set('netCashPerShare', (latest.cash - latest.debt) / shares);
                set('debt', latest.debt);
                set('cash', latest.cash);
            }
            if (!positive(out.bookValuePerShare) && positive(latest.equity)) { out.bookValuePerShare = latest.equity / shares; filled.push('bookValuePerShare'); }
        }
        if (!positive(out.ebitdaTTM) && positive(latest.ebitda)) { out.ebitdaTTM = latest.ebitda; filled.push('ebitdaTTM'); }
        // real multi-year growth replaces a single-period comparison
        // Yahoo can return the book value of another share class (BRK-A's ~700,000 for BRK-B at ~480).
        // P/B outside 0.05-60 is not real; use the annual report's equity per share if that is plausible.
        const price = finite(out.price), bv = finite(out.bookValuePerShare);
        if (positive(price) && positive(bv) && (price / bv < 0.05 || price / bv > 60)) {
            const annualBv = positive(latest.equity) && positive(latest.shares) ? latest.equity / latest.shares : null;
            const pb = annualBv ? price / annualBv : null;
            out.bookValuePerShare = pb !== null && pb >= 0.05 && pb <= 60 ? annualBv : null;
            filled.push(out.bookValuePerShare ? 'book_value_replaced_from_annual_report' : 'book_value_dropped_inconsistent');
        }
        const revenue = rows.map((r) => r.revenue), eps = rows.map((r) => r.eps);
        const cagrs = [cagr(revenue), cagr(eps)].filter((x) => x !== null);
        if (cagrs.length) out.historicalGrowth = median(cagrs);
    }
    return { input: out, filled };
}

function evaluateValuation(rawInput) {
    const { input, filled } = withAnnualFallbacks(rawInput);
    const bookInconsistent = positive(rawInput.bookValuePerShare) && positive(rawInput.price) && (rawInput.price / rawInput.bookValuePerShare < 0.05 || rawInput.price / rawInput.bookValuePerShare > 60);
    if (bookInconsistent && input.bookValuePerShare === rawInput.bookValuePerShare) {
        input.bookValuePerShare = null; // no annual report to replace it with: an inconsistent book value is not used
        filled.push('book_value_dropped_inconsistent');
    }
    const dataQuality = assessDataQuality(input);
    if (filled.length) dataQuality.issues.push('filled_from_annual_report:' + filled.join(','));
    const scores = {
        quality: qualityScore(input),
        financialRisk: financialRiskScore(input),
        market: marketScore(input)
    };
    const companyClass = classifyCompany(input, scores);
    const weights = CLASS_WEIGHTS[companyClass];
    const growth = conservativeGrowth(input, companyClass);
    const h = historyStats(input.history);
    const p = peerStats(input.peers, input.sector, input.industry);
    const models = [];
    const wants = (key) => Object.prototype.hasOwnProperty.call(weights, key);

    // DCF (cyclicals use normalized free cash flow: average FCF margin x current revenue)
    if (wants('dcf')) {
        let dcfInput = input;
        let dcfReason = input.fcfReliable === false ? 'unsupported_cash_flow_proxy' : finite(input.netCashPerShare) === null ? 'missing_net_cash' : null;
        if (!dcfReason && companyClass === 'cyclical') {
            if (h.fcfMargin.count < MIN_HISTORY_YEARS || !positive(input.revenuePerShare)) dcfReason = 'insufficient_history';
            else dcfInput = { ...input, fcfPerShare: h.fcfMargin.mean * Number(input.revenuePerShare) };
        }
        const dcfBase = dcfReason ? null : calculateMultiStageDcf(dcfInput, growth.rate, companyClass, 'base');
        if (dcfBase && positive(dcfBase.value)) {
            const bear = calculateMultiStageDcf(dcfInput, growth.rate, companyClass, 'bear');
            const bull = calculateMultiStageDcf(dcfInput, growth.rate, companyClass, 'bull');
            models.push({
                key: 'dcf', label: companyClass === 'cyclical' ? 'กระแสเงินสดคิดลด (FCF ปกติ)' : 'กระแสเงินสดคิดลด', value: dcfBase.value,
                bear: bear ? bear.value : dcfBase.value * 0.8, bull: bull ? bull.value : dcfBase.value * 1.2,
                requestedWeight: weights.dcf, applicability: dcfBase.warning ? 0.65 : 0.95,
                dataCoverage: positive(input.ocfPerShare) && finite(input.capexPerShare) !== null ? 1 : 0.65,
                scenarioWidth: bear && bull ? (bull.value - bear.value) / Math.max(dcfBase.value, 0.01) : 0.5,
                meta: dcfBase
            });
        } else {
            models.push(unavailable('dcf', 'กระแสเงินสดคิดลด', dcfReason || (positive(dcfInput.fcfPerShare) ? 'non_positive_result' : 'missing_free_cash_flow')));
        }
    }
    if (wants('peg')) {
        const peg = calculateConservativePeg(input, growth, companyClass, scores);
        models.push(peg ? { ...peg, requestedWeight: Math.min(0.25, weights.peg) } : unavailable('peg', 'PEG', 'insufficient_growth_data'));
    }
    if (wants('historicalPE')) models.push(historicalPeModel(input, h, weights.historicalPE));
    if (wants('peerPE')) models.push(peerPeModel(input, p, weights.peerPE));
    if (wants('peerEvEbitda')) models.push(peerEvEbitdaModel(input, p, weights.peerEvEbitda));
    if (wants('peerEvSales')) models.push(peerEvSalesModel(input, p, weights.peerEvSales));
    if (wants('peerPB')) models.push(peerPbModel(input, p, weights.peerPB));
    if (wants('fcfYield')) models.push(fcfYieldModel(input, h, p, weights.fcfYield));
    if (wants('residualIncome')) {
        if (bookInconsistent && !positive(input.bookValuePerShare)) {
            for (const [key, label] of [['residualIncome', 'Residual Income'], ['excessReturn', 'Excess Return'], ['pbRoe', 'P/B ตาม ROE']]) models.push(unavailable(key, label, 'inconsistent_book_value'));
        } else models.push(...residualIncomeModels(input, weights));
    }
    const divChecks = dividendChecks(input, h);
    if (wants('ddm')) models.push(ddmModel(input, h, divChecks, weights.ddm));
    if (wants('pFFO')) models.push(...reitModels(input, h, weights));
    if (wants('normalizedEarnings')) models.push(...cyclicalModels(input, h, p, weights));
    for (const [key, label, reason] of NOT_APPLICABLE[companyClass] || []) {
        if (!models.some((m) => m.key === key)) models.push(unavailable(key, label, reason));
    }

    const blend = blendModels(models, Number(input.price));
    const reportedModels = [
        ...blend.models,
        ...models.filter((m) => m.excluded && !blend.models.some((b) => b.key === m.key))
    ].map((m) => ({
        key: m.key, label: m.label,
        value: m.excluded && !positive(m.value) ? null : round(m.value),
        bear: positive(m.bear) ? round(m.bear) : null,
        bull: positive(m.bull) ? round(m.bull) : null,
        requestedWeight: Number(m.requestedWeight) || 0,
        effectiveWeight: Number(m.effectiveWeight) || 0,
        reliability: Number(m.reliability) || 0,
        excluded: Boolean(m.excluded),
        exclusionReason: m.exclusionReason || null,
        state: m.state || (m.excluded ? 'excluded' : (m.effectiveWeight > 0 ? 'used' : 'excluded')),
        meta: m.meta || null
    }));

    const highUncertainty = companyClass === 'pre-profit' || companyClass === 'hyper-growth' || companyClass === 'turnaround';
    const profile = (companyClass === 'pre-profit' || companyClass === 'hyper-growth' || companyClass === 'turnaround') ? growthProfile(input, h) : null;
    const extras = {
        highUncertainty,
        growthProfile: profile,
        dividendChecks: ['dividend', 'reit', 'mature'].includes(companyClass) && positive(divChecks.dividendPerShare) ? divChecks : null,
        reitChecks: companyClass === 'reit' ? {
            dividendYield: finite(input.dividendYield), bondYield: finite(input.riskFreeRate),
            yieldSpread: finite(input.dividendYield) !== null && finite(input.riskFreeRate) !== null ? Number(input.dividendYield) - Number(input.riskFreeRate) : null,
            interestCoverage: divChecks.interestCoverage, debtMaturity: null, debtMaturityNote: 'ไม่มีข้อมูลตารางครบกำหนดหนี้'
        } : null,
        stressTest: companyClass === 'cyclical' ? cyclicalStress(input, h) : null,
        financialNotes: companyClass === 'financial' ? ['ไม่มีข้อมูลคุณภาพสินเชื่อ (NPL/Credit loss) และเงินกองทุน (CAR) จากแหล่งข้อมูลปัจจุบัน'] : null,
        peerBasis: { symbols: p.symbols, count: p.symbols.length, basis: p.basis, groupLabel: p.groupLabel },
        historyYears: h.years
    };

    const unavailableResult = () => ({
        status: 'unavailable',
        companyClass,
        companyClassLabel: CLASS_LABELS[companyClass],
        dataQuality,
        confidence: { score: 0, level: 'low', reliableModelCount: 0, dataQualityScore: dataQuality.score },
        valuationRange: { bear: null, base: null, bull: null, central: null },
        models: reportedModels,
        scores: { ...scores, valuation: null },
        decision: {
            longTerm: { action: 'watch', buyZone: null, addZone: null, fairValue: null, trimZone: null, marginOfSafety: null },
            trading: { action: 'unavailable', reason: 'valuation_unavailable', entry: null, invalidation: null, positionRiskPct: null }
        },
        reasons: { supports: [], risks: ['ข้อมูลไม่เพียงพอสำหรับประเมินมูลค่าอย่างมั่นใจ'] },
        assumptions: { growthRate: growth.rate, growthChecks: growth.checks, growthCandidates: growth.candidates },
        ...extras
    });
    const usedCount = blend.models.filter((m) => m.effectiveWeight > 0).length;
    if (!blend.central || !usedCount) return unavailableResult();

    const active = blend.models.filter((m) => m.effectiveWeight > 0);
    const weightedScenario = (key, fallback) => active.length
        ? active.reduce((sum, m) => sum + (positive(m[key]) ? Number(m[key]) : Number(m.value)) * m.effectiveWeight, 0)
        : fallback;
    const baseValue = blend.central;
    const range = {
        bear: Math.min(baseValue, weightedScenario('bear', baseValue * 0.8)),
        base: baseValue,
        bull: Math.max(baseValue, weightedScenario('bull', baseValue * 1.2)),
        central: baseValue
    };
    let confidenceScore = Math.round(blend.confidence * 0.72 + dataQuality.score * 0.28);
    if (blend.reliableModelCount <= 1) confidenceScore = Math.min(confidenceScore, 45);
    if (companyClass === 'conglomerate') confidenceScore = Math.min(confidenceScore, 50);
    if (companyClass === 'cyclical') confidenceScore = Math.min(confidenceScore, 75);
    if (companyClass === 'pre-profit') confidenceScore = Math.min(confidenceScore, 40);
    else if (highUncertainty) confidenceScore = Math.min(confidenceScore, 55);
    scores.valuation = Math.round(clamp(50 + ((baseValue - Number(input.price)) / baseValue) * 100, 0, 100));
    const decision = buildDecision({ price: Number(input.price), range, confidence: confidenceScore, reliableModelCount: blend.reliableModelCount, scores, technical: input.technical });

    // Loss-making companies, rising cash burn, or a single EV/Sales model never earn "accumulate".
    const onlySales = active.length === 1 && active[0].key === 'peerEvSales';
    if (decision.longTerm.action === 'accumulate' && (companyClass === 'pre-profit' || onlySales || (profile && profile.cashBurnRising))) {
        decision.longTerm.action = 'watch';
    }
    if (companyClass === 'cyclical' && extras.stressTest && extras.stressTest.passes === false && decision.longTerm.action === 'accumulate') {
        decision.longTerm.action = 'watch';
    }

    const supports = [];
    const risks = [];
    if (scores.quality >= 65) supports.push(`คุณภาพธุรกิจ ${scores.quality}/100`);
    if (scores.financialRisk !== null && scores.financialRisk <= 40) supports.push(`ความเสี่ยงการเงินอยู่ในระดับต่ำ ${scores.financialRisk}/100`);
    if (Number(input.price) < range.base) supports.push(`ราคาต่ำกว่ามูลค่ากรณีฐาน ${round((1 - Number(input.price) / range.base) * 100, 1)}%`);
    if (p.symbols.length >= MIN_PEERS) supports.push(`เทียบกับหุ้นกลุ่มเดียวกัน ${p.symbols.length} ตัว (${p.symbols.slice(0, 4).join(', ')})`);
    if (h.years >= MIN_HISTORY_YEARS) supports.push(`อ้างอิงงบการเงินย้อนหลัง ${h.years} ปี`);
    if (highUncertainty) risks.push('ความไม่แน่นอนสูง: มูลค่าขึ้นกับการเติบโตในอนาคตมาก');
    if (blend.reliableModelCount < 2) risks.push('มีโมเดลที่น่าเชื่อถือไม่ถึง 2 โมเดล');
    if (scores.financialRisk !== null && scores.financialRisk > 55) risks.push(`ความเสี่ยงการเงินสูง ${scores.financialRisk}/100`);
    if (profile && profile.cashBurnRising) risks.push('กระแสเงินสดติดลบเพิ่มขึ้นจากปีก่อน');
    if (extras.stressTest && extras.stressTest.passes === false) risks.push('ไม่ผ่านการทดสอบงบดุลช่วงวัฏจักรขาลง');
    if (companyClass === 'conglomerate') risks.push('ไม่มีข้อมูลรายธุรกิจสำหรับ Sum-of-the-Parts ความมั่นใจถูกจำกัด');
    if (companyClass === 'dividend' && !divChecks.covered) risks.push('ปันผลไม่ถูกครอบคลุมด้วยกำไร/กระแสเงินสดเพียงพอ');
    const outliers = blend.models.filter((m) => m.exclusionReason === 'model_outlier');
    if (outliers.length) risks.push(`ตัดโมเดลที่ผลต่างจากกลุ่มมาก: ${outliers.map((m) => m.label).join(', ')}`);
    if (Number(input.price) > range.bull) risks.push('ราคาสูงกว่ากรณีดีของมูลค่าพื้นฐาน');
    if (dataQuality.issues.length) risks.push(...dataQuality.issues.map((issue) => `คุณภาพข้อมูล: ${issue}`));

    return {
        status: usedCount >= 2 && blend.reliableModelCount >= 2 ? 'available' : 'single-model',
        companyClass,
        companyClassLabel: CLASS_LABELS[companyClass],
        dataQuality,
        confidence: { score: confidenceScore, level: confidenceScore >= 70 ? 'high' : confidenceScore >= 50 ? 'medium' : 'low', reliableModelCount: blend.reliableModelCount, dataQualityScore: dataQuality.score },
        valuationRange: Object.fromEntries(Object.entries(range).map(([k, v]) => [k, round(v)])),
        models: reportedModels,
        scores,
        decision,
        reasons: { supports: supports.slice(0, 4), risks: risks.slice(0, 4) },
        assumptions: { growthRate: growth.rate, growthChecks: growth.checks, growthCandidates: growth.candidates },
        ...extras
    };
}

module.exports = {
    assessDataQuality,
    classifyCompany,
    buildGrowthPath,
    calculateMultiStageDcf,
    calculateConservativePeg,
    buildComparableModel,
    blendModels,
    capWeights,
    buildDecision,
    evaluateValuation,
    historyStats,
    peerStats,
    CLASS_LABELS
};
