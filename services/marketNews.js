// Market news from major outlets (CNBC, Yahoo Finance) with real article images,
// plus an in-app reader that extracts article text from allowlisted sites.
const https = require('https');
const cheerio = require('cheerio');
const Parser = require('rss-parser');

const rss = new Parser({
    timeout: 8000,
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; PortfolioPro/1.0)' },
    customFields: { item: [['media:content', 'media', { keepArray: true }], ['media:thumbnail', 'thumb']] }
});

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

// CNBC RSS channel ids
const CNBC = {
    top: 100003114,
    investing: 15839069,
    finance: 10000664,
    economy: 20910258,
    tech: 19854910
};
const cnbcUrl = (id) => `https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=${id}`;
const YAHOO_RSS = 'https://finance.yahoo.com/news/rssindex';

// Feed = which sources to merge, and (for narrow topics) which words a headline must contain.
const FEEDS = {
    all: { cnbc: ['top', 'investing', 'finance', 'economy'], yahooRss: true, tickers: ['SPY', 'QQQ'] },
    tech: { cnbc: ['tech'], tickers: ['QQQ', 'NVDA', 'AAPL', 'MSFT'] },
    gold: { cnbc: ['investing', 'economy', 'top'], tickers: ['GC=F', 'GLD'], match: /\b(gold|silver|bullion|precious metal|commodit)/i },
    crypto: { cnbc: ['investing', 'tech', 'finance', 'top'], tickers: ['BTC-USD', 'ETH-USD'], match: /\b(crypto|bitcoin|ether(eum)?|btc|blockchain|stablecoin|coinbase|token)/i }
};

// Sites the in-app reader may fetch. Everything else opens on the publisher's site.
const READER_HOSTS = ['cnbc.com', 'finance.yahoo.com', 'yahoo.com'];
const readerAllowed = (host) => READER_HOSTS.some((h) => host === h || host.endsWith('.' + h));

const FEED_TTL = 10 * 60 * 1000;
const IMAGE_TTL = 12 * 60 * 60 * 1000;
const ARTICLE_TTL = 6 * 60 * 60 * 1000;
const feedCache = new Map();
const imageCache = new Map();
const articleCache = new Map();
const inflight = new Map();

function once(key, fn) {
    if (inflight.has(key)) return inflight.get(key);
    const p = fn().finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
}

function trimCache(map, max) {
    if (map.size <= max) return;
    const drop = map.size - max;
    let i = 0;
    for (const k of map.keys()) { if (i++ >= drop) break; map.delete(k); }
}

// GET a page over https. Yahoo sends very large headers, so the header limit is raised.
// Every redirect hop is re-checked with `allowHost` (prevents being redirected somewhere else).
function fetchPage(url, { allowHost = () => true, maxBytes = 3 * 1024 * 1024, timeout = 8000, hops = 0 } = {}) {
    return new Promise((resolve, reject) => {
        let u;
        try { u = new URL(url); } catch (e) { return reject(new Error('bad url')); }
        if (u.protocol !== 'https:' || !allowHost(u.hostname)) return reject(new Error('host not allowed'));
        const req = https.get(u, {
            maxHeaderSize: 256 * 1024,
            timeout,
            headers: { 'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml', 'Accept-Language': 'en-US,en;q=0.9' }
        }, (res) => {
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                res.resume();
                if (hops >= 4) return reject(new Error('too many redirects'));
                const next = new URL(res.headers.location, u).href;
                return resolve(fetchPage(next, { allowHost, maxBytes, timeout, hops: hops + 1 }));
            }
            if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode)); }
            let size = 0;
            const chunks = [];
            res.on('data', (c) => {
                size += c.length;
                if (size > maxBytes) { req.destroy(new Error('too large')); return; }
                chunks.push(c);
            });
            res.on('end', () => resolve({ url: u.href, html: Buffer.concat(chunks).toString('utf8') }));
            res.on('error', reject);
        });
        req.on('timeout', () => req.destroy(new Error('timeout')));
        req.on('error', reject);
    });
}

