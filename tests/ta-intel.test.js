'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { detectCandles } = require('../services/ta/patterns');
const { closeOnlyPointFigure, detectHarmonicCandidates, detectZigZag, detectGaps, detectChartPatterns, detectRangeBreakouts, detectGapPatternCandidates, detectIslandReversals, fibonacciAbcProjection, fibonacciTimeZones, fibonacciClusters, dailyVolumeWeightedZones, kdeLevelPeaks, detectRoleReversals, detectSupplyDemandZones, detectOrderBlocks, periodPivotFamilies, previousPeriodLevels } = require('../services/ta/catalog/detectors');
const { buildCatalog } = require('../services/ta/catalog/registry');
const { benchmarkHarmonicRandomWalk, benchmarkRealBackgrounds, benchmarkSynthetic, detectionsFor, injectPattern, makeBackground } = require('../services/ta/catalog/synth');

const candle = (date, open, high, low, close, volume = 100) => ({ date, open, high, low, close, volume });

test('daily candle catalog exposes the named families and applies objective geometry', () => {
    const bars = [
        candle('2025-01-01', 10, 10.2, 9.8, 10.01),
        candle('2025-01-02', 10.5, 11, 9, 9.5),
        candle('2025-01-03', 9.4, 10.7, 9.3, 10.6)
    ];
    const found = detectCandles(bars);
    assert.ok(Object.keys(found).length >= 50);
    assert.equal(found.doji[0], true);
    assert.equal(found.bullishEngulfing[2], true);
    assert.ok(Array.isArray(found.morningDojiStar));
});

test('ZigZag pivots appear only after the configured reversal and do not use later bars', () => {
    const closes = [10, 12, 13, 11.9, 9, 10, 12, 10];
    const bars = closes.map((close, i) => candle(`2025-02-${String(i + 1).padStart(2, '0')}`, close, close + 0.1, close - 0.1, close));
    const beforeReversal = detectZigZag(bars.slice(0, 4), { mode: 'percent', threshold: 0.1 });
    const afterReversal = detectZigZag(bars.slice(0, 5), { mode: 'percent', threshold: 0.1 });
    assert.equal(beforeReversal.some((pivot) => pivot.index === 2 && pivot.type === 'high'), false);
    const peak = afterReversal.find((pivot) => pivot.index === 2 && pivot.type === 'high');
    assert.equal(peak.confirmedAt, 4);
    const alteredFuture = bars.slice(0, 5).concat([candle('2025-02-06', 50, 51, 49, 50)]);
    assert.deepEqual(detectZigZag(alteredFuture, { mode: 'percent', threshold: 0.1 }).find((pivot) => pivot.index === 2 && pivot.type === 'high'), peak);
});

test('gap events are timestamped on the first daily bar that proves the gap', () => {
    const bars = [candle('2025-03-03', 10, 11, 9, 10), candle('2025-03-04', 12, 13, 12, 12.5)];
    const gap = detectGaps(bars)[0];
    assert.deepEqual({ type: gap.type, index: gap.index, confirmedAt: gap.confirmedAt, lower: gap.lower, upper: gap.upper }, { type: 'gap_up', index: 1, confirmedAt: 1, lower: 11, upper: 12 });
});

test('previous completed month levels exclude the active month and expose source dates', () => {
    const bars = [
        candle('2024-01-30', 10, 12, 9, 11),
        candle('2024-01-31', 11, 13, 10, 12),
        candle('2024-02-01', 12, 14, 11, 13),
        candle('2024-02-02', 13, 99, 1, 50)
    ];
    const result = previousPeriodLevels(bars, 'monthly', { asOfDate: '2024-02-02' });
    assert.equal(result.status, 'available');
    assert.deepEqual(result.levels, { O: 10, H: 13, L: 9, C: 12 });
    assert.equal(result.sourcePeriodStartDate, '2024-01-30');
    assert.equal(result.sourcePeriodEndDate, '2024-01-31');
    assert.equal(result.confirmedAtDate, '2024-01-31');
});

