const test = require('node:test');
const assert = require('node:assert/strict');
const notifications = require('../services/notifications');

function memoryDatabase(outbox) {
    const tables = { notification_outbox: outbox, notification_deliveries: [], messenger_links: [] };
    let nextId = 100;
    return {
        tables,
        from(table) {
            const filters = []; let action = null, input, single = false, cap = Infinity;
            const q = {
                select: () => q,
                eq: (k, v) => { filters.push(r => r[k] === v); return q; },
                in: (k, v) => { filters.push(r => v.includes(r[k])); return q; },
                gte: (k, v) => { filters.push(r => r[k] != null && r[k] >= v); return q; },
                lte: (k, v) => { filters.push(r => r[k] != null && r[k] <= v); return q; },
                lt: (k, v) => { filters.push(r => r[k] != null && r[k] < v); return q; },
                neq: (k, v) => { filters.push(r => r[k] !== v); return q; },
                like: (k, v) => { filters.push(r => String(r[k] || '').startsWith(v.replace('%', ''))); return q; },
                order: () => q,
                limit: n => { cap = n; return q; },
                maybeSingle: () => { single = true; return q; },
                update: patch => { action = 'update'; input = patch; return q; },
                upsert: row => { action = 'upsert'; input = row; return q; },
                then(resolve, reject) {
                    return Promise.resolve().then(() => {
                        const rows = tables[table] || [];
                        let selected = rows.filter(r => filters.every(f => f(r))).slice(0, cap);
                        if (action === 'update') selected.forEach(r => Object.assign(r, input));
                        if (action === 'upsert') {
                            selected = [];
                            for (const entry of Array.isArray(input) ? input : [input]) {
                                const existing = rows.find(r => table === 'notification_deliveries'
                                    ? r.outbox_id === entry.outbox_id && r.channel === entry.channel
                                    : r.user_id === entry.user_id && r.dedupe_key === entry.dedupe_key);
                                if (!existing) { const added = { id: nextId++, attempts: 0, ...entry }; rows.push(added); selected.push(added); }
                                else if (Array.isArray(input)) Object.assign(existing, entry);
                            }
                        }
                        return { data: single ? selected[0] || null : selected, error: null };
                    }).then(resolve, reject);
                }
            };
            return q;
        }
    };
}

for (const messenger of [false, true]) test(`LINE digest works without an active Messenger window (linked=${messenger})`, async () => {
    const database = memoryDatabase([{ id: 1, user_id: 'u', category: 'econ_news', dedupe_key: 'econ:one',
        title: 'Economic release', body: 'Real publisher text', symbols: [], status: 'digest', attempts: 0,
        created_at: new Date().toISOString(), next_attempt_at: new Date(0).toISOString(),
        expires_at: new Date(Date.now() + 86400e3).toISOString() }]);
    const sent = [];
    notifications.configure({ database: () => database, windowOpen: () => false,
        lineSendText: async (_, body) => sent.push(body), sendText: async () => assert.fail('Messenger window is closed') });
    const user = { settings: { user_id: 'u', timezone: 'UTC', daily_max: 10, quiet_enabled: false,
        digest_hour: 0, news_cooldown_min: 60 }, lineLink: { line_user_id: 'line' },
        link: messenger ? { psid: 'm', last_inbound_at: '2020-01-01' } : null };
    await notifications._test.deliverForUser(user, { held: 0, suppressed: 0 });
    assert.equal(sent.length, 1);
    assert.match(sent[0], /Economic release/);
    await notifications._test.deliverForUser(user, { held: 0, suppressed: 0 });
    assert.equal(sent.length, 1, 'the same daily LINE digest is not sent twice');
    database.tables.notification_outbox.filter(r => r.category === 'digest').forEach(r => { r.dedupe_key += ':yesterday'; });
    await notifications._test.deliverForUser(user, { held: 0, suppressed: 0 });
    assert.equal(sent.length, 1, 'items already received in a LINE digest do not repeat in the next digest');
});

test('history reports LINE success independently from a held Messenger message', async () => {
    const database = memoryDatabase([{ id: 1, user_id: 'u', category: 'holding_news', status: 'held', reason: 'window_closed' }]);
    database.tables.notification_deliveries.push({ outbox_id: 1, user_id: 'u', channel: 'line', status: 'sent', sent_at: '2026-10-15T01:00:00Z' });
    notifications.configure({ database: () => database });
    const rows = await notifications.history('u');
    assert.equal(rows[0].status, 'held');
    assert.equal(rows[0].deliveries[0].channel, 'line');
    assert.equal(rows[0].deliveries[0].status, 'sent');
});

