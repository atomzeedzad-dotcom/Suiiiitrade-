const test = require('node:test');
const assert = require('node:assert/strict');
const { _test: { priceRuleTransition } } = require('../services/notifications');

test('upward target triggers at equality and waits for rearm below the band', () => {
    const rule = { direction: 'above', target: 100, rearm_pct: 1, state: 'armed' };
    assert.equal(priceRuleTransition(rule, 99.99), 'none');
    assert.equal(priceRuleTransition(rule, 100), 'trigger');
    rule.state = 'triggered';
    assert.equal(priceRuleTransition(rule, 100), 'none');
    assert.equal(priceRuleTransition(rule, 99), 'none');
    assert.equal(priceRuleTransition(rule, 98.99), 'rearm');
});

test('downward target triggers at equality and waits for rearm above the band', () => {
    const rule = { direction: 'below', target: 80, rearm_pct: 2, state: 'armed' };
    assert.equal(priceRuleTransition(rule, 80.01), 'none');
    assert.equal(priceRuleTransition(rule, 80), 'trigger');
    rule.state = 'triggered';
    assert.equal(priceRuleTransition(rule, 81.6), 'none');
    assert.equal(priceRuleTransition(rule, 81.61), 'rearm');
});

test('invalid quotes never trigger a target', () => {
    const rule = { direction: 'below', target: 80, rearm_pct: 1, state: 'armed' };
    for (const price of [0, -1, NaN, Infinity]) assert.equal(priceRuleTransition(rule, price), 'none');
});