function publisherFrom(link, fallback) {
    try {
        const h = new URL(link).hostname.replace(/^www\./, '');
        if (h.endsWith('cnbc.com')) return 'CNBC';
        if (h.endsWith('yahoo.com')) return fallback || 'Yahoo Finance';
    } catch (e) { /* ignore */ }
    return fallback || 'Yahoo Finance';
}

const bestYahooThumb = (t) => {
    const r = t && Array.isArray(t.resolutions) ? t.resolutions : [];
    const best = r.slice().sort((a, b) => (b.width || 0) - (a.width || 0))[0];
    return best ? best.url : null;
};

async function fromCnbc(key) {
    const feed = await rss.parseURL(cnbcUrl(CNBC[key]));
    return (feed.items || []).map((i) => ({
        title: (i.title || '').trim(),
        link: i.link,
        publisher: 'CNBC',
        time: i.isoDate || i.pubDate,
        summary: (i.contentSnippet || i.content || '').trim().slice(0, 280),
        thumbnail: null
    }));
}

async function fromYahooRss() {
    const feed = await rss.parseURL(YAHOO_RSS);
    return (feed.items || []).map((i) => {
        const m = Array.isArray(i.media) && i.media[0] && i.media[0].$;
        return {
            title: (i.title || '').trim(),
            link: i.link,
            publisher: publisherFrom(i.link, i.creator || 'Yahoo Finance'),
            time: i.isoDate || i.pubDate,
            summary: (i.contentSnippet || '').trim().slice(0, 280),
            thumbnail: m && m.url ? m.url : null,
            smallThumb: true // 130px; upgraded from the article's og:image when possible
        };
    });
}

async function fromYahooTicker(yf, symbol) {
    const r = await yf.search(symbol, { newsCount: 12, quotesCount: 0 });
    return (r && r.news ? r.news : []).map((n) => ({
        title: n.title,
        link: n.link,
        publisher: n.publisher || 'Yahoo Finance',
        time: n.providerPublishTime ? new Date(n.providerPublishTime).toISOString() : null,
        summary: '',
        thumbnail: bestYahooThumb(n.thumbnail)
    }));
}

