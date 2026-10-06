const test = require('node:test');
const assert = require('node:assert/strict');
const { assessStockNews, compareStockNews, selectStoriesForDetail } = require('../services/newsPriority');
const notifications = require('../services/notifications');
const { _test: notificationHelpers } = notifications;

test('material positive and negative company events qualify ahead of routine headlines', () => {
    const positive = assessStockNews({ title: 'Nvidia raises guidance after earnings beat estimates' });
    const negative = assessStockNews({ title: 'Acme cuts guidance after revenue misses estimates' });
    const routine = assessStockNews({ title: 'Nvidia stock rises as Nasdaq gains on Tuesday' });
    assert.equal(positive.important, true);
    assert.equal(negative.important, true);
    assert.equal(routine.important, false);
    assert.ok(positive.score > routine.score);
    assert.ok(negative.score > routine.score);
});

test('company events qualify while generic commentary and future dates do not', () => {
    assert.equal(assessStockNews({ title: 'Biotech wins FDA approval for new treatment' }).important, true);
    assert.equal(assessStockNews({ title: 'Acme faces SEC investigation over accounting' }).important, true);
    assert.equal(assessStockNews({ title: 'Acme announces merger with Beta' }).important, true);
    assert.equal(assessStockNews({ title: 'Acme lands $4 billion government contract' }).important, true);
    assert.equal(assessStockNews({ title: 'Acme faces class-action lawsuit over product safety' }).important, true);
    assert.equal(assessStockNews({ title: 'Acme to report earnings next week' }).important, false);
    assert.equal(assessStockNews({ title: 'Three tech stocks to watch this week' }).important, false);
});

test('publisher summary clarifies impact but cannot turn a generic headline into an alert', () => {
    const meaningful = assessStockNews({
        title: 'Acme reports quarterly earnings',
        summary: 'The company beat revenue estimates and raised its full-year forecast.'
    });
    const generic = assessStockNews({
        title: 'What investors should know about Acme stock',
        summary: 'The company reported strong sales last year.'
    });
    assert.equal(meaningful.important, true);
    assert.equal(generic.important, false);
});

test('Thai company news qualifies for both positive and negative events', () => {
    assert.equal(assessStockNews({ title: 'บริษัทปรับเพิ่มคาดการณ์กำไรปีนี้ หลังรายได้สูงกว่าคาด' }).important, true);
    assert.equal(assessStockNews({ title: 'บริษัทแจ้งผลขาดทุนและลดประมาณการรายได้' }).important, true);
    assert.equal(assessStockNews({ title: 'หุ้นบริษัทปรับขึ้นตามตลาดวันนี้' }).important, false);
});

test('higher impact news comes first, then newer stories on ties', () => {
    const deal = { title: 'Acme to acquire Beta in $8 billion deal', created_at: '2026-09-29T09:00:00Z' };
    const analyst = { title: 'Analyst upgrades Acme stock to buy', created_at: '2026-09-29T10:00:00Z' };
    const olderAnalyst = { ...analyst, created_at: '2026-09-29T08:00:00Z' };
    assert.ok(compareStockNews(deal, analyst) < 0);
    assert.ok(compareStockNews(analyst, olderAnalyst) < 0);
});

test('both delivery channels can use one order with major watchlist news ahead of minor holding news', () => {
    const rows = [
        { id: 1, category: 'holding_news', title: 'Analyst upgrades Acme stock to buy', created_at: '2026-09-29T10:00:00Z' },
        { id: 2, category: 'watch_news', title: 'Beta files for bankruptcy protection', created_at: '2026-09-29T11:00:00Z' },
        { id: 3, category: 'price', title: 'Acme reaches price target', created_at: '2026-09-29T12:00:00Z' }
    ];
    assert.deepEqual(notificationHelpers.rankAlertRows(rows).map((row) => row.id), [3, 2, 1]);
});

test('speculation, previews and ordinary price recaps are not pushed as material news', () => {
    assert.equal(assessStockNews({ title: 'Could Acme acquire Beta? Analysts see a possible deal' }).important, false);
    assert.equal(assessStockNews({ title: 'Acme reportedly in talks to acquire Beta' }).important, false);
    assert.equal(assessStockNews({ title: 'Acme earnings preview: what to expect next week' }).important, false);
    assert.equal(assessStockNews({ title: 'Acme stock jumps 8% as Nasdaq rises' }).important, false);
    assert.equal(assessStockNews({ title: 'Analyst upgrades Acme stock to buy' }).important, false);
    assert.equal(assessStockNews({ title: 'Acme confirms agreement to acquire Beta' }).important, true);
});

