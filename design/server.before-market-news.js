require('dotenv').config();
const express = require('express');
const axios = require('axios');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const authRoutes = require('./routes/authRoutes');
const profileRoutes = require('./routes/profileRoutes');
const portfolioRoutes = require('./routes/portfolioRoutes');
const taxRoutes = require('./routes/taxRoutes');
const { ensureDatabaseSchema } = require('./config/schema');
const { createClient } = require('@supabase/supabase-js');
const { rateLimit } = require('./middleware/rateLimit');
const { requireSymbol, isValidSymbol, isValidCurrency } = require('./middleware/validate');

const app = express();
const PORT = process.env.PORT || 3002;

// Initialize Supabase Client for caching and portfolios
const SUPABASE_URL = process.env.SUPABASE_URL || 'https://wnexqzztsrjyozvnxypz.supabase.co';
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || 'sb_publishable__GvihEkzrgi-t_ncfaqt9A_m-jKfk8r';
// Server-side cache writes should use the service-role key (never sent to the browser).
// Falls back to the publishable key, which only works if RLS allows anon writes.
const supabase = createClient(
    SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY || SUPABASE_ANON_KEY,
    { auth: { persistSession: false } }
);

app.disable('x-powered-by');
app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    next();
});

// CORS: same-origin, localhost, and anything listed in ALLOWED_ORIGINS (comma-separated).
function isAllowedOrigin(origin, req) {
    if (!origin) return true; // same-origin navigation, curl, server-to-server
    try {
        const url = new URL(origin);
        const host = req.headers['x-forwarded-host'] || req.headers.host;
        if (url.host === host) return true;
        if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') return true;
        const extra = (process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
        return extra.includes(origin);
    } catch (_) {
        return false;
    }
}
app.use(cors((req, callback) => callback(null, { origin: isAllowedOrigin(req.headers.origin, req) })));
app.use(express.json());

// Only the public pages are served statically. Previously express.static(__dirname)
// exposed server.js (with API keys), config/, database.sql, logs and user data files.
const PUBLIC_PAGES = new Set(['index.html', 'dashboard.html', 'reset-password.html', 'valuation-dashboard.html']);
app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const name = req.path === '/' ? 'index.html' : req.path.replace(/^\//, '');
    if (!PUBLIC_PAGES.has(name)) return next();
    return res.sendFile(path.join(__dirname, name));
});

// Rate limits (per IP, per warm instance).
const apiLimiter = rateLimit({ name: 'api', windowMs: 60 * 1000, max: 600 });
const authLimiter = rateLimit({ name: 'auth', windowMs: 15 * 60 * 1000, max: 30 });
const aiLimiter = rateLimit({ name: 'ai', windowMs: 60 * 1000, max: 20 });
const fmpLimiter = rateLimit({ name: 'fmp', windowMs: 60 * 1000, max: 30 });
app.use('/api', apiLimiter);

app.get('/reset-password', (req, res) => {
    const resetHtml = fs.readFileSync(path.join(__dirname, 'reset-password.html'), 'utf8');
    res.type('html').send(resetHtml);
});

app.get('/dashboard', (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    const dashboardHtml = fs.readFileSync(path.join(__dirname, 'dashboard.html'), 'utf8');
    res.type('html').send(dashboardHtml);
});

app.get('/valuation', (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    const valuationHtml = fs.readFileSync(path.join(__dirname, 'valuation-dashboard.html'), 'utf8');
    res.type('html').send(valuationHtml);
});

app.get('/login', (req, res) => {
    const loginHtml = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
    res.type('html').send(loginHtml);
});

app.get('/api/auth/google-client-id', (req, res) => {
    res.json({ clientId: process.env.GOOGLE_CLIENT_ID || null });
});

app.use('/api/auth', authLimiter, authRoutes);
app.use('/api/profile', profileRoutes);
app.use('/profile', profileRoutes);
app.use('/api/portfolio', portfolioRoutes);
app.use('/api/tax', taxRoutes);

ensureDatabaseSchema().catch((error) => {
    console.error('Database schema setup failed:', error.message);
});

const cheerio = require('cheerio');
const Parser = require('rss-parser');
const rssParser = new Parser();

// Simple In-Memory Cache (12 Hours TTL)
const cache = new Map();
const CACHE_TTL_MS = 12 * 60 * 60 * 1000;

// Curated Sector Metrics for WACC, Multiple Reversion, and TAM Sanity Checks
const SECTOR_METRICS = {
    'Technology': { erp: 0.058, medianPE: 26.5, tam: 7.0e12 },
    'Healthcare': { erp: 0.050, medianPE: 19.8, tam: 8.5e11 },
    'Financials': { erp: 0.055, medianPE: 11.2, tam: 1.5e12 },
    'Financial Services': { erp: 0.055, medianPE: 11.2, tam: 1.5e12 },
    'Consumer Cyclical': { erp: 0.060, medianPE: 20.4, tam: 9.8e11 },
    'Consumer Defensive': { erp: 0.045, medianPE: 18.2, tam: 6.5e11 },
    'Industrials': { erp: 0.052, medianPE: 17.5, tam: 8.0e11 },
    'Energy': { erp: 0.065, medianPE: 10.5, tam: 7.5e11 },
    'Utilities': { erp: 0.042, medianPE: 15.0, tam: 4.5e11 },
    'Real Estate': { erp: 0.050, medianPE: 16.5, tam: 3.5e11 },
    'Basic Materials': { erp: 0.058, medianPE: 13.8, tam: 5.0e11 },
    'Communication Services': { erp: 0.056, medianPE: 18.0, tam: 9.0e11 },
    'Default': { erp: 0.055, medianPE: 16.0, tam: 5.0e11 }
};


function getCachedData(symbol) {
    const cached = cache.get(symbol);
    if (cached && (Date.now() - cached.timestamp < CACHE_TTL_MS)) {
        return cached.data;
    }
    return null;
}

function setCachedData(symbol, fundamentals, news, jitta) {
    cache.set(symbol, {
        timestamp: Date.now(),
        data: { fundamentals, news, jitta }
    });
}