test('all pivot formula families are available on completed daily, weekly, and monthly periods', () => {
    const bars = [
        candle('2024-01-29', 10, 12, 9, 11), candle('2024-01-30', 11, 13, 10, 12),
        candle('2024-01-31', 12, 14, 11, 13), candle('2024-02-01', 13, 15, 12, 14),
        candle('2024-02-02', 14, 16, 13, 15), candle('2024-02-05', 15, 17, 14, 16),
        candle('2024-02-06', 16, 99, 1, 50)
    ];
    for (const period of ['daily', 'weekly', 'monthly']) {
        const result = periodPivotFamilies(bars, period, { asOfDate: '2024-02-06' });
        assert.equal(result.status, 'available', period);
        assert.equal(result.period, period);
        for (const family of ['classic', 'woodie', 'camarilla', 'fibonacci', 'demark']) {
            assert.equal(result.families[family].family, family);
            assert.ok(Object.keys(result.families[family].levels).length >= 3, `${family} ${period}`);
            assert.equal(result.families[family].confirmedAtDate, result.confirmedAtDate);
        }
    }
});

test('triple top and head-and-shoulders candidates confirm only after a neckline close', () => {
    const centers = [8, 9, 10, 8, 7, 8, 10.1, 8, 7, 8, 9.9, 8, 6, 7, 7, 7, 7, 7];
    const bars = centers.map((center, i) => candle(`2025-06-${String(i + 1).padStart(2, '0')}`, center, center + 0.2, center - 0.2, center));
    const triple = detectChartPatterns(bars, { pivotWidth: 1, minSeparation: 2, maxSeparation: 20, toleranceAtr: 0.5, atrPeriod: 3 });
    const top = triple.find((pattern) => pattern.id === 'triple_top');
    assert.ok(top, 'triple top should be found');
    assert.equal(top.confirmedAt, 12);
    assert.ok(top.points.every((point) => point.confirmedAt <= top.confirmedAt));

    const hsCenters = [8, 9, 10, 8, 5, 8, 14, 9, 5, 9, 10, 8, 4, 7, 7, 7, 7, 7];
    const hsBars = hsCenters.map((center, i) => candle(`2025-07-${String(i + 1).padStart(2, '0')}`, center, center + 0.2, center - 0.2, center));
    const shoulder = detectChartPatterns(hsBars, { pivotWidth: 1, minSeparation: 2, maxSeparation: 20, toleranceAtr: 0.5, headHeightAtr: 0.5, atrPeriod: 3 });
    const pattern = shoulder.find((candidate) => candidate.id === 'head_and_shoulders');
    assert.ok(pattern, 'head and shoulders should be found');
    assert.equal(pattern.confirmedAt, 12);
    assert.equal(pattern.points.length, 5);
});

test('Fibonacci ABC, time zones, clusters, KDE, and daily volume zones use only completed bars', () => {
    const highs = [9, 10, 12, 10, 9, 10, 11, 9, 10, 9, 12, 10, 9, 9, 9, 9];
    const lows = [8, 7, 8, 7, 5, 7, 8, 7, 6, 7, 8, 7, 4, 7, 7, 7];
    const bars = highs.map((high, i) => {
        const low = lows[i], open = low + (high - low) * 0.45, close = low + (high - low) * 0.55;
        return { date: `2025-08-${String(i + 1).padStart(2, '0')}`, open, high, low, close, volume: 100 + i };
    });
    const prefix = bars.slice(0, 10);
    const abc = fibonacciAbcProjection(prefix, { pivotWidth: 1, atrPeriod: 2 });
    assert.equal(abc.status, 'available');
    assert.equal(abc.anchors.length, 3);
    assert.ok(Object.keys(abc.levels).length >= 3);
    const time = fibonacciTimeZones(prefix, { pivotWidth: 1, ratios: [1, 2, 3] });
    assert.equal(time.status, 'available');
    assert.ok(time.zones.every((zone) => zone.index > time.asOfIndex));
    const clusters = fibonacciClusters(bars, { pivotWidth: 1, atrPeriod: 2, toleranceAtr: 1, minConfluence: 2 });
    assert.ok(Array.isArray(clusters));
    const kde = kdeLevelPeaks(prefix, { pivotWidth: 1, atrPeriod: 2, bandwidthAtr: 1 });
    assert.equal(kde.status, 'available');
    const volumeZones = dailyVolumeWeightedZones(prefix, { atrPeriod: 2, binAtr: 0.5 });
    assert.equal(volumeZones.status, 'approximate_daily_volume');
    assert.ok(volumeZones.zones.length > 0);
    assert.ok(abc.anchors.every((point) => point.confirmedAt < prefix.length));
});

