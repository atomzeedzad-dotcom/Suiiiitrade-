const db = require('../config/db');
const fs = require('fs');
const path = require('path');
const { allowLocalFallback, persistentStorageRequiredMessage } = require('../config/storageMode');
const { SYMBOL_RE } = require('../middleware/validate');

const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function validationError(message) {
    const error = new Error(message);
    error.code = 'VALIDATION_ERROR';
    return error;
}

function todayIso() {
    return new Date().toISOString().split('T')[0];
}

function normalizeId(rawId, prefix) {
    if (rawId === undefined || rawId === null || rawId === '') {
        return { id: prefix + Date.now() + Math.random().toString(36).substring(2, 7), isNew: true };
    }
    const id = String(rawId);
    if (!ID_RE.test(id)) throw validationError('Invalid id');
    return { id, isNew: false };
}

function normalizeDate(rawDate) {
    const date = String(rawDate || todayIso());
    if (!DATE_RE.test(date) || Number.isNaN(new Date(date + 'T00:00:00Z').getTime())) {
        throw validationError('Invalid date (expected YYYY-MM-DD)');
    }
    return date;
}

function normalizeRate(rawRate) {
    const rate = rawRate === undefined || rawRate === null || rawRate === '' ? 35.0 : Number(rawRate);
    if (!Number.isFinite(rate) || rate <= 0 || rate > 1000) throw validationError('Invalid exchange rate');
    return rate;
}

function normalizeTransaction(txn) {
    if (!txn || typeof txn !== 'object') throw validationError('Invalid transaction');
    const { id, isNew } = normalizeId(txn.id, 'txn_');
    const symbol = String(txn.symbol || '').trim().toUpperCase();
    if (!SYMBOL_RE.test(symbol)) throw validationError('Invalid symbol');
    const type = String(txn.type || 'BUY').trim().toUpperCase();
    if (type !== 'BUY' && type !== 'SELL') throw validationError('Type must be BUY or SELL');
    const qty = Number(txn.qty);
    if (!Number.isFinite(qty) || qty <= 0) throw validationError('Quantity must be greater than 0');
    const price = Number(txn.price || 0);
    if (!Number.isFinite(price) || price < 0) throw validationError('Price must be 0 or more');
    return { id, isNew, symbol, type, qty, price, date: normalizeDate(txn.date), rate: normalizeRate(txn.rate) };
}

function normalizeRepatriation(rep) {
    if (!rep || typeof rep !== 'object') throw validationError('Invalid repatriation record');
    const { id, isNew } = normalizeId(rep.id, 'rep_');
    const amountUsd = Number(rep.amountUsd);
    if (!Number.isFinite(amountUsd) || amountUsd <= 0) throw validationError('Amount must be greater than 0');
    return { id, isNew, date: normalizeDate(rep.date), amountUsd, rate: normalizeRate(rep.rate) };
}

const dataDir = process.env.VERCEL
    ? '/tmp'
    : path.join(__dirname, '..', 'data');
const taxFile = path.join(dataDir, 'tax_data.json');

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
            const persistentError = new Error(persistentStorageRequiredMessage('Tax storage'));
            persistentError.code = 'PERSISTENT_STORAGE_REQUIRED';
            throw persistentError;
        }
        console.warn(`MySQL tax database unavailable, using local data/tax_data.json fallback: ${error.code || error.message || 'unknown error'}`);
        return;
    }
    throw error;
}

function ensureLocalStore() {
    if (!fs.existsSync(dataDir)) {
        fs.mkdirSync(dataDir, { recursive: true });
    }
    if (!fs.existsSync(taxFile)) {
        fs.writeFileSync(taxFile, '{}');
    }
}

function readLocalTaxData() {
    ensureLocalStore();
    return JSON.parse(fs.readFileSync(taxFile, 'utf8'));
}

function writeLocalTaxData(data) {
    ensureLocalStore();
    fs.writeFileSync(taxFile, JSON.stringify(data, null, 2));
}

function getLocalTaxData(userId) {
    const allData = readLocalTaxData();
    const userVal = allData[String(userId)] || { transactions: [], repatriations: [] };
    if (!userVal.transactions) userVal.transactions = [];
    if (!userVal.repatriations) userVal.repatriations = [];
    return userVal;
}

function saveLocalTransaction(userId, txn) {
    const allData = readLocalTaxData();
    const userKey = String(userId);
    const userVal = getLocalTaxData(userId);
    
    const newTxn = {
        id: txn.id,
        symbol: txn.symbol,
        type: txn.type,
        qty: txn.qty,
        price: txn.price,
        date: txn.date,
        rate: txn.rate
    };

    const idx = userVal.transactions.findIndex(t => t.id === newTxn.id);
    if (idx >= 0) {
        userVal.transactions[idx] = newTxn;
    } else {
        userVal.transactions.push(newTxn);
    }
    
    // Sort by date
    userVal.transactions.sort((a, b) => new Date(a.date) - new Date(b.date));

    allData[userKey] = userVal;
    writeLocalTaxData(allData);
    return userVal;
}

function deleteLocalTransaction(userId, id) {
    const allData = readLocalTaxData();
    const userKey = String(userId);
    const userVal = getLocalTaxData(userId);
    
    userVal.transactions = userVal.transactions.filter(t => t.id !== id);
    
    allData[userKey] = userVal;
    writeLocalTaxData(allData);
    return userVal;
}

