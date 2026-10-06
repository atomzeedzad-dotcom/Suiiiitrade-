const {
    getTaxDataForUser,
    addOrUpdateTransaction,
    removeTransaction,
    addOrUpdateRepatriation,
    removeRepatriation
} = require('../models/taxModel');
const { isProductionRuntime } = require('../config/storageMode');

function sendError(res, error, message) {
    if (error && error.code === 'VALIDATION_ERROR') {
        return res.status(400).json({ success: false, message: error.message });
    }
    console.error(`[tax] ${message}:`, error && error.message);
    return res.status(500).json({
        success: false,
        message,
        error: isProductionRuntime() ? undefined : error.message
    });
}

async function getTaxData(req, res) {
    try {
        const data = await getTaxDataForUser(req.user.id);
        return res.json({
            success: true,
            data
        });
    } catch (error) {
        return sendError(res, error, 'Could not load tax data');
    }
}

async function saveTransaction(req, res) {
    try {
        const data = await addOrUpdateTransaction(req.user.id, req.body);
        return res.json({
            success: true,
            message: 'Transaction saved',
            data
        });
    } catch (error) {
        return sendError(res, error, 'Could not save transaction');
    }
}

async function deleteTransaction(req, res) {
    try {
        const data = await removeTransaction(req.user.id, req.params.id);
        return res.json({
            success: true,
            message: 'Transaction removed',
            data
        });
    } catch (error) {
        return sendError(res, error, 'Could not remove transaction');
    }
}

async function saveRepatriation(req, res) {
    try {
        const data = await addOrUpdateRepatriation(req.user.id, req.body);
        return res.json({
            success: true,
            message: 'Repatriation record saved',
            data
        });
    } catch (error) {
        return sendError(res, error, 'Could not save repatriation record');
    }
}

async function deleteRepatriation(req, res) {
    try {
        const data = await removeRepatriation(req.user.id, req.params.id);
        return res.json({
            success: true,
            message: 'Repatriation record removed',
            data
        });
    } catch (error) {
        return sendError(res, error, 'Could not remove repatriation record');
    }
}

module.exports = {
    getTaxData,
    saveTransaction,
    deleteTransaction,
    saveRepatriation,
    deleteRepatriation
};
