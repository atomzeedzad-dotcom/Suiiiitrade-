const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');

test('stock and economic notifications request fuller publisher details', () => {
    const source = fs.readFileSync('services/notifications.js', 'utf8');
    assert.match(source, /articleDetail\(st\.link, \{ minChars: 300, maxChars: 900, factor: 1\.8 \}\)/);
    assert.match(source, /articleDetail\(n\.link, \{ minChars: 280, maxChars: 650, factor: 1\.8 \}\)/);
    assert.match(source, /item\.detail \|\| item\.summary/);
});
