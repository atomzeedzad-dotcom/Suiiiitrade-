// Normalised financial statements (income / balance / cash flow) from Yahoo Finance
// fundamentals time series. Works for US and Thai (.BK) symbols alike and returns plain numbers.
const TTL = 6 * 60 * 60 * 1000;
const cache = new Map();
const inflight = new Map();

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
        ['equity', ['stockholdersEquity', 'commonStockEquity'], 'ส่วนของผู้ถือหุ้น'],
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

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function build(rows, periodType) {
    // newest first, at most 8 periods, only periods that carry income data
    const list = rows
        .filter((r) => r && r.date && (num(r.totalRevenue) != null || num(r.netIncome) != null || num(r.totalAssets) != null))
        .sort((a, b) => new Date(b.date) - new Date(a.date))
        .slice(0, 8);
    const periods = list.map((r) => {
        const d = new Date(r.date);
        return {
            end: d.toISOString().slice(0, 10),
            label: periodType === 'annual' ? `FY ${d.getUTCFullYear()}` : `Q${Math.floor(d.getUTCMonth() / 3) + 1} ${d.getUTCFullYear()}`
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
    return { periods, ...out };
}

async function fetchStatements(createYahooClient, symbol, period) {
    const type = period === 'annual' ? 'annual' : 'quarterly';
    const key = `${symbol.toUpperCase()}:${type}`;
    const hit = cache.get(key);
    if (hit && Date.now() - hit.t < TTL) return hit.v;
    if (inflight.has(key)) return inflight.get(key);
    const job = (async () => {
        const yf = createYahooClient();
        const years = type === 'annual' ? 9 : 3;
        const period1 = new Date(Date.now() - years * 365 * 864e5).toISOString().slice(0, 10);
        const [rows, quote] = await Promise.all([
            yf.fundamentalsTimeSeries(symbol, { period1, type, module: 'all' }, { validateResult: false }),
            yf.quote(symbol, {}, { validateResult: false }).catch(() => null)
        ]);
        const data = build(Array.isArray(rows) ? rows : [], type);
        const v = {
            symbol: symbol.toUpperCase(),
            name: (quote && (quote.longName || quote.shortName)) || symbol.toUpperCase(),
            currency: (quote && (quote.financialCurrency || quote.currency)) || (/\.BK$/i.test(symbol) ? 'THB' : 'USD'),
            price: quote ? num(quote.regularMarketPrice) : null,
            marketCap: quote ? num(quote.marketCap) : null,
            sharesOutstanding: quote ? num(quote.sharesOutstanding) : null,
            period: type,
            source: 'Yahoo Finance',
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

module.exports = { fetchStatements };
