'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { validateBars, checksumRaw, fileNameForSymbol } = require('../scripts/ta-data/lib');
const { buildUniverse } = require('../scripts/ta-data/universe');
const { fetchDataset } = require('../scripts/ta-data/fetch');
const { TOPICS, buildItem, validateItem } = require('../scripts/ta-data/build-knowledge');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const bar = (date, open = 10, high = 11, low = 9, close = 10, volume = 100) => ({ date, open, high, low, close, adjClose: close, volume });

test('valid chronological bars have no validation issues', () => {
    const result = validateBars('ABC', [bar('2025-01-06'), bar('2025-01-07')], { splits: [], dividends: [] });
    assert.deepEqual(result.issues, []);
    assert.equal(result.bars, 2);
});

test('validator reports duplicate and non-monotonic dates without deleting rows', () => {
    const result = validateBars('ABC', [bar('2025-01-07'), bar('2025-01-06'), bar('2025-01-07')]);
    assert.equal(result.bars, 3);
    assert.ok(result.issues.some((issue) => issue.type === 'non_monotonic_date'));
    assert.ok(result.issues.some((issue) => issue.type === 'duplicate_date'));
});

test('validator reports missing, non-positive, out-of-range OHLC and zero volume', () => {
    const result = validateBars('ABC', [
        { date: 'bad-date', open: 0, high: -1, low: 2, close: 3, volume: 0 },
        { date: '2025-01-07', open: 12, high: 11, low: 9, close: 10, volume: 100 }
    ]);
    const types = new Set(result.issues.map((issue) => issue.type));
    for (const type of ['invalid_date', 'non_positive_price', 'high_below_low', 'ohlc_outside_range', 'zero_volume']) assert.ok(types.has(type), type);
});

test('validator reports weekday gaps over five trading days', () => {
    const result = validateBars('ABC', [bar('2025-01-06'), bar('2025-01-15')]);
    assert.ok(result.issues.some((issue) => issue.type === 'gap_over_five_weekdays'));
});

test('large close move on a split event is reported for adjustment review', () => {
    const bars = [bar('2025-01-06', 100, 101, 99, 100), bar('2025-01-07', 50, 51, 49, 50)];
    const result = validateBars('ABC', bars, { splits: [{ date: '2025-01-07', numerator: 2, denominator: 1 }] });
    assert.ok(result.issues.some((issue) => issue.type === 'split_day_jump_over_40_percent'));
});

test('checksum is SHA-256 and symbol filenames are filesystem-safe', () => {
    assert.match(checksumRaw({ symbol: 'ABC', bars: [] }), /^[a-f0-9]{64}$/);
    assert.equal(checksumRaw({ a: 1 }), checksumRaw({ a: 1 }));
    assert.equal(fileNameForSymbol('BRK.B'), 'BRK.B.json');
    assert.match(fileNameForSymbol('^SET'), /\.json$/);
});

test('universe builder merges curated peer groups, official SET50 members, ETFs, and benchmarks', () => {
    const universe = buildUniverse([
        { id: 'large-tech', label: 'Large tech', members: ['AAPL', 'MSFT'] },
        { id: 'thai-health', label: 'Thai health', members: ['BDMS.BK'] }
    ], ['AAPL', 'PTT'], { generatedAt: '2026-10-01T00:00:00.000Z' });
    const bySymbol = new Map(universe.symbols.map((entry) => [entry.symbol, entry]));
    assert.equal(universe.schemaVersion, 1);
    assert.equal(bySymbol.get('AAPL').groups[0].id, 'large-tech');
    assert.ok(bySymbol.has('SPY'));
    assert.ok(bySymbol.has('BTC-USD'));
    assert.ok(bySymbol.has('PTT.BK'));
    assert.ok(bySymbol.get('PTT.BK').universeBasis.includes('set50-h1-2026'));
    assert.equal(universe.symbols.length, new Set(universe.symbols.map((entry) => entry.symbol)).size);
});

