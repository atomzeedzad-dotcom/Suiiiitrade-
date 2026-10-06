const test = require('node:test');
const assert = require('node:assert/strict');
const notifications = require('../services/notifications');

test('importing an old browser Watchlist adds missing symbols without deleting account symbols', async () => {
    let inserted = null;
    notifications.configure({ database: () => ({ from: (table) => {
        assert.equal(table, 'notification_watchlist');
        return {
            select: () => ({ eq: (column, userId) => {
                assert.equal(column, 'user_id');
                assert.equal(userId, 'owner');
                return Promise.resolve({ data: [{ symbol: 'AMZN' }], error: null });
            } }),
            upsert: async (rows) => { inserted = rows; return { error: null }; },
            delete: () => { throw new Error('import must not delete the account Watchlist'); }
        };
    } }) });
    const result = await notifications.importWatchlist('owner', [
        { symbol: 'AMZN', name: 'Amazon' }, { symbol: 'AAPL', name: 'Apple' }
    ]);
    assert.equal(result.count, 2);
    assert.deepEqual(inserted, [{ user_id: 'owner', symbol: 'AAPL', name: 'Apple' }]);
});

test('removing a tracked stock removes its price rules and item within the same account', async () => {
    const calls = [];
    notifications.configure({ database: () => ({ from: (table) => ({
        delete: () => ({ eq: (column, value) => {
            calls.push([table, column, value]);
            return { eq: async (symbolColumn, symbol) => {
                calls.push([table, symbolColumn, symbol]);
                return { error: null };
            } };
        } })
    }) }) });
    await notifications.removeWatchlistSymbol('owner', 'AMZN');
    assert.deepEqual(calls, [
        ['price_alert_rules', 'user_id', 'owner'], ['price_alert_rules', 'symbol', 'AMZN'],
        ['notification_watchlist', 'user_id', 'owner'], ['notification_watchlist', 'symbol', 'AMZN']
    ]);
});
