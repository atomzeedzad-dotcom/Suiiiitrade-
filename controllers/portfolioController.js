const {
    deleteHoldingForUser,
    getPortfolioByUserId,
    savePortfolioForUser,
    upsertHoldingForUser,
    getPortfolioListForUser
} = require('../models/portfolioModel');
const { isProductionRuntime } = require('../config/storageMode');

function errorDetail(error) {
    return isProductionRuntime() ? undefined : error.message;
}

// Returns the requested portfolio name, or null when it is not a short plain string.
function portfolioNameFrom(req) {
    const raw = req.query.portfolio;
    if (raw === undefined || raw === '') return 'Main Portfolio';
    if (typeof raw !== 'string') return null;
    const name = raw.trim();
    return name && name.length <= 80 ? name : null;
}

function invalidName(res) {
    return res.status(400).json({ success: false, message: 'Invalid portfolio name' });
}

async function getPortfolio(req, res) {
    try {
        const portfolioName = portfolioNameFrom(req);
        if (!portfolioName) return invalidName(res);
        const holdings = await getPortfolioByUserId(req.user.id, portfolioName);
        const portfolios = await getPortfolioListForUser(req.user.id);

        return res.json({
            success: true,
            holdings,
            portfolios,
            currentPortfolio: portfolioName
        });
    } catch (error) {
        return res.status(500).json({
            success: false,
            message: 'Could not load portfolio',
            error: errorDetail(error)
        });
    }
}

async function savePortfolio(req, res) {
    try {
        const portfolioName = portfolioNameFrom(req);
        if (!portfolioName) return invalidName(res);
        const holdings = await savePortfolioForUser(req.user.id, req.body.holdings, portfolioName);
        const portfolios = await getPortfolioListForUser(req.user.id);

        return res.json({
            success: true,
            message: 'Portfolio saved',
            holdings,
            portfolios,
            currentPortfolio: portfolioName
        });
    } catch (error) {
        return res.status(500).json({
            success: false,
            message: 'Could not save portfolio',
            error: errorDetail(error)
        });
    }
}

async function upsertHolding(req, res) {
    try {
        const portfolioName = portfolioNameFrom(req);
        if (!portfolioName) return invalidName(res);
        const holdings = await upsertHoldingForUser(req.user.id, req.body, portfolioName);
        const portfolios = await getPortfolioListForUser(req.user.id);

        return res.status(201).json({
            success: true,
            message: 'Holding saved',
            holdings,
            portfolios,
            currentPortfolio: portfolioName
        });
    } catch (error) {
        return res.status(500).json({
            success: false,
            message: 'Could not save holding',
            error: errorDetail(error)
        });
    }
}

async function deleteHolding(req, res) {
    try {
        const portfolioName = portfolioNameFrom(req);
        if (!portfolioName) return invalidName(res);
        const holdings = await deleteHoldingForUser(req.user.id, req.params.symbol, portfolioName);
        const portfolios = await getPortfolioListForUser(req.user.id);

        return res.json({
            success: true,
            message: 'Holding removed',
            holdings,
            portfolios,
            currentPortfolio: portfolioName
        });
    } catch (error) {
        return res.status(500).json({
            success: false,
            message: 'Could not remove holding',
            error: errorDetail(error)
        });
    }
}

module.exports = {
    deleteHolding,
    getPortfolio,
    savePortfolio,
    upsertHolding
};
