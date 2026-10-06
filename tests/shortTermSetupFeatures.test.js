'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { FEATURE_VERSION, FEATURES } = require('../scripts/ta-data/train-short-term');
const indicators = require('../services/ta/indicators');
const { SOURCE_MANIFEST_SHA256, SYMBOLS: BREADTH_SYMBOLS, UNIVERSE_SHA256 } = require('../services/ta/usEquityBreadthUniverse');
const { buildShortTermSetupFeatures } = require('../services/ta/shortTermSetupFeatures');
const { parseVerifiedJson, resolveEventShardPath, splitBoundsAt, verifyStoredEventIdentity, verifyVectorParity } = require('../scripts/ta-data/model-improvement/audit-parity');

const BAR_MS = 5 * 60_000;
const PACK_WIDTH = 128;

function makeBars() {
    const sessions = [
        { date: '2024-03-08', open: Date.UTC(2024, 2, 8, 14, 30), count: 61 },
        { date: '2024-03-11', open: Date.UTC(2024, 2, 11, 13, 30), count: 61 },
        { date: '2024-03-12', open: Date.UTC(2024, 2, 12, 13, 30), count: 78 }
    ];
    return sessions.flatMap(({ date, open, count }) => Array.from({ length: count }, (_, index) => ({
        symbol: 'MSFT', sessionDate: date, timestamp: new Date(open + index * BAR_MS).toISOString(),
        open: 100, high: 100.5, low: 99.5, close: 100, volume: 100 + index, isClosed: true
    })));
}

function technicalFeatures(overrides = {}) {
    return Object.fromEntries(FEATURES.map((name) => [name, Object.hasOwn(overrides, name) ? overrides[name] : 0.1]));
}

function inputFor(bars = makeBars(), overrides = {}) {
    const signalIndex = overrides.signalIndex ?? bars.length - 1;
    const signalBar = bars[signalIndex];
    const signalTimestamp = new Date(Date.parse(signalBar.timestamp) + BAR_MS).toISOString();
    const setupWindowStartIndex = signalIndex - 3, setupWindowEndIndex = signalIndex;
    const signalAtr = indicators.atr(bars.slice(0, signalIndex + 1), 14)[signalIndex];
    const stop = Math.min(...bars.slice(setupWindowStartIndex, setupWindowEndIndex + 1).map((bar) => bar.low)) - 0.1 * signalAtr;
    const plannedEntry = signalBar.close, initialRisk = plannedEntry - stop;
    const event = {
        type: 'trend_pullback', side: 'long', symbol: 'MSFT', signalIndex, confirmationIndex: signalIndex,
        signalTimestamp, anchorIndex: signalIndex - 2, level: 99.5, invalidationLevel: 99.5,
        setupWindowStartIndex, setupWindowEndIndex,
        plannedEntry, stop, initialRisk, target: plannedEntry + 1.5 * initialRisk
    };
    return {
        symbol: 'MSFT', expectedFeed: 'sip', interval: '5m', bars, closedBarCount: signalIndex + 1,
        event, technicalFeatures: technicalFeatures({ ema20_slope20: 0.02, atr14_pct: 0.01 }),
        marketContextFeatures: null,
        sourceContext: { symbol: 'MSFT', provider: 'Alpaca', feed: 'sip', adjustment: 'split', interval: '5m', sessionDate: signalBar.sessionDate,
            sessionOpenMinute: 570, sessionCloseMinute: 960, asOf: signalTimestamp,
            sessionBoundsByDate: Object.fromEntries([...new Set(bars.slice(Math.max(0, signalIndex - 199), signalIndex + 1).map((bar) => bar.sessionDate))]
                .map((date) => [date, { openMinute: 570, closeMinute: 960 }])) },
        technicalFeatureProvenance: { symbol: 'MSFT', provider: 'Alpaca', feed: 'sip', adjustment: 'split', interval: '5m',
            asOf: signalTimestamp, context15AsOf: signalTimestamp, featureVersion: FEATURE_VERSION },
        ...overrides
    };
}

