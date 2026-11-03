// Key market indicators page: live quotes (CNBC, Yahoo fallback), macro data and release calendars (FRED),
// ISM PMI (ISM press releases), CNN Fear & Greed and the FOMC calendar (federalreserve.gov).
// Every value comes from one of these sources or is derived from them; a failed source shows as missing, never padded.
const axios = require('axios');
const cheerio = require('cheerio');

const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36', Accept: 'text/html,application/json' };
const MIN = 60e3, HOUR = 3600e3;
let fredGet = null;

function configure(opts) { fredGet = opts.fred; }

// ---------- cache: serve a stale copy when a source fails; wait a minute before asking a failed source again ----------
const store = new Map();
async function cached(key, ttl, fn) {
    const hit = store.get(key) || {};
    const now = Date.now();
    if (hit.v !== undefined && now - hit.t < ttl) return hit.v;
    if (hit.failedAt && now - hit.failedAt < MIN) {
        if (hit.v !== undefined) return hit.v;
        throw new Error(`${key} recently failed`);
    }
    if (hit.p) return hit.p;
    const p = fn().then((v) => {
        store.set(key, { t: Date.now(), v });
        return v;
    }).catch((e) => {
        store.set(key, { ...hit, p: null, failedAt: Date.now() });
        if (hit.v !== undefined) { console.warn(`[Indicators] ${key} stale:`, e.message); return hit.v; }
        throw e;
    });
    store.set(key, { ...hit, p });
    return p;
}
const settle = (p, what) => p.catch((e) => { console.warn(`[Indicators] ${what} failed:`, e.message); return null; });

// ---------- number and date helpers ----------
const num = (s) => { const v = parseFloat(String(s == null ? '' : s).replace(/[,%\s]/g, '')); return Number.isFinite(v) ? v : null; };
const sign = (v) => (v > 0 ? '+' : v < 0 ? '−' : '');
const fix = (v, d = 2) => Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const signed = (v, d = 2) => sign(v) + fix(v, d);
const round = (v, d = 4) => (v == null ? null : Number(v.toFixed(d)));
const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);
const etDay = (ms = Date.now()) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
const isWeekend = (day) => { const d = new Date(day + 'T12:00:00Z').getUTCDay(); return d === 0 || d === 6; };
const addDays = (day, n) => isoDay(Date.parse(day + 'T12:00:00Z') + n * 86400e3);

// A US Eastern wall-clock time as an absolute ISO timestamp (handles daylight saving).
function etToIso(day, hhmm) {
    const guess = Date.parse(`${day}T${hhmm}:00Z`);
    const name = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', timeZoneName: 'shortOffset' }).formatToParts(guess).find((p) => p.type === 'timeZoneName').value;
    const m = name.match(/GMT([+-]\d+)(?::(\d+))?/);
    const offsetMin = m ? Number(m[1]) * 60 + Math.sign(Number(m[1])) * Number(m[2] || 0) : 0;
    return new Date(guess - offsetMin * MIN).toISOString();
}

// ---------- sources ----------
const QUOTE_DEFS = {
    spx: { cnbc: '.SPX', yahoo: '^GSPC' }, ndx: { cnbc: '.NDX', yahoo: '^NDX' }, sox: { cnbc: '.SOX', yahoo: '^SOX' }, set: { cnbc: '.SETI', yahoo: '^SET.BK' },
    vix: { cnbc: '.VIX', yahoo: '^VIX' }, us10y: { cnbc: 'US10Y', yahoo: '^TNX' }, us2y: { cnbc: 'US2Y' }, dxy: { cnbc: '.DXY', yahoo: 'DX-Y.NYB' },
    gold: { cnbc: 'XAU=', yahoo: 'GC=F' }, wti: { cnbc: '@CL.1', yahoo: 'CL=F' }, usdthb: { cnbc: 'THB=', yahoo: 'THB=X' }
};

// CNBC's own change_pct is unreliable on yields, so only last and previous close are read; change is computed from them.
function parseCnbcQuotes(list) {
    const out = {};
    for (const q of list || []) {
        const last = num(q.last);
        if (last == null || last <= 0) continue;
        const day = String(q.last_time || '').slice(0, 10);
        out[q.symbol] = { last, prev: num(q.previous_day_closing), day: /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null };
    }
    return out;
}
const getQuotes = () => cached('quotes', MIN, async () => {
    const symbols = Object.values(QUOTE_DEFS).map((d) => d.cnbc).join('|');
    const r = await axios.get('https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol', {
        params: { symbols, requestMethod: 'itv', noform: 1, partnerId: 2, fund: 1, exthrs: 1, output: 'json', events: 1 }, headers: UA, timeout: 8000
    });
    const list = r.data && r.data.FormattedQuoteResult && r.data.FormattedQuoteResult.FormattedQuote;
    const quotes = parseCnbcQuotes(list);
    if (!Object.keys(quotes).length) throw new Error('cnbc quote empty');
    return quotes;
});

// Daily closes, oldest first, weekend bars dropped (spot series print a flat Saturday bar).
const cleanBars = (bars) => bars.filter(([day, v]) => v != null && v > 0 && !isWeekend(day)).sort((a, b) => (a[0] < b[0] ? -1 : 1));
async function fetchCnbcBars(symbol) {
    const r = await axios.get('https://ts-api.cnbc.com/harmony/app/charts/1Y.json', { params: { symbol }, headers: UA, timeout: 8000 });
    const bars = (r.data && r.data.barData && r.data.barData.priceBars) || [];
    return bars.map((b) => [String(b.tradeTime).replace(/^(\d{4})(\d{2})(\d{2}).*/, '$1-$2-$3'), num(b.close)]);
}
async function fetchYahooBars(symbol) {
    const r = await axios.get(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}`, { params: { range: '1y', interval: '1d' }, headers: UA, timeout: 8000 });
    const m = r.data.chart.result[0];
    const close = m.indicators.quote[0].close;
    return m.timestamp.map((t, i) => [isoDay(t * 1000), close[i]]);
}
const getBars = (id) => cached(`bars:${id}`, 30 * MIN, async () => {
    const def = QUOTE_DEFS[id];
    try {
        const bars = cleanBars(await fetchCnbcBars(def.cnbc));
        if (bars.length >= 30) return { bars, source: 'CNBC' };
        throw new Error('too few bars');
    } catch (e) {
        if (!def.yahoo) throw e;
        const bars = cleanBars(await fetchYahooBars(def.yahoo));
        if (bars.length < 2) throw new Error(`no history for ${id}`);
        return { bars, source: 'Yahoo Finance' };
    }
});

const fredSeries = (series, limit) => cached(`fred:${series}`, HOUR, async () => {
    if (!fredGet) throw new Error('FRED not configured');
    const d = await fredGet('series/observations', { series_id: series, sort_order: 'desc', limit });
    const rows = (d.observations || []).filter((o) => o.value && o.value !== '.').map((o) => [o.date, parseFloat(o.value)]);
    if (!rows.length) throw new Error(`no data for ${series}`);
    return rows.reverse();
});
const fredReleaseDates = (id) => cached(`release:${id}`, 6 * HOUR, async () => {
    if (!fredGet) throw new Error('FRED not configured');
    const d = await fredGet('release/dates', { release_id: id, include_release_dates_with_no_data: 'true', sort_order: 'desc', limit: 40 });
    return (d.release_dates || []).map((x) => x.date).sort();
});

// "Oct 01, 2026, 10:00 ET Manufacturing PMI® at 54.5%; September 2026 ISM® ..." on ISM's press-release list.
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function parseIsmReleases(text) {
    const out = { Manufacturing: [], Services: [] };
    const seen = new Set();
    for (const m of String(text).matchAll(/([A-Z][a-z]{2} \d{2}, \d{4}), \d{1,2}:\d{2} ET\s+(Manufacturing|Services) PMI®? at (\d+(?:\.\d+)?)%;\s+([A-Z][a-z]+) (\d{4})/g)) {
        const month = MONTHS.indexOf(m[4]);
        if (month < 0) continue;
        const period = `${m[5]}-${String(month + 1).padStart(2, '0')}-01`;
        const key = m[2] + period;
        if (seen.has(key)) continue;
        seen.add(key);
        out[m[2]].push({ released: isoDay(Date.parse(m[1] + ' 12:00 UTC')), period, value: parseFloat(m[3]) });
    }
    for (const k of Object.keys(out)) out[k].sort((a, b) => (a.period < b.period ? -1 : 1));
    return out;
}
const ISM_URL = 'https://www.prnewswire.com/news/institute-for-supply-management/';
const getIsm = () => cached('ism', HOUR, async () => {
    const r = await axios.get(ISM_URL, { params: { page: 1, pagesize: 100 }, headers: UA, timeout: 10000 });
    const parsed = parseIsmReleases(cheerio.load(r.data).text().replace(/\s+/g, ' '));
    if (!parsed.Manufacturing.length) throw new Error('ISM releases not found');
    return parsed;
});

// ISM publishes on a business-day rule: Manufacturing on the 1st, Services on the 3rd business day of the month.
function easterDay(y) {
    const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
    return `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}