test('role reversal waits for a break then a successful retest, using prefix-only bars', () => {
    const rows = [
        [9, 10, 8.5, 9.5], [10, 11, 9, 10], [10.5, 12, 10, 11], [10, 11, 9, 10],
        [12.5, 13.5, 12, 13], [12.5, 13, 11.8, 12.6], [12.6, 13.2, 12, 12.8]
    ];
    const bars = rows.map(([open, high, low, close], i) => candle(`2025-09-${String(i + 1).padStart(2, '0')}`, open, high, low, close));
    const events = detectRoleReversals(bars, { pivotWidth: 1, atrPeriod: 2, breakoutAtr: 0.1, touchAtr: 0.5, retestWindow: 5 });
    const event = events.find((row) => row.id === 'resistance_to_support');
    assert.ok(event);
    assert.equal(event.breakoutIndex, 4);
    assert.equal(event.confirmedAt, 5);
    assert.deepEqual(detectRoleReversals(bars.slice(0, 6), { pivotWidth: 1, atrPeriod: 2, breakoutAtr: 0.1, touchAtr: 0.5, retestWindow: 5 }).find((row) => row.id === 'resistance_to_support'), event);
});

test('displacement zones and order blocks expose base-candle bounds and invalidation rules', () => {
    const rows = [
        [9, 10, 8.5, 9.5], [9.5, 10, 8, 9], [9.2, 10, 8.5, 9.4],
        [9.5, 10, 8.5, 9], [10.2, 13, 10, 13], [12, 12.5, 7.9, 8.2]
    ];
    const bars = rows.map(([open, high, low, close], i) => candle(`2025-10-${String(i + 1).padStart(2, '0')}`, open, high, low, close));
    const demand = detectSupplyDemandZones(bars, { baseBars: 3, atrPeriod: 2, displacementAtr: 0.5 });
    const zone = demand.find((row) => row.side === 'demand' && row.baseIndex === 3);
    assert.ok(zone);
    assert.equal(zone.status, 'invalidated');
    assert.equal(zone.invalidationIndex, 5);
    const orderBlocks = detectOrderBlocks(bars, { baseBars: 3, breakoutLookback: 3, atrPeriod: 2, displacementAtr: 0.5 });
    const block = orderBlocks.find((row) => row.id === 'bullish_order_block' && row.baseIndex === 3);
    assert.ok(block);
    assert.equal(block.confirmedAt, 4);
});

test('range and regression channel breakouts use the prior window as their boundary', () => {
    const bars = Array.from({ length: 75 }, (_, i) => {
        const close = 105 + Math.sin(i * Math.PI / 4) * 3;
        const date = new Date(Date.UTC(2025, 0, i + 1)).toISOString().slice(0, 10);
        return candle(date, close, close + 1, close - 1, close);
    });
    bars.push(candle('2025-03-17', 111, 113, 110, 112));
    const found = detectRangeBreakouts(bars, { lookback: 60, pivotWidth: 1, atrPeriod: 5, toleranceAtr: 1, minTouches: 2 });
    assert.ok(found.some((row) => row.id === 'rectangle'));
    assert.ok(found.some((row) => row.id === 'channel_breakout'));
    const prefix = bars.slice(0, -1);
    assert.equal(detectRangeBreakouts(prefix, { lookback: 60, pivotWidth: 1, atrPeriod: 5, toleranceAtr: 1, minTouches: 2 }).some((row) => row.confirmedAt === prefix.length - 1), false);
});