async function fetchJittaData(symbol) {
    let jittaId = symbol;
    if (symbol.endsWith('.BK')) {
        jittaId = `BKK:${symbol.replace('.BK', '')}`;
    } else {
        // Try NASDAQ first for US stocks, if failed we can try NYSE later in a real implementation
        // For now, let's try a simple mapping or just use a few common ones
        jittaId = `NASDAQ:${symbol}`; 
    }

    const query = `
    query StockSummary($id: String!) {
      stock(id: $id) {
        name
        symbol
        exchange
        market
        jitta {
          score { last { ... on ScopeItem { value } } }
          line { last { ... on ScopeItem { value } } }
          factor {
            last {
              value {
                growth { value }
                recent { value }
                financial { value }
                return { value }
                management { value }
              }
            }
          }
        }
        price { latest { close } }
      }
    }
    `;

    try {
        const response = await axios.post('https://graphql.jitta.com/', {
            query,
            variables: { id: jittaId }
        }, {
            headers: {
                'Content-Type': 'application/json',
                'User-Agent': 'Mozilla/5.0'
            },
            timeout: 2000
        });

        const data = response.data?.data?.stock;
        if (!data && !symbol.endsWith('.BK')) {
            // If NASDAQ failed and it's not a Thai stock, try NYSE
            const nyseRes = await axios.post('https://graphql.jitta.com/', {
                query,
                variables: { id: `NYSE:${symbol}` }
            }, {
                headers: { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0' },
                timeout: 2000
            });
            return nyseRes.data?.data?.stock || null;
        }
        return data || null;
    } catch (error) {
        console.error(`Jitta Fetch Error (${symbol}):`, error.message);
        return null;
    }
}

async function fetchCNBCData(symbol) {
    try {
        const url = `https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol?symbols=${symbol}&requestMethod=itv&noform=1&fund=1&exthrs=1&output=json`;
        const res = await axios.get(url, { timeout: 2500 });
        return res.data?.FormattedQuoteResult?.FormattedQuote?.[0] || null;
    } catch (e) {
        console.error(`CNBC Fetch Error (${symbol}):`, e.message);
        return null;
    }
}

async function fetchInvestingData(symbol) {
    try {
        const url = `https://www.investing.com/search/?q=${symbol}`;
        const headers = {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
            'Accept': 'text/html,application/xhtml+xml',
            'Referer': 'https://www.google.com/'
        };
        const res = await axios.get(url, { headers, timeout: 2500 });
        return { status: 'Success', length: res.data.length }; // Placeholder for actual scraping if it doesn't block
    } catch (e) {
        console.error(`Investing Fetch Error (${symbol}):`, e.message);
        return null; // Usually blocked (403)
    }
}

async function fetchSecEdgarFallback(symbol, period = 'quarterly') {
    console.log('Falling back to SEC EDGAR for:', symbol);
    try {
        const headers = { 'User-Agent': 'portfolio-app-dev user@example.com' };
        const requestedPeriod = period === 'annual' ? 'annual' : 'quarterly';
        
        // 1. Get CIK from ticker
        const tickersRes = await axios.get('https://www.sec.gov/files/company_tickers.json', { headers, timeout: 3500 });
        const tickersObj = tickersRes.data;
        
        let cikStr = null;
        for (const key in tickersObj) {
            if (tickersObj[key].ticker.toUpperCase() === symbol.toUpperCase()) {
                cikStr = tickersObj[key].cik_str.toString().padStart(10, '0');
                break;
            }
        }
        
        if (!cikStr) throw new Error(`Could not find CIK for ${symbol}`);
        
        // 2. Fetch Company Facts
        const factsRes = await axios.get(`https://data.sec.gov/api/xbrl/companyfacts/CIK${cikStr}.json`, { headers, timeout: 5000 });
        const facts = factsRes.data.facts['us-gaap'];
        if (!facts) throw new Error('No us-gaap facts found');
        
        const getFactUnits = (factName) => {
            const units = facts[factName]?.units;
            if (!units) return [];
            return units.USD || units.shares || Object.values(units)[0] || [];
        };

        const durationDays = (fact) => {
            if (!fact.start || !fact.end) return null;
            return (new Date(fact.end) - new Date(fact.start)) / (1000 * 60 * 60 * 24);
        };

        const factMatchesPeriod = (fact, isInstant = false) => {
            if (requestedPeriod === 'annual') {
                if (fact.form !== '10-K') return false;
                if (isInstant) return true;
                const days = durationDays(fact);
                return days === null || (days >= 250 && days <= 390);
            }

            if (fact.form !== '10-Q') return false;
            if (isInstant) return true;
            const days = durationDays(fact);
            return days === null || (days >= 40 && days <= 125);
        };

        const extractFact = (factNames, isInstant = false) => {
            const names = Array.isArray(factNames) ? factNames : [factNames];
            const records = [];

            names.forEach((factName) => {
                getFactUnits(factName)
                    .filter(fact => fact.end && Number.isFinite(Number(fact.val)))
                    .filter(fact => factMatchesPeriod(fact, isInstant))
                    .forEach(fact => records.push({ ...fact, factName }));
            });

            const byDate = {};
            records.forEach(fact => {
                if (!byDate[fact.end] || new Date(fact.filed || 0) > new Date(byDate[fact.end].filed || 0)) {
                    byDate[fact.end] = fact;
                }
            });
            
            return Object.values(byDate).sort((a, b) => new Date(b.end) - new Date(a.end));
        };
        
        const revenues = extractFact([
            'RevenueFromContractWithCustomerExcludingAssessedTax',
            'Revenues',
            'SalesRevenueNet'
        ]);
        const grossProfit = extractFact('GrossProfit');
        const operatingIncome = extractFact('OperatingIncomeLoss');
        const netIncome = extractFact('NetIncomeLoss');
        const assets = extractFact('Assets', true);
        const currentLiabilities = extractFact('LiabilitiesCurrent', true);
        const liabilities = extractFact('Liabilities', true);
        const equity = extractFact([
            'StockholdersEquity',
            'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest'
        ], true);
        const cashAndEquivalents = extractFact([
            'CashAndCashEquivalentsAtCarryingValue',
            'CashAndCashEquivalentsIncludingDiscontinuedOperations',
            'CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents'
        ], true);
        const shortTermInvestments = extractFact([
            'AvailableForSaleSecuritiesCurrent',
            'ShortTermInvestments',
            'MarketableSecuritiesCurrent'
        ], true);
        const shortTermDebt = extractFact([
            'LongTermDebtCurrent',
            'LongTermDebtAndCapitalLeaseObligationsCurrent',
            'DebtCurrent',
            'CommercialPaper',
            'FinanceLeaseLiabilityCurrent'
        ], true);
        const longTermDebt = extractFact([
            'LongTermDebtNoncurrent',
            'LongTermDebtAndCapitalLeaseObligationsNoncurrent',
            'LongTermDebt',
            'FinanceLeaseLiabilityNoncurrent'
        ], true);
        const operatingCashFlow = extractFact('NetCashProvidedByUsedInOperatingActivities');
        const investingCashFlow = extractFact('NetCashProvidedByUsedInInvestingActivities');
        const financingCashFlow = extractFact('NetCashProvidedByUsedInFinancingActivities');
        const netCashFlow = extractFact([
            'CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsPeriodIncreaseDecreaseIncludingExchangeRateEffect',
            'CashAndCashEquivalentsPeriodIncreaseDecrease'
        ]);
        const capex = extractFact('PaymentsToAcquirePropertyPlantAndEquipment');
        
        const dateSet = new Set([
            ...revenues,
            ...netIncome,
            ...assets,
            ...operatingCashFlow
        ].map(row => row.end));
        const sortedDates = Array.from(dateSet).sort((a, b) => new Date(b) - new Date(a)).slice(0, 5);
        
        if (sortedDates.length === 0) throw new Error('No valid dates extracted from XBRL');

        const getRawValueForDate = (factArr, dateStr) => {
            const found = factArr.find(f => f.end === dateStr);
            return found ? Number(found.val) : null;
        };

        const getValueForDate = (factArr, dateStr) => {
            return formatFinancialNumber(getRawValueForDate(factArr, dateStr));
        };

        const getFreeCashFlowForDate = (dateStr) => {
            const ocf = getRawValueForDate(operatingCashFlow, dateStr);
            const capitalExpenditure = getRawValueForDate(capex, dateStr);
            if (ocf === null || capitalExpenditure === null) return 'N/A';
            return formatFinancialNumber(ocf - Math.abs(capitalExpenditure));
        };
        
        const result = {
            source: 'SEC EDGAR',
            sourceUrl: `https://www.sec.gov/edgar/browse/?CIK=${cikStr}`,
            symbol,
            period: requestedPeriod,
            unit: 'millions',
            currency: 'USD',
            asOf: new Date().toISOString(),
            headers: sortedDates.map(d => formatFinancialDate(d, requestedPeriod)),
            income: {
                'Revenue': sortedDates.map(d => getValueForDate(revenues, d)),
                'Gross Profit': sortedDates.map(d => getValueForDate(grossProfit, d)),
                'Operating Income': sortedDates.map(d => getValueForDate(operatingIncome, d)),
                'Net Income': sortedDates.map(d => getValueForDate(netIncome, d))
            },
            balance: {
                'Total Assets': sortedDates.map(d => getValueForDate(assets, d)),
                'Total Liabilities': sortedDates.map(d => getValueForDate(liabilities, d)),
                'Total Current Liabilities': sortedDates.map(d => getValueForDate(currentLiabilities, d)),
                "Total Shareholders' Equity": sortedDates.map(d => getValueForDate(equity, d)),
                'Total Equity': sortedDates.map(d => getValueForDate(equity, d)),
                'Cash And Cash Equivalents': sortedDates.map(d => getValueForDate(cashAndEquivalents, d)),
                'Cash And Short-Term Investments': sortedDates.map(d => {
                    const cash = getRawValueForDate(cashAndEquivalents, d) || 0;
                    const sti = getRawValueForDate(shortTermInvestments, d) || 0;
                    return formatFinancialNumber(cash + sti);
                }),
                'Long-Term Debt': sortedDates.map(d => getValueForDate(longTermDebt, d)),
                'Short-Term Debt': sortedDates.map(d => getValueForDate(shortTermDebt, d)),
                'Total Debt': sortedDates.map(d => {
                    const ltd = getRawValueForDate(longTermDebt, d) || 0;
                    const std = getRawValueForDate(shortTermDebt, d) || 0;
                    return formatFinancialNumber(ltd + std);
                })
            },
            cashflow: {
                'Operating Cash Flow': sortedDates.map(d => getValueForDate(operatingCashFlow, d)),
                'Investing Cash Flow': sortedDates.map(d => getValueForDate(investingCashFlow, d)),
                'Financing Cash Flow': sortedDates.map(d => getValueForDate(financingCashFlow, d)),
                'Net Cash Flow': sortedDates.map(d => getValueForDate(netCashFlow, d)),
                'Free Cash Flow': sortedDates.map(d => getFreeCashFlowForDate(d))
            }
        };
        
        return result;
    } catch (e) {
        console.error('SEC EDGAR Fallback Error:', e.message);
        throw new Error('SEC EDGAR Fallback Failed'); // Throw so next fallback can catch
    }
}

// Investing Fallback removed for Vercel deployment

function toFinancialDate(value) {
    if (!value) return null;
    if (value instanceof Date) return value;
    if (typeof value === 'number') {
        return new Date(value < 100000000000 ? value * 1000 : value);
    }
    return new Date(value);
}

function formatFinancialDate(value, periodType) {
    const date = toFinancialDate(value);
    if (!date || Number.isNaN(date.getTime())) return 'N/A';
    if (periodType === 'annual') {
        return `FY ${date.getFullYear()}`;
    }
    if (periodType === 'trailing') {
        return `TTM ${date.toLocaleDateString('en-US', { year: 'numeric', month: 'short' })}`;
    }
    return date.toLocaleDateString('en-US', { year: 'numeric', month: 'short' });
}

function formatFinancialNumber(value) {
    if (value === null || value === undefined || value === '') return 'N/A';
    const num = Number(value);
    if (!Number.isFinite(num)) return 'N/A';
    return (num / 1000000).toLocaleString('en-US', {
        maximumFractionDigits: 0
    });
}

function firstFinite(row, keys) {
    for (const key of keys) {
        const value = row?.[key];
        if (Number.isFinite(Number(value))) {
            return Number(value);
        }
    }
    return null;
}

function hasMeaningfulFinancialData(row) {
    const keys = [
        'totalRevenue',
        'operatingRevenue',
        'grossProfit',
        'operatingIncome',
        'netIncome',
        'totalAssets',
        'stockholdersEquity',
        'commonStockEquity',
        'operatingCashFlow',
        'cashFlowFromContinuingOperatingActivities',
        'freeCashFlow'
    ];

    return keys.some(key => {
        const value = row?.[key];
        return Number.isFinite(Number(value)) && Number(value) !== 0;
    });
}

function deriveFreeCashFlow(row) {
    const direct = firstFinite(row, ['freeCashFlow']);
    if (direct !== null) return direct;

    const operatingCashFlow = firstFinite(row, [
        'operatingCashFlow',
        'cashFlowFromContinuingOperatingActivities'
    ]);
    const capex = firstFinite(row, [
        'capitalExpenditure',
        'purchaseOfPPE',
        'netPPEPurchaseAndSale'
    ]);

    if (operatingCashFlow === null || capex === null) return null;
    return capex < 0 ? operatingCashFlow + capex : operatingCashFlow - capex;
}

function normalizeYahooFinancialRows(rows, symbol, periodType) {
    const datedRows = (Array.isArray(rows) ? rows : [])
        .filter(row => toFinancialDate(row.date))
        .filter(hasMeaningfulFinancialData)
        .sort((a, b) => toFinancialDate(b.date) - toFinancialDate(a.date))
        .slice(0, 5);

    if (datedRows.length === 0) {
        throw new Error(`No financial statement rows returned for ${symbol}`);
    }

    const values = (keys, mapper = null) => datedRows.map(row => {
        const value = mapper ? mapper(row) : firstFinite(row, keys);
        return formatFinancialNumber(value);
    });

    return {
        source: 'Yahoo Finance fundamentalsTimeSeries',
        sourceUrl: `https://finance.yahoo.com/quote/${encodeURIComponent(symbol)}/financials`,
        symbol,
        period: periodType,
        unit: 'millions',
        currency: datedRows[0].currencyCode || datedRows[0].currency || null,
        asOf: new Date().toISOString(),
        headers: datedRows.map(row => formatFinancialDate(row.date, periodType)),
        income: {
            'Revenue': values(['totalRevenue', 'operatingRevenue']),
            'Gross Profit': values(['grossProfit']),
            'Operating Income': values(['operatingIncome']),
            'Net Income': values([
                'netIncome',
                'netIncomeCommonStockholders',
                'netIncomeFromContinuingOperations',
                'netIncomeFromContinuingAndDiscontinuedOperation'
            ])
        },
        balance: {
            'Total Assets': values(['totalAssets']),
            'Total Liabilities': values(['totalLiabilitiesNetMinorityInterest', 'totalLiabilities']),
            'Total Current Liabilities': values(['currentLiabilities']),
            "Total Shareholders' Equity": values([
                'stockholdersEquity',
                'commonStockEquity',
                'totalEquityGrossMinorityInterest'
            ]),
            'Total Equity': values([
                'stockholdersEquity',
                'commonStockEquity',
                'totalEquityGrossMinorityInterest'
            ])
        },
        cashflow: {
            'Operating Cash Flow': values([
                'operatingCashFlow',
                'cashFlowFromContinuingOperatingActivities'
            ]),
            'Investing Cash Flow': values([
                'investingCashFlow',
                'cashFlowFromContinuingInvestingActivities'
            ]),
            'Financing Cash Flow': values([
                'financingCashFlow',
                'cashFlowFromContinuingFinancingActivities'
            ]),
            'Net Cash Flow': values([
                'changesInCash',
                'changeInCashSupplementalAsReported',
                'changeInCashAndCashEquivalents'
            ]),
            'Free Cash Flow': values([], deriveFreeCashFlow)
        }
    };
}

async function fetchYahooFinanceFallback(symbol, period = 'quarterly') {
    try {
        const YF = require('yahoo-finance2').default;
        const yf = new YF({ suppressNotices: ['yahooSurvey'] });
        const requestedPeriod = ['annual', 'quarterly', 'trailing'].includes(period) ? period : 'quarterly';
        const period1Years = requestedPeriod === 'annual' ? 10 : 3;
        const period1 = new Date();
        period1.setFullYear(period1.getFullYear() - period1Years);

        const rows = await yf.fundamentalsTimeSeries(symbol, {
            period1: period1.toISOString().slice(0, 10),
            period2: new Date().toISOString().slice(0, 10),
            type: requestedPeriod,
            module: 'all'
        }, { validateResult: false });

        return normalizeYahooFinancialRows(rows, symbol, requestedPeriod);
    } catch (yfError) {
        console.error('Yahoo Finance Fallback Error:', yfError.message);
        throw yfError;
    }
}


async function fetchStockAnalysis(symbol, period = 'quarterly') {
    const cleanSymbolUs = symbol.replace('.BK', '').toLowerCase();
    const cheerio = require('cheerio');
    const axios = require('axios');
    
    let pQuery = '';
    if (period === 'quarterly') pQuery = '?p=quarterly';
    else if (period === 'trailing') pQuery = '?p=trailing';

    const extractFromHTML = (html, rowLabels) => {
        const $ = cheerio.load(html);
        const qHeaders = [];
        $('thead th').slice(1, 6).each((i, el) => qHeaders.push($(el).text().trim()));
        
        const extracted = { headers: qHeaders };
        $('tbody tr').each((i, el) => {
            // StockAnalysis now appends a hidden "<label> Growth" caption to the first cell
            // ("Revenue    Revenue Growth"); keep only the visible label.
            const firstCol = $(el).find('td').first().text().trim().split(/\s{2,}/)[0].trim().toLowerCase();
            for (const label of rowLabels) {
                if (firstCol === label.toLowerCase()) {
                    const cols = $(el).find('td');
                    if (cols && cols.length > 0) {
                        const vals = [];
                        for (let j = 1; j <= qHeaders.length; j++) {
                            vals.push((cols.length > j && cols[j]) ? ($(cols[j]).text().trim() || null) : null);
                        }
                        extracted[label] = vals;
                    }
                }
            }
        });
        return extracted;
    };

    const headers = { 
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9'
    };
    
    // Fetch sequentially with axios to avoid Cloudflare 429 Too Many Requests
    let incRes, balRes, cfRes;
    try {
        incRes = await axios.get(`https://stockanalysis.com/stocks/${cleanSymbolUs}/financials/${pQuery}`, { headers, timeout: 5000 });
        balRes = await axios.get(`https://stockanalysis.com/stocks/${cleanSymbolUs}/financials/balance-sheet/${pQuery}`, { headers, timeout: 5000 });
        cfRes = await axios.get(`https://stockanalysis.com/stocks/${cleanSymbolUs}/financials/cash-flow-statement/${pQuery}`, { headers, timeout: 5000 });
    } catch (e) {
        throw new Error('StockAnalysis fetch failed: ' + (e.response ? e.response.status : e.message));
    }

    const result = { headers: [], income: {}, balance: {}, cashflow: {} };
    
    if (incRes.status === 200) {
        const incData = extractFromHTML(incRes.data, ['Revenue', 'Gross Profit', 'Operating Income', 'Net Income', 'EBITDA']);
        result.headers = incData.headers;
        result.income = incData;
    }
    if (balRes.status === 200) {
        const balData = extractFromHTML(balRes.data, [
            'Total Assets',
            'Total Liabilities',
            'Total Equity',
            "Total Shareholders' Equity",
            'Cash & Cash Equivalents',
            'Cash And Cash Equivalents',
            'Cash & Short-Term Investments',
            'Cash And Short-Term Investments',
            'Total Debt',
            'Long-Term Debt',
            'Short-Term Debt',
            'Current Portion Of Long-Term Debt'
        ]);
        if (result.headers.length === 0) result.headers = balData.headers;
        result.balance = balData;
        result.balance['Total Current Liabilities'] = balData['Total Liabilities'];
    }
    if (cfRes.status === 200) {
        const cfData = extractFromHTML(cfRes.data, ['Operating Cash Flow', 'Investing Cash Flow', 'Financing Cash Flow', 'Net Cash Flow', 'Free Cash Flow']);
        if (result.headers.length === 0) result.headers = cfData.headers;
        result.cashflow = cfData;
    }
    
    result.source = 'Stock Analysis';
    result.sourceUrl = `https://stockanalysis.com/stocks/${cleanSymbolUs}/financials/${pQuery}`;
    result.symbol = symbol;
    result.period = period;
    result.unit = 'millions';
    result.currency = 'USD';
    result.asOf = new Date().toISOString();

    if (result.headers.length === 0) {
        throw new Error('No data found on StockAnalysis');
    }
    return result;
}

// SET Fallback removed for Vercel deployment

async function fetchQuarterlyStatements(symbol, period = "quarterly") {
    console.log('Fetching financial statements for:', symbol);
    
    const isValid = (data) => data && data.headers && data.headers.length > 0;
    const emptyFinancials = { headers: [], income: {}, balance: {}, cashflow: {} };

    // If it's a Thai stock, StockAnalysis and SEC EDGAR won't work.
    // The user requested NOT to use Yahoo.
    if (symbol.endsWith('.BK')) {
        console.log('Thai stock detected, StockAnalysis not supported, Yahoo disabled by user request.');
        return emptyFinancials;
    }

    // Skip FX pairs, crypto pairs, and other non-corporate symbols that do not
    // have company financial statements. This also avoids noisy fallback logs.
    if (symbol.includes('=') || symbol.includes('-USD')) {
        console.log('Non-corporate symbol detected, skipping financial statements:', symbol);
        return emptyFinancials;
    }

    // 1. StockAnalysis (Primary as requested)
    try {
        console.log('Attempting StockAnalysis...');
        const data = await fetchStockAnalysis(symbol, period);
        if (isValid(data)) return data;
    } catch (e) {
        console.log('StockAnalysis failed:', e.message);
    }

    // 2. SEC EDGAR fallback for US companies.
    try {
        console.log('Attempting SEC EDGAR...');
        const data = await fetchSecEdgarFallback(symbol, period);
        if (isValid(data)) return data;
    } catch (e) {
        console.log('SEC EDGAR failed:', e.message);
    }

    console.error('All fallbacks failed for:', symbol);
    return emptyFinancials;
}

// --- Fast Quote Engine (Multi-Source Race) ---
async function fetchPriceCnbc(symbol) {
    try {
        let cnbcSymbol = symbol;
        if (cnbcSymbol === 'THB=X') cnbcSymbol = 'THB=';
        const url = `https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol?symbols=${encodeURIComponent(cnbcSymbol)}&requestMethod=itv`;
        const res = await axios.get(url, { timeout: 4000 });
        const quote = res.data?.FormattedQuoteResult?.FormattedQuote?.[0];
        if (!quote || quote.code === 2 || !quote.last) throw new Error('Not found on CNBC');
        
        return {
            symbol: symbol,
            name: quote.name || quote.shortName,
            exchange: quote.exchange,
            last: parseFloat(quote.last.replace(/,/g, '')),
            change: parseFloat(quote.change.replace(/,/g, '')),
            change_pct: parseFloat(quote.change_pct.replace('%', '')),
            volume: parseFloat(quote.volume?.replace(/,/g, '') || 0),
            currency: quote.currencyCode || null,
            source: 'CNBC Real-Time'
        };
    } catch (e) {
        throw new Error('CNBC Fetch Failed');
    }
}

function createYahooClient() {
    const YF = require('yahoo-finance2').default;
    return new YF({ suppressNotices: ['yahooSurvey'] });
}

// De-duplicates concurrent identical upstream requests (cache-stampede protection).
const inflightRequests = new Map();
function singleFlight(key, fn) {
    if (inflightRequests.has(key)) return inflightRequests.get(key);
    const promise = Promise.resolve()
        .then(fn)
        .finally(() => inflightRequests.delete(key));
    inflightRequests.set(key, promise);
    return promise;
}

// Previous session's close from daily bars. Yahoo's meta.chartPreviousClose is the close
// *before the chart window starts* (e.g. 90 days ago), not yesterday's close.
function previousDailyClose(chart) {
    const bars = (chart && chart.quotes ? chart.quotes : []).filter((q) => q.close != null && q.date != null);
    if (bars.length === 0) return null;
    const marketTime = chart.meta && chart.meta.regularMarketTime ? new Date(chart.meta.regularMarketTime) : null;
    const last = bars[bars.length - 1];
    const lastIsToday = marketTime && !Number.isNaN(marketTime.getTime()) &&
        new Date(last.date).toISOString().slice(0, 10) === marketTime.toISOString().slice(0, 10);
    const prev = lastIsToday ? bars[bars.length - 2] : last;
    return prev ? prev.close : null;
}

function priceChange(price, previousClose) {
    if (!(price > 0) || !(previousClose > 0)) return { change: null, change_pct: null };
    const change = price - previousClose;
    return { change, change_pct: (change / previousClose) * 100 };
}

function toYahooSymbol(symbol) {
    // Normalize US class shares for Yahoo Finance (e.g. BRK.B -> BRK-B). Only .A/.B/.C
    // at the end, so foreign suffixes (.BK, .L, .F) are untouched.
    let yahooSymbol = symbol.toUpperCase().replace(/\.([ABC])$/, '-$1');
    if (yahooSymbol === 'MTS' || yahooSymbol === 'XAUUSD') yahooSymbol = 'GC=F';
    return yahooSymbol;
}

async function fetchPriceYahooLite(symbol) {
    try {
        const yahooSymbol = toYahooSymbol(symbol);
        const yf = createYahooClient();
        const chart = await yf.chart(yahooSymbol, {
            period1: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
            interval: '1d'
        }, { validateResult: false });

        const meta = chart.meta;
        if (!meta.regularMarketPrice) throw new Error('No price in Yahoo');
        const { change, change_pct } = priceChange(
            meta.regularMarketPrice,
            previousDailyClose(chart) || meta.chartPreviousClose
        );

        return {
            symbol: symbol,
            name: meta.longName || meta.shortName || meta.symbol,
            exchange: meta.exchangeName,
            currency: meta.currency || null,
            last: meta.regularMarketPrice,
            change,
            change_pct,
            volume: meta.regularMarketVolume || 0,
            source: 'Yahoo Finance'
        };
    } catch (e) {
        throw new Error('Yahoo Fetch Failed');
    }
}

// --- API Routes ---

// Short in-memory cache: the dashboard polls every holding every 8s per open tab.
const FAST_QUOTE_TTL_MS = 10 * 1000;
const fastQuoteCache = new Map();

app.get('/api/quote/fast', requireSymbol(), async (req, res) => {
    const symbol = req.query.symbol;
    let fetchSymbol = symbol;
    if (fetchSymbol.toUpperCase() === 'MTS' || fetchSymbol.toUpperCase() === 'XAUUSD') fetchSymbol = 'GC=F';
    const cacheKey = fetchSymbol.toUpperCase();
    const cached = fastQuoteCache.get(cacheKey);
    if (cached && Date.now() - cached.time < FAST_QUOTE_TTL_MS) {
        return res.json(cached.data);
    }

    try {
        // Race the fetchers
        const result = await singleFlight(`fast:${cacheKey}`, () => Promise.any([
            fetchPriceCnbc(fetchSymbol),
            fetchPriceYahooLite(fetchSymbol)
        ]));
        if (fastQuoteCache.size > 5000) fastQuoteCache.clear();
        fastQuoteCache.set(cacheKey, { time: Date.now(), data: result });
        res.json(result);
    } catch (e) {
        if (cached) return res.json(cached.data); // stale is better than nothing
        console.error(`Fast quote failed for ${symbol}:`, e.message);
        res.status(502).json({ error: 'All fast quote sources failed' });
    }
});

app.get('/api/search', async (req, res) => {
    try {
        const query = req.query.q;
        if (typeof query !== 'string' || !query.trim() || query.length > 60) return res.json({ quotes: [] });
        const response = await axios.get(`https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(query)}&quotesCount=10&newsCount=0`, {
            headers: { 'User-Agent': 'Mozilla/5.0' },
            timeout: 5000
        });
        res.json(response.data);
    } catch (e) {
        console.error('Search error:', e.message);
        res.json({ quotes: [] });
    }
});

const YAHOO_RANGE_DAYS = { '5d': 5, '1mo': 30, '3mo': 90, '6mo': 180, '1y': 365 };
const YAHOO_INTERVALS = new Set(['1d', '1wk', '1mo']);
const YAHOO_CACHE_MINUTES = 15;

function httpError(status, message) {
    const error = new Error(message);
    error.status = status;
    return error;
}

async function buildYahooLiteResponse(yf, yahooSymbol, range, interval) {
    const days = YAHOO_RANGE_DAYS[range];
    const chart = await yf.chart(yahooSymbol, {
        period1: new Date(Date.now() - days * 24 * 60 * 60 * 1000),
        interval: interval
    }, { validateResult: false });

    const meta = chart.meta || {};
    const validQuotes = (chart.quotes || []).filter(q => q.close != null && q.date != null);
    const closes = validQuotes.map(q => q.close);
    const timestamps = validQuotes.map(q => Math.floor(new Date(q.date).getTime() / 1000));
    const lastClose = closes.length > 0 ? closes[closes.length - 1] : meta.regularMarketPrice;
    const price = meta.regularMarketPrice || lastClose;

    // Daily change only makes sense for daily bars; weekly/monthly keep the
    // previous "change over the window" behaviour.
    const previousClose = interval === '1d' ? previousDailyClose(chart) : null;
    const { change, change_pct } = priceChange(price, previousClose || meta.chartPreviousClose);

    let sma50 = null;
    if (closes.length >= 50) {
        const last50 = closes.slice(-50);
        sma50 = last50.reduce((a, b) => a + b, 0) / 50;
    }

    return {
        chart: {
            result: [{
                meta,
                timestamp: timestamps,
                indicators: { quote: [{ close: closes }] }
            }]
        },
        symbol: meta.symbol,
        name: meta.longName || meta.shortName || meta.symbol,
        exchange: meta.exchangeName,
        currency: meta.currency || null,
        last: price,
        change,
        change_pct,
        sma50
    };
}

async function buildYahooFullResponse(yf, symbol, yahooSymbol) {
    const [newsData, quote, profile, chartData, tnxQuote] = await Promise.allSettled([
        fetchNewsGoogle(symbol),
        yf.quote(yahooSymbol),
        yf.quoteSummary(yahooSymbol, { modules: ['summaryProfile', 'defaultKeyStatistics', 'financialData', 'summaryDetail', 'calendarEvents', 'recommendationTrend'] }).catch(() => null),
        yf.chart(yahooSymbol, { period1: new Date(Date.now() - 90 * 24 * 60 * 60 * 1000), interval: '1d' }, { validateResult: false }),
        yf.quote('^TNX').catch(() => null)
    ]);

    let chart = null;
    let meta = {};
    let closes = [];
    let lastClose = 0;

    if (chartData.status === 'fulfilled' && chartData.value) {
        chart = chartData.value;
        meta = chart.meta;
        closes = chart.quotes ? chart.quotes.map(q => q.close).filter(c => c != null) : [];
        lastClose = closes.length > 0 ? closes[closes.length - 1] : meta.regularMarketPrice;
    } else if (quote.status === 'fulfilled' && quote.value) {
        meta = quote.value;
        lastClose = meta.regularMarketPrice || meta.regularMarketDayHigh || 0;
    } else {
        throw httpError(404, 'Stock not found, delisted, or Yahoo API rate limit exceeded.');
    }

    let sma50 = null;
    if (closes.length >= 50) {
        const last50 = closes.slice(-50);
        sma50 = last50.reduce((a, b) => a + b, 0) / 50;
    }

    // Mock the legacy format that frontend expects for mini charts
    const legacyChartFormat = {
        result: [{
            meta: meta,
            indicators: { quote: [{ close: closes }] }
        }]
    };

    const isQuoteAvailable = quote.status === 'fulfilled' && quote.value;
    const quoteObj = isQuoteAvailable ? quote.value : {};
    const profileObj = profile.status === 'fulfilled' && profile.value ? profile.value : {};
    const hasFallbackFundamentals =
        !!profileObj.defaultKeyStatistics ||
        !!profileObj.financialData ||
        !!profileObj.summaryDetail ||
        !!profileObj.summaryProfile;
    const hasAnyFundamentals = isQuoteAvailable || hasFallbackFundamentals;

    // Prefer the quote's own previous close; fall back to daily bars.
    const price = quoteObj.regularMarketPrice || meta.regularMarketPrice || lastClose;
    const previousClose = quoteObj.regularMarketPreviousClose || (chart ? previousDailyClose(chart) : null) || meta.chartPreviousClose;
    const { change, change_pct } = priceChange(price, previousClose);
    const currency = meta.currency || quoteObj.currency || null;

    let riskFreeRate = 0.042; // default 4.2% WACC baseline risk free rate
    if (tnxQuote && tnxQuote.status === 'fulfilled' && tnxQuote.value && tnxQuote.value.regularMarketPrice) {
        riskFreeRate = tnxQuote.value.regularMarketPrice / 100;
    }

    const sectorName = profileObj.summaryProfile?.sector || 'Default';
    const sectorInfo = SECTOR_METRICS[sectorName] || SECTOR_METRICS['Default'];

    // summaryDetail.dividendYield is a fraction (0.0032); quote().dividendYield is a percent (0.32).
    const dividendYield = profileObj.summaryDetail?.dividendYield ||
        (quoteObj.dividendYield ? quoteObj.dividendYield / 100 : null);

    return {
        chart: legacyChartFormat,
        symbol: meta.symbol,
        name: meta.longName || meta.shortName || meta.symbol,
        exchange: meta.exchangeName,
        currency,
        last: price,
        change,
        change_pct,
        sma50: sma50,
        news: newsData.status === 'fulfilled' ? newsData.value : [],
        quarterly: [], // Financials are now decoupled and fetched via /api/financials on-demand
        fundamentals: hasAnyFundamentals ? {
            currency,
            pe: quoteObj.trailingPE || quoteObj.forwardPE || profileObj.defaultKeyStatistics?.trailingPE || profileObj.defaultKeyStatistics?.forwardPE || null,
            peRatio: quoteObj.trailingPE || profileObj.defaultKeyStatistics?.trailingPE || null,
            trailingPE: quoteObj.trailingPE || profileObj.defaultKeyStatistics?.trailingPE || null,
            forwardPE: quoteObj.forwardPE || profileObj.defaultKeyStatistics?.forwardPE || null,
            eps: quoteObj.epsTrailingTwelveMonths || profileObj.defaultKeyStatistics?.trailingEps || null,
            epsTrailingTwelveMonths: quoteObj.epsTrailingTwelveMonths || profileObj.defaultKeyStatistics?.trailingEps || null,
            epsForward: quoteObj.epsForward || profileObj.defaultKeyStatistics?.forwardEps || null,
            dividendYield,
            dividendRate: profileObj.summaryDetail?.dividendRate || quoteObj.dividendRate || null,
            marketCap: profileObj.summaryDetail?.marketCap || quoteObj.marketCap || null,
            freeCashFlow: profileObj.financialData?.freeCashflow || null,
            sharesOutstanding: profileObj.defaultKeyStatistics?.sharesOutstanding || null,
            targetMeanPrice: profileObj.financialData?.targetMeanPrice || null,
            revenueGrowth: profileObj.financialData?.revenueGrowth || null,
            earningsGrowth: profileObj.financialData?.earningsGrowth || null,
            returnOnEquity: profileObj.financialData?.returnOnEquity || null,
            returnOnAssets: profileObj.financialData?.returnOnAssets || null,
            operatingMargins: profileObj.financialData?.operatingMargins || null,
            // NOTE: Yahoo reports debtToEquity as a percent (78.4 = 0.784x).
            debtToEquity: profileObj.financialData?.debtToEquity || null,
            currentRatio: profileObj.financialData?.currentRatio || null,
            bookValue: quoteObj.bookValue || profileObj.defaultKeyStatistics?.bookValue || null,
            priceToBook: profileObj.defaultKeyStatistics?.priceToBook || null,
            beta: profileObj.defaultKeyStatistics?.beta || profileObj.summaryDetail?.beta || null,
            sector: profileObj.summaryProfile?.sector || null,
            industry: profileObj.summaryProfile?.industry || null,
            riskFreeRate: riskFreeRate,
            sectorERP: sectorInfo.erp,
            sectorMedianPE: sectorInfo.medianPE,
            sectorTAM: sectorInfo.tam,
            earningsDate: profileObj.calendarEvents?.earnings?.earningsDate?.[0] || null,
            exDividendDate: profileObj.calendarEvents?.exDividendDate || null,
            dividendDate: profileObj.calendarEvents?.dividendDate || null,
            earningsRevenueEstimate: profileObj.calendarEvents?.earnings?.revenueAverage || null,
            earningsEpsEstimate: profileObj.calendarEvents?.earnings?.earningsAverage || null,
            // Analyst consensus (used by the analysis page)
            targetLowPrice: profileObj.financialData?.targetLowPrice || null,
            targetHighPrice: profileObj.financialData?.targetHighPrice || null,
            numberOfAnalystOpinions: profileObj.financialData?.numberOfAnalystOpinions || null,
            recommendationKey: profileObj.financialData?.recommendationKey || null,
            recommendationTrend: (() => {
                const t = profileObj.recommendationTrend?.trend?.find((row) => row.period === '0m') || profileObj.recommendationTrend?.trend?.[0];
                return t ? { strongBuy: t.strongBuy || 0, buy: t.buy || 0, hold: t.hold || 0, sell: t.sell || 0, strongSell: t.strongSell || 0 } : null;
            })()
        } : null
    };
}

app.get('/api/yahoo', requireSymbol(), async (req, res) => {
    const symbol = req.query.symbol;
    const lite = req.query.lite === 'true';
    const range = req.query.range || '3mo';
    const interval = req.query.interval || '1d';

    if (lite && (!Object.prototype.hasOwnProperty.call(YAHOO_RANGE_DAYS, range) || !YAHOO_INTERVALS.has(interval))) {
        return res.status(400).json({ error: 'Unsupported range or interval' });
    }

    const yahooSymbol = toYahooSymbol(symbol);
    // Full mode always uses a 3mo/1d chart, so range/interval are not part of its key.
    const cacheKey = lite
        ? `${symbol.toUpperCase()}_lite_${range}_${interval}`
        : `${symbol.toUpperCase()}_v2_full`;

    // 1. Supabase cache (15 min). Keep an expired row to serve if Yahoo fails.
    let staleData = null;
    try {
        const { data: cacheRow } = await supabase
            .from('yahoo_cache')
            .select('data, updated_at')
            .eq('symbol', cacheKey)
            .maybeSingle();

        if (cacheRow && cacheRow.data && cacheRow.updated_at) {
            const cacheAgeMs = Date.now() - new Date(cacheRow.updated_at).getTime();
            if (cacheAgeMs < YAHOO_CACHE_MINUTES * 60 * 1000) {
                res.setHeader('X-Cache', 'HIT');
                return res.json(cacheRow.data);
            }
            staleData = cacheRow.data;
        }
    } catch (e) {
        console.error('[Supabase Cache] Check Error:', e.message);
    }

    // 2. Fetch from Yahoo (concurrent identical requests share one upstream call).
    try {
        const data = await singleFlight(`yahoo:${cacheKey}`, async () => {
            const yf = createYahooClient();
            const response = lite
                ? await buildYahooLiteResponse(yf, yahooSymbol, range, interval)
                : await buildYahooFullResponse(yf, symbol, yahooSymbol);

            supabase.from('yahoo_cache').upsert({
                symbol: cacheKey,
                data: response,
                updated_at: new Date().toISOString()
            }).then(({ error }) => {
                if (error) console.error('[Supabase Cache] Write Error:', error.message);
            });

            return response;
        });
        res.setHeader('X-Cache', 'MISS');
        return res.json(data);
    } catch (e) {
        if (staleData) {
            console.warn(`[Yahoo] ${symbol} upstream failed (${e.message}); serving stale cache.`);
            res.setHeader('X-Cache', 'STALE');
            return res.json(staleData);
        }
        console.error('Yahoo API Error:', e.message);
        return res.status(e.status || 502).json({ error: e.message });
    }
});

async function fetchNewsGoogle(symbol) {
    try {
        const cleanSymbol = symbol.replace('.BK', '');
        const query = encodeURIComponent(`${cleanSymbol} stock news`);
        const url = `https://news.google.com/rss/search?q=${query}&hl=en-US&gl=US&ceid=US:en`;
        
        const feed = await rssParser.parseURL(url);
        
        // 1. Filter for daily news (last 48 hours to account for weekends)
        const cutoffDate = new Date(Date.now() - 48 * 60 * 60 * 1000);
        let recentNews = feed.items.filter(item => {
            const pub = new Date(item.pubDate);
            return pub >= cutoffDate;
        });
        
        // Fallback to latest if no recent news
        if (recentNews.length === 0) {
            recentNews = feed.items;
        }

        // 2. Limit to top 8 most important/recent news to save LLM API Tokens (per user request)
        return recentNews.slice(0, 8).map(item => ({
            title: item.title,
            link: item.link,
            pubDate: item.pubDate,
            source: item.source || "Google News"
        }));
    } catch (e) {
        console.error("News Fetch Error:", e.message);
        return [];
    }
}


// --- Peers API: stocks investors look at together, preferring the same sector ---
const PEERS_CACHE_HOURS = 6;
const peersMemoryCache = new Map();

async function buildPeers(symbol) {
    const yf = createYahooClient();
    const yahooSymbol = toYahooSymbol(symbol);
    const rec = await yf.recommendationsBySymbol(yahooSymbol).catch(() => null);
    const candidates = ((rec && rec.recommendedSymbols) || []).map((r) => r.symbol).filter((s) => isValidSymbol(s)).slice(0, 6);

    const describe = async (sym) => {
        const s = await yf.quoteSummary(sym, { modules: ['price', 'summaryProfile', 'financialData', 'defaultKeyStatistics', 'summaryDetail'] }).catch(() => null);
        if (!s) return null;
        const pe = s.summaryDetail?.forwardPE || s.defaultKeyStatistics?.forwardPE || s.summaryDetail?.trailingPE || null;
        const growth = s.financialData?.revenueGrowth;
        const margin = s.financialData?.operatingMargins;
        return {
            symbol: sym,
            name: s.price?.shortName || s.price?.longName || sym,
            sector: s.summaryProfile?.sector || null,
            pe: Number.isFinite(pe) && pe > 0 ? +pe.toFixed(1) : null,
            growth: Number.isFinite(growth) ? +(growth * 100).toFixed(1) : null,
            margin: Number.isFinite(margin) ? +(margin * 100).toFixed(1) : null
        };
    };

    const [self, ...others] = await Promise.all([describe(yahooSymbol), ...candidates.map(describe)]);
    if (!self) throw httpError(404, 'Symbol not found');
    const valid = others.filter(Boolean);
    const sameSector = valid.filter((p) => self.sector && p.sector === self.sector);
    const picked = (sameSector.length >= 2 ? sameSector : valid).slice(0, 4);
    return {
        symbol: self.symbol,
        sector: self.sector,
        basis: sameSector.length >= 2 ? 'same-sector' : 'watched-together',
        items: [{ ...self, self: true }, ...picked]
    };
}

app.get('/api/peers', requireSymbol(), async (req, res) => {
    const key = `PEERS_${req.query.symbol.toUpperCase()}`;
    const mem = peersMemoryCache.get(key);
    if (mem && Date.now() - mem.time < PEERS_CACHE_HOURS * 3600 * 1000) return res.json(mem.data);

    try {
        const { data: row } = await supabase.from('yahoo_cache').select('data, updated_at').eq('symbol', key).maybeSingle();
        if (row && row.data && Date.now() - new Date(row.updated_at).getTime() < PEERS_CACHE_HOURS * 3600 * 1000) {
            peersMemoryCache.set(key, { time: Date.now(), data: row.data });
            return res.json(row.data);
        }
    } catch (e) {
        console.error('[Peers Cache] Check Error:', e.message);
    }

    try {
        const data = await singleFlight(`peers:${key}`, () => buildPeers(req.query.symbol));
        peersMemoryCache.set(key, { time: Date.now(), data });
        supabase.from('yahoo_cache').upsert({ symbol: key, data, updated_at: new Date().toISOString() })
            .then(({ error }) => { if (error) console.error('[Peers Cache] Write Error:', error.message); });
        return res.json(data);
    } catch (e) {
        console.error('Peers API Error:', e.message);
        return res.status(e.status || 502).json({ error: e.status === 404 ? e.message : 'Peers data temporarily unavailable' });
    }
});

// --- Dynamic Quote API ---
app.get('/api/quote', requireSymbol(), async (req, res) => {
    try {
        const symbol = req.query.symbol;
        const source = req.query.source || 'stockanalysis';
        
        if (!symbol) return res.status(400).json({ error: 'Missing symbol' });
        
        if (source === 'stockanalysis') {
            if (symbol.endsWith('.BK')) {
                return res.status(404).json({ error: 'StockAnalysis does not support Thai stocks' });
            }
            
            const cleanSymbolUs = symbol.replace('.BK', '').toLowerCase();
            const saRes = await axios.get(`https://stockanalysis.com/stocks/${cleanSymbolUs}/`, {
                headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
                timeout: 5000
            });
            const $ = cheerio.load(saRes.data);
            const priceText = $('.text-4xl.font-bold').first().text().trim();
            
            let changeText = '';
            $('.text-lg, .text-xl, .font-semibold').each((i, el) => {
                const t = $(el).text().trim();
                if (t.includes('%') && t.includes('(')) changeText = t;
            });
            
            const fundamentals = {};
            $('table td').each((i, el) => {
                const text = $(el).text().trim();
                const nextText = $(el).next().text().trim().split(' ')[0]; // Strip out extra percentage text
                if (text.includes('Market Cap')) fundamentals.marketCap = nextText;
                if (text.includes('PE Ratio')) fundamentals.pe = nextText;
                if (text.includes('EPS')) fundamentals.eps = nextText;
                if (text.includes('Dividend Yield')) fundamentals.divYield = nextText;
                if (text.includes('Earnings')) fundamentals.earnings = $(el).next().text().trim(); // keep full date
            });
            
            const name = $('h1').first().text().trim();
            
            if (!priceText) throw new Error('Could not find price on StockAnalysis');
            
            let change = 0, change_pct = 0;
            const changeMatch = changeText.match(/([-+]?[0-9]*\.?[0-9]+)\s*\(([-+]?[0-9]*\.?[0-9]+)%\)/);
            if (changeMatch) {
                change = parseFloat(changeMatch[1]);
                change_pct = parseFloat(changeMatch[2]);
            }
            
            return res.json({
                symbol: symbol,
                name: name,
                price: parseFloat(priceText.replace(/,/g, '')),
                change: change,
                change_pct: change_pct,
                source: 'Stock Analysis',
                fundamentals: fundamentals
            });
            
        } else if (source === 'investing') {
            // Using Yahoo API for reliable proxy to Investing data
            const formatLargeNumber = (num) => {
                if (!num) return '--';
                if (num >= 1e12) return (num / 1e12).toFixed(2) + 'T';
                if (num >= 1e9) return (num / 1e9).toFixed(2) + 'B';
                if (num >= 1e6) return (num / 1e6).toFixed(2) + 'M';
                return num.toString();
            };
            
            let fetchSymbol = symbol;
            const YF = require('yahoo-finance2').default;
            const yf = new YF();
            
            const quote = await yf.quote(fetchSymbol);
            if (!quote) throw new Error("Data not found on Yahoo (Investing fallback)");
            
            const fundamentals = {
                marketCap: formatLargeNumber(quote.marketCap),
                pe: quote.trailingPE ? quote.trailingPE.toFixed(2) : '--',
                eps: quote.epsTrailingTwelveMonths ? quote.epsTrailingTwelveMonths.toFixed(2) : '--',
                divYield: quote.dividendYield ? quote.dividendYield.toFixed(2) + '%' : '--',
                earnings: quote.earningsTimestamp ? new Date(quote.earningsTimestamp).toLocaleDateString('en-US', {month: 'short', day: 'numeric', year: 'numeric'}) : '--'
            };
            
            return res.json({
                symbol: symbol,
                name: quote.shortName || quote.longName || symbol,
                price: quote.regularMarketPrice,
                change: quote.regularMarketChange,
                change_pct: quote.regularMarketChangePercent,
                source: 'Investing.com (via Yahoo)',
                fundamentals: fundamentals
            });
        } else {
            return res.status(400).json({ error: 'Unsupported source' });
        }
    } catch (e) {
        console.error('Quote API Error:', e.message);
        res.status(500).json({ error: e.message });
    }
});


// --- Financial Statements API ---
app.get('/api/financials', requireSymbol(), async (req, res) => {
    try {
        const symbol = req.query.symbol;
        const requestedPeriod = req.query.period || 'quarterly';
        const period = ['annual', 'quarterly', 'trailing'].includes(requestedPeriod) ? requestedPeriod : 'quarterly';
        
        let fetchSymbol = symbol;
        if (fetchSymbol.toUpperCase() === 'MTS' || fetchSymbol.toUpperCase() === 'XAUUSD') fetchSymbol = 'GC=F';
        
        const data = await fetchQuarterlyStatements(fetchSymbol, period);
        res.json(data);
    } catch (e) {
        console.error('Financials API Error:', e.message);
        res.status(500).json({ error: e.message });
    }
});

// --- API Key Rotation Helpers ---
// Keys come ONLY from environment variables (comma-separated for rotation).
// The previous hardcoded fallback keys were public (server.js was downloadable) and must be rotated.
function createKeyRotator(envName) {
    let index = 0;
    return function nextKey() {
        const keys = (process.env[envName] || '').split(',').map((k) => k.trim()).filter(Boolean);
        if (keys.length === 0) return null;
        const key = keys[index % keys.length];
        index = (index + 1) % keys.length;
        return key;
    };
}

const serverKeys = {
    fmp: createKeyRotator('FMP_API_KEYS'),
    gemini: createKeyRotator('GEMINI_API_KEYS'),
    groq: createKeyRotator('GROQ_API_KEYS'),
    openrouter: createKeyRotator('OPENROUTER_API_KEYS')
};

// A user may supply their own key from the AI Settings panel.
function sanitizeClientKey(value) {
    if (typeof value !== 'string') return null;
    const key = value.trim();
    return key && key.length <= 200 && /^[A-Za-z0-9._\-]+$/.test(key) ? key : null;
}

// --- FMP (Financial Modeling Prep) Proxy API ---
app.get('/api/fmp', fmpLimiter, requireSymbol(), async (req, res) => {
    try {
        const symbol = req.query.symbol.toUpperCase();
        const apikey = sanitizeClientKey(req.query.apikey) || serverKeys.fmp();
        if (!apikey) {
            return res.status(503).json({ error: 'FMP is not configured on the server' });
        }

        // 1. Check Supabase Cache First (fmp_cache)
        try {
            const { data: cacheRow } = await supabase
                .from('fmp_cache')
                .select('data, updated_at')
                .eq('symbol', symbol)
                .maybeSingle();

            const CACHE_VALID_HOURS = 24; // FMP data doesn't change every minute, 24h is safe
            if (cacheRow && cacheRow.data && cacheRow.updated_at) {
                const cacheAgeMs = Date.now() - new Date(cacheRow.updated_at).getTime();
                if (cacheAgeMs < CACHE_VALID_HOURS * 60 * 60 * 1000) {
                    console.log(`[Supabase FMP Cache] HIT for ${symbol}`);
                    return res.json(cacheRow.data);
                }
            }
        } catch (e) {
            console.error('[Supabase FMP Cache] Check Error:', e.message);
        }

        // 2. Fetch from FMP API (params are URL-encoded by axios)
        const fmpGet = (endpoint) => axios.get(`https://financialmodelingprep.com/stable/${endpoint}`, {
            params: { symbol, apikey },
            timeout: 8000
        }).catch(() => ({ data: [] }));

        const [dcfRes, profileRes, ratingRes] = await singleFlight(`fmp:${symbol}`, () => Promise.all([
            fmpGet('discounted-cash-flow'),
            fmpGet('profile'),
            fmpGet('ratings-snapshot')
        ]));

        const first = (response) => (Array.isArray(response.data) && response.data.length > 0 ? response.data[0] : null);
        const finalData = {
            dcf: first(dcfRes),
            profile: first(profileRes),
            rating: first(ratingRes)
        };

        // 3. Save to Supabase Cache (Only if we got valid data)
        if (finalData.dcf && finalData.profile) {
            supabase.from('fmp_cache').upsert({
                symbol: symbol,
                data: finalData,
                updated_at: new Date().toISOString()
            }).then(({ error }) => {
                if (error) console.error("[Supabase FMP Cache] Write Error:", error.message);
            });
        }

        res.json(finalData);
    } catch (e) {
        console.error('FMP API Error:', e.message);
        res.status(500).json({ error: 'FMP request failed' });
    }
});

// --- AI Proxy API ---
// Cascade: requested provider -> the ones after it (gemini -> groq -> openrouter).
// Models are configurable because providers retire them (gemini-2.0-flash and
// Groq llama-3.1-8b-instant both return 404 now).
const AI_PROVIDER_ORDER = ['gemini', 'groq', 'openrouter'];
const AI_MODELS = {
    gemini: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
    groq: process.env.GROQ_MODEL || 'openai/gpt-oss-20b',
    openrouter: process.env.OPENROUTER_MODEL || 'google/gemini-2.5-flash'
};
const AI_TIMEOUT_MS = 25 * 1000;
const AI_MAX_PROMPT_CHARS = 60000;

async function callAiProvider(provider, key, prompt, maxTokens) {
    if (provider === 'gemini') {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${AI_MODELS.gemini}:generateContent`;
        const response = await axios.post(url, {
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { responseMimeType: 'application/json' }
        }, {
            headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' }, // header, not URL: keeps the key out of logs
            timeout: AI_TIMEOUT_MS
        });
        return response.data;
    }

    if (provider === 'groq') {
        const safePrompt = prompt.toLowerCase().includes('json') ? prompt : prompt + ' (Please return JSON format)';
        const response = await axios.post('https://api.groq.com/openai/v1/chat/completions', {
            model: AI_MODELS.groq,
            response_format: { type: 'json_object' },
            messages: [{ role: 'user', content: safePrompt }]
        }, {
            headers: { 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json' },
            timeout: AI_TIMEOUT_MS
        });
        return response.data;
    }

    const response = await axios.post('https://openrouter.ai/api/v1/chat/completions', {
        model: AI_MODELS.openrouter,
        messages: [{ role: 'user', content: prompt }],
        max_tokens: maxTokens
    }, {
        headers: { 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json' },
        timeout: AI_TIMEOUT_MS
    });
    return response.data;
}

// The dashboard does JSON.parse on the model text, so an empty/blocked/non-JSON
// answer is treated as a failure and triggers the next provider.
function assertUsableAiResponse(provider, data) {
    const text = provider === 'gemini'
        ? (data?.candidates?.[0]?.content?.parts || []).map((part) => part.text || '').join('')
        : data?.choices?.[0]?.message?.content;
    const clean = String(text || '').replace(/```json/gi, '').replace(/```/g, '').trim();
    if (!clean) throw new Error('empty response (possibly blocked by safety filters)');
    JSON.parse(clean);
}

function describeAiError(error) {
    if (error.response) {
        const detail = error.response.data?.error?.message || error.response.statusText || '';
        return `HTTP ${error.response.status} ${String(detail).slice(0, 160)}`.trim();
    }
    if (error.code === 'ECONNABORTED') return 'timeout';
    return error.message;
}

app.post('/api/ai/generate', aiLimiter, async (req, res) => {
    const { provider, prompt, clientKey, max_tokens } = req.body || {};
    if (typeof prompt !== 'string' || !prompt.trim()) {
        return res.status(400).json({ error: 'Missing prompt' });
    }
    if (prompt.length > AI_MAX_PROMPT_CHARS) {
        return res.status(413).json({ error: 'Prompt is too long' });
    }

    const startProvider = AI_PROVIDER_ORDER.includes(provider) ? provider : 'gemini';
    const chain = AI_PROVIDER_ORDER.slice(AI_PROVIDER_ORDER.indexOf(startProvider));
    const userKey = sanitizeClientKey(clientKey);
    const maxTokens = Math.min(4096, Math.max(1, parseInt(max_tokens, 10) || 2000));
    const failures = [];

    for (const current of chain) {
        // A user-supplied key belongs to the provider the user selected only;
        // it must never be sent to the fallback providers.
        const key = (current === startProvider && userKey) || serverKeys[current]();
        if (!key) {
            failures.push(`${current}: not configured`);
            continue;
        }
        try {
            const data = await callAiProvider(current, key, prompt, maxTokens);
            assertUsableAiResponse(current, data);
            res.setHeader('X-AI-Provider', current);
            return res.json(data);
        } catch (error) {
            const reason = describeAiError(error);
            failures.push(`${current}: ${reason}`);
            console.warn(`[AI] ${current} failed: ${reason}`);
        }
    }

    console.error('AI Proxy Error: all providers failed ->', failures.join(' | '));
    return res.status(502).json({ error: 'All AI providers failed', details: failures });
});

// --- Valuation API ---
function parseMetricNumber(value) {
    if (value === null || value === undefined || value === '' || value === 'N/A' || value === '--') return NaN;
    if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;

    const raw = String(value).trim();
    if (!raw) return NaN;

    const negative = /^\(.*\)$/.test(raw);
    let normalized = raw.replace(/[(),\s]/g, '');
    let sign = negative ? -1 : 1;

    if (normalized.endsWith('%')) {
        const pct = parseFloat(normalized.replace('%', '').replace(/,/g, ''));
        return Number.isFinite(pct) ? sign * (pct / 100) : NaN;
    }

    let multiplier = 1;
    if (/[TBMK]$/i.test(normalized)) {
        const suffix = normalized.slice(-1).toUpperCase();
        if (suffix === 'T') multiplier = 1e12;
        if (suffix === 'B') multiplier = 1e9;
        if (suffix === 'M') multiplier = 1e6;
        if (suffix === 'K') multiplier = 1e3;
        normalized = normalized.slice(0, -1);
    }

    normalized = normalized.replace(/[$,]/g, '');
    const num = parseFloat(normalized);
    return Number.isFinite(num) ? sign * num * multiplier : NaN;
}

function clampNumber(value, min, max) {
    if (!Number.isFinite(value)) return min;
    return Math.min(max, Math.max(min, value));
}

function seriesValues(container, key) {
    const values = container?.[key];
    if (!Array.isArray(values)) return [];
    return values.map(parseMetricNumber).filter(Number.isFinite);
}

function firstSeriesMatch(container, candidates) {
    for (const key of candidates) {
        const values = seriesValues(container, key);
        if (values.length > 0) return values;
    }
    return [];
}

function latestSeriesValue(container, candidates) {
    const values = firstSeriesMatch(container, candidates);
    return values.length > 0 ? values[0] : NaN;
}

function sumSeries(values, count = 4) {
    const clean = values.map(parseMetricNumber).filter(Number.isFinite);
    if (clean.length === 0) return NaN;
    const slice = clean.slice(0, count);
    return slice.reduce((a, b) => a + b, 0);
}

function annualizeSeries(values, count = 4) {
    const clean = values.map(parseMetricNumber).filter(Number.isFinite);
    if (clean.length === 0) return NaN;
    if (clean.length >= count) return clean.slice(0, count).reduce((a, b) => a + b, 0);
    return clean.reduce((a, b) => a + b, 0) * (count / clean.length);
}

function median(values) {
    const clean = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
    if (clean.length === 0) return NaN;
    const mid = Math.floor(clean.length / 2);
    return clean.length % 2 ? clean[mid] : (clean[mid - 1] + clean[mid]) / 2;
}

function hasMeaningfulStatements(data) {
    if (!data || Array.isArray(data) || typeof data !== 'object') return false;
    const sections = [data.income, data.balance, data.cashflow];
    return sections.some((section) => {
        if (!section || typeof section !== 'object') return false;
        return Object.values(section).some((series) =>
            Array.isArray(series) && series.some((item) => Number.isFinite(parseMetricNumber(item)))
        );
    });
}

function calculateDCF({ ocfPerShare, capexPerShare, nearGrowth, discountRate, terminalGrowth, netCashPerShare = 0, years = 3, sectorName = '' }) {
    let currentOcf = ocfPerShare;
    let currentCapex = capexPerShare;
    let pv = 0;
    const growthPath = [];
    const explicitYears = years || 3; 

    // Cap terminal growth for 3-year conservatism
    const cappedTerminalGrowth = Math.min(terminalGrowth, 0.025);

    // Hard cap initial growth at 50% max to avoid extreme ballooning (increased conservatism)
    let currentGrowth = clampNumber(nearGrowth, -0.15, 0.50); 

    for (let year = 1; year <= explicitYears; year++) {
        // Taper growth rate aggressively over 3 years towards a more sustainable rate
        if (year > 1) {
             currentGrowth = currentGrowth > 0.15 ? Math.max(0.15, currentGrowth * 0.6) : currentGrowth;
        }

        let ocfGrowth = currentGrowth;
        let capexGrowth = ocfGrowth; // Keep capex and ocf growing together to avoid negative FCF blowouts

        currentOcf *= (1 + ocfGrowth);
        currentCapex *= (1 + capexGrowth);
        
        let currentFcf = currentOcf - currentCapex;
        
        pv += currentFcf / Math.pow(1 + discountRate, year);
        growthPath.push(ocfGrowth);
    }

    const terminalFcf = currentOcf - currentCapex;
    let terminalValue = 0;
    
    const finalYearGrowth = growthPath[growthPath.length - 1] || nearGrowth;
    const gordonTerminal = (terminalFcf * (1 + cappedTerminalGrowth)) / (discountRate - cappedTerminalGrowth);
    
    if (finalYearGrowth > 0.10) {
        // Use a blended approach for growth stocks: lower base multiple and heavily dampened premium
        const baseMultiple = 15;
        const growthPremium = (finalYearGrowth * 100 * 0.5);
        const exitMultiple = clampNumber(baseMultiple + growthPremium, 15, 30); // Cap at 30x
        
        const adjustedFcf = Math.max(currentOcf * 0.05, terminalFcf);
        const heuristicTerminal = adjustedFcf * exitMultiple;
        
        // Take 80% Heuristic multiple and 20% classic Gordon Growth
        terminalValue = (heuristicTerminal * 0.8) + (gordonTerminal * 0.2);
    } else {
        // Standard Gordon Growth Model for mature companies
        const minTerminal = terminalFcf * 12;
        terminalValue = Math.max(gordonTerminal, minTerminal);
    }
    
    const pvTerminal = terminalValue / Math.pow(1 + discountRate, explicitYears);
    
    return {
        value: Math.max(0, pv + pvTerminal + netCashPerShare), // Ensure equity value is never negative
        growthPath,
        terminalValue,
        pvTerminal
    };
}

function calculatePEGValuation({ forwardEps, growthRate, marketPE, sectorMedianPE, qualityScore, effectiveBeta, safePrice }) {
    if (!forwardEps || forwardEps <= 0 || !growthRate || growthRate <= 0) return null;

    // Use pure un-clamped growth rate as whole number for PEG ratio calculation
    const growthPct = growthRate * 100;
    const currentPeg = marketPE > 0 ? marketPE / growthPct : null;

    const qualityPremium = clampNumber((qualityScore - 0.55) * 0.35, -0.10, 0.18);
    const riskDiscount = clampNumber((effectiveBeta - 1) * 0.08, -0.03, 0.12);
    // Target PEG is usually 1.0 (Fair Value), adjusted by quality and risk
    const targetPeg = clampNumber(1.0 + qualityPremium - riskDiscount, 0.75, 1.25);
    // PEG multiple should scale with growth rate according to PEG principles, capped at a reasonable limit
    // Tapering logic for hyper-growth to prevent institutional models from exploding on >100% growth
    // Cap extremely high multiples for hyper-growth (max 65). The cap must never fall
    // below the 8x floor: for growth < 10% the old min(65, g*0.8) was < 8, which made
    // clampNumber return the (lower) cap and produced near-zero fair values.
    const peCap = Math.max(8, Math.min(65, growthPct * 0.8));
    const fairMultiple = clampNumber(growthPct * targetPeg, 8, peCap);
    const value = forwardEps * fairMultiple;

    if (!Number.isFinite(value) || value <= 0) return null;
    
    // Interpret PEG color according to standard rules:
    // < 1.0 = Undervalued (bullish), = 1.0 = Fairly Valued, > 1.0 = Overvalued (bearish)
    // Negative PEG is naturally handled above (returns null for negative growth/eps)
    let color = 'neutral';
    if (currentPeg !== null) {
        if (currentPeg < 1.0) color = 'bullish';
        else if (currentPeg > 1.2) color = 'bearish'; // Buffer for neutral
    } else {
        color = value > safePrice ? 'bullish' : 'bearish';
    }

    return {
        value,
        fairMultiple,
        targetPeg,
        currentPeg,
        color
    };
}

app.post('/api/valuation', async (req, res) => {
    try {
        const { symbol, price, fData = {}, qDataObj = {} } = req.body || {};
        if (!symbol || !price) return res.status(400).json({ error: 'Missing symbol or price' });
        if (!isValidSymbol(String(symbol))) return res.status(400).json({ error: 'Invalid symbol' });
        if (!(parseMetricNumber(price) > 0)) return res.status(400).json({ error: 'Invalid price' });
        if (typeof fData !== 'object' || typeof qDataObj !== 'object') return res.status(400).json({ error: 'Invalid payload' });

        const safePrice = clampNumber(parseMetricNumber(price), 0.01, Number.MAX_SAFE_INTEGER);
        const marketCap = parseMetricNumber(fData.marketCap) || 0;
        let sharesOut = parseMetricNumber(fData.sharesOutstanding) || 0;
        const impliedShares = marketCap > 0 && safePrice > 0 ? marketCap / safePrice : 0;
        
        // --- WORLD CLASS ANALYST: ADR Shares Check ---
        // If reported shares deviate from implied USD shares by >20%, it is likely the home-market ordinary shares.
        if (impliedShares > 0 && (sharesOut === 0 || Math.abs(sharesOut - impliedShares) / impliedShares > 0.20)) {
            sharesOut = impliedShares;
        }
        if (!sharesOut || sharesOut < 1) sharesOut = 1;

        const epsTTM = parseMetricNumber(fData.epsTrailingTwelveMonths) || parseMetricNumber(fData.eps) || 0;
        const epsForwardInput = parseMetricNumber(fData.epsForward) || 0;
        const trailingPE = parseMetricNumber(fData.trailingPE) || parseMetricNumber(fData.peRatio) || parseMetricNumber(fData.pe) || 0;
        const forwardPE = parseMetricNumber(fData.forwardPE) || 0;
        let dividendYield = parseMetricNumber(fData.dividendYield) || parseMetricNumber(fData.divYield) || 0;
        if (dividendYield > 1) dividendYield /= 100; // percent (e.g. 0.32 from quote()) vs fraction; >100% yield is impossible
        let dividendRate = parseMetricNumber(fData.dividendRate) || 0;
        if (!dividendRate && dividendYield > 0) dividendRate = dividendYield * safePrice;

        const beta = parseMetricNumber(fData.beta) || 1;
        const sectorName = fData.sector || 'Default';
        const sectorInfo = SECTOR_METRICS[sectorName] || SECTOR_METRICS['Default'];
        const sectorERP = parseMetricNumber(fData.sectorERP) || sectorInfo.erp || 0.055;
        const riskFreeRate = parseMetricNumber(fData.riskFreeRate) || 0.042;
        const sectorMedianPE = parseMetricNumber(fData.sectorMedianPE) || sectorInfo.medianPE || 16;
        const sectorTAM = Math.max(parseMetricNumber(fData.sectorTAM) || 0, sectorInfo.tam || 0);
        const revenueGrowth = parseMetricNumber(fData.revenueGrowth);
        const earningsGrowth = parseMetricNumber(fData.earningsGrowth);
        const operatingMargins = parseMetricNumber(fData.operatingMargins);
        const returnOnEquity = parseMetricNumber(fData.returnOnEquity);
        // Yahoo reports debtToEquity as a percent (78.4 means 0.784x); the scoring below expects a ratio.
        const debtToEquityRaw = parseMetricNumber(fData.debtToEquity);
        const debtToEquity = Number.isFinite(debtToEquityRaw) ? debtToEquityRaw / 100 : NaN;
        const currentRatio = parseMetricNumber(fData.currentRatio);
        const bookValue = parseMetricNumber(fData.bookValue) || 0;

        let qData = qDataObj;
        if (!hasMeaningfulStatements(qData)) {
            try {
                const fetchedStatements = await fetchQuarterlyStatements(symbol, 'quarterly');
                if (hasMeaningfulStatements(fetchedStatements)) qData = fetchedStatements;
            } catch (statementError) {
                console.warn(`Quarterly statement fallback failed for ${symbol}:`, statementError.message);
            }
        }

        const income = qData.income || {};
        const balance = qData.balance || {};
        const cashflow = qData.cashflow || {};
        const statementScale = String(qData.unit || 'millions').toLowerCase().includes('million') ? 1e6 : 1;
        const revenueSeries = firstSeriesMatch(income, ['Revenue', 'Total Revenue']);
        const netIncomeSeries = firstSeriesMatch(income, ['Net Income']);
        const ocfSeries = firstSeriesMatch(cashflow, ['Operating Cash Flow', 'Total Cash From Operating Activities', 'Cash Flow From Operating Activities']);
        const capexSeries = firstSeriesMatch(cashflow, ['Capital Expenditure', 'Capital Expenditures', 'Property Plant And Equipment Purchases']);
        const sbcSeries = firstSeriesMatch(cashflow, [
            'Stock-Based Compensation',
            'Share-Based Compensation',
            'Stock Based Compensation'
        ]);
        const cashSeries = firstSeriesMatch(balance, [
            'Cash And Short-Term Investments',
            'Cash And Cash Equivalents',
            'Cash & Cash Equivalents',
            'Cash & Short-Term Investments'
        ]);
        const debtSeries = firstSeriesMatch(balance, [
            'Total Debt',
            'Long-Term Debt',
            'Short-Term Debt',
            'Current Portion Of Long-Term Debt'
        ]);
        const ebitdaSeries = firstSeriesMatch(income, [
            'EBITDA',
            'Normalized EBITDA',
            'Ebitda',
            'Ebitda Excluding MAC'
        ]);

        const revenueTTM = annualizeSeries(revenueSeries) * statementScale;
        let ebitdaTTM = annualizeSeries(ebitdaSeries) * statementScale;
        const revenuePriorTTM = annualizeSeries(revenueSeries.slice(4)) * statementScale;
        const netIncomeTTM = annualizeSeries(netIncomeSeries) * statementScale;
        const netIncomePriorTTM = annualizeSeries(netIncomeSeries.slice(4)) * statementScale;
        
        let ocfTTM = annualizeSeries(ocfSeries) * statementScale;
        let capexTTM = Math.abs(annualizeSeries(capexSeries) * statementScale || 0);

        // --- WORLD CLASS ANALYST: CURRENCY NORMALIZATION ---
        let impliedFxRate = 1.0;
        let isFxApplied = false;
        if (epsTTM > 0 && netIncomeTTM > 0 && sharesOut > 0) {
            const usdNetIncome = epsTTM * sharesOut;
            const ratio = usdNetIncome / netIncomeTTM;
            if (ratio < 0.8 || ratio > 1.2) {
                impliedFxRate = ratio; // Converts local financials to USD
                isFxApplied = true;
            }
        }

        // --- REAL-TIME FX API FALLBACK ---
        if (!isFxApplied && qData && qData.currency) {
            const statementCurrency = qData.currency.toUpperCase();
            let quoteCurrency = (fData.currency || 'USD').toUpperCase();
            if (symbol.endsWith('.BK')) quoteCurrency = 'THB';
            
            if (statementCurrency !== quoteCurrency && statementCurrency !== 'USD') {
                try {
                    const YF = require('yahoo-finance2').default;
                    const yf = new YF({ suppressNotices: ['yahooSurvey'] });
                    const fxTicker = `${statementCurrency}${quoteCurrency}=X`;
                    const fxQuote = await yf.quote(fxTicker);
                    if (fxQuote && fxQuote.regularMarketPrice) {
                        impliedFxRate = fxQuote.regularMarketPrice;
                        isFxApplied = true;
                        console.log(`[FX Fallback] ${symbol}: Used Real-Time API for ${fxTicker} = ${impliedFxRate}`);
                    }
                } catch (fxError) {
                    console.warn(`[FX Fallback] Failed to fetch real-time FX for ${symbol} (${statementCurrency} to ${quoteCurrency}):`, fxError.message);
                }
            }
        }

        ocfTTM *= impliedFxRate;
        capexTTM *= impliedFxRate;
        ebitdaTTM *= impliedFxRate;

        // --- WORLD CLASS ANALYST: STRICT FCF CALCULATION ---
        let strictFcfTTM = 0;
        const fcfSeries = firstSeriesMatch(cashflow, ['Free Cash Flow']);
        const fcfFromStatement = annualizeSeries(fcfSeries) * statementScale * impliedFxRate;

        if (Number.isFinite(ocfTTM) && ocfTTM > 0) {
            if (capexTTM > 0) {
                strictFcfTTM = ocfTTM - capexTTM;
            } else if (fcfFromStatement && !isNaN(fcfFromStatement) && fcfFromStatement !== 0) {
                strictFcfTTM = fcfFromStatement;
                // Keep capex consistent so fcfPerShare (= ocf - capex) matches the statement FCF.
                capexTTM = Math.max(0, ocfTTM - fcfFromStatement);
                console.warn(`[DCF] ${symbol} used Free Cash Flow from statement due to missing CapEx.`);
            } else {
                strictFcfTTM = ocfTTM * 0.70; // Hard fallback for asset-heavy firms if capex missing
                capexTTM = ocfTTM * 0.30; // previously left at 0, so the DCF used 100% of OCF as FCF
                console.warn(`[DCF] ${symbol} CapEx missing, applying 30% margin fallback.`);
            }
        } else {
            strictFcfTTM = parseMetricNumber(fData.freeCashFlow) || fcfFromStatement || 0;
            ocfTTM = strictFcfTTM > 0 ? strictFcfTTM * 1.2 : 0; // Rough proxy if completely missing
            capexTTM = strictFcfTTM > 0 ? strictFcfTTM * 0.2 : 0;
        }

        // Subtract SBC for conservatism
        const sbcTTM = annualizeSeries(sbcSeries) * statementScale * impliedFxRate;
        if (Number.isFinite(sbcTTM) && sbcTTM > 0) {
            strictFcfTTM -= sbcTTM;
            ocfTTM -= sbcTTM;
        }

        const hasActualCashFlow = Array.isArray(ocfSeries) && ocfSeries.map(parseMetricNumber).some(Number.isFinite);
        if (strictFcfTTM <= 0 && epsTTM > 0 && !hasActualCashFlow) {
            strictFcfTTM = epsTTM * sharesOut * 0.70;
            ocfTTM = strictFcfTTM * 1.2;
            capexTTM = strictFcfTTM * 0.2;
        }

        let ocfPerShare = sharesOut > 1 ? ocfTTM / sharesOut : ocfTTM;
        let capexPerShare = sharesOut > 1 ? capexTTM / sharesOut : capexTTM;
        let fcfPerShare = ocfPerShare - capexPerShare;

        const fcfPriorTTM = NaN; // Omit for strict calculation simplicity

        const revenueTtmGrowth = revenueTTM > 0 && revenuePriorTTM > 0 ? (revenueTTM / revenuePriorTTM) - 1 : NaN;
        const earningsTtmGrowth = netIncomeTTM > 0 && netIncomePriorTTM > 0 ? (netIncomeTTM / netIncomePriorTTM) - 1 : NaN;
        const fcfGrowth = strictFcfTTM > 0 && fcfPriorTTM > 0 ? (strictFcfTTM / fcfPriorTTM) - 1 : NaN;

        const growthCandidates = [
            revenueTtmGrowth,
            earningsTtmGrowth,
            fcfGrowth,
            revenueGrowth,
            earningsGrowth
        ].filter((v) => Number.isFinite(v));

        const blendedGrowth = growthCandidates.length > 0
            ? growthCandidates.reduce((a, b) => a + b, 0) / growthCandidates.length
            : 0.06;

        const growthMedian = median(growthCandidates);
        const positiveGrowth = Math.max(0.02, clampNumber(Number.isFinite(growthMedian) ? growthMedian : blendedGrowth, -0.04, 0.50));

        const roeScore = clampNumber((Number.isFinite(returnOnEquity) ? returnOnEquity : 0) / 0.25, 0, 1.25);
        const marginScore = clampNumber((Number.isFinite(operatingMargins) ? operatingMargins : 0) / 0.20, 0, 1.25);
        const liquidityScore = currentRatio > 0 ? clampNumber((currentRatio - 0.8) / 1.8, 0, 1) : 0.55;
        const leverageScore = debtToEquity > 0 ? clampNumber(1 - (Math.log1p(debtToEquity) / Math.log1p(6)), 0, 1) : 0.55;
        const qualityScore = clampNumber(
            (0.35 * roeScore) + (0.35 * marginScore) + (0.15 * liquidityScore) + (0.15 * leverageScore),
            0,
            1
        );

        const debtAmount = (debtSeries.length > 0 ? debtSeries[0] : 0) * statementScale * impliedFxRate;
        const cashAmount = (cashSeries.length > 0 ? cashSeries[0] : 0) * statementScale * impliedFxRate;
        const netCashPerShare = sharesOut > 0 ? (cashAmount - debtAmount) / sharesOut : 0;
        const debtWeight = marketCap > 0 && debtAmount > 0 ? clampNumber(debtAmount / (debtAmount + marketCap), 0, 0.35) : 0;
        const effectiveBeta = clampNumber(1 + ((beta - 1) * 0.35), 0.85, 1.45);

        // Emerging Market Adjustments for Thai stocks (e.g. .BK ticker)
        let adjustedRiskFree = riskFreeRate;
        let countryRiskPremium = 0;
        if (symbol.endsWith('.BK')) {
            if (riskFreeRate === 0.042) {
                adjustedRiskFree = 0.028; // Standard Thai 10Y Bond Yield baseline (approx 2.8%)
            }
            countryRiskPremium = 0.015; // 1.5% Country Risk Premium (CRP) for Thailand
        }

        const sizePremium = marketCap > 0
            ? (marketCap < 10e9 ? 0.012 : marketCap < 50e9 ? 0.008 : marketCap < 200e9 ? 0.005 : marketCap < 1e12 ? 0.003 : marketCap < 2e12 ? 0.000 : -0.005)
            : 0.008;
        const betaPenalty = clampNumber((effectiveBeta - 1) * 0.010, -0.003, 0.014);
        const leveragePenalty = debtToEquity > 0 ? clampNumber(Math.log1p(debtToEquity) / Math.log1p(8) * 0.008, 0, 0.014) : 0;
        const qualityBonus = clampNumber((qualityScore - 0.5) * 0.015, -0.007, 0.012);
        const costOfEquity = adjustedRiskFree + (effectiveBeta * sectorERP) + countryRiskPremium + sizePremium + betaPenalty + leveragePenalty - qualityBonus;
        const afterTaxDebtCost = clampNumber(adjustedRiskFree + 0.02 + leveragePenalty, 0.04, 0.09) * 0.79;
        
        // Dynamic WACC discount rate range: 9.0% - 15% to support blue chips as well as higher risk emerging markets
        const discountRate = clampNumber((costOfEquity * (1 - debtWeight)) + (afterTaxDebtCost * debtWeight), 0.090, 0.150);
        const terminalGrowth = clampNumber(Math.max(0.018, adjustedRiskFree * 0.45), 0.015, 0.030);

        const growthBoost = clampNumber((positiveGrowth * 0.85) + (qualityScore * 0.035) - (betaPenalty * 0.65) - (leveragePenalty * 0.5), 0.015, 0.55);

        function stockClassFromMetrics(eps, fcf, yieldPct, growth, quality) {
            if (eps < 0 && fcf > 0) return 'Turnaround';
            if (yieldPct >= 0.025) return 'Dividend';
            if (growth >= 0.30 || (growth >= 0.20 && quality >= 0.70)) return 'Hyper Growth';
            if (growth >= 0.12 || quality >= 0.65) return 'Quality Growth';
            if (growth >= 0.07) return 'Growth';
            return 'Value';
        }

        const stockClass = stockClassFromMetrics(epsTTM, strictFcfTTM, dividendYield, blendedGrowth, qualityScore);
        const growthCeiling = stockClass === 'Hyper Growth' ? 1.50 : stockClass === 'Quality Growth' ? 0.30 : stockClass === 'Growth' ? 0.20 : stockClass === 'Dividend' ? 0.08 : 0.12;
        const startGrowth = clampNumber(Math.max(growthBoost, 0.02), 0.02, growthCeiling);
        const midGrowth = Math.max(terminalGrowth + 0.008, startGrowth * 0.65);

        let dcfValStr = 'N/A', dcfColor = 'neutral', dcfValueFinal = 0;
        let pegValStr = 'N/A', pegColor = 'neutral', pegValueFinal = 0, pegMeta = null;
        let evEbitdaValStr = 'N/A', evEbitdaColor = 'neutral', evEbitdaValueFinal = 0, evEbitdaMeta = null;

        if (fcfPerShare > 0) {
            const baseDcf = calculateDCF({
                ocfPerShare,
                capexPerShare,
                nearGrowth: startGrowth,
                discountRate,
                terminalGrowth,
                netCashPerShare,
                years: 3,
                sectorName
            });
            const bullDcf = calculateDCF({
                ocfPerShare,
                capexPerShare,
                nearGrowth: clampNumber(startGrowth + 0.04, 0.02, 1.50),
                discountRate: clampNumber(discountRate - 0.007, 0.065, 0.16),
                terminalGrowth: clampNumber(terminalGrowth + 0.003, 0.018, 0.030),
                netCashPerShare,
                years: 3,
                sectorName
            });
            const bearDcf = calculateDCF({
                ocfPerShare,
                capexPerShare,
                nearGrowth: clampNumber(startGrowth - 0.05, 0.01, startGrowth),
                discountRate: clampNumber(discountRate + 0.010, 0.080, 0.18),
                terminalGrowth: clampNumber(terminalGrowth - 0.002, 0.015, 0.030),
                netCashPerShare,
                years: 3,
                sectorName
            });
            const dcfValue = baseDcf.value;
            if (dcfValue > 0 && isFinite(dcfValue)) {
                dcfValueFinal = dcfValue;
                dcfValStr = `$${dcfValue.toFixed(2)}`;
                dcfColor = dcfValue > safePrice ? 'bullish' : 'bearish';
                var dcfRange = {
                    base: dcfValue,
                    bull: bullDcf.value,
                    bear: bearDcf.value
                };
            }
        }

        const forwardEps = epsForwardInput > 0
            ? epsForwardInput
            : (epsTTM > 0 ? epsTTM * (1 + clampNumber(startGrowth, 0, 0.25)) : 0);
        const marketPE = forwardPE > 0 ? forwardPE : (trailingPE > 0 ? trailingPE : (epsTTM > 0 ? safePrice / epsTTM : 0));

        const pegGrowthRate = clampNumber(Math.max(startGrowth, positiveGrowth, terminalGrowth + 0.01), 0.01, 1.50); // Allow up to 150% growth
        const pegResult = calculatePEGValuation({
            forwardEps,
            growthRate: pegGrowthRate,
            marketPE,
            sectorMedianPE,
            qualityScore,
            effectiveBeta,
            safePrice
        });
        if (pegResult) {
            pegValueFinal = pegResult.value;
            pegValStr = `$${pegResult.value.toFixed(2)}`;
            pegColor = pegResult.color;
            pegMeta = {
                currentPeg: pegResult.currentPeg,
                targetPeg: pegResult.targetPeg,
                fairMultiple: pegResult.fairMultiple,
                growthRate: pegGrowthRate
            };
        }

        const netDebt = debtAmount - cashAmount;
        let evEbitdaModelName = 'EV/EBITDA Valuation';
        let targetEvEbitda = 15;
        let isFinancial = ['Financial Services', 'Banks', 'Insurance'].some(s => sectorName.includes(s));
        
        if (isFinancial) {
            evEbitdaModelName = 'Historical P/E Valuation';
            // Use P/E for financials. Fallback to sector median or 12x.
            let targetPE = sectorMedianPE > 0 ? sectorMedianPE : 12;
            const forwardEpsCalc = epsForwardInput > 0 ? epsForwardInput : epsTTM;
            if (forwardEpsCalc > 0) {
                const peValue = forwardEpsCalc * targetPE;
                if (peValue > 0 && isFinite(peValue)) {
                    evEbitdaValueFinal = peValue;
                    evEbitdaValStr = `$${peValue.toFixed(2)}`;
                    evEbitdaColor = peValue > safePrice ? 'bullish' : 'bearish';
                    evEbitdaMeta = { targetMultiple: targetPE, metric: 'EPS', metricValue: forwardEpsCalc, title: evEbitdaModelName };
                }
            } else {
                evEbitdaValStr = 'N/A (Neg EPS)';
            }
        } else if (ebitdaTTM <= 0 && (stockClass.includes('Growth') || revenueTTM > 0)) {
            evEbitdaModelName = 'P/S Valuation';
            // Use P/S for loss-making startups
            let targetPS = 2; // Default
            if (revenueTtmGrowth > 0) {
                targetPS = clampNumber(2 + (revenueTtmGrowth * 30), 2, 60);
            }
            
            if (revenueTTM > 0 && sharesOut > 0) {
                const psValue = (revenueTTM * targetPS) / sharesOut;
                if (psValue > 0 && isFinite(psValue)) {
                    evEbitdaValueFinal = psValue;
                    evEbitdaValStr = `$${psValue.toFixed(2)}`;
                    evEbitdaColor = psValue > safePrice ? 'bullish' : 'bearish';
                    evEbitdaMeta = { targetMultiple: targetPS, metric: 'Revenue', metricValue: revenueTTM, title: evEbitdaModelName };
                }
            } else {
                evEbitdaValStr = 'N/A (Missing Rev)';
            }
        } else {
            // Standard EV/EBITDA
            if (['Technology', 'Healthcare'].some(s => sectorName.includes(s))) targetEvEbitda = 18;
            else if (['Energy', 'Basic Materials'].some(s => sectorName.includes(s))) targetEvEbitda = 10;
            else if (['Consumer Defensive', 'Utilities'].some(s => sectorName.includes(s))) targetEvEbitda = 13;
            else if (['Consumer Cyclical', 'Industrials'].some(s => sectorName.includes(s))) targetEvEbitda = 14;

            if (ebitdaTTM > 0 && sharesOut > 0) {
                const impliedEV = ebitdaTTM * targetEvEbitda;
                const impliedEquityValue = impliedEV - netDebt;
                const evEbitdaValue = impliedEquityValue / sharesOut;
                
                if (evEbitdaValue > 0 && isFinite(evEbitdaValue)) {
                    evEbitdaValueFinal = evEbitdaValue;
                    evEbitdaValStr = `$${evEbitdaValue.toFixed(2)}`;
                    evEbitdaColor = evEbitdaValue > safePrice ? 'bullish' : 'bearish';
                    evEbitdaMeta = { targetMultiple: targetEvEbitda, ebitda: ebitdaTTM, netDebt, title: evEbitdaModelName };
                }
            } else if (ebitdaTTM <= 0) {
                evEbitdaValStr = 'N/A (Neg EBITDA)';
            } else {
                evEbitdaValStr = 'N/A (Missing EBITDA)';
            }
        }

        // Graham Number calculation removed.

        // --- WORLD CLASS ANALYST: IMPLIED VALUATION SANITY CHECK ---
        const forwardEpsCalc = epsForwardInput > 0 ? epsForwardInput : epsTTM;
        let dcfWarning = null;
        if (dcfValueFinal > 0 && forwardEpsCalc > 0) {
            const impliedPE = dcfValueFinal / forwardEpsCalc;
            if (impliedPE > 35 && ['Semiconductors', 'Manufacturing', 'Hardware'].some(s => sectorName.includes(s)) && stockClass !== 'Hyper Growth') {
                dcfValueFinal = 35 * forwardEpsCalc; // Aggressive throttle
                dcfValStr = `$${dcfValueFinal.toFixed(2)}`;
                dcfWarning = "Valuation capped: Fundamental metrics detached from historical averages. Implied P/E exceeded 35x limit for mature hardware/foundry.";
            }
        }

        const modelValues = [dcfValueFinal, pegValueFinal, evEbitdaValueFinal].filter((v) => v > 0);
        const modelMedian = median(modelValues);
        const modelSpread = modelValues.length > 1 && Number.isFinite(modelMedian) ? (Math.max(...modelValues) - Math.min(...modelValues)) / Math.max(modelMedian, 0.01) : 0.5;
        const dataCoverage = [
            strictFcfTTM > 0,
            epsTTM > 0,
            bookValue > 0,
            pegValueFinal > 0,
            cashAmount > 0 || debtAmount > 0
        ].filter(Boolean).length / 5;
        const confidenceRaw = clampNumber((0.45 * qualityScore) + (0.30 * clampNumber(1 - (modelSpread / 1.5), 0, 1)) + (0.25 * dataCoverage), 0, 1);

        let targetSource = 'Balanced blend (DCF 50%, PEG 20%, EV/EBITDA 30%)';
        let weights = { dcf: 0.50, peg: 0.20, evEbitda: 0.30 };
        
        if (isFinancial) {
            targetSource = 'Financial blend (Historical P/E 70%, PEG 30%)';
            weights = { dcf: 0.0, peg: 0.30, evEbitda: 0.70 };
        } else if (stockClass === 'Dividend') {
            targetSource = 'Quality income blend (DCF 50%, PEG 20%, Multiples 30%)';
            weights = { dcf: 0.50, peg: 0.20, evEbitda: 0.30 };
        } else if (stockClass === 'Turnaround') {
            targetSource = 'Turnaround blend (DCF 60%, PEG 10%, Multiples 30%)';
            weights = { dcf: 0.60, peg: 0.10, evEbitda: 0.30 };
        } else if (stockClass === 'Hyper Growth') {
            if (strictFcfTTM <= 0) {
                targetSource = 'Hyper-Growth blend (PEG 60%, P/S 40%, DCF 0%)';
                weights = { dcf: 0.0, peg: 0.60, evEbitda: 0.40 };
            } else {
                targetSource = 'Hyper-Growth blend (DCF 40%, PEG 40%, Multiples 20%)';
                weights = { dcf: 0.40, peg: 0.40, evEbitda: 0.20 };
            }
        } else if (stockClass === 'Growth' || stockClass === 'Quality Growth') {
            targetSource = 'Quality growth blend (DCF 45%, PEG 40%, Multiples 15%)';
            weights = { dcf: 0.45, peg: 0.40, evEbitda: 0.15 };
        }

        const reliability = (value) => {
            if (!value || !Number.isFinite(value) || value <= 0) return 0;
            const ratio = value / safePrice;
            if (ratio > 8 || ratio < 0.15) return 0.35;
            if (ratio > 4 || ratio < 0.30) return 0.65;
            if (ratio > 2.5 || ratio < 0.45) return 0.85;
            return 1;
        };

        const activeWeights = [];
        const weightedModels = [
            { key: 'dcf', value: dcfValueFinal, weight: weights.dcf || 0 },
            { key: 'peg', value: pegValueFinal, weight: weights.peg || 0 },
            { key: 'evEbitda', value: evEbitdaValueFinal, weight: weights.evEbitda || 0 }
        ].map((m) => {
            const rel = reliability(m.value);
            const effectiveWeight = m.weight > 0 && rel > 0 ? m.weight * rel : 0;
            if (effectiveWeight > 0) activeWeights.push(effectiveWeight);
            return { ...m, effectiveWeight };
        });

        const totalWeight = activeWeights.reduce((a, b) => a + b, 0);
        let intrinsicValue = safePrice * 1.02;
        if (totalWeight > 0) {
            const weightedSum = weightedModels.reduce((sum, m) => sum + (m.value > 0 ? m.value * m.effectiveWeight : 0), 0);
            intrinsicValue = weightedSum / totalWeight;
        }

        if (sectorTAM > 0 && intrinsicValue > 0 && sharesOut > 0 && marketCap < 500e9) {
            const impliedMarketCap = intrinsicValue * sharesOut;
            const tamShare = impliedMarketCap / sectorTAM;
            if (tamShare > 0.75) {
                intrinsicValue *= clampNumber(Math.sqrt(0.75 / tamShare), 0.7, 1);
                targetSource += ' | TAM sanity checked';
            }
        }

        if (!Number.isFinite(intrinsicValue) || intrinsicValue <= 0) {
            intrinsicValue = safePrice;
            targetSource = 'No data available';
        }

        const discountToIntrinsic = intrinsicValue > 0 ? (intrinsicValue - safePrice) / intrinsicValue : 0;
        const convictionScore = confidenceRaw >= 0.70 ? 'High' : confidenceRaw <= 0.45 ? 'Low' : 'Medium';
        res.json({
            intrinsicValue: intrinsicValue,
            discount: discountToIntrinsic,
            models: {
                dcf: { valueStr: dcfValStr, color: dcfColor, rawValue: dcfValueFinal, range: dcfRange || null, warning: dcfWarning },
                peg: { valueStr: pegValStr, color: pegColor, rawValue: pegValueFinal, meta: pegMeta },
                evEbitda: { valueStr: evEbitdaValStr, color: evEbitdaColor, rawValue: evEbitdaValueFinal, meta: evEbitdaMeta }
            },
            intrinsic: intrinsicValue,
            targetSource,
            safePrice,
            stockClass,
            dynamicMoS: clampNumber(
                intrinsicValue > safePrice ? Math.min(0.30, 0.10 + ((intrinsicValue - safePrice) / intrinsicValue) * 0.5) : 0.12,
                0.08,
                0.30
            ),
            convictionScore
        });
    } catch (e) {
        console.error('Valuation API Error:', e.message);
        res.json({
            error: e.message,
            dcf: { value: 'N/A', color: 'neutral' },
            peg: { value: 'N/A', color: 'neutral' },
            pe: { value: 'N/A', color: 'neutral' },
            intrinsic: parseMetricNumber(req.body.price) || 0,
            targetSource: 'N/A',
            safePrice: parseMetricNumber(req.body.price) || 0,
            stockClass: 'N/A',
            dynamicMoS: 0.15,
            convictionScore: 'Low'
        });
    }
});
// --- FX / Exchange Rate API ---
app.get('/api/fx', async (req, res) => {
    try {
        const { from, to } = req.query;
        if (!from || !to) {
            return res.status(400).json({ error: 'Missing from or to currency parameters' });
        }
        if (!isValidCurrency(from) || !isValidCurrency(to)) {
            return res.status(400).json({ error: 'Currencies must be 3-letter codes' });
        }
        
        const fromUpper = from.toUpperCase();
        const toUpper = to.toUpperCase();
        
        if (fromUpper === toUpper) {
            return res.json({ rate: 1.0, from: fromUpper, to: toUpper });
        }

        const YF = require('yahoo-finance2').default;
        const yf = new YF({ suppressNotices: ['yahooSurvey'] });
        const fxTicker = `${fromUpper}${toUpper}=X`;
        
        const fxQuote = await yf.quote(fxTicker);
        if (fxQuote && fxQuote.regularMarketPrice) {
            return res.json({ 
                rate: fxQuote.regularMarketPrice, 
                from: fromUpper, 
                to: toUpper,
                timestamp: fxQuote.regularMarketTime || new Date()
            });
        } else {
             return res.status(404).json({ error: `Exchange rate for ${fxTicker} not found` });
        }
    } catch (e) {
        console.error('FX API Error:', e.message);
        res.status(500).json({ error: 'Failed to fetch exchange rate' });
    }
});

// --- News API ---
app.get('/api/news', requireSymbol(), async (req, res) => {
    try {
        const symbol = req.query.symbol;
        
        let fetchSymbol = symbol;
        if (symbol.endsWith('.BK')) {
            fetchSymbol = symbol; // Yahoo/Google uses .BK too
        }

        const YF = require('yahoo-finance2').default;
        const yf = new YF();
        
        let allNews = [];

        // 1. Fetch from Yahoo Finance
        try {
            const result = await yf.search(fetchSymbol, { newsCount: 15 });
            if (result && result.news) {
                const yfNews = result.news.map(n => ({
                    title: n.title,
                    publisher: n.publisher || 'Yahoo Finance',
                    link: n.link,
                    time: n.providerPublishTime,
                    thumbnail: n.thumbnail && n.thumbnail.resolutions ? n.thumbnail.resolutions[0].url : null
                }));
                allNews.push(...yfNews);
            }
        } catch (e) {
            console.error('Yahoo News Error:', e.message);
        }

        // 2. Fetch from Google News RSS (Covers TradingView, Bloomberg, Reuters, etc.)
        try {
            const Parser = require('rss-parser');
            const parser = new Parser();
            // Search for reports/documents across major sites including tradingview
            const query = encodeURIComponent(`${fetchSymbol} stock (report OR document OR analysis OR earnings) (site:tradingview.com OR site:bloomberg.com OR site:reuters.com OR site:cnbc.com OR site:seekingalpha.com)`);
            const feed = await parser.parseURL(`https://news.google.com/rss/search?q=${query}&hl=en-US&gl=US&ceid=US:en`);
            
            if (feed && feed.items) {
                const rssNews = feed.items.map(n => {
                    // Extract publisher from title like "Article Title - Publisher Name"
                    let publisher = 'Global News';
                    let title = n.title;
                    const parts = n.title.split(' - ');
                    if (parts.length > 1) {
                        publisher = parts.pop();
                        title = parts.join(' - ');
                    }
                    return {
                        title: title,
                        publisher: publisher,
                        link: n.link,
                        time: n.pubDate || new Date().toISOString(),
                        thumbnail: null // RSS doesn't usually provide easy thumbnails
                    };
                });
                allNews.push(...rssNews);
            }
        } catch (e) {
            console.error('Google News RSS Error:', e.message);
        }

        if (allNews.length === 0) {
            return res.json([]);
        }
        
        // Filter for documents, reports, earnings, filings, analysis
        const keywords = ['report', 'earnings', 'filing', 'document', 'form', '10-k', '10-q', '8-k', 'results', 'transcript', 'update', 'sec', 'analysis', 'research'];
        let filteredNews = allNews.filter(n => {
            const title = (n.title || '').toLowerCase();
            return keywords.some(k => title.includes(k));
        });

        // If filtering leaves nothing, just take the raw
        if (filteredNews.length === 0) {
            filteredNews = allNews;
        }

        // Remove duplicates by title
        const seen = new Set();
        let uniqueNews = [];
        for (const item of filteredNews) {
            if (!seen.has(item.title)) {
                seen.add(item.title);
                uniqueNews.push(item);
            }
        }

        // Sort by date descending
        uniqueNews.sort((a, b) => new Date(b.time) - new Date(a.time));

        // Limit to 5
        const finalNews = uniqueNews.slice(0, 5);
        
        res.json(finalNews);
    } catch (e) {
        console.error('News API Error:', e.message);
        res.status(500).json({ error: e.message });
    }
});