function ismHoliday(day) {
    const [y, m, d] = day.split('-').map(Number);
    const dow = new Date(day + 'T12:00:00Z').getUTCDay();
    if (m === 1 && d === 1) return true;
    if (m === 1 && d === 2 && dow === 1) return true;                         // New Year on Sunday, observed Monday
    if (m === 7 && (d === 4 || (d === 3 && dow === 5) || (d === 5 && dow === 1))) return true;
    if (m === 9 && dow === 1 && d <= 7) return true;                          // Labor Day
    return day === addDays(easterDay(y), -2);                                 // Good Friday
}
function ismReleaseDay(year, month, nth) {
    let day = `${year}-${String(month).padStart(2, '0')}-01`, count = 0;
    for (;;) {
        if (!isWeekend(day) && !ismHoliday(day) && ++count === nth) return day;
        day = addDays(day, 1);
    }
}
function nextIsmDay(today, nth) {
    let [y, m] = today.split('-').map(Number);
    for (let i = 0; i < 3; i++) {
        const day = ismReleaseDay(y, m, nth);
        if (day >= today) return day;
        m = m === 12 ? 1 : m + 1;
        if (m === 1) y++;
    }
    return null;
}

const FNG_URL = 'https://production.dataviz.cnn.io/index/fearandgreed/graphdata';
const getFearGreed = () => cached('fng', 5 * MIN, async () => {
    const r = await axios.get(FNG_URL, { headers: { ...UA, Accept: 'application/json', Referer: 'https://edition.cnn.com/markets/fear-and-greed', Origin: 'https://edition.cnn.com' }, timeout: 8000 });
    if (!r.data || !r.data.fear_and_greed || !Number.isFinite(r.data.fear_and_greed.score)) throw new Error('fear & greed empty');
    return r.data;
});

// Rows look like month "December" + date "8-9*"; a star marks a meeting with a Summary of Economic Projections.
function parseFomcCalendar(html) {
    const $ = cheerio.load(html);
    const out = [];
    $('.panel').each((_, panel) => {
        const heading = $(panel).find('.panel-heading').text().match(/(\d{4}) FOMC Meetings/);
        if (!heading) return;
        $(panel).find('.fomc-meeting').each((__, row) => {
            const monthText = $(row).find('.fomc-meeting__month').text().trim();
            const dateText = $(row).find('.fomc-meeting__date').text().trim();
            const days = dateText.match(/(\d{1,2})(?:\s*[-–]\s*(\d{1,2}))?/);
            if (!days) return;
            const names = monthText.split('/').map((s) => MONTHS.findIndex((n) => n.startsWith(s.trim().slice(0, 3))));
            const end = names[names.length - 1];
            if (names.some((i) => i < 0)) return;
            const lastDay = Number(days[2] || days[1]);
            out.push({
                day: `${heading[1]}-${String(end + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`,
                startDay: Number(days[1]), sep: dateText.includes('*')
            });
        });
    });
    return out.sort((a, b) => (a.day < b.day ? -1 : 1));
}
const FOMC_URL = 'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm';
const getFomc = () => cached('fomc', 24 * HOUR, async () => {
    const r = await axios.get(FOMC_URL, { headers: UA, timeout: 10000 });
    const meetings = parseFomcCalendar(r.data);
    if (!meetings.length) throw new Error('FOMC calendar not found');
    return meetings;
});

// ---------- derived values ----------
function yoySeries(rows) {
    const byDay = new Map(rows);
    const out = [];
    for (const [day, v] of rows) {
        const base = byDay.get(`${Number(day.slice(0, 4)) - 1}${day.slice(4)}`);
        if (base) out.push([day, (v / base - 1) * 100]);
    }
    return out;
}
const diffSeries = (rows) => rows.slice(1).map(([day, v], i) => [day, v - rows[i][1]]);
const mean = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);

// Merge the live quote into the daily closes and work out the day change. Over a weekend a spot quote reads
// "unchanged", so the last session's move is taken from the closes instead.
function marketPoint(quote, bars, now = Date.now()) {
    const series = bars.slice();
    let last = quote ? quote.last : series.length ? series[series.length - 1][1] : null;
    if (last == null) return null;
    const lastBar = series[series.length - 1];
    const quoteDay = quote && quote.day && !isWeekend(quote.day) ? quote.day : null;
    if (quote && lastBar) {
        if (quoteDay && quoteDay > lastBar[0]) series.push([quoteDay, last]);
        else if (!quoteDay || quoteDay === lastBar[0]) series[series.length - 1] = [lastBar[0], last];
    }
    const barPrev = series.length >= 2 ? series[series.length - 2][1] : null;
    let prev = quote ? quote.prev : barPrev;
    const weekendQuote = quote && quote.day && isWeekend(quote.day);
    const flat = prev != null && Math.abs(prev - last) / last < 1e-4;
    if (prev == null || (flat && (weekendQuote || isWeekend(etDay(now))))) prev = barPrev;
    const day = quoteDay || (series.length ? series[series.length - 1][0] : null);
    return { value: last, prev, change: prev != null ? last - prev : null, changePct: prev ? (last / prev - 1) * 100 : null, day, series };
}
function trendStats(series, value) {
    const year = series.filter(([d]) => d >= addDays(series[series.length - 1][0], -365));
    const values = year.map((b) => b[1]);
    const hi = Math.max(...values), lo = Math.min(...values);
    const ma200 = series.length >= 200 ? mean(series.slice(-200).map((b) => b[1])) : null;
    const monthAgo = series.length > 21 ? series[series.length - 22][1] : null;
    return { year, hi, lo, ma200, fromHigh: hi ? (value / hi - 1) * 100 : null, monthAgo };
}

// ---------- reading rules: bands are shown to the reader, so the verdict is never a black box ----------
function pickBand(bands, value) { return bands.find((b) => b.max === undefined || value < b.max) || bands[bands.length - 1]; }
function withActive(bands, active) { return bands.map(({ range, label, tone }) => ({ range, label, tone, active: label === active.label })); }