test('island reversal requires two opposing gaps that isolate the intervening bars', () => {
    const rows = [[9,10,8,9],[9,10,8.5,9.5],[12,13,11.5,12.5],[12.2,13,12,12.6],[10.8,11.2,10,10.5]];
    const bars = rows.map(([open,high,low,close],i)=>candle(`2025-12-0${i+1}`,open,high,low,close));
    const events = detectIslandReversals(bars, { maxGapSeparation: 5 });
    assert.equal(events.length,1);
    assert.equal(events[0].id,'island_top');
    assert.equal(events[0].confirmedAt,4);
    assert.deepEqual(detectIslandReversals(bars.slice(0,4), { maxGapSeparation: 5 }),[]);
});

test('gap classifications separate prior-range breakaways and established-trend gaps', () => {
    const bars = Array.from({length:40},(_,i)=>{
        const close=100+i*0.3, date=new Date(Date.UTC(2025,0,i+1)).toISOString().slice(0,10);
        return candle(date,close-.1,close+.2,close-.2,close);
    });
    const previous=bars.at(-1);
    bars.push(candle('2025-02-10',previous.high+2,previous.high+3,previous.high+2,previous.high+2.5));
    const events=detectGapPatternCandidates(bars,{atrPeriod:5,minGapAtr:0.25,trendBars:10,rangeLookback:20});
    assert.ok(events.some((event)=>event.kind==='breakaway'));
});

test('harmonic detector returns no candidate before five confirmed swings exist', () => {
    const bars=Array.from({length:12},(_,i)=>candle(`2025-04-${String(i+1).padStart(2,'0')}`,10+i%2,11+i%2,9+i%2,10.5+i%2));
    assert.deepEqual(detectHarmonicCandidates(bars,{pivotWidth:1}),[]);
});

test('close-only Point and Figure reports excessive box expansion without allocating it',()=>{
    const bars=[candle('2025-05-01',1000,1001,999,1000),candle('2025-05-02',1100,1101,1099,1100)];
    const result=closeOnlyPointFigure(bars,{boxSize:0.001,reversalBoxes:3});
    assert.equal(result.status,'unavailable_box_count_limit');
    assert.deepEqual(result.columns,[]);
});

test('catalog enumerates named objective and documented-only technique groups', () => {
    const catalog = buildCatalog();
    const ids = new Set(catalog.map((entry) => entry.id));
    for (const id of ['zigzag-percent', 'trendline-log', 'regression-channel', 'fibonacci-retracement', 'harmonic-gartley', 'market-profile', 'candle-abandoned-baby-bullish', 'ichimoku-cloud', 'point-and-figure-close-only']) assert.ok(ids.has(id), id);
    assert.ok(catalog.length >= 100);
    assert.ok(catalog.every((entry) => entry.sources.length > 0 && ['implemented', 'documented_only'].includes(entry.implementation_status)));
});

test('chart, line and common candle guides are item-specific in Thai', () => {
    const byId = new Map(buildCatalog().map((entry) => [entry.id, entry]));
    const chartIds = ['ascending-triangle', 'double-top', 'cup-and-handle', 'island-reversal', 'vcp-contractions'];
    const lineIds = ['trendline-wick', 'trendline-close', 'andrews-pitchfork', 'gann-angles'];
    const candleIds = ['candle-hammer', 'candle-bullish-engulfing', 'candle-morning-star', 'candle-inside-bar', 'candle-rising-three-methods'];
    for (const group of [chartIds, lineIds, candleIds]) {
        const entries = group.map((id) => byId.get(id));
        assert.ok(entries.every(Boolean));
        for (const field of ['how_drawn_th', 'professional_reading_th', 'common_mistakes_th']) {
            assert.equal(new Set(entries.map((entry) => entry[field])).size, entries.length, `${field} should vary by item`);
        }
    }
    assert.equal(byId.get('candle-rising-three-methods').parameters.totalBars, 5);
    assert.equal(byId.get('candle-three-white-soldiers').parameters.totalBars, 3);
    assert.equal(byId.get('rising-wedge').implementation_status, 'documented_only');
});