test('all four-tier knowledge topics have schema-complete source citations and distinct Thai summaries', () => {
    assert.equal(new Set(TOPICS.map((topic) => topic.tier)).size, 4);
    assert.equal(TOPICS.length, 36);
    for (const topic of TOPICS) {
        const item = buildItem(topic);
        assert.doesNotThrow(() => validateItem(item), topic.id);
        assert.ok(topic.sources.some((source) => source.title && source.publisher && /^https:\/\//.test(source.url) && source.accessed_date), topic.id);
        assert.ok(Object.keys(item.default_parameters).length > 0, topic.id);
    }
    assert.equal(new Set(TOPICS.map((topic) => buildItem(topic).what_it_measures_th)).size, 36);
});

test('dataset fetch writes raw bars, source metadata, checksum, and verification results', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ta-fetch-test-'));
    try {
        const universePath = path.join(root, 'universe.json');
        const outDir = path.join(root, 'data', 'ta');
        await fs.writeFile(universePath, JSON.stringify({ symbols: [{ symbol: 'ABC', market: 'US', groups: [], universeBasis: ['fixture'] }] }));
        const result = await fetchDataset({
            universePath, outDir, concurrency: 1, sleepFn: async () => {}, nowFn: () => new Date('2026-10-01T00:00:00Z'),
            loadBars: async () => ({ bars: [bar('2025-01-06')], events: { dividends: [], splits: [] } })
        });
        const raw = JSON.parse(await fs.readFile(path.join(outDir, 'raw', 'ABC.json'), 'utf8'));
        assert.equal(raw.symbol, 'ABC');
        assert.equal(result.manifest.symbols[0].status, 'verified');
        assert.equal(result.manifest.symbols[0].bars, 1);
        assert.match(result.manifest.symbols[0].checksum, /^[a-f0-9]{64}$/);
        assert.equal(result.validation.summary.issueCount, 0);
        assert.equal(JSON.parse(await fs.readFile(path.join(outDir, 'manifest.json'), 'utf8')).symbols.length, 1);
    } finally {
        await fs.rm(root, { recursive: true, force: true });
    }
});

test('dataset fetch retries a transient source failure with backoff', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ta-retry-test-'));
    try {
        const universePath = path.join(root, 'universe.json');
        await fs.writeFile(universePath, JSON.stringify({ symbols: [{ symbol: 'ABC', market: 'US', groups: [], universeBasis: ['fixture'] }] }));
        let calls = 0, sleeps = 0;
        const result = await fetchDataset({
            universePath, outDir: path.join(root, 'data'), concurrency: 1, sleepFn: async () => { sleeps++; }, nowFn: () => new Date('2026-10-01T00:00:00Z'),
            loadBars: async () => { if (++calls === 1) throw new Error('temporary network failure'); return { bars: [bar('2025-01-06')], events: {} }; }
        });
        assert.equal(calls, 2);
        assert.equal(sleeps, 1);
        assert.equal(result.manifest.symbols[0].status, 'verified');
    } finally {
        await fs.rm(root, { recursive: true, force: true });
    }
});

test('a provider quote without any usable OHLC row is marked invalid data, not Yahoo verified', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ta-invalid-source-test-'));
    try {
        const universePath = path.join(root, 'universe.json');
        const outDir = path.join(root, 'data');
        await fs.writeFile(universePath, JSON.stringify({ symbols: [{ symbol: '^SET', market: 'INDEX', groups: [], universeBasis: ['prompt-index'] }] }));
        const result = await fetchDataset({
            universePath, outDir, concurrency: 1, sleepFn: async () => {}, nowFn: () => new Date('2026-10-01T00:00:00Z'),
            loadBars: async () => ({ bars: [{ date: '2026-09-30', open: 0, high: 0, low: 0, close: 7691, volume: 0 }], events: {} })
        });
        assert.equal(result.manifest.symbols[0].status, 'invalid_data');
        assert.match(result.manifest.symbols[0].error, /none have usable positive OHLC/);
    } finally {
        await fs.rm(root, { recursive: true, force: true });
    }
});