const EQUITY_BANDS = [
    { range: 'เหนือ MA200 และลงไม่ถึง 10% จากจุดสูงสุด', label: 'แนวโน้มขาขึ้น', tone: 'good' },
    { range: 'ลง 10–20% จากจุดสูงสุด หรือหลุด MA200', label: 'ย่อตัว/อ่อนแรง', tone: 'caution' },
    { range: 'ลงเกิน 20% จากจุดสูงสุด', label: 'เข้าเขตตลาดหมี', tone: 'bad' }
];
function equityBand(t, value) {
    if (t.fromHigh <= -20) return EQUITY_BANDS[2];
    if (t.fromHigh <= -10 || (t.ma200 != null && value < t.ma200)) return EQUITY_BANDS[1];
    return EQUITY_BANDS[0];
}
const VIX_BANDS = [
    { max: 15, range: 'ต่ำกว่า 15', label: 'ตลาดนิ่ง', tone: 'good' }, { max: 20, range: '15–20', label: 'ปกติ', tone: 'neutral' },
    { max: 30, range: '20–30', label: 'ผันผวนสูง', tone: 'caution' }, { range: '30 ขึ้นไป', label: 'ตื่นกลัว', tone: 'bad' }
];
const FNG_BANDS = [
    { max: 25, range: '0–24', label: 'กลัวสุดขีด', tone: 'bad' }, { max: 45, range: '25–44', label: 'กลัว', tone: 'caution' },
    { max: 55, range: '45–54', label: 'เป็นกลาง', tone: 'neutral' }, { max: 75, range: '55–74', label: 'โลภ', tone: 'good' },
    { range: '75–100', label: 'โลภสุดขีด', tone: 'caution' }
];
const HY_BANDS = [
    { max: 3.5, range: 'ต่ำกว่า 3.5%', label: 'ตลาดสินเชื่อสบาย', tone: 'good' }, { max: 5, range: '3.5–5%', label: 'ปกติ', tone: 'neutral' },
    { max: 7, range: '5–7%', label: 'เริ่มตึงตัว', tone: 'caution' }, { range: '7% ขึ้นไป', label: 'ตึงเครียด', tone: 'bad' }
];
const Y10_BANDS = [
    { max: 4, range: 'ต่ำกว่า 4%', label: 'เอื้อต่อหุ้น', tone: 'good' }, { max: 4.5, range: '4–4.5%', label: 'กลางๆ', tone: 'neutral' },
    { max: 5, range: '4.5–5%', label: 'เริ่มกดดันมูลค่าหุ้น', tone: 'caution' }, { range: '5% ขึ้นไป', label: 'กดดันมูลค่าหุ้นมาก', tone: 'bad' }
];
const Y2_BANDS = [
    { max: -0.25, range: 'ต่ำกว่าดอกเบี้ยเฟดเกิน 0.25%', label: 'ตลาดคาดเฟดลดดอกเบี้ย', tone: 'good' }, { max: 0.25, range: 'ใกล้เคียงดอกเบี้ยเฟด', label: 'ตลาดคาดเฟดคงดอกเบี้ย', tone: 'neutral' },
    { range: 'สูงกว่าดอกเบี้ยเฟดเกิน 0.25%', label: 'ตลาดคาดเฟดขึ้นดอกเบี้ย', tone: 'caution' }
];
const CURVE_BANDS = [
    { max: 0, range: 'ต่ำกว่า 0 (Inverted)', label: 'กราฟกลับหัว', tone: 'caution' }, { max: 0.5, range: '0 ถึง 0.5', label: 'ค่อนข้างแบน', tone: 'neutral' },
    { range: 'มากกว่า 0.5', label: 'ชันปกติ', tone: 'good' }
];
const FED_BANDS = [
    { max: 0, range: 'ดอกเบี้ยจริงต่ำกว่า 0', label: 'นโยบายผ่อนคลาย', tone: 'good' }, { max: 1.5, range: 'ดอกเบี้ยจริง 0–1.5%', label: 'ใกล้ระดับกลาง', tone: 'neutral' },
    { range: 'ดอกเบี้ยจริงเกิน 1.5%', label: 'นโยบายตึงตัว', tone: 'caution' }
];
const DXY_BANDS = [
    { max: -2, range: '1 เดือนลงเกิน 2%', label: 'ดอลลาร์อ่อนเร็ว', tone: 'good' }, { max: 2, range: '1 เดือนเปลี่ยนไม่เกิน ±2%', label: 'ทรงตัว', tone: 'neutral' },
    { range: '1 เดือนขึ้นเกิน 2%', label: 'ดอลลาร์แข็งเร็ว', tone: 'caution' }
];
const GOLD_BANDS = [
    { range: 'ราคาเหนือ MA200', label: 'ขาขึ้น', tone: 'neutral' }, { range: 'ราคาต่ำกว่า MA200', label: 'อ่อนตัว', tone: 'neutral' }
];
const WTI_BANDS = [
    { max: 60, range: 'ต่ำกว่า $60', label: 'อาจสะท้อนอุปสงค์อ่อน', tone: 'caution' }, { max: 85, range: '$60–85', label: 'ระดับสบาย', tone: 'good' },
    { max: 100, range: '$85–100', label: 'เริ่มกดดันเงินเฟ้อ', tone: 'caution' }, { range: 'เกิน $100', label: 'กดดันเงินเฟ้อสูง', tone: 'bad' }
];
const THB_BANDS = [
    { max: -2, range: '1 เดือนลงเกิน 2%', label: 'บาทแข็งเร็ว', tone: 'neutral' }, { max: 2, range: '1 เดือนเปลี่ยนไม่เกิน ±2%', label: 'ทรงตัว', tone: 'neutral' },
    { range: '1 เดือนขึ้นเกิน 2%', label: 'บาทอ่อนเร็ว', tone: 'caution' }
];
const INFLATION_BANDS = [
    { max: 2.5, range: 'ต่ำกว่า 2.5%', label: 'ใกล้เป้าเฟด', tone: 'good' }, { max: 3, range: '2.5–3%', label: 'สูงกว่าเป้าเล็กน้อย', tone: 'neutral' },
    { max: 4, range: '3–4%', label: 'เงินเฟ้อสูง', tone: 'caution' }, { range: '4% ขึ้นไป', label: 'เงินเฟ้อร้อนแรง', tone: 'bad' }
];
const NFP_BANDS = [
    { max: 0, range: 'ติดลบ', label: 'การจ้างงานหดตัว', tone: 'bad' }, { max: 75, range: '0 ถึง +75K', label: 'จ้างงานชะลอ', tone: 'caution' },
    { max: 250, range: '+75K ถึง +250K', label: 'จ้างงานสมดุล', tone: 'good' }, { range: 'เกิน +250K', label: 'ร้อนแรง อาจกดเฟดไม่ลดดอกเบี้ย', tone: 'neutral' }
];
const ISM_BANDS = [
    { max: 45, range: 'ต่ำกว่า 45', label: 'หดตัวรุนแรง', tone: 'bad' }, { max: 50, range: '45–50', label: 'ภาคการผลิตหดตัว', tone: 'caution' },
    { range: '50 ขึ้นไป', label: 'ภาคการผลิตขยายตัว', tone: 'good' }
];
const CLAIMS_BANDS = [
    { max: 250000, range: 'ต่ำกว่า 250K', label: 'ตลาดแรงงานแข็งแรง', tone: 'good' }, { max: 300000, range: '250–300K', label: 'เริ่มอ่อนลง', tone: 'caution' },
    { range: '300K ขึ้นไป', label: 'ตลาดแรงงานอ่อนแอ', tone: 'bad' }
];

