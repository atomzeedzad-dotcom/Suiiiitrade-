// Historical financial statements from SEC Company Facts (XBRL), normalized to
// the same schema as Yahoo Finance. Monetary figures are kept in filing units.
const axios = require('axios');

const TTL = 12 * 60 * 60 * 1000;
const companyFactsCache = new Map();
const inflight = new Map();
let tickerMapCache = { at: 0, value: null };
const SEC_HEADERS = {
    'User-Agent': process.env.SEC_USER_AGENT || 'portfolio-app-dev user@example.com',
    Accept: 'application/json'
};
const FORMS = new Set(['10-K', '10-Q', '10-K/A', '10-Q/A', '20-F', '20-F/A', '6-K', '6-K/A']);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const TAGS = {
    income: {
        revenue: ['RevenueFromContractWithCustomerExcludingAssessedTax', 'Revenues', 'SalesRevenueNet'],
        grossProfit: ['GrossProfit'],
        rnd: ['ResearchAndDevelopmentExpense'],
        operatingIncome: ['OperatingIncomeLoss'],
        interestExpense: ['InterestAndDebtExpense', 'InterestExpenseNonOperating', 'InterestExpenseNonOperatingNetOfCapitalizedInterest'],
        pretaxIncome: ['IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest', 'IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments', 'ProfitLoss'],
        tax: ['IncomeTaxExpenseBenefit'],
        netIncome: ['NetIncomeLossAvailableToCommonStockholdersBasic', 'NetIncomeLoss'],
        eps: ['EarningsPerShareDiluted', 'EarningsPerShareBasic'],
        shares: ['WeightedAverageNumberOfDilutedSharesOutstanding', 'WeightedAverageNumberOfSharesOutstandingBasic']
    },
    balance: {
        cash: ['CashAndCashEquivalentsAtCarryingValue', 'CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents'],
        receivables: ['AccountsReceivableNetCurrent', 'AccountsNotesAndLoansReceivableNetCurrent'],
        inventory: ['InventoryNet'],
        currentAssets: ['AssetsCurrent'],
        totalAssets: ['Assets'],
        currentLiabilities: ['LiabilitiesCurrent'],
        totalDebt: ['LongTermDebtAndFinanceLeaseObligationsCurrent', 'LongTermDebtCurrent', 'ShortTermBorrowings', 'LongTermDebtAndFinanceLeaseObligationsNoncurrent', 'LongTermDebtNoncurrent', 'LongTermDebt'],
        totalLiabilities: ['Liabilities'],
        equity: ['StockholdersEquity'],
        minorityInterest: ['MinorityInterest', 'NoncontrollingInterestInConsolidatedEntity'],
        retainedEarnings: ['RetainedEarningsAccumulatedDeficit']
    },
    cashflow: {
        operatingCF: ['NetCashProvidedByUsedInOperatingActivities'],
        capex: ['PaymentsToAcquirePropertyPlantAndEquipment', 'PaymentsToAcquireProductiveAssets'],
        investingCF: ['NetCashProvidedByUsedInInvestingActivities'],
        financingCF: ['NetCashProvidedByUsedInFinancingActivities'],
        dividendsPaid: ['PaymentsOfDividendsCommonStock', 'PaymentsOfDividends'],
        buybacks: ['PaymentsForRepurchaseOfCommonStock', 'PaymentsForRepurchaseOfEquity'],
        netChange: ['CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsPeriodIncreaseDecreaseIncludingExchangeRateEffect', 'CashAndCashEquivalentsPeriodIncreaseDecrease']
    }
};