// --- SEC Filings API ---
app.get('/api/sec-filings', requireSymbol(), async (req, res) => {
    try {
        const symbol = req.query.symbol;
        
        if (symbol.endsWith('.BK')) {
            return res.json([]);
        }

        const YF = require('yahoo-finance2').default;
        const yf = new YF({ suppressNotices: ['yahooSurvey'] });
        
        let filings = [];

        // 1. Try Yahoo Finance
        try {
            const result = await yf.quoteSummary(symbol, { modules: ['secFilings'] });
            if (result && result.secFilings && Array.isArray(result.secFilings)) {
                filings = result.secFilings
                    .filter(f => f.title && f.edgarUrl)
                    .map(f => ({
                        type: f.type || 'SEC',
                        title: f.title,
                        edgarUrl: f.edgarUrl,
                        date: f.date
                    }));
            }
        } catch (yfErr) {
            console.warn(`[SEC Filings] Yahoo Finance query failed for ${symbol}: ${yfErr.message}. Trying Google RSS fallback.`);
        }

        // 2. If Yahoo Finance fails or returns empty, fall back to Google News RSS
        if (filings.length === 0) {
            try {
                const Parser = require('rss-parser');
                const parser = new Parser();
                const cleanSymbol = symbol.replace('.BK', '');
                const query = encodeURIComponent(`site:sec.gov/Archives/edgar/data "${cleanSymbol}" (10-K OR 10-Q OR 8-K)`);
                const feed = await parser.parseURL(`https://news.google.com/rss/search?q=${query}&hl=en-US&gl=US&ceid=US:en`);
                
                if (feed && feed.items) {
                    filings = feed.items.map(item => {
                        let rawTitle = item.title.replace(' - SEC.gov', '').trim();
                        let type = 'FILING';
                        
                        // Infer filing type from title
                        const titleLower = rawTitle.toLowerCase();
                        if (titleLower.includes('10-k') || titleLower.includes('10k')) {
                            type = '10-K';
                        } else if (titleLower.includes('10-q') || titleLower.includes('10q')) {
                            type = '10-Q';
                        } else if (titleLower.includes('8-k') || titleLower.includes('8k')) {
                            type = '8-K';
                        }
                        
                        // Clean up title
                        let displayTitle = rawTitle;
                        if (rawTitle.startsWith('EDGAR Filing Documents for')) {
                            displayTitle = `${symbol} SEC Filing (${rawTitle.replace('EDGAR Filing Documents for ', '')})`;
                        } else if (rawTitle.toLowerCase().startsWith(`${cleanSymbol.toLowerCase()}-`)) {
                            const datePart = rawTitle.substring(cleanSymbol.length + 1);
                            if (datePart.length === 8) {
                                const y = datePart.substring(0, 4);
                                const m = datePart.substring(4, 6);
                                const d = datePart.substring(6, 8);
                                displayTitle = `${symbol} SEC Report (${y}-${m}-${d})`;
                            }
                        }
                        
                        return {
                            type: type,
                            title: displayTitle,
                            edgarUrl: item.link,
                            date: item.pubDate || new Date().toISOString()
                        };
                    });
                }
            } catch (rssErr) {
                console.error(`[SEC Filings] Google RSS fallback failed: ${rssErr.message}`);
            }
        }

        // Sort by date descending and limit to 10
        filings.sort((a, b) => new Date(b.date) - new Date(a.date));
        res.json(filings.slice(0, 10));

    } catch (e) {
        console.error('SEC Filings API Error:', e.message);
        res.status(500).json({ error: e.message });
    }
});

if (require.main === module) {
    app.listen(PORT, () => console.log(`Local App & Proxy Server running at http://localhost:${PORT}`));
}

app.use((err, req, res, next) => {
    if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
        return res.status(400).json({
            success: false,
            message: 'Invalid JSON body'
        });
    }

    return next(err);
});

// Last-resort handler: always answer JSON instead of Express's HTML error page.
app.use((err, req, res, next) => {
    console.error('Unhandled error:', err && err.message);
    if (res.headersSent) return next(err);
    return res.status(err.status || 500).json({ error: 'Internal server error' });
});

module.exports = app;