// ---------- static copy ----------
const COPY = {
    spx: { name: 'S&P 500', symbol: 'SPX', what: 'หุ้นใหญ่สหรัฐ 500 บริษัท ถ่วงน้ำหนักตามมูลค่าตลาด ใช้เป็นตัวแทนตลาดหุ้นสหรัฐทั้งตลาด', how: 'ดูว่าอยู่เหนือเส้นค่าเฉลี่ย 200 วัน (MA200) หรือไม่ และห่างจุดสูงสุดในรอบปีเท่าไร', impact: 'เป็นฐานเปรียบเทียบของหุ้นและกองทุนเกือบทุกตัว ถ้าดัชนีเสียแนวโน้ม หุ้นรายตัวมักขึ้นยากตาม' },
    ndx: { name: 'Nasdaq 100', symbol: 'NDX', what: 'หุ้นนอกกลุ่มการเงินที่ใหญ่สุด 100 ตัวในตลาด Nasdaq เน้นเทคโนโลยี', how: 'เทียบกับ S&P 500 ถ้าร่วงแรงกว่า แปลว่านักลงทุนกำลังลดความเสี่ยงหุ้นเติบโต', impact: 'ไวต่อดอกเบี้ยพันธบัตรระยะยาว เพราะมูลค่าหุ้นเติบโตขึ้นกับกำไรในอนาคต' },
    sox: { name: 'SOX Semiconductor', symbol: 'SOX', what: 'ดัชนีหุ้นเซมิคอนดักเตอร์ของฟิลาเดลเฟีย เช่น ผู้ออกแบบชิป ผู้ผลิต และผู้ผลิตเครื่องจักร', how: 'มักเคลื่อนไหวแรงกว่าตลาด ถ้าอ่อนแอนำก่อน S&P 500 ให้ระวังว่าความเสี่ยงอาจลามไปตลาดใหญ่', impact: 'สะท้อนวัฏจักรเทคโนโลยีและการลงทุน AI กระทบหุ้นชิปโดยตรง' },
    set: { name: 'ดัชนี SET', symbol: 'SET', added: true, what: 'ดัชนีรวมหุ้นตลาดหลักทรัพย์แห่งประเทศไทย', how: 'ใช้กฎแนวโน้มเดียวกับดัชนีสหรัฐ และเทียบกับค่าเงินบาทเพื่อดูทิศทางเงินต่างชาติ', impact: 'สำคัญกับพอร์ตหุ้นไทย และใช้เทียบว่าไทยแข็งหรืออ่อนกว่าตลาดโลก' },
    vix: { name: 'VIX', symbol: 'VIX', what: 'ความผันผวนที่ตลาดคาดใน 30 วันข้างหน้า คำนวณจากราคาออปชัน S&P 500 หรือที่เรียกว่า “ดัชนีความกลัว”', how: 'ยิ่งสูงยิ่งกลัว การพุ่งเร็วในเวลาสั้นๆ สำคัญไม่แพ้ระดับของค่า', impact: 'มักสวนทางกับหุ้น เมื่อ VIX พุ่ง ราคาหุ้นมักแกว่งแรงและค่าใช้จ่ายป้องกันความเสี่ยงแพงขึ้น' },
    fng: { name: 'CNN Fear & Greed', symbol: 'F&G', what: 'คะแนน 0–100 ของ CNN รวม 7 สัญญาณ เช่น โมเมนตัม ความกว้างตลาด และความต้องการหุ้นกู้เสี่ยง', how: 'ดูโซนตาม CNN หลายคนใช้แบบสวนกระแส คือความกลัวสุดขีดอาจใกล้จุดซื้อ และความโลภสุดขีดควรระวัง', impact: 'เป็นมาตรวัดอารมณ์ ไม่ใช่สัญญาณซื้อขายเดี่ยวๆ ควรใช้ร่วมกับแนวโน้มราคา' },
    hy: { name: 'High Yield Spread', symbol: 'HY OAS', added: true, what: 'ส่วนต่างผลตอบแทนหุ้นกู้เกรดต่ำสหรัฐเทียบพันธบัตรรัฐบาล (ICE BofA)', how: 'ส่วนต่างที่กว้างขึ้นแปลว่านักลงทุนกังวลการผิดนัดชำระหนี้ มักเตือนได้ก่อนตลาดหุ้น', impact: 'ถ้ากว้างเร็วเกิน 5% ต้นทุนกู้ของบริษัทพุ่ง กดดันหุ้นเล็กและบริษัทหนี้สูง' },
    us10y: { name: 'US 10Y Treasury Yield', symbol: 'US10Y', what: 'ผลตอบแทนพันธบัตรรัฐบาลสหรัฐอายุ 10 ปี เป็นอัตราอ้างอิงของดอกเบี้ยระยะยาวทั่วโลก', how: 'ดูทั้งระดับและความเร็ว การขึ้นเร็วกว่า 0.25% ในหนึ่งเดือนมักกดดันหุ้น', impact: 'ยิ่งสูง มูลค่าหุ้นเติบโตยิ่งถูกกด และเงินไหลไปตราสารหนี้มากขึ้น' },
    us2y: { name: 'US 2Y Treasury Yield', symbol: 'US02Y', what: 'ผลตอบแทนพันธบัตรอายุ 2 ปี สะท้อนสิ่งที่ตลาดคาดว่าเฟดจะทำในช่วงข้างหน้า', how: 'เทียบกับดอกเบี้ยเฟด ถ้าต่ำกว่าแปลว่าตลาดคาดลด ถ้าสูงกว่าแปลว่าตลาดคาดคงหรือขึ้น', impact: 'ขยับเร็วหลังตัวเลข CPI และการจ้างงาน และกระทบหุ้นการเงินกับหุ้นเติบโตโดยตรง' },
    curve: { name: '10Y − 2Y Yield Curve', symbol: '10Y−2Y', added: true, what: 'ส่วนต่างระหว่างพันธบัตร 10 ปีกับ 2 ปี', how: 'ค่าติดลบ (กราฟกลับหัว) ในอดีตมักเกิดก่อนเศรษฐกิจถดถอย และช่วงที่กราฟกลับมาชันอย่างรวดเร็วก็ต้องจับตา', impact: 'เป็นสัญญาณระยะกลาง ไม่ได้บอกจังหวะตลาด แต่กระทบกำไรธนาคารโดยตรง' },
    fed: { name: 'Fed Funds Rate', symbol: 'ช่วงเป้าหมายเฟด (กราฟแสดงขอบบน)', what: 'ช่วงเป้าหมายดอกเบี้ยนโยบายที่ธนาคารกลางสหรัฐ (FOMC) กำหนด', how: 'ดูทิศทาง คาดการณ์ และดอกเบี้ยจริง (ดอกเบี้ยเฟดหักเงินเฟ้อ Core PCE) เพื่อดูว่านโยบายตึงแค่ไหน', impact: 'เป็นต้นทางของต้นทุนเงินทั้งระบบ ส่งผลถึงพันธบัตร ค่าเงิน และมูลค่าหุ้น' },
    dxy: { name: 'DXY', symbol: 'U.S. Dollar Index', what: 'ค่าเงินดอลลาร์เทียบตะกร้า 6 สกุลหลัก น้ำหนักมากสุดคือยูโร', how: 'ดูการเปลี่ยนแปลงหนึ่งเดือน ดอลลาร์แข็งเร็วมักทำให้เงินไหลออกจากตลาดเกิดใหม่', impact: 'ดอลลาร์แข็งกดกำไรต่างประเทศของบริษัทสหรัฐ และมักกดดันทองคำกับตลาดเกิดใหม่' },
    gold: { name: 'Gold', symbol: 'XAUUSD', what: 'ราคาทองคำตลาดโลกต่อออนซ์ เป็นสินทรัพย์ปลอดภัยที่ไม่มีดอกเบี้ย', how: 'ดูแนวโน้มเทียบ MA200 และอ่านร่วมกับดอกเบี้ยจริงและดอลลาร์ ทองขึ้นไม่ได้แปลว่าดีหรือแย่ต่อหุ้นเสมอไป', impact: 'ขึ้นแรงมักสะท้อนความกังวลเงินเฟ้อหรือความเสี่ยงการเงินโลก จึงไม่นับรวมในคะแนนภาพรวม' },
    wti: { name: 'WTI Crude Oil', symbol: 'WTI', what: 'ราคาน้ำมันดิบอ้างอิงสหรัฐต่อบาร์เรล จากสัญญาซื้อขายล่วงหน้าเดือนใกล้สุด', how: 'สูงเกินไปเร่งเงินเฟ้อ ต่ำเกินไปอาจสะท้อนความต้องการที่อ่อนแรง', impact: 'กระทบเงินเฟ้อ หุ้นพลังงาน สายการบิน และประเทศนำเข้าน้ำมันอย่างไทย' },
    usdthb: { name: 'USD/THB', symbol: 'ดอลลาร์/บาท', added: true, what: 'จำนวนบาทต่อหนึ่งดอลลาร์สหรัฐ', how: 'ตัวเลขขึ้นแปลว่าบาทอ่อน ดูการเปลี่ยนแปลงหนึ่งเดือนเพื่อดูแรงกดดัน', impact: 'เปลี่ยนผลตอบแทนหุ้นสหรัฐเมื่อคิดเป็นเงินบาท บาทอ่อนเพิ่มผลตอบแทน และบาทแข็งลดผลตอบแทน' },
    pce: { name: 'Core PCE', symbol: 'เทียบปีก่อน', what: 'ดัชนีราคาการบริโภคส่วนบุคคลหักอาหารและพลังงาน เป็นมาตรวัดเงินเฟ้อที่เฟดใช้เป็นหลัก', how: 'เทียบกับเป้า 2% ของเฟด และดูอัตราเดือนต่อเดือนว่าเร่งหรือชะลอ', impact: 'ยิ่งใกล้ 2% เฟดยิ่งมีช่องลดดอกเบี้ย ถ้าเร่งขึ้น ดอกเบี้ยมีแนวโน้มอยู่สูงนาน' },
    cpi: { name: 'CPI', symbol: 'เทียบปีก่อน', what: 'ดัชนีราคาผู้บริโภคสหรัฐจากกระทรวงแรงงาน ออกก่อน Core PCE จึงมักทำให้ตลาดขยับแรงกว่า', how: 'ดูทั้งตัวเลขรวมและ Core CPI (หักอาหารและพลังงาน) รวมถึงอัตราเดือนต่อเดือน', impact: 'ตัวเลขสูงเกินคาดมักดันดอกเบี้ยพันธบัตรขึ้นและกดหุ้นเติบโต' },
    nfp: { name: 'NFP (Nonfarm Payrolls)', symbol: 'การจ้างงานนอกภาคเกษตร', what: 'จำนวนงานที่เพิ่มหรือลดในเดือนนั้นนอกภาคเกษตร ประกาศพร้อมอัตราการว่างงาน', how: 'ดูค่าเฉลี่ย 3 เดือนและอัตราว่างงาน ตัวเลขมักถูกปรับแก้ภายหลัง อย่าดูแค่เดือนเดียว', impact: 'ต่ำเกินเสี่ยงเศรษฐกิจชะลอ สูงเกินอาจทำให้เฟดไม่รีบลดดอกเบี้ย ค่าที่ดีต่อหุ้นจึงอยู่ตรงกลาง' },
    claims: { name: 'Initial Jobless Claims', symbol: 'ผู้ขอสวัสดิการว่างงานครั้งแรก', what: 'จำนวนคนยื่นขอสวัสดิการว่างงานครั้งแรกรายสัปดาห์ เป็นข้อมูลแรงงานที่เร็วที่สุด', how: 'ดูค่าเฉลี่ย 4 สัปดาห์เพื่อตัดความผันผวน การขึ้นต่อเนื่องสำคัญกว่าสัปดาห์เดียว', impact: 'ถ้าเพิ่มต่อเนื่อง มักเตือนว่าเศรษฐกิจชะลอ และเพิ่มโอกาสที่เฟดจะลดดอกเบี้ย' },
    ism: { name: 'ISM Manufacturing PMI', symbol: 'ISM PMI', what: 'ผลสำรวจผู้จัดการฝ่ายจัดซื้อภาคการผลิตสหรัฐ จากสถาบัน ISM', how: 'เส้นแบ่งคือ 50 เหนือ 50 คือขยายตัว ต่ำกว่า 50 คือหดตัว ดูทิศทางหลายเดือนร่วมด้วย', impact: 'เป็นสัญญาณเศรษฐกิจล่วงหน้า กระทบหุ้นวัฏจักร อุตสาหกรรม และวัตถุดิบ' }
};
const SOURCES = {
    cnbc: { source: 'CNBC', url: 'https://www.cnbc.com/markets/' },
    fred: (series) => ({ source: 'FRED', url: `https://fred.stlouisfed.org/series/${series}` }),
    ism: { source: 'ISM ผ่าน PR Newswire', url: ISM_URL },
    fng: { source: 'CNN Business', url: 'https://edition.cnn.com/markets/fear-and-greed' }
};