// Foreign issuers often report IFRS facts instead of US-GAAP. Prefer their own
// reporting currency so the statement values are not silently mixed with USD.
const IFRS_TAGS = {
    income: {
        revenue: ['Revenue'],
        grossProfit: ['GrossProfit'],
        rnd: ['ResearchAndDevelopmentExpense'],
        operatingIncome: ['ProfitLossFromOperatingActivities'],
        interestExpense: ['FinanceCosts', 'InterestExpenseOnBorrowings'],
        pretaxIncome: ['ProfitLossBeforeTax'],
        tax: ['IncomeTaxExpenseContinuingOperations'],
        netIncome: ['ProfitLossAttributableToOwnersOfParent', 'ProfitLoss'],
        eps: ['DilutedEarningsLossPerShare', 'BasicEarningsLossPerShare'],
        shares: ['WeightedAverageShares']
    },
    balance: {
        cash: ['CashAndCashEquivalents'],
        receivables: ['CurrentTradeReceivables'],
        inventory: ['Inventories'],
        currentAssets: ['CurrentAssets'],
        totalAssets: ['Assets'],
        currentLiabilities: ['CurrentLiabilities'],
        totalDebt: ['CurrentPortionOfLongtermBorrowings', 'ShorttermBorrowings', 'LongtermBorrowings'],
        totalLiabilities: ['Liabilities'],
        equity: ['EquityAttributableToOwnersOfParent'],
        minorityInterest: ['NoncontrollingInterests'],
        retainedEarnings: ['RetainedEarnings']
    },
    cashflow: {
        operatingCF: ['CashFlowsFromUsedInOperatingActivities'],
        capex: ['PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities'],
        investingCF: ['CashFlowsFromUsedInInvestingActivities'],
        financingCF: ['CashFlowsFromUsedInFinancingActivities'],
        dividendsPaid: ['DividendsPaidClassifiedAsFinancingActivities', 'DividendsPaid'],
        buybacks: ['PaymentsForRepurchaseOfEquityInstruments'],
        netChange: ['CashAndCashEquivalentsPeriodIncreaseDecrease']
    }
};

const LABELS = {
    income: { revenue: 'รายได้รวม', grossProfit: 'กำไรขั้นต้น', rnd: 'ค่าวิจัยและพัฒนา', operatingIncome: 'กำไรจากการดำเนินงาน', interestExpense: 'ดอกเบี้ยจ่าย', pretaxIncome: 'กำไรก่อนภาษี', tax: 'ภาษีเงินได้', netIncome: 'กำไรสุทธิ', eps: 'กำไรต่อหุ้น (EPS)', shares: 'จำนวนหุ้นเฉลี่ย' },
    balance: { cash: 'เงินสดและเงินลงทุนระยะสั้น', receivables: 'ลูกหนี้การค้า', inventory: 'สินค้าคงเหลือ', currentAssets: 'สินทรัพย์หมุนเวียน', totalAssets: 'สินทรัพย์รวม', currentLiabilities: 'หนี้สินหมุนเวียน', totalDebt: 'หนี้ที่มีดอกเบี้ยรวม', totalLiabilities: 'หนี้สินรวม', equity: 'ส่วนของผู้ถือหุ้น (บริษัทใหญ่)', minorityInterest: 'ส่วนได้เสียที่ไม่มีอำนาจควบคุม', retainedEarnings: 'กำไรสะสม' },
    cashflow: { operatingCF: 'เงินสดจากการดำเนินงาน', capex: 'ลงทุนในสินทรัพย์ (CapEx)', freeCF: 'กระแสเงินสดอิสระ (FCF)', investingCF: 'เงินสดจากการลงทุน', financingCF: 'เงินสดจากการจัดหาเงิน', dividendsPaid: 'เงินปันผลจ่าย', buybacks: 'ซื้อหุ้นคืน', netChange: 'เงินสดเปลี่ยนแปลงสุทธิ' }
};

function tickerKey(symbol) { return String(symbol || '').toUpperCase().replace(/\.([ABC])$/, '-$1'); }
async function cikFor(symbol) {
    if (!tickerMapCache.value || Date.now() - tickerMapCache.at > 24 * 60 * 60 * 1000) {
        const response = await axios.get('https://www.sec.gov/files/company_tickers.json', { headers: SEC_HEADERS, timeout: 8000 });
        const map = new Map();
        for (const company of Object.values(response.data || {})) map.set(tickerKey(company.ticker), company.cik_str);
        tickerMapCache = { at: Date.now(), value: map };
    }
    return tickerMapCache.value.get(tickerKey(symbol)) || null;
}

