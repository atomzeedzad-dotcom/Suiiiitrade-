const test = require('node:test');
const assert = require('node:assert/strict');
const notifications = require('../services/notifications');

test('PORTFOLIO news uses only the linked user holdings and matched ticker metadata', async () => {
    const requested = [];
    const rows = [
        { user_id: 'user-a', holdings: [{ symbol: 'AAPL', qty: 2, type: 'BUY' }] },
        { user_id: 'user-b', holdings: [{ symbol: 'MSFT', qty: 4, type: 'BUY' }] }
    ];
    notifications.configure({
        database: () => ({ from: (table) => ({
            select: () => ({ eq: (column, value) => {
                assert.equal(table, 'portfolios');
                assert.equal(column, 'user_id');
                requested.push(value);
                return Promise.resolve({ data: rows.filter((r) => r.user_id === value), error: null });
            } })
        }) }),
        createYahooClient: () => ({}),
        toYahooSymbol: (symbol) => symbol,
        marketNews: {
            tickerNews: async () => [{
                id: 'one', title: 'Apple report', time: new Date().toISOString(),
                relatedTickers: ['AAPL'], publisher: 'Yahoo Finance', link: 'https://finance.yahoo.com/a'
            }, {
                id: 'two', title: 'Unrelated story', time: new Date().toISOString(),
                relatedTickers: ['MSFT'], publisher: 'Yahoo Finance', link: 'https://finance.yahoo.com/b'
            }],
            articleDetail: async () => Array.from({ length: 12 }, (_, i) => `Apple result detail ${i + 1} covers revenue, outlook, and the reported business driver.`).join(' ')
        }
    });
    const reply = await notifications.getCollectionNews('user-a', 'portfolio');
    assert.deepEqual(requested, ['user-a']);
    assert.match(reply, /Apple report/);
    assert.match(reply, /Apple result detail 4/);
    assert.doesNotMatch(reply, /Unrelated story|MSFT/);
});

test('account Watchlist includes saved symbols and legacy price rules for the same user only', async () => {
    const selectedUsers = [];
    notifications.configure({ database: () => ({ from: (table) => ({
        select: () => ({ eq: (column, userId) => {
            assert.equal(column, 'user_id');
            selectedUsers.push(userId);
            if (table === 'notification_watchlist') return { order: async () => ({
                data: [{ symbol: 'AMZN', name: 'Amazon', added_at: new Date().toISOString() }], error: null
            }) };
            assert.equal(table, 'price_alert_rules');
            return Promise.resolve({ data: [{ symbol: 'AAPL' }, { symbol: 'AMZN' }], error: null });
        } })
    }) }) });
    const items = await notifications.getWatchlist('user-a');
    assert.deepEqual(selectedUsers, ['user-a', 'user-a']);
    assert.deepEqual(items.map((item) => item.symbol), ['AMZN', 'AAPL']);
});