const GROUPS = [
    { id: 'equity', title: 'ตลาดหุ้น', note: 'แนวโน้มของเงินในตลาด', items: ['spx', 'ndx', 'sox', 'set'] },
    { id: 'risk', title: 'ความเสี่ยงและอารมณ์ตลาด', note: 'นักลงทุนกลัวหรือโลภแค่ไหน', items: ['vix', 'fng', 'hy'] },
    { id: 'rates', title: 'ดอกเบี้ยและพันธบัตร', note: 'ต้นทุนเงินและคาดการณ์นโยบายเฟด', items: ['us10y', 'us2y', 'curve', 'fed'] },
    { id: 'cross', title: 'ดอลลาร์และสินค้าโภคภัณฑ์', note: 'ค่าเงินและวัตถุดิบหลัก', items: ['dxy', 'gold', 'wti', 'usdthb'] },
    { id: 'inflation', title: 'เงินเฟ้อ', note: 'เงื่อนไขหลักในการตัดสินใจของเฟด', items: ['pce', 'cpi'] },
    { id: 'growth', title: 'เศรษฐกิจและแรงงาน', note: 'ความแข็งแรงของเศรษฐกิจจริง', items: ['nfp', 'claims', 'ism'] }
];
const PILLARS = [
    { id: 'market', title: 'ตลาดและความเสี่ยง', items: ['spx', 'ndx', 'sox', 'vix', 'fng', 'hy'] },
    { id: 'rates', title: 'ดอกเบี้ยและดอลลาร์', items: ['us10y', 'us2y', 'curve', 'fed', 'dxy'] },
    { id: 'inflation', title: 'เงินเฟ้อ', items: ['pce', 'cpi', 'wti'] },
    { id: 'growth', title: 'เศรษฐกิจจริง', items: ['nfp', 'claims', 'ism'] }
];
const TONE_SCORE = { good: 1, neutral: 0, caution: -0.5, bad: -1 };
function buildPillars(byId) {
    return PILLARS.map((p) => {
        const items = p.items.map((id) => byId[id]).filter((x) => x && x.value != null && x.reading);
        const score = items.length ? mean(items.map((x) => TONE_SCORE[x.reading.tone])) : null;
        // A verdict needs at least half of the pillar's indicators; one surviving value is not a summary.
        const state = score == null ? { label: 'ไม่มีข้อมูล', tone: 'neutral' } : items.length * 2 < p.items.length ? { label: 'ข้อมูลไม่พอสรุป', tone: 'neutral' } : score >= 0.34 ? { label: 'หนุนตลาด', tone: 'good' } : score <= -0.34 ? { label: 'กดดันตลาด', tone: 'bad' } : { label: 'สัญญาณปะปน', tone: 'caution' };
        return {
            id: p.id, title: p.title, ...state, missing: p.items.length - items.length,
            items: items.map((x) => ({ id: x.id, name: x.name, tone: x.reading.tone, label: x.reading.label }))
        };
    });
}