test('offline-prefix and runtime-shaped inputs produce the identical ordered feature vector', () => {
    const bars = makeBars(), input = inputFor(bars), prefix = bars.slice(0, input.closedBarCount);
    const offline = buildShortTermSetupFeatures({ ...input, bars: prefix });
    const runtime = buildShortTermSetupFeatures(input);
    assert.equal(offline.status, 'features_ready');
    assert.equal(runtime.status, 'features_ready');
    assert.deepEqual(runtime.featureNames, offline.featureNames);
    assert.deepEqual(runtime.featureVector, offline.featureVector);
    assert.deepEqual(runtime.availabilityVector, offline.availabilityVector);
    assert.equal(runtime.featureVector.length, PACK_WIDTH);
    assert.equal(runtime.probability, null);
    assert.equal(runtime.featureCutoffAt, input.event.signalTimestamp);
});

test('rejects a feed mismatch and returns no probability', () => {
    const input = inputFor();
    input.sourceContext.feed = 'iex';
    const result = buildShortTermSetupFeatures(input);
    assert.equal(result.status, 'unavailable');
    assert.equal(result.reasonCode, 'feed_mismatch');
    assert.equal(result.probability, null);
    assert.equal(result.featureVector, null);
});

test('locks runtime inputs to the frozen Alpaca SIP split-adjusted source and causal technical version', () => {
    const input = inputFor();
    input.expectedFeed = 'iex';
    assert.equal(buildShortTermSetupFeatures(input).reasonCode, 'feed_mismatch');
    input.expectedFeed = 'sip';
    input.sourceContext.provider = 'Other';
    assert.equal(buildShortTermSetupFeatures(input).reasonCode, 'provider_mismatch');
    input.sourceContext.provider = 'Alpaca';
    input.sourceContext.adjustment = 'raw';
    assert.equal(buildShortTermSetupFeatures(input).reasonCode, 'adjustment_mismatch');
    input.sourceContext.adjustment = 'split';
    input.technicalFeatureProvenance.featureVersion = 'unreviewed';
    assert.equal(buildShortTermSetupFeatures(input).reasonCode, 'technical_feature_provenance_mismatch');
    input.technicalFeatureProvenance.featureVersion = FEATURE_VERSION;
    input.technicalFeatureProvenance.asOf = new Date(Date.parse(input.event.signalTimestamp) - BAR_MS).toISOString();
    assert.equal(buildShortTermSetupFeatures(input).reasonCode, 'stale_technical_features');
});

test('rejects stale or future feed context timestamps', () => {
    const input = inputFor();
    input.sourceContext.asOf = new Date(Date.parse(input.event.signalTimestamp) - BAR_MS).toISOString();
    assert.equal(buildShortTermSetupFeatures(input).reasonCode, 'stale_feed_context');
    input.sourceContext.asOf = new Date(Date.parse(input.event.signalTimestamp) + BAR_MS).toISOString();
    assert.equal(buildShortTermSetupFeatures(input).reasonCode, 'future_feed_context');
});

test('rejects a symbol mismatch and unsupported interval', () => {
    const input = inputFor();
    input.sourceContext.symbol = 'AAPL';
    assert.equal(buildShortTermSetupFeatures(input).reasonCode, 'symbol_mismatch');
    input.sourceContext.symbol = 'MSFT';
    input.interval = '15m';
    assert.equal(buildShortTermSetupFeatures(input).reasonCode, 'unsupported_interval');
});

test('rejects fewer than 200 trailing bars and a same-session hole in the lookback', () => {
    const shortBars = makeBars().slice(-199);
    assert.equal(buildShortTermSetupFeatures(inputFor(shortBars)).reasonCode, 'insufficient_technical_lookback');
    const bars = makeBars();
    for (let index = 30; index <= 60; index++) bars[index].timestamp = new Date(Date.parse(bars[index].timestamp) + BAR_MS).toISOString();
    const input = inputFor(bars);
    assert.equal(buildShortTermSetupFeatures(input).reasonCode, 'incomplete_same_session_lookback');
});

