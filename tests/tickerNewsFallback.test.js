const test = require('node:test');
const assert = require('node:assert/strict');
const { tickerNews } = require('../services/marketNews');

test('ticker news retries the verified company name when symbol search has no matching stories', async () => {
    const calls = [];
    const yf = { search: async (query, options) => {
        calls.push({ query, options });
        if (query === 'PTT.BK') return {
            quotes: [{ symbol: 'PTT.BK', shortname: 'PTT_PTT', longname: 'PTT Public Company Limited' }], news: []
        };
        assert.equal(query, 'PTT Public Company Limited');
        return { news: [
            { uuid: 'ptt-1', title: 'PTT reports earnings beat', link: 'https://finance.yahoo.com/ptt', relatedTickers: ['PTT.BK'] },
            { uuid: 'other', title: 'Unrelated company reports earnings beat', link: 'https://finance.yahoo.com/other', relatedTickers: ['OTHER'] }
        ] };
    } };
    const stories = await tickerNews(yf, 'PTT.BK');
    assert.deepEqual(calls.map((call) => call.query), ['PTT.BK', 'PTT Public Company Limited']);
    assert.equal(stories.length, 1);
    assert.deepEqual(stories[0].relatedTickers, ['PTT.BK']);
});

test('ticker news avoids a company-name request when the symbol search has sufficient recent matched news', async () => {
    const calls = [];
    const yf = { search: async (query) => {
        calls.push(query);
        return { quotes: [{ symbol: 'MSFT', longname: 'Microsoft Corporation' }], news: Array.from({ length: 3 }, (_, i) => (
            { title: `Microsoft raises guidance ${i}`, link: `https://finance.yahoo.com/msft-${i}`, relatedTickers: ['MSFT'], providerPublishTime: new Date() }
        )) };
    } };
    const stories = await tickerNews(yf, 'MSFT');
    assert.equal(stories.length, 3);
    assert.deepEqual(calls, ['MSFT']);
});

test('sparse matched news triggers company-name coverage without losing the symbol result', async () => {
    const calls = [];
    const yf = { search: async query => {
        calls.push(query);
        return { quotes: [{ symbol: 'SPARSE', longname: 'Sparse Company' }], news: [{
            uuid: query === 'SPARSE' ? 'symbol-story' : 'company-story',
            title: query === 'SPARSE' ? 'Sparse raises guidance' : 'Sparse confirms acquisition',
            link: `https://finance.yahoo.com/${query === 'SPARSE' ? 'symbol' : 'company'}`,
            relatedTickers: ['SPARSE'], providerPublishTime: new Date()
        }] };
    } };
    const stories = await tickerNews(yf, 'SPARSE');
    assert.equal(stories.length, 2);
    assert.deepEqual(calls, ['SPARSE', 'Sparse Company']);
});

test('an empty Yahoo response is retried on the next request', async () => {
    let searches = 0;
    const yf = { search: async () => {
        searches += 1;
        return { news: searches === 1 ? [] : [
            { title: 'Emptycorp raises guidance', link: 'https://finance.yahoo.com/emptycorp', relatedTickers: ['EMPTY.BK'] }
        ], quotes: [] };
    } };
    assert.equal((await tickerNews(yf, 'EMPTY.BK')).length, 0);
    assert.equal((await tickerNews(yf, 'EMPTY.BK')).length, 1);
    assert.equal(searches, 2);
});