test('confirmed catalysts include earnings and guidance in both directions', () => {
    const up = assessStockNews({ title: 'Acme raises guidance after earnings beat' });
    const down = assessStockNews({ title: 'Acme cuts guidance after earnings miss' });
    assert.equal(up.important, true);
    assert.equal(down.important, true);
    assert.equal(up.direction, 'positive');
    assert.equal(down.direction, 'negative');
    assert.equal(up.kind, 'guidance');
    assert.equal(down.kind, 'guidance');
});

test('limited detail fetches cover distinct held symbols before second stories', () => {
    const stories = [
        { key: 'a1', title: 'Acme files for bankruptcy', time: '2026-09-29T08:00:00Z', symbols: ['ACME'] },
        { key: 'a2', title: 'Acme confirms merger with Beta', time: '2026-09-29T09:00:00Z', symbols: ['ACME'] },
        { key: 'b1', title: 'Beta cuts revenue guidance', time: '2026-09-29T07:00:00Z', symbols: ['BETA'] },
        { key: 'c1', title: 'Three stocks to watch today', time: '2026-09-29T10:00:00Z', symbols: ['GAMMA'] }
    ];
    assert.deepEqual(selectStoriesForDetail(stories, 2).map((story) => story.key), ['a1', 'b1']);
});

test('headline ties use publication time when choosing article details', () => {
    const stories = [
        { key: 'old', title: 'Acme confirms merger with Beta', time: '2026-09-29T07:00:00Z', symbols: ['ACME'] },
        { key: 'new', title: 'Beta confirms merger with Gamma', time: '2026-09-29T09:00:00Z', symbols: ['BETA'] }
    ];
    assert.deepEqual(selectStoriesForDetail(stories, 1).map((story) => story.key), ['new']);
});

test('ambiguous earnings reports use detail capacity left after confirmed catalysts', () => {
    const stories = [
        { key: 'a', title: 'Acme files for bankruptcy', time: '2026-09-29T09:00:00Z', symbols: ['ACME'] },
        { key: 'b', title: 'Beta files for bankruptcy', time: '2026-09-29T08:00:00Z', symbols: ['BETA'] },
        { key: 'c', title: 'Gamma confirms merger', time: '2026-09-29T07:00:00Z', symbols: ['GAMMA'] },
        { key: 'd', title: 'Delta reports quarterly earnings', time: '2026-09-29T06:00:00Z', symbols: ['DELTA'] }
    ];
    const chosen = selectStoriesForDetail(stories, 4);
    assert.equal(chosen[0].key, 'a');
    assert.ok(chosen.some((story) => story.key === 'd'));
    assert.equal(assessStockNews({
        title: 'Delta reports quarterly earnings',
        summary: 'The stock rose before the quarterly announcement.'
    }).important, false);
});

test('ambiguous earnings cannot displace confirmed material catalysts', () => {
    const stories = Array.from({ length: 24 }, (_, index) => ({
        key: `confirmed-${index}`, title: `Firm ${index} files for bankruptcy`, symbols: [`F${index}`]
    }));
    stories.push({ key: 'unconfirmed', title: 'Acme reports quarterly earnings', symbols: ['ACME'] });
    assert.equal(selectStoriesForDetail(stories, 24).some((story) => story.key === 'unconfirmed'), false);
});

test('duplicate pending events keep the strongest story while distinct catalysts survive', () => {
    const rows = [
        { id: 1, category: 'holding_news', title: 'Acme raises guidance after stronger demand', body: 'Company beat revenue estimates.', symbols: ['ACME'], created_at: '2026-09-29T09:00:00Z' },
        { id: 2, category: 'holding_news', title: 'Acme lifts outlook for full year', symbols: ['ACME'], created_at: '2026-09-29T10:00:00Z' },
        { id: 3, category: 'holding_news', title: 'Acme confirms merger with Beta', symbols: ['ACME'], created_at: '2026-09-29T08:00:00Z' }
    ];
    const result = notificationHelpers.dedupeStockAlertRows(notificationHelpers.rankAlertRows(rows));
    assert.deepEqual(result.kept.map((row) => row.id), [1, 3]);
    assert.deepEqual(result.duplicates.map((row) => row.id), [2]);
});