test('catalog implementation status does not alias unsupported line variants to the same detector', () => {
    const byId = new Map(buildCatalog().map((entry) => [entry.id, entry]));
    for (const id of ['trendline-close', 'trendline-linear', 'highest-touch-cluster-line', 'raff-regression-channel']) {
        assert.equal(byId.get(id).implementation_status, 'documented_only', id);
        assert.ok(byId.get(id).implementation_reason, `${id} should explain the missing detector`);
    }
    for (const id of ['trendline-wick', 'trendline-log', 'parallel-channel']) {
        assert.equal(byId.get(id).implementation_status, 'implemented', id);
    }
});

test('every catalog item declares actual parameters or records that none are standardized', () => {
    const catalog = buildCatalog();
    const missing = catalog.filter((entry) => !entry.parameters || Object.keys(entry.parameters).length === 0).map((entry) => entry.id);
    const implementedWithoutParameters = catalog.filter((entry) => entry.implementation_status === 'implemented' && entry.parameters?.status === 'not_standardized').map((entry) => entry.id);
    assert.deepEqual(missing, []);
    assert.deepEqual(implementedWithoutParameters, []);
});

test('gallery selection metadata matches the twelve structural endpoints scanned per symbol', () => {
    const { SAMPLE_ENDPOINTS_PER_SYMBOL, selectionNote } = require('../services/ta/catalog/gallery-config');
    assert.equal(SAMPLE_ENDPOINTS_PER_SYMBOL, 12);
    assert.match(selectionNote, /up to 12 fixed-seed stratified endpoints per verified symbol/i);
});

test('real gallery does not label a single Bollinger band touch as a band walk', () => {
    const gallery = require('../data/ta/catalog-gallery.json');
    const walk = buildCatalog().find((entry) => entry.id === 'bollinger-walk');
    assert.equal(walk.implementation_status, 'documented_only');
    assert.equal((gallery.examples['bollinger-walk'] || []).length, 0);
});

test('real Bollinger squeeze examples meet the declared squeeze threshold', () => {
    const gallery = require('../data/ta/catalog-gallery.json');
    const examples = gallery.examples['bollinger-squeeze'] || [];
    assert.ok(examples.length > 0);
    for (const example of examples) assert.ok(example.points.every((point) => point.on === true), `${example.symbol} ${example.end}`);
});

test('real volatility-contraction examples show lower short-window realized volatility', () => {
    const gallery = require('../data/ta/catalog-gallery.json');
    const examples = gallery.examples['volatility-contraction'] || [];
    assert.ok(examples.length > 0);
    for (const example of examples) {
        for (const point of example.points) assert.ok(point.shortVolatility < point.longVolatility, `${example.symbol} ${point.date}`);
    }
});

test('round-number gallery labels the candidate side using its position relative to the close', () => {
    const gallery = require('../data/ta/catalog-gallery.json');
    const examples = gallery.examples['round-number-levels'] || [];
    assert.ok(examples.length > 0);
    for (const example of examples) {
        const close = example.windowBars.at(-1).close;
        const level = example.points[0].price;
        const expectedSide = level < close ? 'support_candidate' : level > close ? 'resistance_candidate' : 'at_close';
        assert.equal(example.side, expectedSide, `${example.symbol} ${example.end}`);
    }
});

