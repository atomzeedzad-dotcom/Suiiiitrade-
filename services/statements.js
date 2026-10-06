// Normalized financial statements. SEC Company Facts is the primary US source;
// Yahoo Finance remains the fallback and supports Thai (.BK) listings.
const { fetchSecStatements } = require('./secStatements');
const TSM_STATEMENTS = {
    quarterly: require('../data/statements/TSM-quarterly.json'),
    annual: require('../data/statements/TSM-annual.json')
};
const TTL = 6 * 60 * 60 * 1000;
const cache = new Map();
const inflight = new Map();
const MAX_PERIODS = { annual: 12, quarterly: 46 };

// [key, Yahoo field(s) (first non-null wins), Thai label]
const FIELDS = {
    income: [
        ['revenue', ['totalRevenue', 'operatingRevenue'], 'รายได้รวม'],
        ['grossProfit', ['grossProfit'], 'กำไรขั้นต้น'],
        ['rnd', ['researchAndDevelopment'], 'ค่าวิจัยและพัฒนา'],
        ['operatingIncome', ['operatingIncome'], 'กำไรจากการดำเนินงาน'],
        ['ebitda', ['EBITDA', 'normalizedEBITDA'], 'EBITDA'],
        ['interestExpense', ['interestExpense'], 'ดอกเบี้ยจ่าย'],
        ['pretaxIncome', ['pretaxIncome'], 'กำไรก่อนภาษี'],
        ['tax', ['taxProvision'], 'ภาษีเงินได้'],
        ['netIncome', ['netIncomeCommonStockholders', 'netIncome'], 'กำไรสุทธิ'],
        ['eps', ['dilutedEPS', 'basicEPS'], 'กำไรต่อหุ้น (EPS)'],
        ['shares', ['dilutedAverageShares', 'basicAverageShares'], 'จำนวนหุ้นเฉลี่ย']
    ],
    balance: [
        ['cash', ['cashCashEquivalentsAndShortTermInvestments', 'cashAndCashEquivalents'], 'เงินสดและเงินลงทุนระยะสั้น'],
        ['receivables', ['accountsReceivable', 'receivables'], 'ลูกหนี้การค้า'],
        ['inventory', ['inventory'], 'สินค้าคงเหลือ'],
        ['currentAssets', ['currentAssets'], 'สินทรัพย์หมุนเวียน'],
        ['totalAssets', ['totalAssets'], 'สินทรัพย์รวม'],
        ['currentLiabilities', ['currentLiabilities'], 'หนี้สินหมุนเวียน'],
        ['totalDebt', ['totalDebt'], 'หนี้ที่มีดอกเบี้ยรวม'],
        ['totalLiabilities', ['totalLiabilitiesNetMinorityInterest'], 'หนี้สินรวม'],
        ['equity', ['stockholdersEquity', 'commonStockEquity'], 'ส่วนของผู้ถือหุ้น (บริษัทใหญ่)'],
        ['minorityInterest', ['minorityInterest'], 'ส่วนได้เสียที่ไม่มีอำนาจควบคุม'],
        ['retainedEarnings', ['retainedEarnings'], 'กำไรสะสม']
    ],
    cashflow: [
        ['operatingCF', ['operatingCashFlow', 'cashFlowFromContinuingOperatingActivities'], 'เงินสดจากการดำเนินงาน'],
        ['capex', ['capitalExpenditure'], 'ลงทุนในสินทรัพย์ (CapEx)'],
        ['freeCF', ['freeCashFlow'], 'กระแสเงินสดอิสระ (FCF)'],
        ['investingCF', ['investingCashFlow', 'cashFlowFromContinuingInvestingActivities'], 'เงินสดจากการลงทุน'],
        ['financingCF', ['financingCashFlow', 'cashFlowFromContinuingFinancingActivities'], 'เงินสดจากการจัดหาเงิน'],
        ['dividendsPaid', ['cashDividendsPaid', 'commonStockDividendPaid'], 'เงินปันผลจ่าย'],
        ['buybacks', ['repurchaseOfCapitalStock', 'commonStockPayments'], 'ซื้อหุ้นคืน'],
        ['netChange', ['changesInCash'], 'เงินสดเปลี่ยนแปลงสุทธิ']
    ]
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function build(rows, periodType) {
    // Keep up to ten years of quarterly history when the provider has it.
    const list = rows
        .filter((r) => r && r.date && (num(r.totalRevenue) != null || num(r.netIncome) != null || num(r.totalAssets) != null))
        .sort((a, b) => new Date(b.date) - new Date(a.date))
        .slice(0, MAX_PERIODS[periodType] || MAX_PERIODS.quarterly);
    const periods = list.map((r) => {
        const d = new Date(r.date);
        return {
            end: d.toISOString().slice(0, 10),
            // annual: fiscal year named after the year it ends in (NVDA Jan-2026 = FY 2026, as the company says).
            // quarterly: the month the quarter ends; a calendar "Q2" would contradict fiscal quarters (Apple's Jun quarter is its Q3).
            label: periodType === 'annual' ? `FY ${d.getUTCFullYear()}` : `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`
        };
    });
    const out = {};
    for (const [section, defs] of Object.entries(FIELDS)) {
        out[section] = defs.map(([key, srcs, label]) => ({
            key,
            label,
            values: list.map((r) => {
                for (const s of srcs) if (num(r[s]) != null) return r[s];
                return null;
            })
        })).filter((row) => row.values.some((v) => v != null));
    }
    return { source: 'Yahoo Finance', periods, ...out };
}

function mergeStatements(primary, supplemental, periodType) {
    if (!primary || !primary.periods || !primary.periods.length) return supplemental;
    if (!supplemental || !supplemental.periods || !supplemental.periods.length) return primary;
    const limit = MAX_PERIODS[periodType] || MAX_PERIODS.quarterly;
    // SEC and Yahoo can label the same fiscal period with nearby end dates.
    // Keep SEC's boundary and align Yahoo values instead of creating a fake
    // extra quarter that breaks TTM calculations.
    const distanceDays = (a, b) => {
        const left = Date.parse(a), right = Date.parse(b);
        return Number.isFinite(left) && Number.isFinite(right) ? Math.abs(left - right) / 864e5 : Infinity;
    };
    const periodMatchDays = 10;
    const usedSupplemental = new Set();
    const records = primary.periods.map((period, primaryIndex) => {
        let supplementalIndex = -1;
        let closest = periodMatchDays + 1;
        supplemental.periods.forEach((candidate, index) => {
            if (usedSupplemental.has(index)) return;
            const distance = distanceDays(period.end, candidate.end);
            if (distance <= periodMatchDays && distance < closest) {
                closest = distance;
                supplementalIndex = index;
            }
        });
        if (supplementalIndex >= 0) usedSupplemental.add(supplementalIndex);
        return { period, primaryIndex, supplementalIndex };
    });
    supplemental.periods.forEach((period, supplementalIndex) => {
        if (!usedSupplemental.has(supplementalIndex)) {
            records.push({ period, primaryIndex: -1, supplementalIndex });
        }
    });
    records.sort((a, b) => b.period.end.localeCompare(a.period.end));
    const selected = records.slice(0, limit);
    const periods = selected.map((record) => record.period);
    let supplemented = false;
    const merged = { ...primary, periods };
    for (const section of ['income', 'balance', 'cashflow']) {
        const primaryRows = new Map((primary[section] || []).map((row) => [row.key, row]));
        const supplementalRows = new Map((supplemental[section] || []).map((row) => [row.key, row]));
        const keys = [...new Set([...primaryRows.keys(), ...supplementalRows.keys()])];
        merged[section] = keys.map((key) => {
            const a = primaryRows.get(key);
            const b = supplementalRows.get(key);
            // ADR share counts/EPS may use a different depositary-receipt ratio
            // from the issuer's IFRS ordinary-share figures. Never bridge them.
            const hasOrdinaryShareBasis = /(\(IFRS\)|TSMC Investor Relations)/.test(String(primary.source || ''));
            const comparable = !(hasOrdinaryShareBasis && ['eps', 'shares'].includes(key));
            const values = selected.map(({ primaryIndex, supplementalIndex }) => {
                const value = a && primaryIndex >= 0 ? a.values[primaryIndex] : null;
                if (value != null) return value;
                const fallback = comparable && b && supplementalIndex >= 0 ? b.values[supplementalIndex] : null;
                if (fallback != null) supplemented = true;
                return fallback;
            });
            return { key, label: (a && a.label) || (b && b.label) || key, values };
        }).filter((row) => row.values.some((value) => value != null));
    }
    merged.source = supplemented ? `${primary.source} + ${supplemental.source || 'supplemental data'}` : primary.source;
    return merged;
}

async function fetchStatements(createYahooClient, symbol, period) {
    const type = period === 'annual' ? 'annual' : 'quarterly';
    const key = `${symbol.toUpperCase()}:${type}`;
    const hit = cache.get(key);
    if (hit && Date.now() - hit.t < TTL) return hit.v;
    if (inflight.has(key)) return inflight.get(key);
    const job = (async () => {
        const yf = createYahooClient();
        const isTsm = String(symbol).toUpperCase() === 'TSM';
        const years = type === 'annual' ? 12 : 10;
        const period1 = new Date(Date.now() - years * 365 * 864e5).toISOString().slice(0, 10);
        const quote = await yf.quote(symbol, {}, { validateResult: false }).catch(() => null);
        const financialCurrency = (quote && quote.financialCurrency) || (quote && quote.currency) || (/\.BK$/i.test(symbol) ? 'THB' : 'USD');
        const instrumentType = quote && quote.quoteType ? String(quote.quoteType).toUpperCase() : null;
        if (instrumentType === 'ETF') {
            return {
                symbol: symbol.toUpperCase(),
                name: (quote.longName || quote.shortName || symbol).trim(),
                instrumentType,
                currency: financialCurrency,
                priceCurrency: quote.currency || financialCurrency,
                price: num(quote.regularMarketPrice),
                period: type,
                source: 'Yahoo Finance quote',
                periods: [], income: [], balance: [], cashflow: []
            };
        }
        // TSMC's checked-in issuer statements use TWD, ordinary-share EPS,
        // and parent-attributable net income. SEC/Yahoo may report ADR or
        // consolidated variants, so do not fill gaps with non-comparable rows.
        const secData = isTsm ? null : await fetchSecStatements(symbol, type, financialCurrency).catch((error) => {
            console.warn(`[Statements] SEC source failed for ${symbol}: ${error.message}`);
            return null;
        });
        let data = secData && secData.periods && secData.periods.length ? secData : null;
        if (isTsm) {
            const issuerData = TSM_STATEMENTS[type];
            data = issuerData;
        }
        if (isTsm) {
            // Keep the official snapshot intact. Third-party TSM data can mix
            // ADS EPS/share basis or consolidated income into these rows.
        } else if (data) {
            const rows = await yf.fundamentalsTimeSeries(symbol, { period1, type, module: 'all' }, { validateResult: false }).catch(() => []);
            data = mergeStatements(data, build(Array.isArray(rows) ? rows : [], type), type);
        } else {
            const rows = await yf.fundamentalsTimeSeries(symbol, { period1, type, module: 'all' }, { validateResult: false });
            data = build(Array.isArray(rows) ? rows : [], type);
        }
        const priceCurrency = (quote && quote.currency) || (/\.BK$/i.test(symbol) ? 'THB' : 'USD');
        const currency = (quote && quote.financialCurrency) || priceCurrency;
        const statementCurrency = data.currency || currency;
        // ADRs (e.g. TSM): statements are in TWD while the market cap is quoted in USD. Convert the
        // market cap into the statement currency so P/E compares like with like.
        let marketCapFin = quote ? num(quote.marketCap) : null;
        if (marketCapFin != null && statementCurrency !== priceCurrency) {
            const fx = await yf.quote(`${priceCurrency}${statementCurrency}=X`, {}, { validateResult: false }).catch(() => null);
            const rate = fx ? num(fx.regularMarketPrice) : null;
            marketCapFin = rate ? marketCapFin * rate : null;
        }
        const v = {
            symbol: symbol.toUpperCase(),
            name: (quote && (quote.longName || quote.shortName)) || symbol.toUpperCase(),
            instrumentType,
            currency: statementCurrency,
            priceCurrency,
            price: quote ? num(quote.regularMarketPrice) : null,
            marketCap: quote ? num(quote.marketCap) : null,
            marketCapFin,
            sharesOutstanding: quote ? num(quote.sharesOutstanding) : null,
            period: type,
            source: data.source || 'Yahoo Finance',
            sourceUrl: data.sourceUrl || null,
            quoteSource: quote ? 'Yahoo Finance' : null,
            asOf: new Date().toISOString(),
            ...data
        };
        if (v.periods.length) {
            cache.set(key, { t: Date.now(), v });
            if (cache.size > 400) cache.delete(cache.keys().next().value);
        }
        return v;
    })().finally(() => inflight.delete(key));
    inflight.set(key, job);
    try {
        return await job;
    } catch (e) {
        if (hit) return hit.v; // stale is better than nothing
        throw e;
    }
}

module.exports = { fetchStatements, mergeStatements };
