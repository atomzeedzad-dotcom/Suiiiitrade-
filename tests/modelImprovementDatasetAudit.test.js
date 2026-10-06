'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const {
    inspectTimestampTransition,
    marketClock,
    buildMarketTrendRegimes,
    summarizeCoverage,
    summarizeQuoteScale,
    validateBarRecord,
    validateDatasetQc
} = require('../scripts/ta-data/model-improvement/audit-dataset');

const session = { date: '2024-01-16', open: '09:30', close: '16:00' };
const source = { provider: 'Alpaca', feed: 'sip', timeframe: '5Min', adjustment: 'split' };
const goodBar = {
    symbol: 'AAPL', timestamp: '2024-01-16T14:30:00Z', open: 100, high: 101, low: 99, close: 100.5, volume: 10, source
};

test('New York session clock handles both standard time and daylight time', () => {
    assert.deepEqual(marketClock('2024-01-16T14:30:00Z'), { date: '2024-01-16', minute: 570 });
    assert.deepEqual(marketClock('2024-07-16T13:30:00Z'), { date: '2024-07-16', minute: 570 });
});

test('bar audit accepts valid split-adjusted bars and rejects wrong symbol/source, malformed OHLC and off-session rows', () => {
    assert.deepEqual(validateBarRecord(goodBar, { symbol: 'AAPL', cutoffExclusive: '2024-02-01T00:00:00Z', sessions: new Map([[session.date, session]]) }), []);
    assert.ok(validateBarRecord({ ...goodBar, high: 98 }, { symbol: 'AAPL', sessions: new Map([[session.date, session]]) }).includes('invalid_ohlc'));
    assert.ok(validateBarRecord({ ...goodBar, symbol: 'MSFT' }, { symbol: 'AAPL', sessions: new Map([[session.date, session]]) }).includes('wrong_symbol'));
    assert.ok(validateBarRecord({ ...goodBar, source: { ...source, adjustment: 'raw' } }, { symbol: 'AAPL', sessions: new Map([[session.date, session]]) }).includes('wrong_source_metadata'));
    assert.ok(validateBarRecord({ ...goodBar, timestamp: '2024-01-16T13:00:00Z' }, { symbol: 'AAPL', sessions: new Map([[session.date, session]]) }).includes('off_calendar_or_session'));
});

test('timestamp audit distinguishes duplicates, out-of-order rows and missing 5-minute slots', () => {
    assert.deepEqual(inspectTimestampTransition('2024-01-16T14:30:00Z', '2024-01-16T14:35:00Z'), { error: null, missingIntervals: 0 });
    assert.equal(inspectTimestampTransition('2024-01-16T14:30:00Z', '2024-01-16T14:30:00Z').error, 'duplicate_or_out_of_order');
    assert.equal(inspectTimestampTransition('2024-01-16T14:35:00Z', '2024-01-16T14:30:00Z').error, 'duplicate_or_out_of_order');
    assert.deepEqual(inspectTimestampTransition('2024-01-16T14:30:00Z', '2024-01-16T14:45:00Z'), { error: null, missingIntervals: 2 });
    assert.deepEqual(inspectTimestampTransition('2024-01-16T19:55:00Z', '2024-01-17T14:30:00Z'), { error: null, missingIntervals: 0 });
});

test('QC summary must match its manifest hash and report no row-quality errors', () => {
    const manifest = { dataSha256: 'a'.repeat(64), calendarSha256: 'b'.repeat(64), symbols: [{ symbol: 'AAPL' }],
        coverage: { calendarSessions: 1 }, stats: { perYear: [{ year: 2024, bars: 5, sha256: 'c'.repeat(64) }] } };
    const qc = { result: 'pass', datasetSha256: 'a'.repeat(64), calendarSha256: 'b'.repeat(64), rowsChecked: 5,
        quality: { bars: 5, invalidJson: 0, malformedOhlc: 0, offCalendarOrSession: 0, wrongSourceMetadata: 0, duplicateOrOutOfOrder: 0 },
        perYear: [{ year: 2024, bars: 5, sha256: 'c'.repeat(64) }] };
    assert.equal(validateDatasetQc(manifest, qc, 'base').rows, 5);
    assert.throws(() => validateDatasetQc(manifest, { ...qc, result: 'fail' }, 'base'), /QC did not pass/i);
    assert.throws(() => validateDatasetQc(manifest, { ...qc, quality: { ...qc.quality, malformedOhlc: 1 } }, 'base'), /quality errors/i);
    assert.throws(() => validateDatasetQc(manifest, { ...qc, datasetSha256: 'd'.repeat(64) }, 'base'), /manifest hash/i);
});

test('market trend coverage uses only completed prior sessions and exposes warmup dates', () => {
    const closes = Array.from({ length: 203 }, (_, index) => ({
        date: new Date(Date.UTC(2024, 0, 1 + index)).toISOString().slice(0, 10), close: 100
    }));
    closes[200].close = 110;
    closes[201].close = 120;
    closes[202].close = 80;

    const regimes = buildMarketTrendRegimes(closes, 200);

    assert.equal(regimes.get(closes[199].date).regime, 'insufficient_history');
    assert.equal(regimes.get(closes[200].date).regime, 'at_or_below_prior_sma200');
    assert.equal(regimes.get(closes[201].date).regime, 'above_prior_sma200');
    assert.equal(regimes.get(closes[202].date).regime, 'above_prior_sma200');
    assert.equal(regimes.get(closes[202].date).asOfDate, closes[201].date);
});

test('coverage aggregation reports annual, session-pair, and causal market-regime counts', () => {
    const report = summarizeCoverage([
        { symbol: 'AAPL', byYear: { 2024: { bars: 3, sessions: 2 }, 2025: { bars: 2, sessions: 1 } },
            byRegime: { above_prior_sma200: { bars: 3, sessions: 1 }, at_or_below_prior_sma200: { bars: 2, sessions: 1 } } },
        { symbol: 'MSFT', byYear: { 2024: { bars: 4, sessions: 2 } },
            byRegime: { above_prior_sma200: { bars: 4, sessions: 2 } } }
    ]);

    assert.deepEqual(report.byYear, [
        { year: 2024, bars: 7, symbolSessionPairs: 4, symbolsWithBars: 2 },
        { year: 2025, bars: 2, symbolSessionPairs: 1, symbolsWithBars: 1 }
    ]);
    assert.deepEqual(report.byRegime, [
        { regime: 'above_prior_sma200', bars: 7, symbolSessionPairs: 3, symbolsWithBars: 2 },
        { regime: 'at_or_below_prior_sma200', bars: 2, symbolSessionPairs: 1, symbolsWithBars: 1 }
    ]);
});

test('quote scale summary surfaces raw quote versus split-adjusted bar mismatches without applying a conversion', () => {
    const report = summarizeQuoteScale([
        { symbol: 'AAPL', ratio: 1.001, midInsideBarRange: true },
        { symbol: 'AAPL', ratio: 0.999, midInsideBarRange: true },
        { symbol: 'NVDA', ratio: 40, midInsideBarRange: false },
        { symbol: 'NVDA', ratio: 1, midInsideBarRange: true }
    ]);

    assert.deepEqual(report, [
        { symbol: 'AAPL', sampleRows: 2, ratioWithinTwoPercent: 2, midInsideBarRange: 2, medianRawQuoteToSplitAdjustedCloseRatio: 1 },
        { symbol: 'NVDA', sampleRows: 2, ratioWithinTwoPercent: 1, midInsideBarRange: 1, medianRawQuoteToSplitAdjustedCloseRatio: 20.5 }
    ]);
});
