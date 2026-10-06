const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeBars, buildChartAnalysis } = require('../services/stockChart');

function bars(count, start = '2025-01-01') {
    const first = Date.parse(start + 'T00:00:00Z');
    return Array.from({ length: count }, (_, index) => {
        const close = 100 + index;
        return {
            date: new Date(first + index * 86400000).toISOString().slice(0, 10),
            open: close - 0.5, high: close + 1, low: close - 1, close, volume: 1000 + index
        };
    });
}

test('normalizes chronology and removes impossible candles without inventing volume', () => {
    const raw = [bars(1, '2025-01-03')[0], {
        date: '2025-01-02', open: 100, high: 99, low: 98, close: 100, volume: 100
    }, { ...bars(1, '2025-01-01')[0], volume: null }];
    const result = normalizeBars(raw);
    assert.deepEqual(result.map((row) => row.time), ['2025-01-01', '2025-01-03']);
    assert.equal(result[0].volume, null);
});

test('EMA uses full history before visible range is sliced', () => {
    const result = buildChartAnalysis(bars(130), { symbol: 'TEST', range: '1mo', currency: 'USD' });
    assert.equal(result.status, 'available');
    assert.ok(result.bars.length < 130);
    assert.ok(Math.abs(result.bars.at(-1).ema20 - 219.5) < 1e-9);
    assert.ok(Math.abs(result.bars.at(-1).ema50 - 204.5) < 1e-9);
    assert.ok(Math.abs(result.bars.at(-1).ema100 - 179.5) < 1e-9);
});

test('support and resistance use the twenty candles preceding the latest bar', () => {
    const result = buildChartAnalysis(bars(130), { symbol: 'TEST', range: '3mo' });
    assert.equal(result.levels.support20, 208);
    assert.equal(result.levels.resistance20, 229);
    assert.equal(result.levels.window, 'previous_20_daily_bars');
    assert.ok(Number.isFinite(result.indicators.rsi14));
    assert.ok(Number.isFinite(result.indicators.macd));
});

test('short and empty histories remain explicit', () => {
    const short = buildChartAnalysis(bars(15), { symbol: 'TEST' });
    assert.equal(short.bars.at(-1).ema20, null);
    assert.equal(short.levels.support20, null);
    assert.ok(short.issues.includes('insufficient_history_levels'));
    const empty = buildChartAnalysis([], { symbol: 'NONE' });
    assert.equal(empty.status, 'unavailable');
    assert.deepEqual(empty.bars, []);
    assert.deepEqual(empty.issues, ['price_history_unavailable']);
});

test('unsupported ranges are rejected', () => {
    assert.throws(() => buildChartAnalysis(bars(20), { range: 'all' }), RangeError);
});