test('rejects extended-hours bars anywhere in the 200-bar lookback', () => {
    const bars = makeBars();
    const priorSessionEnd = bars.findIndex((bar) => bar.sessionDate === '2024-03-08') + 60;
    bars[priorSessionEnd].timestamp = '2024-03-09T01:00:00.000Z';
    const input = inputFor(bars);
    assert.equal(buildShortTermSetupFeatures(input).reasonCode, 'outside_regular_session');
});

test('requires an explicitly closed signal bar and complete core technical features', () => {
    const input = inputFor();
    input.closedBarCount = input.event.signalIndex;
    assert.equal(buildShortTermSetupFeatures(input).reasonCode, 'signal_bar_not_closed');
    const completeInput = inputFor();
    completeInput.technicalFeatures.context15_close_ema20_atr = null;
    assert.equal(buildShortTermSetupFeatures(completeInput).status, 'features_ready');
    completeInput.technicalFeatures.close_ema20_atr = null;
    assert.equal(buildShortTermSetupFeatures(completeInput).reasonCode, 'core_feature_unavailable');
});

test('rejects a foreign symbol anywhere in the trailing technical lookback', () => {
    const input = inputFor();
    input.bars[input.event.signalIndex - 25].symbol = 'AAPL';
    assert.equal(buildShortTermSetupFeatures(input).reasonCode, 'symbol_mismatch');
});

test('requires exact-time, feed-bound provenance for researched market-context inputs', () => {
    const input = inputFor();
    input.marketContextFeatures = Object.fromEntries([
        'spyReturn15m', 'spyReturn60m', 'spyRealizedVol60m', 'spyPrior20dReturn', 'spyPrior20dRealizedVol',
        'symbolRelativeReturn15m', 'spyReturn15mAvailable', 'spyReturn60mAvailable', 'spyPriorDailyContextAvailable',
        'sampleBreadthUp15m', 'sampleBreadthDown15m', 'sampleBreadthMedian15m', 'sampleBreadthDispersion15m',
        'sampleBreadthAboveEma20', 'sampleBreadthNScaled', 'sampleBreadthAvailable',
        'gldReturn15m', 'gldReturn60m', 'gld15mAvailable', 'gld60mAvailable',
        'slvReturn15m', 'slvReturn60m', 'slv15mAvailable', 'slv60mAvailable',
        'usoReturn15m', 'usoReturn60m', 'uso15mAvailable', 'uso60mAvailable'
    ].map((name) => [name, name.endsWith('Available') ? 1 : 0.01]));
    const selectedUniverseSymbols = [...BREADTH_SYMBOLS];
    input.sourceContext.marketContext = {
        provider: 'Alpaca', feed: 'sip', adjustment: 'split', asOf: input.event.signalTimestamp,
        symbols: ['SPY', 'GLD', 'SLV', 'USO'], selectedUniverseSymbols,
        selectedUniverseManifestSha256: SOURCE_MANIFEST_SHA256, selectedUniverseSha256: UNIVERSE_SHA256,
        sourceAsOfBySymbol: Object.fromEntries(['SPY', 'GLD', 'SLV', 'USO'].map((symbol) => [symbol, input.event.signalTimestamp])),
        priorDailyAsOf: '2024-03-11T20:00:00.000Z',
        selectedUniverseAsOf: Object.fromEntries(selectedUniverseSymbols.map((symbol) => [symbol, input.event.signalTimestamp]))
    };
    assert.equal(buildShortTermSetupFeatures(input).status, 'features_ready');
    input.sourceContext.marketContext.priorDailyAsOf = '2024-03-08T20:00:00.000Z';
    assert.equal(buildShortTermSetupFeatures(input).reasonCode, 'stale_market_context_source');
    input.sourceContext.marketContext.priorDailyAsOf = '2024-03-11T20:00:00.000Z';
    input.sourceContext.marketContext.asOf = new Date(Date.parse(input.event.signalTimestamp) - 25 * 60_000).toISOString();
    assert.equal(buildShortTermSetupFeatures(input).reasonCode, 'stale_market_context');
    input.sourceContext.marketContext.asOf = input.event.signalTimestamp;
    input.sourceContext.marketContext.feed = 'iex';
    assert.equal(buildShortTermSetupFeatures(input).reasonCode, 'market_context_feed_mismatch');
    input.sourceContext.marketContext.feed = 'sip';
    input.sourceContext.marketContext.selectedUniverseSymbols.pop();
    assert.equal(buildShortTermSetupFeatures(input).reasonCode, 'selected_breadth_universe_mismatch');
    input.sourceContext.marketContext.selectedUniverseSymbols = [...BREADTH_SYMBOLS.slice(0, -1), 'EQ69'];
    input.sourceContext.marketContext.selectedUniverseAsOf = Object.fromEntries(input.sourceContext.marketContext.selectedUniverseSymbols
        .map((symbol) => [symbol, input.event.signalTimestamp]));
    assert.equal(buildShortTermSetupFeatures(input).reasonCode, 'selected_breadth_universe_mismatch');
    input.sourceContext.marketContext.selectedUniverseSymbols = [...BREADTH_SYMBOLS];
    input.sourceContext.marketContext.selectedUniverseAsOf = Object.fromEntries(BREADTH_SYMBOLS.map((symbol) => [symbol, input.event.signalTimestamp]));
    input.sourceContext.marketContext.sourceAsOfBySymbol.SPY = new Date(Date.parse(input.event.signalTimestamp) - BAR_MS).toISOString();
    assert.equal(buildShortTermSetupFeatures(input).reasonCode, 'stale_market_context_source');
});

