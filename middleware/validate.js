// Input validation helpers for the market-data API.

// Tickers seen in this app: AAPL, BRK.B, PTT.BK, THB=X, GC=F, ^TNX, BTC-USD, XAUUSD
const SYMBOL_RE = /^[A-Za-z0-9^][A-Za-z0-9.\-=^]{0,19}$/;
const CURRENCY_RE = /^[A-Za-z]{3}$/;

function isValidSymbol(value) {
    return typeof value === 'string' && SYMBOL_RE.test(value.trim());
}

// Express middleware: validates req.query[field] (or req.body[field]) as a ticker.
function requireSymbol(field = 'symbol', source = 'query') {
    return function symbolValidator(req, res, next) {
        const container = source === 'body' ? req.body : req.query;
        const raw = container ? container[field] : undefined;
        if (raw === undefined || raw === null || raw === '') {
            return res.status(400).json({ error: `Missing ${field}` });
        }
        // No trimming/mutation: in Express 5 req.query is a re-parsed getter,
        // so the value must already be clean (the regex rejects whitespace).
        if (typeof raw !== 'string' || !SYMBOL_RE.test(raw)) {
            return res.status(400).json({ error: `Invalid ${field}` });
        }
        return next();
    };
}

function isValidCurrency(value) {
    return typeof value === 'string' && CURRENCY_RE.test(value);
}

module.exports = {
    SYMBOL_RE,
    isValidSymbol,
    requireSymbol,
    isValidCurrency
};