function makeRecords(facts, names, preferredUnit) {
    const allRecords = [];
    let selectedUnit = null;
    names.forEach((name, priority) => {
        const concept = facts[name];
        if (!concept || !concept.units) return;
        let unit = preferredUnit && concept.units[preferredUnit] ? preferredUnit : null;
        if (!unit) unit = Object.keys(concept.units).find((candidate) => /^[A-Z]{3}$/.test(candidate) || candidate === 'shares' || candidate === 'USD/shares');
        if (!unit) return;
        const records = (concept.units[unit] || []).filter((r) => r && r.end && Number.isFinite(Number(r.val)) && FORMS.has(r.form));
        if (records.length) {
            if (!selectedUnit) selectedUnit = unit;
            allRecords.push(...records.map((r) => ({ ...r, val: Number(r.val), tag: name, priority })));
        }
    });
    return { unit: selectedUnit, records: allRecords };
}

function daysBetween(start, end) {
    if (!start || !end) return null;
    return (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86400000;
}
function latest(records) {
    return records.slice().sort((a, b) => String(b.filed || '').localeCompare(String(a.filed || '')))[0] || null;
}
function exactPeriod(records, end, mode) {
    const atEnd = records.filter((r) => r.end === end);
    const priorities = [...new Set(atEnd.map((r) => r.priority || 0))].sort((a, b) => a - b);
    for (const priority of priorities) {
        const group = atEnd.filter((r) => (r.priority || 0) === priority);
        if (mode === 'instant') {
            const instant = latest(group);
            if (instant) return instant;
            continue;
        }
        const measured = group.map((r) => ({ ...r, days: daysBetween(r.start, r.end) })).filter((r) => r.days != null);
        if (mode === 'annual') {
            const annual = latest(measured.filter((r) => ['10-K', '10-K/A', '20-F', '20-F/A'].includes(r.form) && r.days >= 250 && r.days <= 400));
            if (annual) return annual;
            continue;
        }
        const direct = latest(measured.filter((r) => r.days >= 40 && r.days <= 125));
        if (direct) return direct;
        const cumulative = latest(measured.filter((r) => r.days >= 120 && r.days <= 400));
        if (!cumulative) continue;
        const priorCandidates = records.filter((r) => r.tag === cumulative.tag && r.start === cumulative.start && r.end < end && r.end >= cumulative.start)
            .filter((r) => { const days = daysBetween(r.start, r.end); return days != null && days >= 40 && days < cumulative.days; });
        const priorEnd = priorCandidates.reduce((latestEnd, row) => row.end > latestEnd ? row.end : latestEnd, '');
        const prior = priorEnd ? latest(priorCandidates.filter((r) => r.end === priorEnd)) : null;
        const priorDays = prior ? daysBetween(prior.start, prior.end) : null;
        if (!prior || priorDays == null || cumulative.days - priorDays < 60 || cumulative.days - priorDays > 130) continue;
        return { ...cumulative, val: cumulative.val - (prior ? prior.val : 0), derivedQuarter: true };
    }
    return null;
}

function valueAt(records, end, kind, type) {
    if (kind === 'instant') return exactPeriod(records, end, 'instant')?.val ?? null;
    if (kind === 'per-share' || kind === 'shares') {
        const row = exactPeriod(records, end, type === 'annual' ? 'annual' : 'quarterly');
        if (row) return row.val;
        return null; // EPS and weighted average shares cannot be differenced from YTD values.
    }
    const row = exactPeriod(records, end, type === 'annual' ? 'annual' : 'quarterly');
    return row ? row.val : null;
}

async function fetchSecStatements(symbol, period = 'quarterly', preferredCurrency = 'USD') {
    const type = period === 'annual' ? 'annual' : 'quarterly';
    if (/\.BK$/i.test(symbol) || /[=]/.test(symbol)) return null;
    const key = `${tickerKey(symbol)}:${type}:${preferredCurrency || 'USD'}`;
    const hit = companyFactsCache.get(key);
    if (hit && Date.now() - hit.at < TTL) return hit.value;
    if (inflight.has(key)) return inflight.get(key);
    const job = (async () => {
        const cik = await cikFor(symbol);
        if (!cik) return null;
        const cikText = String(cik).padStart(10, '0');
        const response = await axios.get(`https://data.sec.gov/api/xbrl/companyfacts/CIK${cikText}.json`, { headers: SEC_HEADERS, timeout: 12000 });
        const entity = response.data || {};
        const taxonomies = entity.facts || {};
        const taxonomy = taxonomies['us-gaap'] ? 'us-gaap' : taxonomies['ifrs-full'] ? 'ifrs-full' : null;
        const facts = taxonomy === 'us-gaap' ? taxonomies['us-gaap'] : taxonomy === 'ifrs-full' ? taxonomies['ifrs-full'] : null;
        if (!facts) return null;
        const tagMap = taxonomy === 'ifrs-full' ? IFRS_TAGS : TAGS;
        const monetaryUnit = /^[A-Z]{3}$/.test(String(preferredCurrency || '')) ? preferredCurrency : 'USD';
        const rowDefs = {};
        const unitByKey = {};
        for (const [section, fields] of Object.entries(tagMap)) {
            rowDefs[section] = {};
            for (const [keyName, names] of Object.entries(fields)) {
                const isShares = keyName === 'shares';
                const isPerShare = keyName === 'eps';
                const preferred = isShares ? 'shares' : isPerShare ? `${monetaryUnit}/shares` : monetaryUnit;
                const result = makeRecords(facts, names, preferred);
                rowDefs[section][keyName] = result.records;
                unitByKey[keyName] = result.unit;
            }
        }
        const anchors = [...(rowDefs.income.revenue || []), ...(rowDefs.income.netIncome || [])];
        const endDates = [...new Set(anchors.map((r) => r.end))].sort((a, b) => b.localeCompare(a));
        // SEC Company Facts can cover more than the five years exposed by many
        // quote vendors. Keep ten years of quarterly values for trend analysis.
        const limit = type === 'annual' ? 12 : 40;
        const selectedDates = endDates.filter((end) => {
            if (type === 'annual') return Boolean(exactPeriod(anchors, end, 'annual'));
            return Boolean(exactPeriod(anchors, end, 'quarterly'));
        }).slice(0, limit);
        if (!selectedDates.length) return null;
        const periods = selectedDates.map((end) => {
            const d = new Date(`${end}T00:00:00Z`);
            return { end, label: type === 'annual' ? `FY ${d.getUTCFullYear()}` : `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}` };
        });
        const output = { periods };
        for (const [section, defs] of Object.entries(tagMap)) {
            output[section] = Object.entries(defs).map(([keyName]) => ({
                key: keyName,
                label: LABELS[section][keyName],
                values: selectedDates.map((end) => {
                    const kind = section === 'balance' ? 'instant' : keyName === 'eps' ? 'per-share' : keyName === 'shares' ? 'shares' : 'flow';
                    let value = valueAt(rowDefs[section][keyName] || [], end, kind, type);
                    if (keyName === 'capex' || keyName === 'dividendsPaid' || keyName === 'buybacks') value = value == null ? null : -Math.abs(value);
                    return value;
                })
            })).filter((row) => row.values.some((v) => v != null));
        }
        // Debt is a derived sum only when at least one component is reported.
        const debtTags = taxonomy === 'ifrs-full'
            ? { current: ['CurrentPortionOfLongtermBorrowings', 'ShorttermBorrowings'], noncurrent: ['LongtermBorrowings'], total: [] }
            : { current: ['LongTermDebtAndFinanceLeaseObligationsCurrent', 'LongTermDebtCurrent', 'ShortTermBorrowings'], noncurrent: ['LongTermDebtAndFinanceLeaseObligationsNoncurrent', 'LongTermDebtNoncurrent'], total: ['LongTermDebt'] };
        const findDebtRecords = (names) => names.map((name) => makeRecords(facts, [name], monetaryUnit).records).find((records) => records.length) || [];
        const currentDebt = findDebtRecords(debtTags.current);
        const noncurrentDebt = findDebtRecords(debtTags.noncurrent);
        const totalDebt = currentDebt.length || noncurrentDebt.length ? [currentDebt, noncurrentDebt].filter((records) => records.length) : [findDebtRecords(debtTags.total)].filter((records) => records.length);
        const debtValues = selectedDates.map((end) => {
            const values = totalDebt.map((records) => valueAt(records, end, 'instant', type)).filter((v) => v != null);
            return values.length ? values.reduce((sum, v) => sum + v, 0) : null;
        });
        const debtRow = output.balance.find((row) => row.key === 'totalDebt');
        if (debtRow) debtRow.values = debtValues;
        const cashRow = output.balance.find((row) => row.key === 'cash');
        const shortInvestments = taxonomy === 'us-gaap' ? makeRecords(facts, ['ShortTermInvestments', 'AvailableForSaleSecuritiesCurrent', 'MarketableSecuritiesCurrent'], monetaryUnit).records : [];
        if (cashRow && shortInvestments.length) {
            cashRow.values = selectedDates.map((end, i) => {
                const investments = valueAt(shortInvestments, end, 'instant', type);
                return cashRow.values[i] == null ? investments : investments == null ? cashRow.values[i] : cashRow.values[i] + investments;
            });
        }
        const operatingIncome = output.income.find((row) => row.key === 'operatingIncome');
        const depreciationTags = taxonomy === 'ifrs-full' ? ['DepreciationExpense', 'DepreciationRightofuseAssets'] : ['DepreciationDepletionAndAmortization', 'DepreciationDepletionAndAmortizationPropertyPlantAndEquipment'];
        const depreciation = makeRecords(facts, depreciationTags, monetaryUnit).records;
        if (operatingIncome && depreciation.length) {
            output.income.push({ key: 'ebitda', label: 'EBITDA (คำนวณ: กำไรดำเนินงาน + ค่าเสื่อมฯ)', values: selectedDates.map((end, i) => {
                const da = valueAt(depreciation, end, 'flow', type);
                return operatingIncome.values[i] == null || da == null ? null : operatingIncome.values[i] + da;
            }) });
        }
        const ocf = output.cashflow.find((row) => row.key === 'operatingCF');
        const capex = output.cashflow.find((row) => row.key === 'capex');
        if (ocf) output.cashflow.push({ key: 'freeCF', label: LABELS.cashflow.freeCF, values: selectedDates.map((_, i) => ocf.values[i] == null || !capex || capex.values[i] == null ? null : ocf.values[i] + capex.values[i]) });
        const currency = Object.values(unitByKey).find((unit) => unit && /^[A-Z]{3}$/.test(unit)) || monetaryUnit;
        const value = {
            symbol: String(symbol).toUpperCase(),
            name: entity.entityName || String(symbol).toUpperCase(),
            currency,
            period: type,
            source: taxonomy === 'ifrs-full' ? 'SEC EDGAR (IFRS)' : 'SEC EDGAR (Company Facts)',
            sourceUrl: `https://www.sec.gov/edgar/browse/?CIK=${Number(cik)}`,
            asOf: new Date().toISOString(),
            ...output
        };
        companyFactsCache.set(key, { at: Date.now(), value });
        if (companyFactsCache.size > 300) companyFactsCache.delete(companyFactsCache.keys().next().value);
        return value;
    })().finally(() => inflight.delete(key));
    inflight.set(key, job);
    return job;
}

module.exports = { fetchSecStatements };