test('rejects a trade plan whose planned entry differs from the signal close', () => {
    const input = inputFor();
    input.event.plannedEntry += 0.05;
    input.event.stop += 0.05;
    input.event.initialRisk = Math.abs(input.event.plannedEntry - input.event.stop);
    input.event.target = input.event.plannedEntry + 1.5 * input.event.initialRisk;
    assert.equal(buildShortTermSetupFeatures(input).reasonCode, 'trade_plan_mismatch');
});

test('uses New York local clock correctly across the daylight-saving transition and session close', () => {
    const bars = makeBars(), input = inputFor(bars);
    const result = buildShortTermSetupFeatures(input);
    assert.equal(result.features.minutes_since_rth_open, 390);
    assert.equal(result.featureCutoffAt, '2024-03-12T20:00:00.000Z');
});

test('requires exchange-session bounds and rejects a signal bar extending past an early close', () => {
    const input = inputFor();
    delete input.sourceContext.sessionCloseMinute;
    assert.equal(buildShortTermSetupFeatures(input).reasonCode, 'session_calendar_required');
    input.sourceContext.sessionCloseMinute = 780;
    assert.equal(buildShortTermSetupFeatures(input).reasonCode, 'outside_regular_session');
});

test('future bars appended after the declared close cannot alter features at the old signal', () => {
    const bars = makeBars(), input = inputFor(bars);
    const before = buildShortTermSetupFeatures(input);
    const future = [...bars, { ...bars.at(-1), timestamp: new Date(Date.parse(bars.at(-1).timestamp) + BAR_MS).toISOString(),
        open: 20_000, high: 20_001, low: 19_999, close: 20_000, volume: 99_999_999 }];
    const after = buildShortTermSetupFeatures({ ...input, bars: future });
    assert.equal(after.status, 'features_ready');
    assert.deepEqual(after.featureVector, before.featureVector);
    assert.deepEqual(after.patterns, before.patterns);
});

test('parity audit treats overnight session transitions as expected and same-session holes as segment boundaries', () => {
    const bars = makeBars();
    assert.deepEqual(splitBoundsAt(bars, bars.length - 1), { start: 0, end: bars.length - 1 });
    for (let index = 30; index <= 60; index++) bars[index].timestamp = new Date(Date.parse(bars[index].timestamp) + BAR_MS).toISOString();
    assert.equal(splitBoundsAt(bars, bars.length - 1).start, 30);
});

test('parity audit resolves manifest-relative shards inside the frozen event dataset directory', () => {
    const root = path.resolve(__dirname, '..');
    const resolved = resolveEventShardPath(root, 'symbol=MSFT/session=2025-01-02.jsonl');
    assert.equal(path.relative(root, resolved).replaceAll('\\', '/'), 'data/ta/model-improvement/events-v1/symbol=MSFT/session=2025-01-02.jsonl');
    assert.throws(() => resolveEventShardPath(root, '../../outside.jsonl'), /event dataset directory/);
});