test('LINE skips already delivered held rows without starving a newer alert', async () => {
    const now = new Date().toISOString();
    const rows = Array.from({ length: 11 }, (_, i) => ({ id: i + 1, user_id: 'u', category: 'econ_news',
        dedupe_key: `econ:${i}`, title: `News ${i}`, body: `News ${i}`, symbols: [], status: 'held',
        created_at: now, next_attempt_at: new Date(0).toISOString(), expires_at: new Date(Date.now() + 86400e3).toISOString() }));
    const database = memoryDatabase(rows), sent = [];
    database.tables.notification_deliveries.push(...rows.slice(0, 10).map(r => ({ outbox_id: r.id, user_id: 'u', channel: 'line', status: 'sent', sent_at: now, attempts: 1 })));
    notifications.configure({ database: () => database, lineSendText: async (_, text) => sent.push(text) });
    await notifications._test.deliverForUser({ settings: { user_id: 'u', timezone: 'UTC', daily_max: 50, quiet_enabled: false, digest_hour: 0, news_cooldown_min: 60 },
        lineLink: { line_user_id: 'line' }, link: null }, { suppressed: 0 });
    assert.deepEqual(sent, ['News 10']);
});

test('LINE retries its failed send even after Messenger has sent the outbox row', async () => {
    const now = new Date().toISOString();
    const database = memoryDatabase([{ id: 1, user_id: 'u', category: 'econ_news', title: 'Retry news', body: 'Retry news', status: 'sent',
        created_at: now, expires_at: new Date(Date.now() + 86400e3).toISOString() }]);
    database.tables.notification_deliveries.push({ outbox_id: 1, user_id: 'u', channel: 'line', status: 'retry', attempts: 1 });
    const sent = [];
    notifications.configure({ database: () => database, lineSendText: async (_, text) => sent.push(text) });
    await notifications._test.deliverForUser({ settings: { user_id: 'u', timezone: 'UTC', daily_max: 10, quiet_enabled: false, digest_hour: 0, news_cooldown_min: 60 },
        lineLink: { line_user_id: 'line' }, link: null }, { suppressed: 0 });
    assert.deepEqual(sent, ['Retry news']);
});

test('LINE retry respects a stock removed after the Messenger send', async () => {
    const database = memoryDatabase([{ id: 1, user_id: 'u', category: 'holding_news', symbols: ['ACME'],
        title: 'Acme raises guidance', body: 'Acme raises guidance', status: 'sent',
        expires_at: new Date(Date.now() + 86400e3).toISOString() }]);
    database.tables.notification_deliveries.push({ outbox_id: 1, user_id: 'u', channel: 'line', status: 'retry', attempts: 1 });
    notifications.configure({ database: () => database, lineSendText: async () => assert.fail('removed stock must not send') });
    await notifications._test.deliverForUser({ settings: { user_id: 'u', timezone: 'UTC', daily_max: 10, quiet_enabled: false, digest_hour: 0, news_cooldown_min: 60 },
        lineLink: { line_user_id: 'line' }, link: null }, { suppressed: 0 });
    assert.equal(database.tables.notification_outbox[0].status, 'sent', 'Messenger history stays intact');
    assert.equal(database.tables.notification_deliveries[0].status, 'failed');
});

test('LINE gives a due price alert priority over a digest at the daily limit', async () => {
    const common = { user_id: 'u', symbols: [], attempts: 0, created_at: new Date().toISOString(),
        next_attempt_at: new Date(0).toISOString(), expires_at: new Date(Date.now() + 86400e3).toISOString() };
    const database = memoryDatabase([
        { ...common, id: 1, category: 'econ_news', title: 'Economic release', body: 'Economic release', status: 'digest', dedupe_key: 'econ:one' },
        { ...common, id: 2, category: 'price', title: 'Price crossed', body: 'Price crossed', status: 'queued', dedupe_key: 'price:one' }
    ]);
    const sent = [];
    notifications.configure({ database: () => database, lineSendText: async (_, body) => sent.push(body) });
    await notifications._test.deliverForUser({ settings: { user_id: 'u', timezone: 'UTC', daily_max: 1, quiet_enabled: false, digest_hour: 0, news_cooldown_min: 60 },
        lineLink: { line_user_id: 'line' }, link: null }, { suppressed: 0 });
    assert.deepEqual(sent, ['Price crossed']);
});