test('distinct merger counterparties are not treated as one event', () => {
    const rows = [
        { id: 1, category: 'holding_news', title: 'Acme confirms merger with Beta', symbols: ['ACME'], created_at: '2026-09-29T09:00:00Z' },
        { id: 2, category: 'holding_news', title: 'Acme confirms merger with Gamma', symbols: ['ACME'], created_at: '2026-09-29T10:00:00Z' }
    ];
    assert.deepEqual(notificationHelpers.dedupeStockAlertRows(notificationHelpers.rankAlertRows(rows)).kept.map((row) => row.id), [2, 1]);
});

test('a sent guidance alert prevents a later rewording of the same event', () => {
    const sent = [{ title: 'Acme raises guidance after stronger demand', symbols: ['ACME'], body: 'Company beat revenue estimates.' }];
    const pending = [{ id: 2, category: 'holding_news', title: 'Acme lifts outlook for full year', symbols: ['ACME'] }];
    const result = notificationHelpers.dedupeStockAlertRows(pending, sent);
    assert.deepEqual(result.kept, []);
    assert.deepEqual(result.duplicates.map((row) => row.id), [2]);
});

test('a changed numerical guidance target remains a distinct material update', () => {
    const rows = [
        { id: 1, category: 'holding_news', title: 'Acme raises guidance to $2 billion', symbols: ['ACME'] },
        { id: 2, category: 'holding_news', title: 'Acme raises guidance to $3 billion', symbols: ['ACME'] }
    ];
    assert.deepEqual(notificationHelpers.dedupeStockAlertRows(rows).kept.map((row) => row.id), [1, 2]);
});

test('revenue and EPS catalysts stay separate within guidance and earnings', () => {
    for (const titles of [
        ['Acme raises revenue guidance', 'Acme raises EPS guidance'],
        ['Acme revenue beats estimates', 'Acme EPS beats estimates']
    ]) {
        const rows = titles.map((title, index) => ({ id: index + 1, category: 'holding_news', title, symbols: ['ACME'] }));
        assert.deepEqual(notificationHelpers.dedupeStockAlertRows(rows).kept.map((row) => row.id), [1, 2]);
    }
});

test('LINE still receives a news alert when the Messenger conversation window is closed', async () => {
    const sent = [], updates = [];
    const pending = [{ id: 11, category: 'holding_news', dedupe_key: 'news2:alert', title: 'Acme files for bankruptcy',
        body: 'Acme files for bankruptcy', symbols: [], status: 'queued', created_at: new Date().toISOString() }];
    function query(table) {
        let selection = '';
        const q = {
            update: (patch) => { updates.push(patch); return q; },
            upsert: async () => ({ error: null }),
            select: (fields) => { selection = fields; return q; },
            eq: () => q, in: () => q, lte: () => q, order: () => q, like: () => q,
            lt: async () => ({ error: null }),
            limit: async () => ({ data: selection.includes('created_at') ? pending : [], error: null }),
            gte: () => q,
            maybeSingle: async () => ({ data: selection === 'status, attempts' ? { status: 'queued', attempts: 0 } : null, error: null }),
            then: (resolve, reject) => Promise.resolve({ error: null }).then(resolve, reject)
        };
        assert.ok(['notification_outbox', 'notification_deliveries'].includes(table));
        return q;
    }
    notifications.configure({ database: () => ({ from: query }), windowOpen: () => false,
        lineSendText: async (_, body) => { sent.push(body); } });
    await notificationHelpers.deliverForUser({ settings: { user_id: 'user-a', timezone: 'Asia/Bangkok',
        quiet_enabled: false, daily_max: 10, news_cooldown_min: 60 }, link: { psid: 'm', last_inbound_at: '2026-09-01' },
        lineLink: { line_user_id: 'line-a' } }, { held: 0, suppressed: 0 });
    assert.equal(sent.length, 1);
    assert.ok(updates.some((patch) => patch.status === 'held'));
});
