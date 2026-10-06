const test = require('node:test');
const assert = require('node:assert/strict');
const { ema, rsi, atr, buildSwingPlan } = require('../services/swingTrade');

// Deterministic synthetic daily bars. `path` is a list of closes; highs/lows sit around them.
function bars(closes, { volume = 1_000_000, spread = 0.01, volumes = null } = {}) {
    return closes.map((close, i) => ({
        date: new Date(Date.UTC(2025, 0, 1) + i * 864e5).toISOString().slice(0, 10),
        open: i ? closes[i - 1] : close,
        high: close * (1 + spread),
        low: close * (1 - spread),
        close,
        volume: volumes ? volumes[i] : volume
    }));
}
const wave = (i, amp = 0.012) => 1 + amp * Math.sin(i / 3);
const rising = (n, start = 100, step = 0.004) => Array.from({ length: n }, (_, i) => start * Math.pow(1 + step, i) * wave(i));
const falling = (n, start = 200, step = 0.004) => Array.from({ length: n }, (_, i) => start * Math.pow(1 - step, i) * wave(i));

test('EMA of a constant series is that constant; EMA follows a known recursion', () => {
    assert.deepEqual(ema([5, 5, 5, 5], 2).slice(-1)[0], 5);
    const out = ema([1, 2, 3, 4, 5], 3); // seed = SMA(1,2,3)=2, k=0.5 -> 3, 4
    assert.equal(out[2], 2);
    assert.equal(out[3], 3);
    assert.equal(out[4], 4);
});

test('RSI is high for a steadily rising series and low for a falling one', () => {
    const up = Array.from({ length: 40 }, (_, i) => 100 + i);
    const down = Array.from({ length: 40 }, (_, i) => 200 - i);
    assert.ok(rsi(up, 14).at(-1) > 95);
    assert.ok(rsi(down, 14).at(-1) < 5);
});

test('ATR uses true range including gaps', () => {
    const b = [
        { high: 10, low: 9, close: 9.5 },
        { high: 12, low: 11, close: 11.5 } // gap: TR = 12 - 9.5 = 2.5
    ];
    const out = atr(b, 1);
    assert.equal(out.at(-1), 2.5);
});

test('fewer than 120 bars gives insufficient data and no plan', () => {
    const plan = buildSwingPlan(bars(rising(100)));
    assert.equal(plan.status, 'insufficient-data');
    assert.equal(plan.plan, null);
    assert.equal(plan.setup.signal, 'insufficient-data');
});

test('missing volume in the recent window is insufficient data, never a guess', () => {
    const closes = rising(200);
    const vols = closes.map((_, i) => (i > 190 ? null : 1_000_000));
    const plan = buildSwingPlan(bars(closes, { volumes: vols }));
    assert.equal(plan.status, 'insufficient-data');
    assert.equal(plan.plan, null);
});

test('downtrend: EMA20 < EMA50 < EMA100 gives avoid and no entry', () => {
    const plan = buildSwingPlan(bars(falling(220)));
    assert.equal(plan.trend.state, 'downtrend');
    assert.equal(plan.setup.signal, 'avoid');
    assert.equal(plan.plan, null);
});

test('uptrend pullback to EMA20 gives a buy setup with stop < entry < targets and R:R >= 1.5', () => {
    const closes = rising(200, 100, 0.004);
    const top = closes.at(-1);
    // five-day orderly pullback of ~4%, then a bounce day
    const pull = [0.99, 0.98, 0.972, 0.965, 0.962, 0.968].map((f) => top * f);
    const plan = buildSwingPlan(bars([...closes, ...pull]));
    assert.equal(plan.status, 'available');
    assert.equal(plan.trend.state, 'uptrend');
    assert.equal(plan.setup.type, 'pullback');
    assert.equal(plan.setup.signal, 'buy-setup');
    const p = plan.plan;
    assert.ok(p.stop < p.entry && p.entry < p.target1 && p.target1 < p.target2);
    assert.ok(p.rewardRisk >= 1.5, `R:R ${p.rewardRisk}`);
    assert.ok(p.riskPct > 0 && p.riskPct <= 10);
});

test('breakout needs volume confirmation', () => {
    // uptrend, then a 25-day sideways range, then a close above the range high
    const trend = rising(180, 100, 0.003);
    const top = trend.at(-1);
    const range = Array.from({ length: 25 }, (_, i) => top * (1 + 0.012 * Math.sin(i / 2)));
    const level = Math.max(...range) * 1.025;
    const closes = [...trend, ...range, level];
    const quiet = buildSwingPlan(bars(closes));
    const volumes = closes.map((_, i) => (i === closes.length - 1 ? 3_000_000 : 1_000_000));
    const loud = buildSwingPlan(bars(closes, { volumes }));
    assert.notEqual(quiet.setup.type, 'breakout');
    assert.equal(loud.setup.type, 'breakout');
    assert.equal(loud.setup.signal, 'buy-setup');
});

test('overextended uptrend (RSI > 75, far above EMA20) waits instead of chasing', () => {
    const closes = rising(200, 100, 0.004);
    const top = closes.at(-1);
    const spike = [1.03, 1.06, 1.09, 1.12, 1.15].map((f) => top * f);
    const plan = buildSwingPlan(bars([...closes, ...spike]));
    assert.equal(plan.setup.signal, 'wait');
    assert.equal(plan.plan, null);
    assert.ok(plan.reasons.some((r) => /RSI/.test(r)));
});

test('indicators are reported with their values', () => {
    const plan = buildSwingPlan(bars(rising(220)));
    for (const k of ['ema20', 'ema50', 'ema100']) assert.ok(plan.trend[k] > 0, k);
    for (const k of ['rsi14', 'atr14', 'volume20', 'macdHist']) assert.ok(Number.isFinite(plan.indicators[k]), k);
    assert.ok(Array.isArray(plan.checks) && plan.checks.length >= 4);
});
