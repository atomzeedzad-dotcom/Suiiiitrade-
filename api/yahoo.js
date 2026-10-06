import cheerio from 'cheerio';
import Parser from 'rss-parser';

// Simple In-Memory Cache for Serverless Instances (Best Effort)
const cache = new Map();
const CACHE_TTL_MS = 12 * 60 * 60 * 1000;

function getCachedData(symbol) {
    const cached = cache.get(symbol);
    if (cached && (Date.now() - cached.timestamp < CACHE_TTL_MS)) {
        return cached.data;
    }
    return null;
}

function setCachedData(symbol, fundamentals, news) {
    cache.set(symbol, {
        timestamp: Date.now(),
        data: { fundamentals, news }
    });
}

export default async function handler(req, res) {
  const { symbol, range = '3mo', interval = '1d' } = req.query;
  
  if (!symbol) {
    return res.status(400).json({ error: 'Symbol is required' });
  }

  const chartUrl = `https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=${interval}&range=${range}`;
  const statsUrl = `https://finance.yahoo.com/quote/${encodeURIComponent(symbol)}/key-statistics`;
  const newsUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(symbol)}+stock&hl=en-US&gl=US&ceid=US:en`;

  try {
    const headers = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0.0.0' };
    const timeoutPromise = (ms) => new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms));

    // Always fetch the LIVE price chart
    const chartRes = await fetch(chartUrl, { headers });
    if (!chartRes.ok) throw new Error('Chart API failed');
    let responseData = await chartRes.json();

    const cached = getCachedData(symbol);
    if (cached) {
        responseData.fundamentals = cached.fundamentals;
        responseData.news = cached.news;
        responseData.fromCache = true;
    } else {
        const rssParser = new Parser();
        const [statsRes, newsRes] = await Promise.allSettled([
            Promise.race([fetch(statsUrl, { headers, signal: AbortSignal.timeout(800) }), timeoutPromise(800)]),
            Promise.race([rssParser.parseURL(newsUrl), timeoutPromise(800)])
        ]);

        let fundamentals = {};
        if (statsRes.status === 'fulfilled' && statsRes.value && statsRes.value.ok) {
            const html = await statsRes.value.text();
            const $ = cheerio.load(html);
            
            const extractStat = (label) => {
                try {
                    const row = $(`td:contains("${label}")`);
                    if (row.length > 0) {
                        return row.next('td').text().trim();
                    }
                } catch(e) {}
                return 'N/A';
            };

            fundamentals = {
                pbv: extractStat('Price/Book'),
                pe: extractStat('Trailing P/E'),
                peg: extractStat('PEG Ratio'),
                roe: extractStat('Return on Equity'),
                profitMargin: extractStat('Profit Margin'),
                debtEquity: extractStat('Total Debt/Equity'),
                currentRatio: extractStat('Current Ratio'),
                fcf: extractStat('Operating Cash Flow'),
                dividendYield: extractStat('Forward Annual Dividend Yield'),
                bvps: extractStat('Book Value Per Share')
            };
        }

        let news = [];
        if (newsRes.status === 'fulfilled') {
            news = newsRes.value.items.slice(0, 5).map(item => ({
                title: item.title,
                link: item.link,
                pubDate: item.pubDate
            }));
        }

        setCachedData(symbol, fundamentals, news);
        responseData.fundamentals = fundamentals;
        responseData.news = news;
        responseData.fromCache = false;
    }

    res.setHeader('Access-Control-Allow-Origin', '*');
    res.status(200).json(responseData);
  } catch (error) {
    console.error('API Error:', error);
    res.status(500).json({ error: 'Failed to fetch data concurrently' });
  }
}
