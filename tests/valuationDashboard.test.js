const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

test('valuation v2 adapter passes API model rows to the analysis renderer', () => {
    const page = fs.readFileSync('dashboard.html', 'utf8');

    assert.match(page, /modelDetails:\s*snapshot\.valuation\.models/);
});
