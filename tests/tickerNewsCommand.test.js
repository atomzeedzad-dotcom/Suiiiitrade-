const test = require('node:test');
const assert = require('node:assert/strict');
const { parseTickerRequest, buildTickerNewsReply, fetchTickerNewsReply, sendTickerNewsOnDemand } = require('../services/tickerNewsCommand');

test('accepts a bare ticker or a Thai news command', () => {
    assert.equal(parseTickerRequest(' aapl '), 'AAPL');
    assert.equal(parseTickerRequest('ข่าว ptt.bk'), 'PTT.BK');
    assert.equal(parseTickerRequest('NEWS BRK-B'), 'BRK-B');
    assert.equal(parseTickerRequest('ข่าวหุ้น TSLA'), 'TSLA');
});

test('rejects unrelated chat text and invalid ticker shapes', () => {
    assert.equal(parseTickerRequest('เชื่อม ABCDEFGHJKLM'), null);
    assert.equal(parseTickerRequest('ราคาหุ้น AAPL วันนี้'), null);
    assert.equal(parseTickerRequest('AAPL NASDAQ'), null);
    assert.equal(parseTickerRequest(''), null);
    assert.equal(parseTickerRequest('AAPL!'), null);
});

test('shows only recent stories whose Yahoo metadata names the requested ticker', () => {
    const now = Date.parse('2026-09-26T08:00:00Z');
    const stories = [
        { id: 'other', title: 'Unrelated', link: 'https://example.com/other', publisher: 'Publisher', time: '2026-09-26T07:00:00Z', relatedTickers: ['MSFT'] },
        { id: 'old', title: 'Old story', link: 'https://example.com/old', publisher: 'Publisher', time: '2026-09-17T07:00:00Z', relatedTickers: ['AAPL'] },
        { id: 'new', title: 'Relevant story', detail: 'Publisher description of the latest company update.', link: 'https://example.com/new', publisher: 'Publisher', time: '2026-09-26T07:30:00Z', relatedTickers: ['AAPL'] },
        { id: 'new', title: 'Duplicate story', detail: 'Duplicate publisher description of the company update.', link: 'https://example.com/new', publisher: 'Publisher', time: '2026-09-26T07:30:00Z', relatedTickers: ['AAPL'] }
    ];
    const reply = buildTickerNewsReply('AAPL', 'AAPL', stories, now);
    assert.match(reply, /\[ข่าวหุ้น\] AAPL/);
    assert.match(reply, /Relevant story/);
    assert.match(reply, /Publisher description of the latest company update/);
    assert.doesNotMatch(reply, /https:\/\//);
    assert.doesNotMatch(reply, /Unrelated|Old story|Duplicate story/);
    assert.equal((reply.match(/Relevant story/g) || []).length, 1);
});

test('uses the existing one-story format and the Messenger text limit', () => {
    const now = Date.parse('2026-09-26T08:00:00Z');
    const stories = Array.from({ length: 5 }, (_, i) => ({
        id: `story-${i}`, title: `Story ${i} ` + 'x'.repeat(300), detail: 'Publisher article text '.repeat(20),
        link: `https://example.com/story-${i}`, publisher: 'Publisher',
        time: new Date(now - i * 60_000).toISOString(), relatedTickers: ['AAPL']
    }));
    const reply = buildTickerNewsReply('AAPL', 'AAPL', stories, now);
    assert.match(reply, /^\[ข่าวหุ้น\] AAPL/);
    assert.match(reply, /Story 0/);
    assert.doesNotMatch(reply, /Story 1|Story 2|Story 3/);
    assert.match(reply, /ที่มา: Publisher/);
    assert.ok(reply.length <= 2000);
});

test('keeps a fuller publisher excerpt while remaining concise enough for chat', () => {
    const now = Date.parse('2026-09-26T08:00:00Z');
    const detail = Array.from({ length: 18 }, (_, i) => `Meaningful update ${i + 1} about revenue, guidance, risks, and the next reported milestone.`).join(' ');
    const reply = buildTickerNewsReply('AAPL', 'AAPL', [{
        title: 'Detailed Apple report', detail, link: 'https://example.com/aapl', publisher: 'Publisher',
        time: new Date(now).toISOString(), relatedTickers: ['AAPL']
    }], now);
    assert.match(reply, /Meaningful update 10/);
    assert.ok(reply.length <= 2000);
});

test('explains when Yahoo has no matching recent news', () => {
    const reply = buildTickerNewsReply('PTT.BK', 'PTT.BK', [], Date.parse('2026-09-26T08:00:00Z'));
    assert.match(reply, /ยังไม่พบข่าว/);
    assert.match(reply, /PTT\.BK/);
});

test('keeps publisher text on one line in the Messenger reply', () => {
    const now = Date.parse('2026-09-26T08:00:00Z');
    const reply = buildTickerNewsReply('AAPL', 'AAPL', [{
        title: 'Headline\nwith extra line', publisher: 'Publisher\nName',
        detail: 'Publisher article description with enough information for the reply.',
        link: 'https://example.com/story', time: new Date(now).toISOString(), relatedTickers: ['AAPL']
    }], now);
    assert.match(reply, /Headline with extra line/);
    assert.match(reply, /Publisher Name/);
});

test('fetches the normalized Yahoo ticker and uses the newest readable article', async () => {
    let requestedSymbol;
    const reply = await fetchTickerNewsReply('PTT.BK', {
        toYahooSymbol: (symbol) => symbol,
        createYahooClient: () => ({ client: true }),
        marketNews: {
            tickerNews: async (client, symbol) => {
                assert.deepEqual(client, { client: true });
                requestedSymbol = symbol;
                return Array.from({ length: 7 }, (_, i) => ({
                    title: `PTT story ${i}`, link: `https://example.com/ptt-${i}`,
                    publisher: 'Publisher', time: new Date(Date.now() - i * 60_000).toISOString(),
                    relatedTickers: ['PTT.BK']
                }));
            },
            articleDetail: async (link) => link.endsWith('ptt-6')
                ? 'Publisher description of PTT and its latest business update.' : null
        }
    });
    assert.equal(requestedSymbol, 'PTT.BK');
    assert.match(reply, /PTT story 6/);
    assert.doesNotMatch(reply, /PTT story 0/);
    assert.match(reply, /Publisher description of PTT/);
});

test('skips a duplicate webhook message before fetching news', async () => {
    let fetched = false;
    let sent = false;
    const result = await sendTickerNewsOnDemand('AAPL', {
        claim: async () => null,
        fetchReply: async () => { fetched = true; return 'news'; },
        send: async () => { sent = true; },
        finalize: async () => {}
    });
    assert.equal(result, 'duplicate');
    assert.equal(fetched, false);
    assert.equal(sent, false);
});

test('sends one reply and records its final state', async () => {
    const actions = [];
    const result = await sendTickerNewsOnDemand('AAPL', {
        claim: async () => 42,
        fetchReply: async () => 'latest news',
        send: async (body) => { actions.push(['send', body]); },
        finalize: async (id, status, body) => { actions.push(['finalize', id, status, body]); }
    });
    assert.equal(result, 'sent');
    assert.deepEqual(actions, [['send', 'latest news'], ['finalize', 42, 'sent', 'latest news']]);
});

test('replies clearly when the news source is unavailable', async () => {
    let body;
    await sendTickerNewsOnDemand('AAPL', {
        claim: async () => 43,
        fetchReply: async () => { throw new Error('provider failed'); },
        send: async (text) => { body = text; },
        finalize: async () => {}
    });
    assert.match(body, /ดึงข่าว AAPL ไม่สำเร็จ/);
});