// ---------- calendar ----------
function pickNext(days, time, now) {
    const today = etDay(now);
    for (const day of days) {
        if (day < today) continue;
        const at = etToIso(day, time);
        if (Date.parse(at) > now) return { day, at };
    }
    return null;
}
function lastBefore(days, now) {
    const today = etDay(now);
    const past = days.filter((d) => d <= today);
    return past.length ? past[past.length - 1] : null;
}
const nextMonth = (day) => { let [y, m] = day.split('-').map(Number); m = m === 12 ? 1 : m + 1; if (m === 1) y++; return `${y}-${String(m).padStart(2, '0')}`; };

// ---------- assembling one indicator ----------
function makeItem(id, base) {
    const copy = COPY[id];
    return { id, name: copy.name, symbol: copy.symbol, added: !!copy.added, what: copy.what, how: copy.how, impact: copy.impact, value: null, ...base };
}
const thin = (rows, d = 3) => rows.map(([day, v]) => [day, round(v, d)]);
const bandReading = (bands, value, note) => {
    const b = pickBand(bands, value);
    return { reading: { tone: b.tone, label: b.label, note }, bands: withActive(bands, b) };
};

function marketItem(id, quote, barsResult, opts) {
    const bars = barsResult ? barsResult.bars : [];
    const pt = marketPoint(quote, bars);
    if (!pt || !pt.series.length) return makeItem(id, { error: true, sourceInfo: SOURCES.cnbc });
    const t = trendStats(pt.series, pt.value);
    const d = opts.decimals;
    const item = makeItem(id, {
        value: round(pt.value, 4), asOf: pt.day, asOfKind: 'close',
        valueText: `${opts.prefix || ''}${fix(pt.value, d)}${opts.suffix || ''}`,
        history: thin(t.year, opts.decimals + 1), kind: 'line', hasChange: pt.change != null,
        direction: pt.change > 0 ? 'up' : pt.change < 0 ? 'down' : 'flat', colorChange: !!opts.colorChange,
        sourceInfo: { ...SOURCES.cnbc, source: barsResult && barsResult.source !== 'CNBC' ? barsResult.source : 'CNBC' }
    });
    if (pt.change != null) {
        item.changeText = opts.yield
            ? `${signed(pt.change * 100, 1)} bp`
            : `${signed(pt.change, d)} (${signed(pt.changePct, 2)}%)`;
    }
    const monthChange = t.monthAgo ? (opts.yield ? (pt.value - t.monthAgo) * 100 : (pt.value / t.monthAgo - 1) * 100) : null;
    item.monthChange = monthChange;
    item.stats = [
        { label: 'ปิดสูงสุด 1 ปี', value: `${opts.prefix || ''}${fix(t.hi, d)}${opts.suffix || ''}` },
        { label: 'ปิดต่ำสุด 1 ปี', value: `${opts.prefix || ''}${fix(t.lo, d)}${opts.suffix || ''}` },
        { label: 'เปลี่ยนแปลง 1 เดือน', value: monthChange == null ? '–' : opts.yield ? `${signed(monthChange, 0)} bp` : `${signed(monthChange, 2)}%` }
    ];
    if (t.ma200 != null && opts.trend) item.stats.push({ label: 'MA200', value: `${opts.prefix || ''}${fix(t.ma200, d)}${opts.suffix || ''}` }, { label: 'จากจุดสูงสุด 1 ปี', value: `${signed(t.fromHigh, 1)}%` });
    if (opts.trend === 'equity') {
        const b = equityBand(t, pt.value);
        item.reading = { tone: b.tone, label: b.label, note: `ห่างจุดสูงสุดในรอบปี ${signed(t.fromHigh, 1)}%` };
        item.bands = withActive(EQUITY_BANDS, b);
    } else if (opts.trend === 'gold' && t.ma200 != null) {
        const b = pt.value >= t.ma200 ? GOLD_BANDS[0] : GOLD_BANDS[1];
        item.reading = { tone: b.tone, label: b.label, note: `ห่างจุดสูงสุดในรอบปี ${signed(t.fromHigh, 1)}%` };
        item.bands = withActive(GOLD_BANDS, b);
    } else if (opts.bands && (opts.byMonth ? monthChange != null : true)) {
        Object.assign(item, bandReading(opts.bands, opts.byMonth ? monthChange : pt.value, monthChange == null ? undefined : opts.yield ? `1 เดือน ${signed(monthChange, 0)} bp` : `1 เดือน ${signed(monthChange, 2)}%`));
    }
    return item;
}

function macroItem(id, rows, opts) {
    if (!rows || !rows.length) return makeItem(id, { error: true, sourceInfo: opts.sourceInfo });
    const last = rows[rows.length - 1], prev = rows.length > 1 ? rows[rows.length - 2] : null;
    const change = prev ? last[1] - prev[1] : null;
    const item = makeItem(id, {
        value: round(last[1], 3), asOf: last[0], asOfKind: opts.asOfKind || 'month', kind: opts.kind || 'line',
        valueText: opts.format(last[1]), history: thin(rows.slice(-(opts.points || 36))), refLine: opts.refLine,
        hasChange: change != null, direction: change > 0 ? 'up' : change < 0 ? 'down' : 'flat', colorChange: false,
        changeText: change != null ? opts.changeFormat(change, prev) : undefined, sourceInfo: opts.sourceInfo, stats: opts.stats || []
    });
    if (opts.bands) Object.assign(item, bandReading(opts.bands, last[1], opts.note));
    return item;
}

