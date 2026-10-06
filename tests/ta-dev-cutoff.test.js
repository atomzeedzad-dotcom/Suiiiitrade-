'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readSymbolBars } = require('../data/ta/us-model-exploratory/train-expanded-experiment');

test('development reader stops at the cutoff timestamp before parsing the holdout OHLCV payload', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'portfolio-dev-cutoff-'));
    const file = path.join(root, 'MSFT.jsonl');
    const developmentBar = {
        timestamp: '2026-05-11T19:55:00.000Z', symbol: 'MSFT',
        open: 100, high: 101, low: 99, close: 100.5, volume: 1000
    };
    const malformedHoldoutPayload = '{"timestamp":"2026-05-12T00:00:00.000Z","symbol":"MSFT","open":';
    fs.writeFileSync(file, JSON.stringify(developmentBar) + '\n' + malformedHoldoutPayload + '\n');

    try {
        const bars = await readSymbolBars('MSFT', file);
        assert.deepEqual(bars.map((bar) => bar.timestamp), [developmentBar.timestamp]);
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test('development reader compares absolute instants across timestamp offsets and fractional precision', async () => {
    const boundaryTimestamps = [
        '2026-05-11T19:00:00-05:00',
        '2026-05-12T00:00:00.000000Z'
    ];
    for (const timestamp of boundaryTimestamps) {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'portfolio-dev-cutoff-offset-'));
        const file = path.join(root, 'MSFT.jsonl');
        const developmentBar = {
            timestamp: '2026-05-11T19:55:00.000Z', symbol: 'MSFT',
            open: 100, high: 101, low: 99, close: 100.5, volume: 1000
        };
        const malformedHoldoutPayload = `{"timestamp":"${timestamp}","symbol":"MSFT","open":`;
        fs.writeFileSync(file, JSON.stringify(developmentBar) + '\n' + malformedHoldoutPayload + '\n');

        try {
            const bars = await readSymbolBars('MSFT', file);
            assert.deepEqual(bars.map((bar) => bar.timestamp), [developmentBar.timestamp], timestamp);
        } finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    }
});

test('development reader rejects timestamps without an explicit timezone', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'portfolio-dev-cutoff-zone-'));
    const file = path.join(root, 'MSFT.jsonl');
    fs.writeFileSync(file, '{"timestamp":"2026-05-12T00:00:00","symbol":"MSFT","open":\n');

    try {
        await assert.rejects(readSymbolBars('MSFT', file), /valid ISO timestamp/);
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test('development reader rejects calendar-invalid ISO timestamps before parsing bar fields', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'portfolio-dev-cutoff-calendar-'));
    const file = path.join(root, 'MSFT.jsonl');
    fs.writeFileSync(file, '{"timestamp":"2026-04-31T23:00:00Z","symbol":"MSFT","open":\n');

    try {
        await assert.rejects(readSymbolBars('MSFT', file), /valid ISO timestamp/);
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});