test('gallery rules require a lower short-window volatility and classify round levels from price distance', () => {
    const { isVolatilityContraction, roundNumberCandidate } = require('../services/ta/catalog/gallery-rules');
    assert.equal(isVolatilityContraction(0.4, 0.5), true);
    assert.equal(isVolatilityContraction(0.6, 0.5), false);
    assert.equal(isVolatilityContraction(null, 0.5), false);
    assert.deepEqual(roundNumberCandidate(2.21), { step: 1, price: 2, side: 'support_candidate' });
    assert.deepEqual(roundNumberCandidate(2.76), { step: 1, price: 3, side: 'resistance_candidate' });
    assert.deepEqual(roundNumberCandidate(2), { step: 1, price: 2, side: 'at_close' });
});

test('synthetic detector benchmark is reproducible and reports measured counts', () => {
    const options = { seed: 71, repetitions: 2, noiseLevels: [0.03] };
    const first = benchmarkSynthetic(options);
    assert.deepEqual(benchmarkSynthetic(options), first);
    assert.ok(first.seed === 71 && first.totalBars > 0);
    assert.equal(first.detectors.length, 13);
    assert.ok(first.detectors.some((row) => row.id === 'ascending_triangle'));
    assert.ok(first.detectors.every((row) => row.recall != null && (row.precision != null || row.precisionDenominatorZero) && row.falsePositivesPer1000Bars != null && row.prefixRepaintRate != null && row.localizationError && (row.localizationError.observations === 0 || row.localizationError.meanBars != null)));
});

test('synthetic benchmark injects and measures the implemented triple and head-and-shoulders geometries', () => {
    const ids = ['triple_top', 'triple_bottom', 'head_and_shoulders', 'inverse_head_and_shoulders'];
    for (const id of ids) {
        const background = makeBackground({ seed: 39, length: 120, gapProbability: 0 });
        const injected = injectPattern(background, id, { start: 24, length: 56, scale: 1, timeWarp: 1 });
        assert.equal(injected.truth.injected, true, id);
        assert.ok(detectionsFor(id, injected.bars).some((event) => event.type === id), `${id} fixture should be detected`);
    }
    const result = benchmarkSynthetic({ seed: 39, repetitions: 1, noiseLevels: [0.03], scaleLevels: [1], timeWarpLevels: [1], length: 120, gapProbability: 0 });
    const rows = Object.fromEntries(result.detectors.map((row) => [row.id, row]));
    for (const id of ids) {
        assert.equal(rows[id]?.truePositive, 1, `${id} must match the injected ground truth`);
        assert.deepEqual(rows[id].parameterSensitivity.map((row) => row.toleranceAtr), [0.25, 0.5, 1]);
    }
    const catalog = buildCatalog({ benchmark: rows });
    for (const id of ids.map((value) => value.replace(/_/g, '-'))) {
        const entry = catalog.find((item) => item.id === id);
        assert.ok(entry?.benchmark?.recall != null, `${id} must link its benchmark into the catalog`);
    }
});

test('harmonic random-walk audit records false positives without claiming recall',()=>{
    const result=benchmarkHarmonicRandomWalk({seed:13,repetitions:1,noiseLevels:[0.01],length:120,gapProbability:0,gapScale:0});
    assert.equal(result.windowsPerDetector,1);
    assert.equal(result.detectors.length,6);
    assert.ok(result.detectors.every((row)=>row.recall==null&&row.precision==null&&row.falsePositivesPer1000Bars!=null));
});

test('real-bar benchmark keeps unlabelled background detections out of false-positive metrics', () => {
    const background = injectPattern(makeBackground({ seed: 39, length: 120, gapProbability: 0 }), 'ascending_triangle').bars;
    assert.ok(detectionsFor('ascending_triangle', background).length > 0);
    const result = benchmarkRealBackgrounds([{ symbol: 'SYNTHETIC-LABEL-CHECK', bars: background }], { seed: 1 });
    const row = result.detectors.find((item) => item.id === 'ascending_triangle');
    assert.equal(row.unlabeledBackgroundCandidates, 1);
    assert.equal(row.precision, null);
    assert.equal(row.falsePositive, null);
    assert.equal(row.falsePositivesPer1000Bars, null);
});
