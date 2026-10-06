const test = require('node:test');
const assert = require('node:assert/strict');
const { _test } = require('../services/notifications');

test('morning brief always splits ten stories into two detailed five-story messages', () => {
    const items = Array.from({ length: 10 }, (_, index) => ({
        title: `Market headline ${index + 1}`,
        detail: `Important detail ${index + 1}: ` + 'reported facts about the market, the cause, and what investors should monitor next. '.repeat(4),
        publisher: 'CNBC', time: '2026-09-27T00:00:00Z'
    }));
    const parts = _test.briefMessages({ day: '2026-09-27', tz: 'Asia/Bangkok', items, events: [] });
    assert.equal(parts.length, 2);
    assert.match(parts[0], /1\. Market headline 1/);
    assert.match(parts[0], /5\. Market headline 5/);
    assert.doesNotMatch(parts[0], /6\. Market headline 6/);
    assert.match(parts[1], /6\. Market headline 6/);
    assert.match(parts[1], /10\. Market headline 10/);
    assert.match(parts[0], /Important detail 1/);
    assert.ok(parts.every((part) => part.length <= 2000));
});

test('scheduled morning brief does not use compact one-message formatting', () => {
    const source = require('fs').readFileSync('services/notifications.js', 'utf8');
    assert.doesNotMatch(source, /briefMessages\(\{ day, tz: 'Asia\/Bangkok', items: recent, events, compact: true \}\)/);
});
