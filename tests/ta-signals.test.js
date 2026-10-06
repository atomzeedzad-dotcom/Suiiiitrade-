'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { generateRuleSignals } = require('../services/ta/signals');

function makeBars(closes) {
    return closes.map((close, i) => ({ date: new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10), open: close - 0.2, high: close + 1, low: close - 1, close, volume: i % 7 === 0 ? 0 : 100 + i }));
}

test('signal generation is prefix-stable and does not rewrite source bars', () => {
    const bars = makeBars(Array.from({ length: 100 }, (_, i) => 30 + Math.sin(i / 3) * 3 + i * 0.08));
    const before = structuredClone(bars);
    const full = generateRuleSignals(bars);
    const prefix = generateRuleSignals(bars.slice(0, 75));
    for (const name of Object.keys(prefix)) {
        if (prefix[name].status) continue;
        assert.deepEqual(full[name].signals.slice(0, 75), prefix[name].signals);
    }
    assert.deepEqual(bars, before);
});

test('daily-only/non-objective rules are explicitly unavailable, not false trade signals', () => {
    const rules = generateRuleSignals(makeBars(Array.from({ length: 100 }, (_, i) => 20 + i * 0.1)));
    assert.equal(rules.vwap_intraday.status, 'unavailable_daily_ohlcv');
    assert.equal(rules.elliott_wave.status, 'low_objectivity_no_auto_trade');
    assert.equal(rules.wyckoff_vsa.status, 'subjective_checklist_no_auto_trade');
    assert.equal(rules.volume_confirmed_breakout.signals[21], null);
});
