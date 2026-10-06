'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const {
    calculateCostRiskRatio,
    calculateNetR,
    getCostScenario,
    summarizeQuoteSample
} = require('../services/ta/setupExecutionCosts');

test('round-trip costs are applied once and divided by signal-time initial risk', () => {
    const result = calculateNetR({ side: 'long', entryPrice: 100, exitPrice: 101, initialRiskPerShare: 2, roundTripBps: 5 });

    assert.equal(result.grossR, 0.5);
    assert.equal(result.roundTripCostPerShare, 0.05);
    assert.equal(result.costR, 0.025);
    assert.equal(result.netR, 0.475);
    assert.equal(result.costAppliedOnce, true);
    assert.equal(result.costSource, 'declared_all_in_round_trip_scenario');
});

test('no-fill events keep net R at zero and short returns stay hypothetical', () => {
    assert.deepEqual(calculateNetR({ side: 'long', entryPrice: 100, exitPrice: 101, initialRiskPerShare: 2,
        roundTripBps: 10, executed: false }), {
        grossR: 0, roundTripCostPerShare: 0, costR: 0, netR: 0, executed: false, costAppliedOnce: false,
        costSource: 'no_fill_zero_outcome', executableSideStatus: 'long_proxy'
    });
    const short = calculateNetR({ side: 'short', entryPrice: 100, exitPrice: 99, initialRiskPerShare: 2, roundTripBps: 5 });
    assert.equal(short.grossR, 0.5);
    assert.equal(short.netR, 0.475);
    assert.equal(short.executableSideStatus, 'hypothetical_only_borrow_unverified');
});

test('only predeclared round-trip scenarios are accepted and narrow stops expose cost risk', () => {
    assert.equal(getCostScenario(0).costFraction, 0);
    assert.equal(getCostScenario(10).roundTripBps, 10);
    assert.throws(() => getCostScenario(7), /declared round-trip scenario/i);
    assert.equal(calculateCostRiskRatio({ plannedEntryPrice: 100, initialRiskPerShare: 0.25, roundTripBps: 5 }), 0.2);
    assert.throws(() => calculateCostRiskRatio({ plannedEntryPrice: 100, initialRiskPerShare: 0, roundTripBps: 5 }), /initial risk/i);
    assert.throws(() => calculateNetR({ side: 'long', entryPrice: 100, exitPrice: 101, initialRiskPerShare: 1, roundTripBps: 5.1 }), /declared round-trip scenario/i);
});

test('quote summary is aggregate-only and preserves event, regime, time-of-day, spread, and age coverage', () => {
    const summary = summarizeQuoteSample({
        events: [
            { symbol: 'AAPL', sessionDate: '2024-01-16', foldId: 'fold-1', spyRegime: 'bull', signalTimestamp: '2024-01-16T14:35:00Z' },
            { symbol: 'JPM', sessionDate: '2024-07-16', foldId: 'fold-2', spyRegime: 'bear', signalTimestamp: '2024-07-16T13:35:00Z' }
        ],
        quotes: [
            { symbol: 'AAPL', eventTimestamp: '2024-01-16T14:35:00Z', quoteAgeMs: 100, quote: { bp: 99.99, ap: 100.01, t: '2024-01-16T14:34:59.900Z' } },
            { symbol: 'JPM', eventTimestamp: '2024-07-16T13:35:00Z', quoteAgeMs: 900, quote: { bp: 199.96, ap: 200.04, t: '2024-07-16T13:34:59.100Z' } }
        ]
    });

    assert.equal(summary.selectedEventCount, 2);
    assert.equal(summary.quoteRowCount, 2);
    assert.deepEqual(summary.bySymbol, [{ symbol: 'AAPL', events: 1, quotes: 1 }, { symbol: 'JPM', events: 1, quotes: 1 }]);
    assert.equal(summary.byRegime.bull, 1);
    assert.equal(summary.byRegime.bear, 1);
    assert.equal(summary.byTimeOfDay.opening, 2);
    assert.equal(summary.spreadBps.median, 3);
    assert.equal(summary.spreadBps.p90, 3.8);
    assert.equal(summary.quoteAgeMs.median, 500);
    assert.equal(summary.quoteAgeMs.p90, 820);
    assert.equal(Object.hasOwn(summary, 'quotes'), false);
});
