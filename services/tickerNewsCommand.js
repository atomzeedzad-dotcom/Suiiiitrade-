const { SYMBOL_RE } = require('../middleware/validate');

const LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_MESSAGE_LENGTH = 2000;
const MAX_DETAIL_LENGTH = 950;

function parseTickerRequest(text) {
    const raw = String(text || '').trim();
    const command = /^(?:ข่าวหุ้น|ข่าว|NEWS)\s+(.+)$/i.exec(raw);
    const symbol = (command ? command[1] : raw).trim().toUpperCase();
    if (!SYMBOL_RE.test(symbol) || /^(START|STOP|LINK|NEWS|HELP)$/.test(symbol)) return null;
    return symbol;
}

function newsTime(iso) {
    return new Intl.DateTimeFormat('th-TH', {
        timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    }).format(new Date(iso));
}

function matchingTickerStories(yahooSymbol, stories, now = Date.now()) {
    const expected = String(yahooSymbol).toUpperCase();
    const seen = new Set();
    return (Array.isArray(stories) ? stories : [])
        .filter((story) => {
            const published = Date.parse(story && story.time);
            if (!story || !story.title || !Number.isFinite(published) ||
                published < now - LOOKBACK_MS || published > now + 10 * 60 * 1000 ||
                !Array.isArray(story.relatedTickers) ||
                !story.relatedTickers.some((ticker) => String(ticker).toUpperCase() === expected)) return false;
            try {
                const url = new URL(story.link);
                return url.protocol === 'https:' && story.link.length <= 600;
            } catch (_) { return false; }
        })
        .sort((a, b) => Date.parse(b.time) - Date.parse(a.time))
        .filter((story) => {
            const key = story.id || story.link;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        });
}

function buildTickerNewsReply(symbol, yahooSymbol, stories, now = Date.now()) {
    const matching = matchingTickerStories(yahooSymbol, stories, now);

    if (!matching.length) return `ยังไม่พบข่าวของ ${symbol} ใน 7 วันที่ผ่านมา จาก Yahoo Finance`;

    const story = matching.find((item) => String(item.detail || '').trim().length >= 30);
    if (!story) return `พบหัวข้อข่าวของ ${symbol} แต่ยังดึงเนื้อหาจากแหล่งข่าวมาแสดงในแชตไม่ได้ กรุณาลองใหม่ภายหลัง`;
    const title = String(story.title).replace(/\s+/g, ' ').trim().slice(0, 300);
    const detail = String(story.detail).replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, MAX_DETAIL_LENGTH);
    const publisher = String(story.publisher || 'Yahoo Finance').replace(/\s+/g, ' ').trim().slice(0, 80);
    return `[ข่าวหุ้น] ${symbol}\n\n${title}\n\n${detail}\n\nที่มา: ${publisher} · ${newsTime(story.time)}`.slice(0, MAX_MESSAGE_LENGTH);
}

async function fetchTickerNewsReply(symbol, deps, timeoutMs = 6000) {
    const yahooSymbol = deps.toYahooSymbol(symbol);
    let timer;
    try {
        const stories = await Promise.race([
            deps.marketNews.tickerNews(deps.createYahooClient(), yahooSymbol),
            new Promise((_, reject) => {
                timer = setTimeout(() => reject(new Error('ticker_news_timeout')), timeoutMs);
            })
        ]);
        const selected = matchingTickerStories(yahooSymbol, stories).slice(0, 12)
            .map((story) => ({ ...story, detail: null }));
        const jobs = selected.map(async (story) => {
            try {
                story.detail = await deps.marketNews.articleDetail(story.link, {
                    minChars: 300, maxChars: 900, factor: 1.8
                });
            } catch (_) { story.detail = null; }
        });
        let detailTimer;
        try {
            await Promise.race([
                Promise.allSettled(jobs),
                new Promise((resolve) => { detailTimer = setTimeout(resolve, 5000); })
            ]);
        } finally {
            clearTimeout(detailTimer);
        }
        return buildTickerNewsReply(symbol, yahooSymbol, selected);
    } finally {
        clearTimeout(timer);
    }
}

async function sendTickerNewsOnDemand(symbol, deps) {
    const claim = await deps.claim();
    if (claim == null) return 'duplicate';

    let body;
    try {
        body = await deps.fetchReply(symbol);
    } catch (error) {
        if (deps.onFetchError) deps.onFetchError(error);
        body = `ขออภัย ดึงข่าว ${symbol} ไม่สำเร็จในขณะนี้ กรุณาลองใหม่อีกครั้ง`;
    }

    try {
        await deps.send(body);
    } catch (error) {
        await deps.finalize(claim, 'failed', body, error);
        throw error;
    }
    await deps.finalize(claim, 'sent', body);
    return 'sent';
}

module.exports = { parseTickerRequest, buildTickerNewsReply, fetchTickerNewsReply, sendTickerNewsOnDemand };
