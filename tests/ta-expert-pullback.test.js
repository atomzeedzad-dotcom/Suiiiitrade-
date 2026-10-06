'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
    detectConfirmedSetupAt,
    buildTradePlan,
    simulateTrade,
    assertNoOverlappingTradesBySymbol,
    aggregateTradeSummaries,
    readDevelopmentBars
} = require('../data/ta/us-model-exploratory/train-expert-pullback');

function risingSetup() {
    const bars = Array.from({ length: 9 }, (_, index) => ({
        timestamp: new Date(Date.parse('2025-01-06T14:30:00.000Z') + index * 300000).toISOString(),
        open: 100 + index * 0.1, high: 100.5 + index * 0.1,
        low: 99.8 + index * 0.1, close: 100.2 + index * 0.1, volume: 1000
    }));
    bars[5] = { ...bars[5], open: 100.5, high: 100.6, low: 100.0, close: 100.2 };
    bars[6] = { ...bars[6], open: 100.2, high: 100.7, low: 100.1, close: 100.5 };
    bars[7] = { ...bars[7], open: 100.5, high: 101.0, low: 100.4, close: 100.9 };
    const indicators = {
        ema20: bars.map((_, index) => 99 + index * 0.2),
        ema50: bars.map((_, index) => 98 + index * 0.15),
        atr: bars.map(() => 1)
    };
    return { bars, indicators };
}

test('trend-pullback confirmation is causal and rejects a non-reclaiming close', () => {
    const { bars, indicators } = risingSetup();
    const setup = detectConfirmedSetupAt({ bars, indicators, index: 7, side: 'long', pullbackIndex: 5 });
    assert.ok(setup);
    assert.equal(setup.side, 'long');
    assert.equal(setup.signalIndex, 7);
    assert.equal(setup.pullbackIndex, 5);

    const withFutureShock = [...bars, { ...bars[8], timestamp: '2025-01-06T15:15:00.000Z', close: 50 }];
    assert.deepEqual(
        detectConfirmedSetupAt({ bars: withFutureShock, indicators, index: 7, side: 'long', pullbackIndex: 5 }),
        setup
    );
    const failedConfirmation = bars.map((bar) => ({ ...bar }));
    failedConfirmation[7] = { ...failedConfirmation[7], close: 100.3 };
    assert.equal(detectConfirmedSetupAt({ bars: failedConfirmation, indicators, index: 7, side: 'long', pullbackIndex: 5 }), null);
});

test('trade plan enters at the next bar open and places stop beyond the pullback swing', () => {
    const { bars } = risingSetup();
    bars[8] = { ...bars[8], open: 101.1, high: 101.3, low: 100.9, close: 101.2 };
    const plan = buildTradePlan({ bars, signalIndex: 7, pullbackIndex: 5, side: 'long', atr: 1 });
    assert.equal(plan.entryIndex, 8);
    assert.equal(plan.entryPrice, bars[8].open);
    assert.ok(plan.stopPrice < bars[5].low);
    assert.ok(plan.targetPrice > plan.entryPrice);
    assert.ok(Math.abs((plan.targetPrice - plan.entryPrice) / (plan.entryPrice - plan.stopPrice) - 1.5) < 1e-12);
});

test('same-bar stop and target ambiguity resolves pessimistically to the stop', () => {
    const bars = [
        { timestamp: '2025-01-06T14:30:00.000Z', open: 100, high: 100, low: 100, close: 100 },
        { timestamp: '2025-01-06T14:35:00.000Z', open: 100, high: 104, low: 96, close: 101 }
    ];
    const result = simulateTrade({ side: 'long', entryIndex: 1, entryPrice: 100, stopPrice: 98, targetPrice: 103, risk: 2 }, bars, { maxHoldingBars: 1 });
    assert.equal(result.exitReason, 'stop_ambiguous');
    assert.equal(result.exitPrice, 98);
    assert.equal(result.grossR, -1);
});

test('time stop exits at the final allowed bar close and applies round-trip cost sensitivity', () => {
    const bars = [
        { timestamp: '2025-01-06T14:30:00.000Z', open: 100, high: 100, low: 100, close: 100 },
        { timestamp: '2025-01-06T14:35:00.000Z', open: 100, high: 101, low: 99.5, close: 100.5 },
        { timestamp: '2025-01-06T14:40:00.000Z', open: 100.5, high: 101, low: 100, close: 100.5 }
    ];
    const result = simulateTrade({ side: 'long', entryIndex: 1, entryPrice: 100, stopPrice: 98, targetPrice: 103, risk: 2 }, bars, { maxHoldingBars: 2 });
    assert.equal(result.exitReason, 'time_stop');
    assert.equal(result.exitPrice, 100.5);
    assert.equal(result.grossR, 0.25);
    assert.equal(result.netRByRoundTripCostBps['0'], 0.25);
    assert.ok(result.netRByRoundTripCostBps['10'] < result.netRByRoundTripCostBps['5']);
});

test('executable trades for one symbol cannot overlap', () => {
    assert.equal(assertNoOverlappingTradesBySymbol([
        { symbol: 'A', entryIndex: 4, exitIndex: 7 },
        { symbol: 'A', entryIndex: 8, exitIndex: 10 },
        { symbol: 'B', entryIndex: 4, exitIndex: 9 }
    ]), true);
    assert.throws(() => assertNoOverlappingTradesBySymbol([
        { symbol: 'A', entryIndex: 4, exitIndex: 7 },
        { symbol: 'A', entryIndex: 7, exitIndex: 10 }
    ]), /Overlapping same-symbol trades/);
});

test('fold trade summaries aggregate with trade-count weighting', () => {
    const aggregate = aggregateTradeSummaries([
        { trades: 2, winRate: 0.5, targetHitRate: 0.5, grossExpectancyR: 0.25,
            meanMaxAdverseExcursionR: -0.5, meanMaxFavorableExcursionR: 1,
            outcomeClasses: { target: 1, stop: 1 }, byRoundTripCostBps: { 0: 0.25, 5: 0.1, 10: -0.1 } },
        { trades: 1, winRate: 0, targetHitRate: 0, grossExpectancyR: -1,
            meanMaxAdverseExcursionR: -1, meanMaxFavorableExcursionR: 0.2,
            outcomeClasses: { stop: 1 }, byRoundTripCostBps: { 0: -1, 5: -1.2, 10: -1.4 } }
    ]);
    assert.equal(aggregate.trades, 3);
    assert.equal(aggregate.winRate, 1 / 3);
    assert.equal(aggregate.grossExpectancyR, -1 / 6);
    assert.equal(aggregate.outcomeClasses.stop, 2);
    assert.equal(aggregate.byRoundTripCostBps['10'], -1.6 / 3);
});

test('pullback reader stops before parsing a boundary instant written with a timezone offset', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'portfolio-pullback-cutoff-'));
    const file = path.join(root, 'MSFT.jsonl');
    const developmentBar = {
        timestamp: '2026-05-11T19:55:00.000Z', symbol: 'MSFT',
        open: 100, high: 101, low: 99, close: 100.5, volume: 1000
    };
    const malformedHoldoutPayload = '{"timestamp":"2026-05-11T19:00:00-05:00","symbol":"MSFT","open":';
    fs.writeFileSync(file, JSON.stringify(developmentBar) + '\n' + malformedHoldoutPayload + '\n');

    try {
        const bars = await readDevelopmentBars('MSFT', file);
        assert.deepEqual(bars.map((bar) => bar.timestamp), [developmentBar.timestamp]);
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});
