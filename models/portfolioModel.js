const db = require('../config/db');
const fs = require('fs');
const path = require('path');
const { allowLocalFallback, persistentStorageRequiredMessage } = require('../config/storageMode');

const dataDir = process.env.VERCEL
    ? '/tmp'
    : path.join(__dirname, '..', 'data');
const portfoliosFile = path.join(dataDir, 'portfolios.json');

function databaseLooksUnavailable(error) {
    const unavailableCodes = new Set([
        'ECONNREFUSED',
        'ER_BAD_DB_ERROR',
        'ER_NO_SUCH_TABLE',
        'ER_ACCESS_DENIED_ERROR',
        'PROTOCOL_CONNECTION_LOST'
    ]);

    return unavailableCodes.has(error.code) || !error.message;
}

function warnAboutFallback(error) {
    if (databaseLooksUnavailable(error)) {
        if (!allowLocalFallback()) {
            const persistentError = new Error(persistentStorageRequiredMessage('Portfolio storage'));
            persistentError.code = 'PERSISTENT_STORAGE_REQUIRED';
            throw persistentError;
        }
        console.warn(`MySQL portfolio unavailable, using local data/portfolios.json fallback: ${error.code || error.message || 'unknown error'}`);
        return;
    }

    throw error;
}

function ensureLocalStore() {
    if (!fs.existsSync(dataDir)) {
        fs.mkdirSync(dataDir, { recursive: true });
    }

    if (!fs.existsSync(portfoliosFile)) {
        fs.writeFileSync(portfoliosFile, '{}');
    }
}

function readLocalPortfolios() {
    ensureLocalStore();
    return JSON.parse(fs.readFileSync(portfoliosFile, 'utf8'));
}

function writeLocalPortfolios(portfolios) {
    ensureLocalStore();
    fs.writeFileSync(portfoliosFile, JSON.stringify(portfolios, null, 2));
}

function toNumber(value, fallback = 0) {
    const num = Number(value);
    return Number.isFinite(num) ? num : fallback;
}

function normalizeHolding(holding) {
    return {
        symbol: String(holding.symbol || '').trim().toUpperCase(),
        name: String(holding.name || holding.symbol || '').trim(),
        qty: toNumber(holding.qty),
        price: toNumber(holding.price),
        avgBuyPrice: toNumber(holding.avgBuyPrice),
        origCurrency: String(holding.origCurrency || 'USD').trim().toUpperCase(),
        peRatio: toNumber(holding.peRatio),
        eps: toNumber(holding.eps),
        marketCap: toNumber(holding.marketCap),
        beta: toNumber(holding.beta),
        sector: String(holding.sector || 'Unknown').trim(),
        marketCapCat: String(holding.marketCapCat || 'Unknown').trim(),
        color: String(holding.color || '#b7ff00').trim()
    };
}

function normalizePortfolio(holdings) {
    if (!Array.isArray(holdings)) return [];

    return holdings
        .map(normalizeHolding)
        .filter(holding => holding.symbol && holding.qty > 0);
}

function rowToHolding(row) {
    return {
        symbol: row.symbol,
        name: row.name,
        qty: Number(row.qty),
        price: Number(row.price),
        avgBuyPrice: Number(row.avg_buy_price),
        origCurrency: row.orig_currency,
        peRatio: Number(row.pe_ratio),
        eps: Number(row.eps),
        marketCap: Number(row.market_cap),
        beta: Number(row.beta),
        sector: row.sector,
        marketCapCat: row.market_cap_cat,
        color: row.color
    };
}

function localGetPortfolio(userId, portfolioName = 'Main Portfolio') {
    const portfolios = readLocalPortfolios();
    const userVal = portfolios[String(userId)];
    if (!userVal) return [];
    if (Array.isArray(userVal)) {
        // old format migration
        return portfolioName === 'Main Portfolio' ? userVal : [];
    }
    const ports = userVal.portfolios || {};
    return ports[portfolioName] || [];
}

function localSavePortfolio(userId, holdings, portfolioName = 'Main Portfolio') {
    const portfolios = readLocalPortfolios();
    const userKey = String(userId);
    let userVal = portfolios[userKey];
    if (!userVal || Array.isArray(userVal)) {
        userVal = {
            activePortfolio: 'Main Portfolio',
            portfolios: {
                'Main Portfolio': Array.isArray(userVal) ? userVal : []
            }
        };
    }
    userVal.portfolios[portfolioName] = normalizePortfolio(holdings);
    portfolios[userKey] = userVal;
    writeLocalPortfolios(portfolios);
    return userVal.portfolios[portfolioName];
}