// og:image from the article page (CNBC RSS has no images; Yahoo RSS images are tiny).
async function articleImage(link) {
    const hit = imageCache.get(link);
    if (hit && Date.now() - hit.t < IMAGE_TTL) return hit.v;
    let v = null;
    try {
        const { html } = await fetchPage(link, { allowHost: readerAllowed, maxBytes: 1.5 * 1024 * 1024, timeout: 5000 });
        const $ = cheerio.load(html);
        v = $('meta[property="og:image"]').attr('content') || $('meta[name="twitter:image"]').attr('content') || null;
        if (v && !/^https:\/\//.test(v)) v = null;
        // CNBC's image API resizes on request; 1920px originals are far too heavy for a card
        if (v && /image\.cnbcfm\.com/.test(v)) v = v.replace(/([?&])w=\d+/, '$1w=720').replace(/([?&])h=\d+/, '$1h=405');
    } catch (e) { v = null; }
    imageCache.set(link, { t: Date.now(), v });
    trimCache(imageCache, 800);
    return v;
}

async function mapLimit(items, limit, fn) {
    const out = new Array(items.length);
    let next = 0;
    const worker = async () => {
        while (next < items.length) {
            const i = next++;
            out[i] = await fn(items[i], i);
        }
    };
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
    return out;
}

const normTitle = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();

async function buildFeed(name, createYahooClient) {
    const spec = FEEDS[name] || FEEDS.all;
    const yf = createYahooClient();
    const jobs = [
        ...spec.cnbc.map((k) => fromCnbc(k)),
        ...(spec.yahooRss ? [fromYahooRss()] : []),
        ...spec.tickers.map((s) => fromYahooTicker(yf, s))
    ];
    const settled = await Promise.allSettled(jobs);
    let items = settled.flatMap((r) => (r.status === 'fulfilled' ? r.value : []))
        .filter((n) => n && n.title && n.link && /^https:\/\//.test(n.link) && !/news\.google\./.test(n.link));
    if (spec.match) {
        // narrow topics: keep matching headlines, but always keep the topic's own ticker news
        const tickerLinks = new Set(settled.slice(spec.cnbc.length + (spec.yahooRss ? 1 : 0))
            .flatMap((r) => (r.status === 'fulfilled' ? r.value : [])).map((n) => n.link));
        items = items.filter((n) => tickerLinks.has(n.link) || spec.match.test(n.title + ' ' + (n.summary || '')));
    }
    const seen = new Set();
    items = items.filter((n) => {
        const k = normTitle(n.title);
        if (!k || seen.has(k)) return false;
        seen.add(k);
        return true;
    });
    items.sort((a, b) => new Date(b.time || 0) - new Date(a.time || 0));
    items = items.slice(0, 36);

    // fill in images from the articles themselves
    const needs = items.filter((n) => !n.thumbnail || n.smallThumb).slice(0, 24);
    await mapLimit(needs, 8, async (n) => {
        const img = await articleImage(n.link);
        if (img) n.thumbnail = img;
    });
    items.forEach((n) => {
        n.readable = (() => { try { return readerAllowed(new URL(n.link).hostname); } catch (e) { return false; } })();
        delete n.smallThumb;
    });
    return items;
}

async function getFeed(name, createYahooClient) {
    const key = FEEDS[name] ? name : 'all';
    const hit = feedCache.get(key);
    if (hit && Date.now() - hit.t < FEED_TTL) return hit.v;
    try {
        const v = await once('feed:' + key, () => buildFeed(key, createYahooClient));
        if (v.length) feedCache.set(key, { t: Date.now(), v });
        return v.length ? v : (hit ? hit.v : v);
    } catch (e) {
        if (hit) return hit.v; // stale is better than nothing
        throw e;
    }
}

// ---------- reader ----------
// boilerplate lines publishers put inside the article body
const JUNK = /(may earn commission|story continues|click here to|sign up for|subscribe to|read more:|this article was originally|all rights reserved|©\s*\d{4})/i;
function toBlocks(html) {
    const $ = cheerio.load(html);
    const blocks = [];
    $('h2, h3, p, li, blockquote').each((_, el) => {
        const tag = el.tagName.toLowerCase();
        if (tag === 'p' && $(el).closest('li, blockquote').length) return;
        const text = $(el).text().replace(/\s+/g, ' ').trim();
        if (!text) return;
        if (tag === 'p' && text.length < 25) return;
        if (JUNK.test(text)) return;
        blocks.push({ t: tag === 'h2' || tag === 'h3' ? 'h' : tag === 'li' ? 'li' : tag === 'blockquote' ? 'q' : 'p', x: text.slice(0, 2000) });
    });
    return blocks.slice(0, 120);
}

async function readArticle(url) {
    const u = new URL(url);
    if (u.protocol !== 'https:' || !readerAllowed(u.hostname)) {
        const err = new Error('This site cannot be opened in the reader');
        err.status = 400;
        throw err;
    }
    const hit = articleCache.get(u.href);
    if (hit && Date.now() - hit.t < ARTICLE_TTL) return hit.v;
    return once('article:' + u.href, async () => {
        const { url: finalUrl, html } = await fetchPage(u.href, { allowHost: readerAllowed });
        const $ = cheerio.load(html);
        const meta = (p) => $(`meta[property="${p}"]`).attr('content') || $(`meta[name="${p}"]`).attr('content') || '';
        $('script, style, noscript, iframe, svg, figure, aside, [class*="Related"], [class*="related"], [class*="Promo"], [class*="ad-"], [data-component="ad"]').remove();
        // article body containers used by CNBC and Yahoo Finance; the biggest one wins
        const BODY = ['.ArticleBody-articleBody', '.caas-body', '.atoms-wrapper', '.body-wrap', '.body', 'article'];
        let root = null, best = 0;
        for (const sel of BODY) {
            $(sel).each((_, el) => {
                const n = $(el).find('p').length;
                if (n > best) { best = n; root = el; }
            });
            if (best >= 4) break;
        }
        const blocks = root ? toBlocks($.html(root)) : [];
        const v = {
            url: finalUrl,
            title: meta('og:title') || $('h1').first().text().trim() || $('title').text(),
            byline: meta('author') || $('[class*="Author-authorName"], .caas-author-byline-collapse, .byline-attr-author').first().text().trim() || '',
            publisher: publisherFrom(finalUrl, meta('og:site_name')),
            time: meta('article:published_time') || meta('og:article:published_time') || '',
            description: (meta('description') || meta('og:description') || '').replace(/\s+/g, ' ').trim(),
            image: /^https:\/\//.test(meta('og:image')) ? meta('og:image') : null,
            blocks
        };
        if (!blocks.length) {
            const err = new Error('Could not extract the article text');
            err.status = 422;
            throw err;
        }
        articleCache.set(u.href, { t: Date.now(), v });
        trimCache(articleCache, 200);
        return v;
    });
}

// Per-ticker stories for notifications: keeps Yahoo's own id and related-ticker metadata so a story
// is matched to a stock by data, not by guessing from letters in the headline.
const tickerNewsCache = new Map();
async function tickerNews(yf, symbol) {
    const hit = tickerNewsCache.get(symbol);
    if (hit && Date.now() - hit.t < FEED_TTL) return hit.v;
    const r = await yf.search(symbol, { newsCount: 50, quotesCount: 1 });
    const expected = String(symbol).toUpperCase();
    const quote = (r && r.quotes ? r.quotes : []).find((item) => String(item.symbol).toUpperCase() === expected);
    const companyName = String(quote?.longname || quote?.shortname || '').trim();
    const matched = (r && r.news ? r.news : []).filter((n) =>
        Array.isArray(n.relatedTickers) && n.relatedTickers.some((ticker) => String(ticker).toUpperCase() === expected));
    let sourceNews = matched;
    if (matched.length < 3 || !matched.some((n) => Date.parse(n.providerPublishTime || '') >= Date.now() - 30 * 3600e3)) {
        if (companyName && companyName.toUpperCase() !== expected) {
            try {
                const fallback = await yf.search(companyName, { newsCount: 50, quotesCount: 0 });
                const additional = (fallback && fallback.news ? fallback.news : []).filter((n) =>
                    Array.isArray(n.relatedTickers) && n.relatedTickers.some((ticker) => String(ticker).toUpperCase() === expected));
                const seen = new Set(matched.map((n) => n.uuid || n.link));
                sourceNews = [...matched, ...additional.filter((n) => !seen.has(n.uuid || n.link))];
            } catch (_) { /* keep the empty symbol result */ }
        }
    }
    const v = sourceNews
        .filter((n) => n && n.title && /^https:\/\//.test(n.link || ''))
        .map((n) => ({
            id: n.uuid ? 'yahoo:' + n.uuid : null,
            title: String(n.title).trim(),
            link: n.link,
            publisher: n.publisher || 'Yahoo Finance',
            companyName,
            time: n.providerPublishTime ? new Date(n.providerPublishTime).toISOString() : null,
            relatedTickers: Array.isArray(n.relatedTickers) ? n.relatedTickers.map((t) => String(t).toUpperCase()) : []
        }));
    if (v.length) {
        tickerNewsCache.set(symbol, { t: Date.now(), v });
        trimCache(tickerNewsCache, 400);
    }
    return v.length ? v : (hit ? hit.v : v);
}

// The publisher's own short summary of an article (meta description / og:description), used as the
// body of a notification. Only reader-allowed hosts are fetched; nothing is generated or rewritten.
const summaryCache = new Map();
async function articleSummary(link) {
    const hit = summaryCache.get(link);
    if (hit && Date.now() - hit.t < ARTICLE_TTL) return hit.v;
    let v = null;
    try {
        const u = new URL(link);
        if (u.protocol === 'https:' && readerAllowed(u.hostname)) {
            const { html } = await fetchPage(u.href, { allowHost: readerAllowed, maxBytes: 1.5 * 1024 * 1024, timeout: 6000 });
            const $ = cheerio.load(html);
            const text = $('meta[name="description"]').attr('content') || $('meta[property="og:description"]').attr('content') || '';
            const clean = text.replace(/\s+/g, ' ').trim();
            v = clean.length >= 30 ? clean.slice(0, 600) : null;
        }
    } catch (e) { v = null; }
    summaryCache.set(link, { t: Date.now(), v });
    trimCache(summaryCache, 600);
    return v;
}

// Longer notification body: the publisher's description followed by the article's own opening
// paragraphs, all verbatim. Target length is 1.6x the description (clamped), cut at a sentence end.
function cutAtSentence(text, max) {
    if (text.length <= max) return text;
    const head = text.slice(0, max);
    const end = Math.max(head.lastIndexOf('. '), head.lastIndexOf('? '), head.lastIndexOf('! '));
    return end > max * 0.55 ? head.slice(0, end + 1).trim() : head.replace(/\s+\S*$/, '').trim() + '…';
}

function composeDetail(description, paragraphs, { minChars, maxChars, factor }) {
    const desc = String(description || '').replace(/\s+/g, ' ').trim();
    const target = Math.min(maxChars, Math.max(minChars, Math.round(desc.length * factor)));
    const key = desc.slice(0, 40).toLowerCase();
    let text = desc;
    for (const p of paragraphs) {
        if (text.length >= target) break;
        const para = String(p || '').replace(/\s+/g, ' ').trim();
        if (para.length < 40) continue;
        if (key && (para.toLowerCase().startsWith(key) || desc.toLowerCase().includes(para.slice(0, 40).toLowerCase()))) continue;
        text += (text ? '\n\n' : '') + para;
    }
    return cutAtSentence(text, target + 40).trim();
}

const detailCache = new Map();
async function articleDetail(link, opts = {}) {
    const o = { minChars: 185, maxChars: 650, factor: 1.6, ...opts };
    const ckey = link + '|' + o.minChars + '|' + o.maxChars;
    const hit = detailCache.get(ckey);
    if (hit && Date.now() - hit.t < ARTICLE_TTL) return hit.v;
    let v = null;
    try {
        const a = await readArticle(link);
        const paras = (a.blocks || []).filter((b) => b.t === 'p').map((b) => b.x);
        v = composeDetail(a.description, paras, o) || null;
    } catch (e) { v = null; }
    if (!v) v = await articleSummary(link); // extraction failed (e.g. paywall): the short description is still real
    detailCache.set(ckey, { t: Date.now(), v });
    trimCache(detailCache, 600);
    return v;
}

// CNBC economy section, the project's existing economic news source.
async function economyNews() {
    const hit = feedCache.get('economy-notify');
    if (hit && Date.now() - hit.t < FEED_TTL) return hit.v;
    const v = (await fromCnbc('economy')).filter((n) => n.title && /^https:\/\//.test(n.link || ''));
    feedCache.set('economy-notify', { t: Date.now(), v });
    return v;
}

// Broader morning feed: real market and economy stories from the project's existing publishers.
async function morningNews() {
    const hit = feedCache.get('morning-notify');
    if (hit && Date.now() - hit.t < FEED_TTL) return hit.v;
    const settled = await Promise.allSettled([
        fromCnbc('economy'), fromCnbc('finance'), fromCnbc('investing'), fromCnbc('top'), fromYahooRss()
    ]);
    if (settled.every((result) => result.status === 'rejected')) throw new Error('morning_sources_unavailable');
    const seen = new Set();
    const items = settled.flatMap((result) => result.status === 'fulfilled' ? result.value : [])
        .filter((item) => item && item.title && item.time && /^https:\/\//.test(item.link || ''))
        .sort((a, b) => Date.parse(b.time) - Date.parse(a.time))
        .filter((item) => {
            const key = normTitle(item.title) || item.link;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        });
    feedCache.set('morning-notify', { t: Date.now(), v: items });
    return items;
}

// Latest headlines for one symbol (used as AI context); Yahoo Finance only.
async function symbolHeadlines(yf, symbol, limit = 8) {
    const items = await fromYahooTicker(yf, symbol).catch(() => []);
    return items.slice(0, limit).map((n) => ({ title: n.title, link: n.link, pubDate: n.time, source: n.publisher }));
}

module.exports = { getFeed, readArticle, symbolHeadlines, tickerNews, economyNews, morningNews, articleSummary, articleDetail, FEED_NAMES: Object.keys(FEEDS), _test: { composeDetail, cutAtSentence } };
