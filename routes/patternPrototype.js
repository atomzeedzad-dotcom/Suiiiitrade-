'use strict';
const express = require('express');
const { rateLimit } = require('../middleware/rateLimit');
const { parseImport } = require('../services/ta/prototypeImport');
const { buildTechnical } = require('../services/ta/technical');
const router = express.Router();
router.post('/', rateLimit({ name: 'pattern-import', windowMs: 60000, max: 10 }), express.json({ limit: '300kb' }), (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    let imported;
    try { imported = parseImport(req.body?.csv, req.body?.symbol, req.body?.asOf); }
    catch (err) { return res.status(400).json({ error: err.message }); }
    try {
        const analysis = buildTechnical(imported.bars, { symbol: imported.symbol, range: 'max', interval: '1d', currency: 'USD', timezone: 'America/New_York' });
        // Existing analytical engine defaults to Yahoo metadata; imported bars have no provider attribution.
        return res.json({ symbol: imported.symbol, bars: imported.allBars, analysis: { ...analysis, source: 'user_csv', baseRates: [], historicalStats: null, score: null, bucket: null }, version: 'csv-pattern-prototype-v1' });
    } catch (err) { return res.status(500).json({ error: 'วิเคราะห์ไม่สำเร็จ กรุณาลองใหม่' }); }
});
router.use((err, req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (err.type === 'entity.too.large' || err instanceof SyntaxError) return res.status(400).json({ error: 'ข้อมูล JSON ไม่ถูกต้องหรือไฟล์ใหญ่เกินกำหนด' });
    next(err);
});
module.exports = router;
