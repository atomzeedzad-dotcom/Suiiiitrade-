const express = require('express');
const {
    getTaxData,
    saveTransaction,
    deleteTransaction,
    saveRepatriation,
    deleteRepatriation
} = require('../controllers/taxController');
const authMiddleware = require('../middleware/authMiddleware');

const router = express.Router();

router.use(authMiddleware);

router.get('/', getTaxData);
router.post('/transactions', saveTransaction);
router.delete('/transactions/:id', deleteTransaction);
router.post('/repatriations', saveRepatriation);
router.delete('/repatriations/:id', deleteRepatriation);

module.exports = router;