function localUpsertHolding(userId, holding, portfolioName = 'Main Portfolio') {
    const holdings = localGetPortfolio(userId, portfolioName);
    const nextHolding = normalizeHolding(holding);
    const existingIndex = holdings.findIndex(item => item.symbol === nextHolding.symbol);

    if (existingIndex >= 0) {
        holdings[existingIndex] = nextHolding;
    } else {
        holdings.push(nextHolding);
    }

    return localSavePortfolio(userId, holdings, portfolioName);
}

function localDeleteHolding(userId, symbol, portfolioName = 'Main Portfolio') {
    const holdings = localGetPortfolio(userId, portfolioName);
    const targetSymbol = String(symbol || '').trim().toUpperCase();
    const nextHoldings = holdings.filter(item => item.symbol !== targetSymbol);
    return localSavePortfolio(userId, nextHoldings, portfolioName);
}

async function getPortfolioListForUser(userId) {
    try {
        const [rows] = await db.execute(
            `SELECT DISTINCT portfolio_name FROM portfolio_holdings WHERE user_id = ? ORDER BY portfolio_name ASC`,
            [userId]
        );
        let list = rows.map(r => r.portfolio_name);
        if (list.length === 0) list = ['Main Portfolio'];
        return list;
    } catch (e) {
        const portfolios = readLocalPortfolios();
        const userVal = portfolios[String(userId)];
        if (!userVal) return ['Main Portfolio'];
        if (Array.isArray(userVal)) return ['Main Portfolio'];
        const list = Object.keys(userVal.portfolios || {});
        if (list.length === 0) return ['Main Portfolio'];
        return list;
    }
}

async function getPortfolioByUserId(userId, portfolioName = 'Main Portfolio') {
    try {
        const [rows] = await db.execute(
            `SELECT symbol, name, qty, price, avg_buy_price, orig_currency, pe_ratio, eps,
                    market_cap, beta, sector, market_cap_cat, color
               FROM portfolio_holdings
              WHERE user_id = ? AND portfolio_name = ?
              ORDER BY symbol ASC`,
            [userId, portfolioName]
        );

        return rows.map(rowToHolding);
    } catch (error) {
        warnAboutFallback(error);
        return localGetPortfolio(userId, portfolioName);
    }
}

async function savePortfolioForUser(userId, holdings, portfolioName = 'Main Portfolio') {
    const normalizedHoldings = normalizePortfolio(holdings);
    let connection;

    try {
        connection = await db.getConnection();
        await connection.beginTransaction();
        await connection.execute('DELETE FROM portfolio_holdings WHERE user_id = ? AND portfolio_name = ?', [userId, portfolioName]);

        for (const holding of normalizedHoldings) {
            await connection.execute(
                `INSERT INTO portfolio_holdings
                 (user_id, portfolio_name, symbol, name, qty, price, avg_buy_price, orig_currency, pe_ratio, eps,
                  market_cap, beta, sector, market_cap_cat, color)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    userId,
                    portfolioName,
                    holding.symbol,
                    holding.name,
                    holding.qty,
                    holding.price,
                    holding.avgBuyPrice,
                    holding.origCurrency,
                    holding.peRatio,
                    holding.eps,
                    holding.marketCap,
                    holding.beta,
                    holding.sector,
                    holding.marketCapCat,
                    holding.color
                ]
            );
        }

        await connection.commit();
        return normalizedHoldings;
    } catch (error) {
        if (connection) {
            await connection.rollback().catch(() => {});
        }
        warnAboutFallback(error);
        return localSavePortfolio(userId, normalizedHoldings, portfolioName);
    } finally {
        if (connection) {
            connection.release();
        }
    }
}

async function upsertHoldingForUser(userId, holding, portfolioName = 'Main Portfolio') {
    const existingPortfolio = await getPortfolioByUserId(userId, portfolioName);
    const nextHolding = normalizeHolding(holding);
    const existingIndex = existingPortfolio.findIndex(item => item.symbol === nextHolding.symbol);

    if (existingIndex >= 0) {
        existingPortfolio[existingIndex] = nextHolding;
    } else {
        existingPortfolio.push(nextHolding);
    }

    return savePortfolioForUser(userId, existingPortfolio, portfolioName);
}

async function deleteHoldingForUser(userId, symbol, portfolioName = 'Main Portfolio') {
    try {
        await db.execute(
            'DELETE FROM portfolio_holdings WHERE user_id = ? AND portfolio_name = ? AND symbol = ?',
            [userId, portfolioName, String(symbol || '').trim().toUpperCase()]
        );

        return getPortfolioByUserId(userId, portfolioName);
    } catch (error) {
        warnAboutFallback(error);
        return localDeleteHolding(userId, symbol, portfolioName);
    }
}

module.exports = {
    deleteHoldingForUser,
    getPortfolioByUserId,
    normalizePortfolio,
    savePortfolioForUser,
    upsertHoldingForUser,
    getPortfolioListForUser
};