// ---------- the whole page ----------
async function buildIndicators(now = Date.now()) {
    const today = etDay(now);
    const barIds = Object.keys(QUOTE_DEFS);
    const [quotes, barsList, fng, ism, fomc] = await Promise.all([
        settle(getQuotes(), 'quotes'),
        Promise.all(barIds.map((id) => settle(getBars(id), `bars ${id}`))),
        settle(getFearGreed(), 'fear & greed'),
        settle(getIsm(), 'ISM'),
        settle(getFomc(), 'FOMC')
    ]);
    const bars = Object.fromEntries(barIds.map((id, i) => [id, barsList[i]]));
    const fredNames = {
        corePce: ['PCEPILFE', 44], cpiNsa: ['CPIAUCNS', 44], cpiSa: ['CPIAUCSL', 3], coreCpiNsa: ['CPILFENS', 14], payems: ['PAYEMS', 40], unrate: ['UNRATE', 3],
        claims: ['ICSA', 60], upper: ['DFEDTARU', 800], lower: ['DFEDTARL', 3], effr: ['EFFR', 5], hy: ['BAMLH0A0HYM2', 270]
    };
    const fredKeys = Object.keys(fredNames);
    const fredRows = await Promise.all(fredKeys.map((k) => settle(fredSeries(...fredNames[k]), `FRED ${fredNames[k][0]}`)));
    const fred = Object.fromEntries(fredKeys.map((k, i) => [k, fredRows[i]]));
    const [cpiDays, nfpDays, pceDays, claimDays] = await Promise.all([10, 50, 54, 180].map((rid) => settle(fredReleaseDates(rid), `release ${rid}`)));

    const q = (id) => (quotes ? quotes[QUOTE_DEFS[id].cnbc] : null);
    const byId = {};
    const EQUITY = { decimals: 2, colorChange: true, trend: 'equity' };
    for (const id of ['spx', 'ndx', 'sox', 'set']) byId[id] = marketItem(id, q(id), bars[id], EQUITY);
    byId.vix = marketItem('vix', q('vix'), bars.vix, { decimals: 2, bands: VIX_BANDS });
    byId.us10y = marketItem('us10y', q('us10y'), bars.us10y, { decimals: 2, suffix: '%', yield: true, bands: Y10_BANDS });

    // Fed target range and the real rate, which the 2Y reading and the Fed reading both use.
    const corePceYoy = fred.corePce ? yoySeries(fred.corePce) : null;
    const lower = fred.lower ? fred.lower[fred.lower.length - 1][1] : null;
    const upperRows = fred.upper;
    const upper = upperRows ? upperRows[upperRows.length - 1][1] : null;
    const fedMid = lower != null && upper != null ? (lower + upper) / 2 : null;
    const effr = fred.effr ? fred.effr[fred.effr.length - 1][1] : null;
    const realRate = effr != null && corePceYoy ? effr - corePceYoy[corePceYoy.length - 1][1] : null;

    byId.us2y = marketItem('us2y', q('us2y'), bars.us2y, { decimals: 2, suffix: '%', yield: true });
    if (byId.us2y.value != null && fedMid != null) {
        const gap = byId.us2y.value - fedMid;
        Object.assign(byId.us2y, bandReading(Y2_BANDS, gap, `เทียบกลางช่วงดอกเบี้ยเฟด ${signed(gap, 2)}%`));
        byId.us2y.stats.push({ label: 'ส่วนต่างจากดอกเบี้ยเฟด', value: `${signed(gap, 2)}%` });
    }

    // Yield curve from the same quote source as both legs.
    const y10 = bars.us10y ? bars.us10y.bars : null, y2 = bars.us2y ? new Map(bars.us2y.bars) : null;
    if (byId.us10y.value != null && byId.us2y.value != null && y10 && y2) {
        const series = y10.filter(([d]) => y2.has(d)).map(([d, v]) => [d, v - y2.get(d)]);
        const value = byId.us10y.value - byId.us2y.value;
        const prev = series.length >= 2 && series[series.length - 1][0] >= byId.us10y.asOf ? series[series.length - 2][1] : series.length ? series[series.length - 1][1] : null;
        byId.curve = macroItem('curve', [...series.filter(([d]) => d < byId.us10y.asOf), [byId.us10y.asOf, value]], {
            asOfKind: 'close', points: 252, format: (v) => `${sign(v)}${fix(v, 2)}%`, changeFormat: () => (prev == null ? '' : `${signed((value - prev) * 100, 1)} bp`),
            refLine: { value: 0, label: 'เส้นกราฟกลับหัว' }, bands: CURVE_BANDS, sourceInfo: SOURCES.cnbc,
            stats: [{ label: 'พันธบัตร 10 ปี', value: byId.us10y.valueText }, { label: 'พันธบัตร 2 ปี', value: byId.us2y.valueText }]
        });
    } else {
        byId.curve = makeItem('curve', { error: true, sourceInfo: SOURCES.cnbc });
    }

    if (upperRows && lower != null) {
        const changeRow = upperRows.slice().reverse().find((row, i, list) => i + 1 < list.length && list[i + 1][1] !== row[1]);
        const stats = [];
        if (effr != null) stats.push({ label: 'อัตราจริงในตลาด (EFFR)', value: `${fix(effr, 2)}%` });
        if (realRate != null) stats.push({ label: 'ดอกเบี้ยจริง (หัก Core PCE)', value: `${signed(realRate, 2)}%` });
        if (changeRow) stats.push({ label: 'เปลี่ยนล่าสุด', date: changeRow[0] });
        const item = macroItem('fed', upperRows, {
            asOfKind: 'day', kind: 'step', points: 800, format: () => `${fix(lower, 2)}–${fix(upper, 2)}%`, changeFormat: () => '', sourceInfo: SOURCES.fred('DFEDTARU'), stats
        });
        item.hasChange = false; item.changeText = undefined;
        // The target only moves at FOMC decisions: keep the steps and the two ends, not 800 identical days.
        item.history = item.history.filter((row, i, list) => i === 0 || i === list.length - 1 || row[1] !== list[i - 1][1]);
        if (realRate != null) Object.assign(item, bandReading(FED_BANDS, realRate, `ดอกเบี้ยจริง ${signed(realRate, 2)}%`));
        byId.fed = item;
    } else byId.fed = makeItem('fed', { error: true, sourceInfo: SOURCES.fred('DFEDTARU') });

    byId.dxy = marketItem('dxy', q('dxy'), bars.dxy, { decimals: 2, byMonth: true, bands: DXY_BANDS });
    byId.gold = marketItem('gold', q('gold'), bars.gold, { decimals: 2, prefix: '$', trend: 'gold' });
    byId.wti = marketItem('wti', q('wti'), bars.wti, { decimals: 2, prefix: '$', bands: WTI_BANDS });
    byId.usdthb = marketItem('usdthb', q('usdthb'), bars.usdthb, { decimals: 2, byMonth: true, bands: THB_BANDS });

    if (fng) {
        const f = fng.fear_and_greed;
        const history = (fng.fear_and_greed_historical && fng.fear_and_greed_historical.data || []).map((p) => [isoDay(p.x), p.y]);
        const rows = history.length ? history : [[isoDay(Date.parse(f.timestamp)), f.score]];
        if (rows[rows.length - 1][1] !== f.score) rows.push([isoDay(Date.parse(f.timestamp)), f.score]);
        const COMPONENTS = [['market_momentum_sp500', 'โมเมนตัมตลาด'], ['stock_price_strength', 'ความแข็งแกร่งของราคาหุ้น'], ['stock_price_breadth', 'ความกว้างของตลาด'], ['put_call_options', 'สัดส่วน Put/Call'], ['market_volatility_vix', 'ความผันผวน (VIX)'], ['junk_bond_demand', 'ความต้องการหุ้นกู้เสี่ยง'], ['safe_haven_demand', 'ความต้องการสินทรัพย์ปลอดภัย']];
        const item = macroItem('fng', rows, {
            asOfKind: 'day', points: 252, format: (v) => `${Math.round(v)}`, changeFormat: () => (f.previous_close == null ? '' : `${signed(f.score - f.previous_close, 1)} จากวันก่อน`),
            bands: FNG_BANDS, sourceInfo: SOURCES.fng,
            stats: [{ label: 'วันก่อน', value: `${Math.round(f.previous_close)}` }, { label: '1 สัปดาห์ก่อน', value: `${Math.round(f.previous_1_week)}` }, { label: '1 เดือนก่อน', value: `${Math.round(f.previous_1_month)}` }, { label: '1 ปีก่อน', value: `${Math.round(f.previous_1_year)}` }]
        });
        item.components = COMPONENTS.filter(([k]) => fng[k] && Number.isFinite(fng[k].score)).map(([k, label]) => ({ label, score: Math.round(fng[k].score), band: pickBand(FNG_BANDS, fng[k].score).label, tone: pickBand(FNG_BANDS, fng[k].score).tone }));
        item.scale = { min: 0, max: 100 };
        byId.fng = item;
    } else byId.fng = makeItem('fng', { error: true, sourceInfo: SOURCES.fng });

    byId.hy = macroItem('hy', fred.hy, {
        asOfKind: 'day', points: 252, format: (v) => `${fix(v, 2)}%`, changeFormat: (c) => `${signed(c * 100, 0)} bp`, bands: HY_BANDS, sourceInfo: SOURCES.fred('BAMLH0A0HYM2')
    });

    const ppMonth = (rows) => (rows && rows.length >= 2 ? (rows[rows.length - 1][1] / rows[rows.length - 2][1] - 1) * 100 : null);
    const pct = (v) => (v == null ? '–' : `${signed(v, 2)}%`);
    const pceMom = ppMonth(fred.corePce);
    byId.pce = macroItem('pce', corePceYoy, {
        format: (v) => `${fix(v, 2)}%`, changeFormat: (c) => `${signed(c * 100, 0)} bp จากเดือนก่อน`, bands: INFLATION_BANDS, refLine: { value: 2, label: 'เป้าเฟด 2%' }, sourceInfo: SOURCES.fred('PCEPILFE'),
        stats: [{ label: 'เดือนต่อเดือน', value: pct(pceMom) }, { label: 'เป้าหมายเฟด', value: '2.00%' }]
    });
    const cpiYoy = fred.cpiNsa ? yoySeries(fred.cpiNsa) : null;
    const coreCpiYoy = fred.coreCpiNsa ? yoySeries(fred.coreCpiNsa) : null;
    byId.cpi = macroItem('cpi', cpiYoy, {
        format: (v) => `${fix(v, 2)}%`, changeFormat: (c) => `${signed(c * 100, 0)} bp จากเดือนก่อน`, bands: INFLATION_BANDS, refLine: { value: 2, label: '2%' }, sourceInfo: SOURCES.fred('CPIAUCNS'),
        stats: [{ label: 'เดือนต่อเดือน', value: pct(ppMonth(fred.cpiSa)) }, { label: 'Core CPI เทียบปีก่อน', value: coreCpiYoy && coreCpiYoy.length ? `${fix(coreCpiYoy[coreCpiYoy.length - 1][1], 2)}%` : '–' }]
    });

    const payDiff = fred.payems ? diffSeries(fred.payems) : null;
    const k = (v) => `${sign(v)}${fix(v, 0)}K`;
    const unrate = fred.unrate ? fred.unrate[fred.unrate.length - 1][1] : null;
    const avg3 = payDiff && payDiff.length >= 3 ? mean(payDiff.slice(-3).map((r) => r[1])) : null;
    byId.nfp = macroItem('nfp', payDiff, {
        kind: 'bar', format: k, changeFormat: (c, prev) => `เดือนก่อน ${k(prev[1])}`, bands: NFP_BANDS, refLine: { value: 0 }, sourceInfo: SOURCES.fred('PAYEMS'),
        stats: [{ label: 'ค่าเฉลี่ย 3 เดือน', value: avg3 == null ? '–' : k(avg3) }, { label: 'อัตราว่างงาน', value: unrate == null ? '–' : `${fix(unrate, 1)}%` }]
    });

    const avg4 = fred.claims && fred.claims.length >= 4 ? mean(fred.claims.slice(-4).map((r) => r[1])) : null;
    byId.claims = macroItem('claims', fred.claims, {
        asOfKind: 'week', points: 52, format: (v) => fix(v, 0), changeFormat: (c) => `${signed(c, 0)} จากสัปดาห์ก่อน`, bands: CLAIMS_BANDS, sourceInfo: SOURCES.fred('ICSA'),
        stats: [{ label: 'ค่าเฉลี่ย 4 สัปดาห์', value: avg4 == null ? '–' : fix(avg4, 0) }]
    });

    const mfg = ism ? ism.Manufacturing : null, svc = ism ? ism.Services : null;
    const svcLast = svc && svc.length ? svc[svc.length - 1] : null;
    byId.ism = macroItem('ism', mfg ? mfg.map((r) => [r.period, r.value]) : null, {
        format: (v) => fix(v, 1), changeFormat: (c) => `${signed(c, 1)} จากเดือนก่อน`, bands: ISM_BANDS, refLine: { value: 50, label: 'เส้นแบ่ง 50' }, sourceInfo: SOURCES.ism,
        stats: svcLast ? [{ label: 'ISM ภาคบริการ', value: fix(svcLast.value, 1) }] : []
    });

    // Release calendar. FRED and the Fed publish real schedules; ISM dates follow ISM's published business-day rule.
    const dated = (id, title, ids, days, time, period, extra) => {
        if (!days) return null;
        const hit = pickNext(days, time, now);
        const lastDay = lastBefore(days, now);
        for (const x of ids) { if (byId[x]) byId[x].lastRelease = lastDay; }
        if (!hit) return null;
        return { id, title, ids, day: hit.day, at: hit.at, period, ...extra };
    };
    const latest = (rows) => (rows && rows.length ? rows[rows.length - 1][0] : null);
    const claimsWeek = (day) => (day ? addDays(day, -5) : null);
    const events = [];
    const add = (e) => { if (e) events.push(e); };
    add(dated('cpi', 'ประกาศเงินเฟ้อ CPI', ['cpi'], cpiDays, '08:30', latest(cpiYoy) && nextMonth(latest(cpiYoy))));
    add(dated('nfp', 'ประกาศการจ้างงาน NFP', ['nfp'], nfpDays, '08:30', latest(payDiff) && nextMonth(latest(payDiff))));
    add(dated('pce', 'ประกาศเงินเฟ้อ Core PCE', ['pce'], pceDays, '08:30', latest(corePceYoy) && nextMonth(latest(corePceYoy))));
    const claimsEvent = dated('claims', 'ผู้ขอสวัสดิการว่างงานครั้งแรก', ['claims'], claimDays, '08:30');
    if (claimsEvent) claimsEvent.weekEnding = claimsWeek(claimsEvent.day);
    add(claimsEvent);
    if (mfg && mfg.length) {
        const day = nextIsmDay(today, 1);
        const safeDay = day && Date.parse(etToIso(day, '10:00')) > now ? day : nextIsmDay(addDays(today, 1), 1);
        add({ id: 'ism', title: 'ประกาศ ISM ภาคการผลิต', ids: ['ism'], day: safeDay, at: etToIso(safeDay, '10:00'), period: nextMonth(mfg[mfg.length - 1].period), estimated: true });
        byId.ism.lastRelease = mfg[mfg.length - 1].released;
    }
    if (svcLast) {
        const day = nextIsmDay(today, 3);
        const safeDay = day && Date.parse(etToIso(day, '10:00')) > now ? day : nextIsmDay(addDays(today, 1), 3);
        add({ id: 'ism-services', title: 'ประกาศ ISM ภาคบริการ', ids: [], day: safeDay, at: etToIso(safeDay, '10:00'), period: nextMonth(svcLast.period), estimated: true });
    }
    if (fomc) {
        const next = fomc.find((m) => Date.parse(etToIso(m.day, '14:00')) > now);
        const past = fomc.filter((m) => m.day <= today);
        if (past.length && byId.fed) byId.fed.lastRelease = past[past.length - 1].day;
        if (next) add({ id: 'fomc', title: 'เฟดประกาศดอกเบี้ย (FOMC)', ids: ['fed'], day: next.day, at: etToIso(next.day, '14:00'), meetingStart: next.startDay, sep: next.sep });
    }
    events.sort((a, b) => (a.at < b.at ? -1 : 1));
    for (const e of events) for (const id of e.ids) if (byId[id]) byId[id].next = { day: e.day, at: e.at, period: e.period, weekEnding: e.weekEnding, estimated: !!e.estimated };

    const total = Object.keys(byId).length;
    const missing = Object.values(byId).filter((x) => x.value == null).map((x) => x.id);
    return {
        generatedAt: new Date(now).toISOString(), total, missing, partial: missing.length > 0,
        groups: GROUPS.map((g) => ({ ...g, items: g.items.map((id) => byId[id]) })),
        pillars: buildPillars(byId), events
    };
}

const getIndicators = () => cached('page', 30e3, buildIndicators);

module.exports = {
    configure, getIndicators, buildIndicators,
    parseCnbcQuotes, parseIsmReleases, parseFomcCalendar, ismReleaseDay, nextIsmDay, etToIso, yoySeries, diffSeries, marketPoint, trendStats, equityBand, pickBand, pickNext, buildPillars,
    VIX_BANDS, FNG_BANDS, ISM_BANDS, NFP_BANDS, CURVE_BANDS, WTI_BANDS
};