test('parity audit rejects shard symlinks that escape the event dataset directory', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'portfolio-parity-symlink-'));
    try {
        const eventRoot = path.join(root, 'data', 'ta', 'model-improvement', 'events-v1');
        const outside = path.join(root, 'outside');
        fs.mkdirSync(eventRoot, { recursive: true });
        fs.mkdirSync(outside, { recursive: true });
        fs.writeFileSync(path.join(outside, 'escape.jsonl'), '{}\n');
        fs.symlinkSync(outside, path.join(eventRoot, 'linked'), 'junction');
        assert.throws(() => resolveEventShardPath(root, 'linked/escape.jsonl'), /symlink|event dataset directory/i);
    } finally {
        const resolvedRoot = path.resolve(root), resolvedTemp = path.resolve(os.tmpdir());
        assert.ok(resolvedRoot.startsWith(resolvedTemp + path.sep));
        fs.rmSync(resolvedRoot, { recursive: true, force: true });
    }
});

test('parity audit rejects a referenced manifest whose bytes do not match the frozen hash', () => {
    const bytes = Buffer.from('{"schemaVersion":"test-v1"}', 'utf8');
    const digest = crypto.createHash('sha256').update(bytes).digest('hex');
    assert.deepEqual(parseVerifiedJson(bytes, digest), { schemaVersion: 'test-v1' });
    assert.throws(() => parseVerifiedJson(bytes, '0'.repeat(64)), /SHA-256 mismatch/);
});

test('parity audit ties regenerated event identity to stored anchor and invalidation prices', () => {
    const row = { symbol: 'MSFT', setupId: 'breakout_retest', side: 'long', signalBarIndex: 30, anchorIndex: 20,
        breakoutIndex: 27, anchorPrice: 100, invalidationLevel: 99.5, plannedEntry: 101, stop: 99, target: 104, initialRisk: 2 };
    const event = { type: row.setupId, side: row.side, signalIndex: row.signalBarIndex, anchorIndex: row.anchorIndex,
        breakoutIndex: row.breakoutIndex, anchorPrice: row.anchorPrice, invalidationLevel: row.invalidationLevel,
        plannedEntry: row.plannedEntry, stop: row.stop, target: row.target, initialRisk: row.initialRisk };
    assert.equal(verifyStoredEventIdentity(row, event), true);
    assert.throws(() => verifyStoredEventIdentity({ ...row, anchorPrice: 101 }, event), /anchorPrice/);
    assert.throws(() => verifyStoredEventIdentity({ ...row, invalidationLevel: 98 }, event), /invalidationLevel/);
});

test('the runtime breadth roster is exactly the 70 symbols frozen in the source manifest', () => {
    const sorted = [...BREADTH_SYMBOLS].sort();
    assert.equal(sorted.length, 70);
    assert.equal(new Set(sorted).size, 70);
    assert.equal(UNIVERSE_SHA256, '5f514a837018c58e0d6dc0fd27205d1b39855d058e86fce52c00fa975ace0f25');
    const manifestPath = path.join(__dirname, '..', 'data', 'ta', 'incoming', 'alpaca-sip-expanded', '2026-10-04', 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    assert.deepEqual(sorted, [...manifest.universe.equities].sort());
});

test('parity audit compares exact feature order and enforces the declared numeric tolerance', () => {
    const left = { featureNames: ['a', 'b'], featureVector: [1, null], availabilityVector: [true, false] };
    const same = { featureNames: ['a', 'b'], featureVector: [1 + 1e-10, null], availabilityVector: [true, false] };
    const parity = verifyVectorParity(left, same);
    assert.equal(parity.errors, 0);
    assert.ok(parity.maxAbsoluteError <= 1e-9);
    const wrongOrder = { ...same, featureNames: ['b', 'a'] };
    assert.deepEqual(verifyVectorParity(left, wrongOrder), { errors: 1, maxAbsoluteError: null });
});
