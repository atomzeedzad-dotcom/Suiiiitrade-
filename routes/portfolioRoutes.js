const express = require('express');
const {
    deleteHolding,
    getPortfolio,
    savePortfolio,
    upsertHolding
} = require('../controllers/portfolioController');
const authMiddleware = require('../middleware/authMiddleware');

const router = express.Router();

router.use(authMiddleware);

router.get('/', getPortfolio);
router.put('/', savePortfolio);
router.post('/holdings', upsertHolding);
router.delete('/holdings/:symbol', deleteHolding);

module.exports = router;
