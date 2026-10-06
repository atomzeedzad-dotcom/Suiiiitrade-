const test = require('node:test');
const assert = require('node:assert/strict');
const { mergeStatements } = require('../services/statements');
const { ttm } = require('../services/valuationSnapshot');

test('aligns Yahoo fallback values with nearby SEC quarter ends without duplicating TTM periods', () => {
    const primary = {
        source: 'SEC EDGAR (Company Facts)',
        periods: ['2026-07-31', '2026-04-30', '2026-01-31', '2025-10-31']
            .map((end) => ({ end })),
        income: [{ key: 'revenue', label: 'รายได้รวม', values: [100, null, 80, 70] }],
        balance: [], cashflow: []
    };
    const supplemental = {
        source: 'Yahoo Finance',
        periods: ['2026-07-26', '2026-04-26', '2026-01-25', '2025-10-26']
            .map((end) => ({ end })),
        income: [{ key: 'revenue', label: 'Revenue', values: [99, 95, 85, 75] }],
        balance: [], cashflow: []
    };

    const merged = mergeStatements(primary, supplemental, 'quarterly');

    assert.deepEqual(merged.periods.map((period) => period.end), primary.periods.map((period) => period.end));
    assert.deepEqual(merged.income.find((row) => row.key === 'revenue').values, [100, 95, 80, 70]);
    assert.equal(ttm(merged, 'income', 'revenue'), 345);
});