function saveLocalRepatriation(userId, rep) {
    const allData = readLocalTaxData();
    const userKey = String(userId);
    const userVal = getLocalTaxData(userId);
    
    const newRep = {
        id: rep.id,
        date: rep.date,
        amountUsd: rep.amountUsd,
        rate: rep.rate
    };

    const idx = userVal.repatriations.findIndex(r => r.id === newRep.id);
    if (idx >= 0) {
        userVal.repatriations[idx] = newRep;
    } else {
        userVal.repatriations.push(newRep);
    }
    
    // Sort by date
    userVal.repatriations.sort((a, b) => new Date(a.date) - new Date(b.date));

    allData[userKey] = userVal;
    writeLocalTaxData(allData);
    return userVal;
}

function deleteLocalRepatriation(userId, id) {
    const allData = readLocalTaxData();
    const userKey = String(userId);
    const userVal = getLocalTaxData(userId);
    
    userVal.repatriations = userVal.repatriations.filter(r => r.id !== id);
    
    allData[userKey] = userVal;
    writeLocalTaxData(allData);
    return userVal;
}

// MySQL and Fallback Wrapper methods
async function getTaxDataForUser(userId) {
    try {
        const [txnRows] = await db.execute(
            `SELECT id, symbol, type, qty, price, date, rate FROM tax_transactions WHERE user_id = ? ORDER BY date ASC`,
            [userId]
        );
        const [repRows] = await db.execute(
            `SELECT id, date, amount_usd AS amountUsd, rate FROM tax_repatriations WHERE user_id = ? ORDER BY date ASC`,
            [userId]
        );
        return {
            transactions: txnRows.map(r => ({
                id: String(r.id),
                symbol: r.symbol,
                type: r.type,
                qty: Number(r.qty),
                price: Number(r.price),
                date: r.date,
                rate: Number(r.rate)
            })),
            repatriations: repRows.map(r => ({
                id: String(r.id),
                date: r.date,
                amountUsd: Number(r.amountUsd),
                rate: Number(r.rate)
            }))
        };
    } catch (e) {
        warnAboutFallback(e);
        return getLocalTaxData(userId);
    }
}

async function addOrUpdateTransaction(userId, rawTxn) {
    const txn = normalizeTransaction(rawTxn); // throws VALIDATION_ERROR -> 400
    const { id, isNew, symbol, type, qty, price, date, rate } = txn;
    try {
        // The dashboard always sends a client-generated id, so "has id" does not mean
        // "already exists". Update this user's row first; insert when nothing matched.
        let updated = 0;
        if (!isNew) {
            const [result] = await db.execute(
                `UPDATE tax_transactions SET symbol = ?, type = ?, qty = ?, price = ?, date = ?, rate = ? WHERE user_id = ? AND id = ?`,
                [symbol, type, qty, price, date, rate, userId, id]
            );
            updated = result.affectedRows || 0;
        }
        if (updated === 0) {
            await db.execute(
                `INSERT INTO tax_transactions (id, user_id, symbol, type, qty, price, date, rate) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                [id, userId, symbol, type, qty, price, date, rate]
            );
        }
        return getTaxDataForUser(userId);
    } catch (e) {
        if (e.code === 'ER_DUP_ENTRY') throw validationError('Transaction id already in use');
        warnAboutFallback(e);
        return saveLocalTransaction(userId, txn);
    }
}

async function removeTransaction(userId, id) {
    try {
        await db.execute(
            `DELETE FROM tax_transactions WHERE user_id = ? AND id = ?`,
            [userId, id]
        );
        return getTaxDataForUser(userId);
    } catch (e) {
        warnAboutFallback(e);
        return deleteLocalTransaction(userId, id);
    }
}

async function addOrUpdateRepatriation(userId, rawRep) {
    const rep = normalizeRepatriation(rawRep); // throws VALIDATION_ERROR -> 400
    const { id, isNew, date, amountUsd, rate } = rep;
    try {
        let updated = 0;
        if (!isNew) {
            const [result] = await db.execute(
                `UPDATE tax_repatriations SET date = ?, amount_usd = ?, rate = ? WHERE user_id = ? AND id = ?`,
                [date, amountUsd, rate, userId, id]
            );
            updated = result.affectedRows || 0;
        }
        if (updated === 0) {
            await db.execute(
                `INSERT INTO tax_repatriations (id, user_id, date, amount_usd, rate) VALUES (?, ?, ?, ?, ?)`,
                [id, userId, date, amountUsd, rate]
            );
        }
        return getTaxDataForUser(userId);
    } catch (e) {
        if (e.code === 'ER_DUP_ENTRY') throw validationError('Repatriation id already in use');
        warnAboutFallback(e);
        return saveLocalRepatriation(userId, rep);
    }
}

async function removeRepatriation(userId, id) {
    try {
        await db.execute(
            `DELETE FROM tax_repatriations WHERE user_id = ? AND id = ?`,
            [userId, id]
        );
        return getTaxDataForUser(userId);
    } catch (e) {
        warnAboutFallback(e);
        return deleteLocalRepatriation(userId, id);
    }
}

module.exports = {
    getTaxDataForUser,
    addOrUpdateTransaction,
    removeTransaction,
    addOrUpdateRepatriation,
    removeRepatriation
};
