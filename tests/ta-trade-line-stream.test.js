'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { createGzipCsvWriter, forEachGzipCsvRow, hasFullForwardHorizon, purgedCutoffIndex } = require('../scripts/ta-data/lib');

test('gzip CSV writer appends batches without requiring one combined dataset string', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trade-lines-'));
    const destination = path.join(dir, 'rows.csv.gz');
    const writer = createGzipCsvWriter(destination, ['symbol', 'value']);
    await writer.writeRows([['AAPL', 1], ['SET.BK', 'two,quoted']]);
    await writer.writeRows([['MSFT', 3]]);
    await writer.close();

    const csv = zlib.gunzipSync(fs.readFileSync(destination)).toString('utf8');
    assert.equal(csv, 'symbol,value\nAAPL,1\nSET.BK,"two,quoted"\nMSFT,3\n');
    assert.deepEqual(fs.readdirSync(dir), ['rows.csv.gz']);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('purge cutoff excludes symbols without enough pre-window history', () => {
    assert.equal(purgedCutoffIndex(0, 20), -1);
    assert.equal(purgedCutoffIndex(20, 20), -1);
    assert.equal(purgedCutoffIndex(21, 20), 0);
});

test('forward horizon is accepted only when all future bars stay inside the period', () => {
    assert.equal(hasFullForwardHorizon(70, 90, 20), true);
    assert.equal(hasFullForwardHorizon(71, 90, 20), false);
});

test('gzip CSV reader visits decoded records incrementally', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trade-lines-read-'));
    const destination = path.join(dir, 'rows.csv.gz');
    const writer = createGzipCsvWriter(destination, ['symbol', 'value']);
    await writer.writeRows([['AAPL', 1], ['SET.BK', 'two,quoted']]);
    await writer.close();
    const seen = [];
    const header = await forEachGzipCsvRow(destination, (line) => {
        const cells = []; let cell = '', quoted = false;
        for (let i = 0; i < line.length; i++) {
            const char = line[i];
            if (quoted && char === '"' && line[i + 1] === '"') { cell += '"'; i++; }
            else if (char === '"') quoted = !quoted;
            else if (char === ',' && !quoted) { cells.push(cell); cell = ''; }
            else cell += char;
        }
        cells.push(cell); return cells;
    }, (row) => seen.push(row));
    assert.deepEqual(header, ['symbol', 'value']);
    assert.deepEqual(seen, [{ symbol: 'AAPL', value: '1' }, { symbol: 'SET.BK', value: 'two,quoted' }]);
    fs.rmSync(dir, { recursive: true, force: true });
});
