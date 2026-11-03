// Messenger notifications: per-user settings, server copy of the watchlist, price rules, and a job
// that turns real news/price data into outbox rows and delivers them within Meta's rules.
// Tables: supabase/notifications.sql. Everything here runs with the service role, so every query
// is filtered by the user id taken from the verified session, never from the request body.
const crypto = require('crypto');
const { SYMBOL_RE } = require('../middleware/validate');
const { assessStockNews, compareStockNews, selectStoriesForDetail } = require('./newsPriority');

const CATEGORY_MODES = ['off', 'instant', 'digest'];
const TIMEZONES = ['Asia/Bangkok', 'Asia/Singapore', 'Asia/Tokyo', 'Asia/Hong_Kong', 'Europe/London', 'America/New_York', 'UTC'];
const DEFAULTS = Object.freeze({
    enabled: false, timezone: 'Asia/Bangkok', daily_max: 10,
    quiet_enabled: true, quiet_start: 22 * 60, quiet_end: 7 * 60, digest_hour: 8,
    watch_news: 'instant', holding_news: 'instant', econ_news: 'digest', econ_calendar: 'digest',
    price_alerts: 'instant', news_cooldown_min: 60, window_reminder: true
});
const MAX_WATCHLIST = 100;
const MAX_RULES = 50;
const NEWS_LOOKBACK_MS = 12 * 3600e3;
const STOCK_NEWS_LOOKBACK_MS = 30 * 3600e3; // the daily cron must cover the prior day if the frequent scheduler is unavailable
const MAX_SENDS_PER_USER_RUN = 10;
const MAX_ATTEMPTS = 4;
const DIGEST_ITEMS = 10;
const CATEGORY_ORDER = { digest: 0, price: 1, holding_news: 2, watch_news: 3, econ_calendar: 4, econ_news: 5, system: 6 };
const CATEGORY_LABEL = {
    watch_news: 'ข่าวหุ้นใน Watchlist', holding_news: 'ข่าวหุ้นในพอร์ต', econ_news: 'ข่าวเศรษฐกิจ',
    econ_calendar: 'ปฏิทินเศรษฐกิจ', price: 'แจ้งเตือนราคา', digest: 'สรุปรวม', system: 'ระบบ'
};
const isStockNews = (row) => row.category === 'watch_news' || row.category === 'holding_news';
function rankAlertRows(rows) {
    const priority = (row) => row.dedupe_key?.startsWith('event:') || isStockNews(row)
        ? 2 : (CATEGORY_ORDER[row.category] ?? 9);
    return [...rows].sort((a, b) => {
        const categoryDifference = priority(a) - priority(b);
        if (categoryDifference) return categoryDifference;
        if (isStockNews(a) && isStockNews(b)) return compareStockNews(a, b);
        return Date.parse(a.created_at || 0) - Date.parse(b.created_at || 0);
    });
}
function sameStockEvent(a, b) {
    const first = assessStockNews({ title: a.title, summary: a.body });
    const second = assessStockNews({ title: b.title, summary: b.body });
    if (!first.kind || first.kind !== second.kind || first.direction !== second.direction) return false;
    const aTitle = normTitle(a.title), bTitle = normTitle(b.title);
    if (aTitle === bTitle) return true;
    const numbers = (title) => (String(title || '').match(/\b\d+(?:\.\d+)?\b/g) || []).join(',');
    const aNumbers = numbers(a.title), bNumbers = numbers(b.title);
    if (aNumbers && bNumbers && aNumbers !== bNumbers) return false;
    if (['guidance', 'earnings'].includes(first.kind)) {
        const metric = (title) => {
            const found = new Set();
            if (/\b(?:revenue|sales|turnover)\b|รายได้|ยอดขาย/i.test(title)) found.add('revenue');
            if (/\b(?:EPS|earnings per share|per.share|profit|net income)\b|กำไร/i.test(title)) found.add('profit');
            if (/\b(?:margin|gross margin)\b|อัตรากำไร/i.test(title)) found.add('margin');
            if (/\b(?:cash flow|free cash flow)\b|กระแสเงินสด/i.test(title)) found.add('cashflow');
            return found;
        };
        const aMetrics = metric(a.title), bMetrics = metric(b.title);
        if (aMetrics.size && bMetrics.size && ![...aMetrics].some((item) => bMetrics.has(item))) return false;
        return true;
    }
    if (first.kind === 'distress') {
        const subtype = (title) => {
            if (/\b(?:bankrupt|insolven|going concern)\b|ล้มละลาย/i.test(title)) return 'solvency';
            if (/\bdefault\b|ผิดนัดชำระหนี้/i.test(title)) return 'default';
            if (/\bdelist\b|เพิกถอนจากตลาด/i.test(title)) return 'delisting';
            return null;
        };
        return subtype(a.title) !== null && subtype(a.title) === subtype(b.title);
    }
    if (aNumbers !== bNumbers) return false;
    if (first.kind === 'deal') {
        const target = (title) => /\b(?:merger with|acquir(?:e|es|ed|ing)|takeover of)\s+([a-z0-9]+)/i.exec(title)?.[1]?.toLowerCase();
        const aTarget = target(a.title), bTarget = target(b.title);
        if (aTarget && bTarget && aTarget !== bTarget) return false;
    }
    const aWords = new Set(aTitle.split(' ').filter(Boolean));
    const bWords = new Set(bTitle.split(' ').filter(Boolean));
    const shared = [...aWords].filter((word) => bWords.has(word)).length;
    return shared / new Set([...aWords, ...bWords]).size >= 0.85;
}
function dedupeStockAlertRows(rows, sentRows = []) {
    const kept = [], duplicates = [], previous = new Map();
    const remember = (row) => (row.symbols || []).forEach((symbol) => {
        if (!previous.has(symbol)) previous.set(symbol, []);
        previous.get(symbol).push(row);
    });
    sentRows.forEach(remember);
    for (const row of rows) {
        if (!isStockNews(row) || !row.symbols?.length) { kept.push(row); continue; }
        if (row.symbols.every((symbol) => (previous.get(symbol) || []).some((prior) => sameStockEvent(row, prior)))) duplicates.push(row);
        else { kept.push(row); remember(row); }
    }
    return { kept, duplicates };
}
// Major US releases on FRED's release calendar (ids verified against /fred/releases).
const FRED_RELEASES = {
    10: 'ดัชนีราคาผู้บริโภค (CPI)', 50: 'รายงานการจ้างงาน (Employment Situation)', 53: 'GDP สหรัฐ',
    54: 'รายได้และการใช้จ่ายส่วนบุคคล (PCE)', 46: 'ดัชนีราคาผู้ผลิต (PPI)', 9: 'ยอดค้าปลีก (Retail Sales)'
};

let deps = null;
function configure(d) { deps = d; }
const db = () => deps.database();

// ---------- small helpers ----------
const sha1 = (s) => crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, 24);
const normTitle = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9ก-๙ ]/g, '').replace(/\s+/g, ' ').trim();
const clampInt = (v, lo, hi, fallback) => { const n = Number(v); return Number.isInteger(n) && n >= lo && n <= hi ? n : fallback; };
const validationError = (message) => Object.assign(new Error(message), { status: 400 });

function normSymbol(v) {
    const s = String(v || '').trim().toUpperCase();
    return SYMBOL_RE.test(s) ? s : null;
}

function headlineNamesStock(title, symbol, companyName) {
    const text = String(title || '').toLowerCase();
    const ticker = String(symbol || '').split(/[.=-]/)[0].toLowerCase();
    const name = String(companyName || '').trim().split(/[\s,._-]+/)[0].toLowerCase();
    const mentions = (token) => token.length >= 3 && new RegExp(`(^|[^a-z0-9])${token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|[^a-z0-9])`, 'i').test(text);
    return mentions(ticker) || mentions(name);
}

function validTimezone(tz) {
    if (!TIMEZONES.includes(tz)) return false;
    try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch (_) { return false; }
}

function localParts(tz, date = new Date()) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
        timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    }).formatToParts(date).map((x) => [x.type, x.value]));
    return { day: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) };
}

function inQuietHours(s, minutes) {
    if (!s.quiet_enabled || s.quiet_start === s.quiet_end) return false;
    return s.quiet_start < s.quiet_end
        ? minutes >= s.quiet_start && minutes < s.quiet_end
        : minutes >= s.quiet_start || minutes < s.quiet_end;
}

function fmtTime(iso, tz) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return new Intl.DateTimeFormat('th-TH', { timeZone: tz, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
}

async function mapLimit(items, limit, fn) {
    const out = new Array(items.length);
    let next = 0;
    const worker = async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); } };
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
    return out;
}

function log(event, fields) {
    console.log(JSON.stringify({ evt: 'notify_' + event, ...fields }));
}

// ---------- settings ----------
function normalizeSettings(input, previous) {
    if (!input || typeof input !== 'object') throw validationError('Invalid settings');
    const base = { ...DEFAULTS, ...(previous || {}) };
    const out = {};
    out.enabled = typeof input.enabled === 'boolean' ? input.enabled : base.enabled;
    out.timezone = input.timezone === undefined ? base.timezone : String(input.timezone);
    if (!validTimezone(out.timezone)) throw validationError('Unsupported timezone');
    out.daily_max = input.daily_max === undefined ? base.daily_max : clampInt(input.daily_max, 1, 50, null);
    if (out.daily_max === null) throw validationError('Daily maximum must be 1-50');
    out.quiet_enabled = typeof input.quiet_enabled === 'boolean' ? input.quiet_enabled : base.quiet_enabled;
    for (const k of ['quiet_start', 'quiet_end']) {
        out[k] = input[k] === undefined ? base[k] : clampInt(input[k], 0, 1439, null);
        if (out[k] === null) throw validationError('Invalid quiet hours');
    }
    out.digest_hour = input.digest_hour === undefined ? base.digest_hour : clampInt(input.digest_hour, 0, 23, null);
    if (out.digest_hour === null) throw validationError('Invalid digest time');
    for (const k of ['watch_news', 'holding_news', 'econ_news', 'econ_calendar']) {
        out[k] = input[k] === undefined ? base[k] : String(input[k]);
        if (!CATEGORY_MODES.includes(out[k])) throw validationError('Invalid mode for ' + k);
    }
    // each stock story is its own message, so stock news has no digest mode
    for (const k of ['watch_news', 'holding_news']) if (out[k] === 'digest') out[k] = 'instant';
    out.price_alerts = input.price_alerts === undefined ? base.price_alerts : String(input.price_alerts);
    if (!['off', 'instant'].includes(out.price_alerts)) throw validationError('Invalid mode for price_alerts');
    out.news_cooldown_min = input.news_cooldown_min === undefined ? base.news_cooldown_min : clampInt(input.news_cooldown_min, 0, 1440, null);
    if (out.news_cooldown_min === null) throw validationError('Invalid cooldown');
    out.window_reminder = typeof input.window_reminder === 'boolean' ? input.window_reminder : base.window_reminder;
    return out;
}

async function getSettings(userId) {
    const { data, error } = await db().from('notification_settings').select('*').eq('user_id', userId).maybeSingle();
    if (error) throw error;
    const s = { ...DEFAULTS, ...(data || {}) };
    delete s.user_id;
    for (const k of ['watch_news', 'holding_news']) if (s[k] === 'digest') s[k] = 'instant';
    return { settings: s, saved: !!data };
}

async function saveSettings(userId, input) {
    const { settings: prev, saved } = await getSettings(userId);
    const next = normalizeSettings(input, prev);
    const row = { user_id: userId, ...next, updated_at: new Date().toISOString() };
    // Stories older than the moment notifications were switched on are never sent (no backlog flood).
    if (next.enabled && (!saved || !prev.enabled || !prev.activated_at)) row.activated_at = new Date().toISOString();
    const { error } = await db().from('notification_settings').upsert(row, { onConflict: 'user_id' });
    if (error) throw error;
    return getSettings(userId);
}

// ---------- watchlist mirror ----------
async function getWatchlist(userId) {
    const [{ data: items, error: listError }, { data: rules, error: rulesError }] = await Promise.all([
        db().from('notification_watchlist').select('symbol, name, added_at').eq('user_id', userId).order('added_at', { ascending: true }),
        db().from('price_alert_rules').select('symbol').eq('user_id', userId)
    ]);
    if (listError) throw listError;
    if (rulesError) throw rulesError;
    const bySymbol = new Map((items || []).map((item) => [item.symbol, { symbol: item.symbol, name: item.name || '' }]));
    // Include legacy rules created in the old settings modal so no alert becomes invisible.
    for (const rule of rules || []) if (!bySymbol.has(rule.symbol)) bySymbol.set(rule.symbol, { symbol: rule.symbol, name: '' });
    // Keep every existing rule visible even if older data exceeds the new-list cap.
    return [...bySymbol.values()];
}

async function addWatchlistSymbol(userId, input) {
    const symbol = normSymbol(input?.symbol);
    if (!symbol) throw validationError('Invalid symbol');
    const client = db();
    const { data: existing, error: existingError } = await client.from('notification_watchlist')
        .select('symbol, name').eq('user_id', userId).eq('symbol', symbol).maybeSingle();
    if (existingError) throw existingError;
    if (existing) return { symbol, name: existing.name || '' };
    const { count, error: countError } = await client.from('notification_watchlist')
        .select('symbol', { count: 'exact', head: true }).eq('user_id', userId);
    if (countError) throw countError;
    if ((count || 0) >= MAX_WATCHLIST) throw validationError(`ติดตามได้สูงสุด ${MAX_WATCHLIST} หุ้น`);
    const name = String(input?.name || '').slice(0, 120);
    const { error } = await client.from('notification_watchlist').upsert({ user_id: userId, symbol, name }, { onConflict: 'user_id,symbol' });
    if (error) throw error;
    return { symbol, name };
}

async function importWatchlist(userId, items) {
    if (!Array.isArray(items)) throw validationError('Invalid watchlist');
    const map = new Map();
    for (const item of items) {
        const symbol = normSymbol(item?.symbol);
        if (symbol && !map.has(symbol)) map.set(symbol, String(item?.name || '').slice(0, 120));
    }
    const client = db();
    const { data: existing, error: readError } = await client.from('notification_watchlist')
        .select('symbol').eq('user_id', userId);
    if (readError) throw readError;
    const saved = new Set((existing || []).map((row) => row.symbol));
    const additions = [...map].filter(([symbol]) => !saved.has(symbol));
    if (saved.size + additions.length > MAX_WATCHLIST) throw validationError(`ติดตามได้สูงสุด ${MAX_WATCHLIST} หุ้น`);
    if (additions.length) {
        const { error } = await client.from('notification_watchlist').upsert(
            additions.map(([symbol, name]) => ({ user_id: userId, symbol, name })),
            { onConflict: 'user_id,symbol' }
        );
        if (error) throw error;
    }
    return { count: saved.size + additions.length };
}

async function removeWatchlistSymbol(userId, symbolInput) {
    const symbol = normSymbol(symbolInput);
    if (!symbol) throw validationError('Invalid symbol');
    const client = db();
    const { error: ruleError } = await client.from('price_alert_rules').delete().eq('user_id', userId).eq('symbol', symbol);
    if (ruleError) throw ruleError;
    const { error } = await client.from('notification_watchlist').delete().eq('user_id', userId).eq('symbol', symbol);
    if (error) throw error;
}

// ---------- price rules ----------
const RULE_FIELDS = 'id, symbol, direction, target, rearm_pct, active, state, trigger_count, last_price, last_checked_at, last_triggered_at, last_error, created_at';

function normalizeRule(input, partial) {
    if (!input || typeof input !== 'object') throw validationError('Invalid rule');
    const out = {};
    if (!partial || input.symbol !== undefined) {
        out.symbol = normSymbol(input.symbol);
        if (!out.symbol) throw validationError('Invalid symbol');
    }
    if (!partial || input.direction !== undefined) {
        if (!['above', 'below'].includes(input.direction)) throw validationError('Direction must be above or below');
        out.direction = input.direction;
    }
    if (!partial || input.target !== undefined) {
        const t = Number(input.target);
        if (!Number.isFinite(t) || t <= 0 || t > 1e9) throw validationError('Target price must be a positive number');
        out.target = Math.round(t * 1e6) / 1e6;
    }
    if (input.rearm_pct !== undefined) {
        const r = Number(input.rearm_pct);
        if (!Number.isFinite(r) || r < 0 || r > 50) throw validationError('Re-arm distance must be 0-50%');
        out.rearm_pct = Math.round(r * 1000) / 1000;
    }
    if (input.active !== undefined) {
        if (typeof input.active !== 'boolean') throw validationError('Invalid active flag');
        out.active = input.active;
    }
    return out;
}

async function listRules(userId) {
    const { data, error } = await db().from('price_alert_rules').select(RULE_FIELDS).eq('user_id', userId).order('created_at', { ascending: true });
    if (error) throw error;
    return data || [];
}

async function createRule(userId, input) {
    const rule = normalizeRule(input, false);
    const client = db();
    const { count, error: countError } = await client.from('price_alert_rules').select('id', { count: 'exact', head: true }).eq('user_id', userId);
    if (countError) throw countError;
    if ((count || 0) >= MAX_RULES) throw validationError(`ตั้งได้สูงสุด ${MAX_RULES} กฎ`);
    const { data, error } = await client.from('price_alert_rules').insert({ user_id: userId, ...rule }).select(RULE_FIELDS).single();
    if (error) {
        if (error.code === '23505') throw validationError('มีกฎนี้อยู่แล้ว');
        throw error;
    }
    return data;
}

async function updateRule(userId, id, input) {
    if (!/^[0-9a-f-]{36}$/i.test(String(id))) throw validationError('Invalid rule id');
    const patch = normalizeRule(input, true);
    // Changing the target or direction starts a fresh cycle; resuming a paused rule does too.
    if (patch.target !== undefined || patch.direction !== undefined || patch.symbol !== undefined || patch.active === true) {
        patch.state = 'armed';
        patch.last_error = null;
    }
    patch.updated_at = new Date().toISOString();
    const { data, error } = await db().from('price_alert_rules').update(patch).eq('id', id).eq('user_id', userId).select(RULE_FIELDS).maybeSingle();
    if (error) {
        if (error.code === '23505') throw validationError('มีกฎนี้อยู่แล้ว');
        throw error;
    }
    if (!data) throw Object.assign(new Error('Rule not found'), { status: 404 });
    return data;
}

async function deleteRule(userId, id) {
    if (!/^[0-9a-f-]{36}$/i.test(String(id))) throw validationError('Invalid rule id');
    const { error } = await db().from('price_alert_rules').delete().eq('id', id).eq('user_id', userId);
    if (error) throw error;
}

// ---------- history ----------
async function history(userId, limit = 40) {
    const { data, error } = await db().from('notification_outbox')
        .select('id, category, dedupe_key, title, symbols, status, reason, created_at, sent_at, event_at, url')
        .eq('user_id', userId).neq('status', 'digested')
        .order('created_at', { ascending: false }).limit(Math.min(100, limit));
    if (error) throw error;
    const rows = data || [];
    const deliveries = rows.length ? await db().from('notification_deliveries')
        .select('outbox_id, channel, status, sent_at, last_error').eq('user_id', userId).in('outbox_id', rows.map(r => r.id)) : { data: [] };
    if (deliveries.error) throw deliveries.error;
    return rows.map((r) => ({ ...r, deliveries: (deliveries.data || []).filter(d => d.outbox_id === r.id),
        category_label: r.dedupe_key?.startsWith('event:') ? 'งบและปันผล' : (CATEGORY_LABEL[r.category] || r.category) }));
}

// ---------- sources ----------
function heldSymbols(holdings) {
    const qty = new Map();
    for (const t of Array.isArray(holdings) ? holdings : []) {
        const sym = normSymbol(t && t.symbol);
        const q = Number(t && t.qty);
        if (!sym || !Number.isFinite(q)) continue;
        const type = String((t && t.type) || '').toUpperCase();
        const sign = type === 'SELL' ? -1 : (type === 'BUY' || type === '') ? 1 : 0;
        qty.set(sym, (qty.get(sym) || 0) + sign * q);
    }
    return [...qty].filter(([, q]) => q > 1e-9).map(([s]) => s);
}

async function userSymbols(userId, kind) {
    if (kind === 'watchlist') {
        return (await getWatchlist(userId)).map((item) => item.symbol);
    }
    const { data, error } = await db().from('portfolios').select('holdings').eq('user_id', userId);
    if (error) throw error;
    return [...new Set((data || []).flatMap((r) => heldSymbols(r.holdings)))];
}

async function getCollectionNews(userId, kind) {
    if (!['portfolio', 'watchlist'].includes(kind)) throw validationError('Invalid news collection');
    const savedSymbols = await userSymbols(userId, kind);
    const symbols = savedSymbols.slice(0, 30);
    const label = kind === 'portfolio' ? 'พอร์ต' : 'Watchlist';
    if (!symbols.length) return `ยังไม่มีหุ้นใน${label}ที่บันทึกไว้บนเว็บ Portfolio Pro`;
    const yf = deps.createYahooClient();
    const found = [];
    await mapLimit(symbols, 6, async (symbol) => {
        try {
            const yahooSymbol = deps.toYahooSymbol(symbol);
            const stories = await deps.marketNews.tickerNews(yf, yahooSymbol);
            for (const story of stories) {
                const published = Date.parse(story.time || '');
                if (!story.title || !Number.isFinite(published) || published < Date.now() - 7 * 86400e3 ||
                    published > Date.now() + 600e3 || !story.relatedTickers?.includes(yahooSymbol)) continue;
                found.push({ ...story, symbol });
            }
        } catch (e) { log('source_error', { source: 'collection_news', reason: e.code || 'error' }); }
    });
    const unique = [...new Map(found.sort((a, b) => Date.parse(b.time) - Date.parse(a.time))
        .map((s) => [s.id || s.link, s])).values()].slice(0, 5);
    if (!unique.length) return `ยังไม่พบข่าวหุ้นใน${label}จาก Yahoo Finance ใน 7 วันที่ผ่านมา (ตรวจ ${symbols.length} หุ้น${savedSymbols.length > symbols.length ? `แรกจาก ${savedSymbols.length} หุ้น` : ''})`;
    await mapLimit(unique, 3, async (s) => {
        try { s.detail = await deps.marketNews.articleDetail(s.link, { minChars: 240, maxChars: 420, factor: 1.8 }); }
        catch (_) { s.detail = null; }
    });
    const detailLimit = Math.max(160, Math.min(340, Math.floor((1900 - unique.length * 160) / unique.length)));
    const excerpt = (value, limit) => {
        const text = String(value || '').replace(/\s+/g, ' ').trim();
        if (text.length <= limit) return text;
        return text.slice(0, limit).replace(/\s+\S*$/, '').trim() + '…';
    };
    const lines = unique.map((s, i) => `${i + 1}. ${s.symbol} · ${excerpt(s.title, 120)}` +
        `${s.detail ? '\n' + excerpt(s.detail, detailLimit) : ''}` +
        `\n${String(s.publisher || 'Yahoo Finance').slice(0, 60)} · ${fmtTime(s.time, 'Asia/Bangkok')}`);
    const coverage = savedSymbols.length > symbols.length ? `\nตรวจ ${symbols.length} หุ้นแรกจาก ${savedSymbols.length} หุ้นที่บันทึกไว้` : '';
    return (`[ข่าวหุ้นใน${label}] ${unique.length} ข่าวล่าสุด${coverage}\n\n${lines.join('\n\n')}\n\nที่มา: Yahoo Finance`).slice(0, 2000);
}

let fredCache = { t: 0, v: [] };
async function fredEvents() {
    if (Date.now() - fredCache.t < 6 * 3600e3) return fredCache.v;
    if (!deps.fredPool || !deps.fredPool.keys().length) return [];
    const today = new Date().toISOString().slice(0, 10);
    const out = [];
    await mapLimit(Object.keys(FRED_RELEASES), 3, async (id) => {
        try {
            const dates = await deps.fredPool.run(async (api_key) => {
                const r = await deps.axios.get('https://api.stlouisfed.org/fred/release/dates', {
                    params: { api_key, file_type: 'json', release_id: id, realtime_start: today, realtime_end: '9999-12-31', include_release_dates_with_no_data: 'true', sort_order: 'asc', limit: 5 },
                    timeout: 12000, validateStatus: () => true
                });
                if (r.status === 429 || r.status === 401 || r.status === 403) throw deps.keyHttpError(r.status, 'fred ' + r.status);
                if (r.status >= 400) throw deps.keyHttpError(r.status, 'fred ' + r.status);
                return (r.data && r.data.release_dates) || [];
            }, { attempts: 2 });
            dates.slice(0, 3).forEach((d) => out.push({ id: Number(id), date: d.date, name: FRED_RELEASES[id] }));
        } catch (e) {
            log('source_error', { source: 'fred', release: Number(id), reason: e.status || e.code || 'error' });
        }
    });
    fredCache = { t: Date.now(), v: out };
    return out;
}

// ---------- message text (headlines are kept as published; nothing is summarised) ----------
// Stock news: one story per message. Tickers come first; the body is the publisher's own summary
// (meta description of the article), never generated text. No link, by the user's choice.
function newsMessage(story, reasons, tz) {
    const why = [reasons.holding && 'ถืออยู่ในพอร์ต', reasons.watch && 'อยู่ใน Watchlist'].filter(Boolean).join(' · ');
    const lines = [`[ข่าวหุ้น] ${story.symbols.join(' · ')}`];
    if (why) lines.push(why);
    lines.push('', story.title);
    if (story.summary) lines.push('', story.summary);
    lines.push('', `ที่มา: ${story.publisher}${story.time ? ' · ' + fmtTime(story.time, tz) : ''}`);
    return { title: story.title.slice(0, 300), body: lines.join('\n').slice(0, 2000) };
}

function econNewsMessage(item, tz) {
    const summary = String(item.detail || item.summary || '').replace(/\s+/g, ' ').trim();
    return {
        title: item.title.slice(0, 300),
        body: `[ข่าวเศรษฐกิจ]\n\n${item.title}${summary.length >= 30 ? '\n\n' + summary.slice(0, 600) : ''}\n\nที่มา: CNBC Economy${item.time ? ' · ' + fmtTime(item.time, tz) : ''}`.slice(0, 2000)
    };
}

function calendarMessage(ev) {
    return {
        title: `วันนี้มีกำหนดประกาศ ${ev.name}`,
        body: `[ปฏิทินเศรษฐกิจ] วันนี้ (${ev.date} ตามปฏิทินสหรัฐ) มีกำหนดประกาศ ${ev.name}\nที่มา: FRED release calendar (ไม่มีเวลาประกาศแน่นอนในแหล่งข้อมูล)\nhttps://fred.stlouisfed.org/releases/${ev.id}`
    };
}

function priceMessage(rule, q, tz) {
    const dirText = rule.direction === 'above' ? 'ขึ้นถึงหรือเกินเป้า' : 'ลงถึงหรือต่ำกว่าเป้า';
    const cmp = rule.direction === 'above' ? '≥' : '≤';
    const cur = q.currency ? ' ' + q.currency : '';
    const asOf = q.asOf ? ` · ข้อมูล ณ ${q.asOf}` : '';
    return {
        title: `${rule.symbol} ${dirText}`,
        body: `[แจ้งเตือนราคา] ${rule.symbol} ${dirText}\nราคาล่าสุด ${Number(q.last).toLocaleString('en-US', { maximumFractionDigits: 4 })}${cur} (ตั้งไว้ ${cmp} ${Number(rule.target).toLocaleString('en-US', { maximumFractionDigits: 6 })})\nแหล่งข้อมูล: ${q.source || 'ไม่ระบุ'}${asOf} · ตรวจเมื่อ ${fmtTime(q.fetchedAt || new Date().toISOString(), tz)}`
    };
}

// ---------- the job ----------
async function eligibleUsers(onlyUserId) {
    let query = db().from('notification_settings').select('*').eq('enabled', true).limit(500);
    if (onlyUserId) query = query.eq('user_id', onlyUserId);
    const { data: settings, error } = await query;
    if (error) throw error;
    if (!settings || !settings.length) return [];
    const ids = settings.map((s) => s.user_id);
    const [{ data: links, error: linkError }, { data: lineLinks, error: lineError }] = await Promise.all([
        db().from('messenger_links').select('user_id, psid, enabled, last_inbound_at').in('user_id', ids),
        db().from('line_links').select('user_id, line_user_id, enabled, friend_status').in('user_id', ids)
    ]);
    if (linkError) throw linkError;
    if (lineError) throw lineError;
    const linkBy = new Map((links || []).filter((l) => l.enabled).map((l) => [l.user_id, l]));
    const lineBy = new Map((lineLinks || []).filter((l) => l.enabled && l.friend_status === 'following').map((l) => [l.user_id, l]));
    return settings.filter((s) => linkBy.has(s.user_id) || lineBy.has(s.user_id))
        .map((s) => ({ settings: s, link: linkBy.get(s.user_id) || null, lineLink: lineBy.get(s.user_id) || null }));
}

// Every row gets the same key set: a bulk insert fills keys missing from a row with NULL (not the column
// default), which would violate NOT NULL on symbols.
const OUTBOX_DEFAULTS = { url: null, symbols: [], event_at: null, expires_at: null, status: 'queued' };

async function insertCandidates(rows, stats) {
    if (!rows.length) return;
    for (let i = 0; i < rows.length; i += 200) {
        const chunk = rows.slice(i, i + 200).map((r) => ({ ...OUTBOX_DEFAULTS, ...r }));
        const { data, error } = await db().from('notification_outbox')
            .upsert(chunk, { onConflict: 'user_id,dedupe_key', ignoreDuplicates: true }).select('id');
        if (error) throw error;
        stats.queued += (data || []).length;
    }
}

async function collectNews(users, deadline, stats) {
    const wantNews = users.filter((u) => u.settings.watch_news !== 'off' || u.settings.holding_news !== 'off');
    if (!wantNews.length) return [];
    const ids = wantNews.map((u) => u.settings.user_id);
    const [{ data: wl, error: wlError }, { data: pf, error: pfError }, { data: oldRules, error: oldRuleError }] = await Promise.all([
        db().from('notification_watchlist').select('user_id, symbol').in('user_id', ids),
        db().from('portfolios').select('user_id, holdings').in('user_id', ids),
        db().from('price_alert_rules').select('user_id, symbol').in('user_id', ids)
    ]);
    if (wlError) throw wlError;
    if (pfError) throw pfError;
    if (oldRuleError) throw oldRuleError;
    const watchBy = new Map(), holdBy = new Map();
    (wl || []).forEach((r) => { if (!watchBy.has(r.user_id)) watchBy.set(r.user_id, new Set()); watchBy.get(r.user_id).add(r.symbol); });
    (oldRules || []).forEach((r) => { if (!watchBy.has(r.user_id)) watchBy.set(r.user_id, new Set()); watchBy.get(r.user_id).add(r.symbol); });
    (pf || []).forEach((r) => holdBy.set(r.user_id, new Set(heldSymbols(r.holdings))));

    const symbols = new Set();
    for (const u of wantNews) {
        if (u.settings.watch_news !== 'off') (watchBy.get(u.settings.user_id) || []).forEach((s) => symbols.add(s));
        if (u.settings.holding_news !== 'off') (holdBy.get(u.settings.user_id) || []).forEach((s) => symbols.add(s));
    }
    const list = [...symbols].slice(0, 60);
    stats.symbols = list.length;
    const yf = deps.createYahooClient();
    const stories = new Map(); // title fingerprint -> story with the app symbols it is about
    const since = Date.now() - STOCK_NEWS_LOOKBACK_MS;
    await mapLimit(list, 4, async (sym) => {
        if (Date.now() > deadline) return;
        const ySym = deps.toYahooSymbol(sym);
        let items = [];
        try { items = await deps.marketNews.tickerNews(yf, ySym); }
        catch (e) { log('source_error', { source: 'yahoo_ticker', reason: e.code || 'error' }); return; }
        for (const n of items) {
            const t = Date.parse(n.time || '');
            if (!Number.isFinite(t) || t < since) continue;
            if (!n.relatedTickers.includes(ySym)) continue; // matched by Yahoo metadata only
            if (assessStockNews(n).kind === 'operational_result' && !headlineNamesStock(n.title, ySym, n.companyName)) continue;
            const key = sha1(normTitle(n.title));
            if (!stories.has(key)) stories.set(key, { ...n, key, time: n.time, symbols: [] });
            const st = stories.get(key);
            if (!st.symbols.includes(sym)) st.symbols.push(sym);
        }
    });
    stats.stories = stories.size;

    // Use the article's own opening detail for a fuller, still source-grounded notification.
    const wanted = new Set();
    for (const u of wantNews) {
        const w = watchBy.get(u.settings.user_id) || new Set(), h = holdBy.get(u.settings.user_id) || new Set();
        for (const st of stories.values()) if (st.symbols.some((x) => w.has(x) || h.has(x))) wanted.add(st.key);
    }
    // Enrich confirmed headline events first, sharing the limited request budget across symbols.
    // Earnings headlines with no clear outcome are candidates until their publisher detail is read.
    const detailCandidates = selectStoriesForDetail([...wanted].map((k) => stories.get(k)), 24);
    await mapLimit(detailCandidates, 4, async (st) => {
        if (Date.now() > deadline) return;
        try { st.summary = await deps.marketNews.articleDetail(st.link, { minChars: 300, maxChars: 900, factor: 1.8 }); } catch (_) { st.summary = null; }
    });
    stats.news_material = [...stories.values()].filter((st) => assessStockNews({ title: st.title, summary: st.summary }).important).length;

    const rows = [];
    for (const u of wantNews) {
        const s = u.settings;
        const since2 = Math.max(since, Date.parse(s.activated_at || 0) || 0);
        const watch = watchBy.get(s.user_id) || new Set();
        const hold = holdBy.get(s.user_id) || new Set();
        for (const st of stories.values()) {
            if (Date.parse(st.time) < since2) continue;
            if (!assessStockNews({ title: st.title, summary: st.summary }).important) continue;
            const holding = s.holding_news !== 'off' && st.symbols.some((x) => hold.has(x));
            const watching = s.watch_news !== 'off' && st.symbols.some((x) => watch.has(x));
            if (!holding && !watching) continue;
            const category = holding ? 'holding_news' : 'watch_news';
            const mine = st.symbols.filter((x) => hold.has(x) || watch.has(x));
            const msg = newsMessage({ ...st, symbols: mine }, { holding: st.symbols.some((x) => hold.has(x)), watch: st.symbols.some((x) => watch.has(x)) }, s.timezone);
            rows.push({
                user_id: s.user_id, category, dedupe_key: 'news2:' + st.key, title: msg.title, body: msg.body,
                url: st.link, symbols: mine, event_at: st.time, status: 'queued',
                expires_at: new Date(Date.now() + 24 * 3600e3).toISOString()
            });
        }
    }
    stats.news_rows = rows.length;
    return rows;
}

async function collectEconomy(users, stats) {
    const rows = [];
    const newsUsers = users.filter((u) => u.settings.econ_news !== 'off');
    const calUsers = users.filter((u) => u.settings.econ_calendar !== 'off');
    if (newsUsers.length) {
        let items = [];
        try { items = await deps.marketNews.economyNews(); } catch (e) { log('source_error', { source: 'cnbc_economy', reason: e.code || 'error' }); }
        const recent = items.filter((n) => Date.parse(n.time || '') >= Date.now() - NEWS_LOOKBACK_MS)
            .sort((a, b) => Date.parse(b.time) - Date.parse(a.time)).slice(0, 3);
        await mapLimit(recent, 3, async (n) => {
            try { n.detail = await deps.marketNews.articleDetail(n.link, { minChars: 280, maxChars: 650, factor: 1.8 }); }
            catch (_) { n.detail = null; }
        });
        stats.econ_news = recent.length;
        for (const u of newsUsers) {
            const s = u.settings;
            const since = Date.parse(s.activated_at || 0) || 0;
            for (const n of recent) {
                if (Date.parse(n.time) < since) continue;
                const msg = econNewsMessage(n, s.timezone);
                rows.push({
                    user_id: s.user_id, category: 'econ_news', dedupe_key: 'econ:' + sha1(normTitle(n.title)),
                    title: msg.title, body: msg.body, url: n.link, event_at: n.time,
                    status: s.econ_news === 'digest' ? 'digest' : 'queued',
                    expires_at: new Date(Date.now() + 36 * 3600e3).toISOString()
                });
            }
        }
    }
    if (calUsers.length) {
        const usDay = localParts('America/New_York').day;
        const today = (await fredEvents()).filter((e) => e.date === usDay);
        stats.econ_events = today.length;
        for (const u of calUsers) {
            for (const ev of today) {
                const msg = calendarMessage(ev);
                rows.push({
                    user_id: u.settings.user_id, category: 'econ_calendar', dedupe_key: `cal:${ev.id}:${ev.date}`,
                    title: msg.title, body: msg.body, url: `https://fred.stlouisfed.org/releases/${ev.id}`,
                    event_at: new Date(ev.date + 'T12:00:00Z').toISOString(),
                    status: u.settings.econ_calendar === 'digest' ? 'digest' : 'queued',
                    expires_at: new Date(Date.now() + 24 * 3600e3).toISOString()
                });
            }
        }
    }
    return rows;
}

// ---------- daily morning brief (market and economy news) ----------
const BRIEF_ITEMS = 10;
const BRIEF_PART_SIZE = 5;
const BRIEF_WINDOW_MIN = 5 * 60; // allows delayed once-daily Vercel cron after 08:00 Bangkok
const BRIEF_LIMIT = 1900;        // Messenger text limit is 2000

function briefMessage({ day, tz, items, events, part = 1, parts = 1, offset = 0, total = items.length, compact = false }) {
    const dateText = new Intl.DateTimeFormat('th-TH', { timeZone: tz, day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(day + 'T12:00:00Z'));
    const head = `[สรุปข่าวเช้า${parts > 1 ? ` ${part}/${parts}` : ''}] ${dateText}\nข่าวเศรษฐกิจและตลาดล่าสุด ${total} เรื่อง`;
    const shownEvents = compact ? events.slice(0, 2) : events;
    const cal = shownEvents.length
        ? '\n\nปฏิทินเศรษฐกิจสหรัฐที่ใกล้ถึง:\n' + shownEvents.map((e) => `• ${new Intl.DateTimeFormat('th-TH', { timeZone: 'UTC', day: 'numeric', month: 'short' }).format(new Date(e.date + 'T12:00:00Z'))} ${e.name}`).join('\n')
        : '';
    const foot = '\n\nที่มา: CNBC · Yahoo Finance' + (shownEvents.length ? ' · FRED release calendar' : '');
    if (!items.length) {
        return (head + '\n\nช่วง 24 ชม.ที่ผ่านมายังไม่พบข่าวใหม่จากแหล่งข้อมูล' + cal + foot).slice(0, 2000);
    }
    const fixed = head.length + cal.length + foot.length + 4;
    const per = Math.floor((BRIEF_LIMIT - fixed) / items.length);
    const blocks = items.map((n, i) => {
        const titleLimit = compact ? 88 : 130;
        const title = n.title.length > titleLimit ? n.title.slice(0, titleLimit - 3) + '…' : n.title;
        const source = compact ? '' : `${n.publisher || 'CNBC'}${n.time ? ' · ' + fmtTime(n.time, tz) : ''}`;
        const room = Math.max(0, per - title.length - source.length - (compact ? 6 : 14));
        const detail = String(n.detail || n.summary || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
        const body = room >= 35 && detail ? (detail.length > room ? detail.slice(0, room).replace(/\s+\S*$/, '') + '…' : detail) : '';
        return `${offset + i + 1}. ${title}${body ? '\n' + body : ''}${source ? '\n' + source : ''}`;
    });
    return (head + '\n\n' + blocks.join('\n\n') + cal + foot).slice(0, 2000);
}

function briefMessages({ day, tz, items, events, compact = false }) {
    const chunks = [];
    const partSize = compact ? BRIEF_ITEMS : BRIEF_PART_SIZE;
    for (let i = 0; i < items.length; i += partSize) chunks.push(items.slice(i, i + partSize));
    if (!chunks.length) chunks.push([]);
    return chunks.map((chunk, i) => briefMessage({
        day, tz, items: chunk, events: i === chunks.length - 1 ? events : [],
        part: i + 1, parts: chunks.length, offset: i * partSize, total: items.length, compact
    }));
}

async function loadMorningItems() {
    const items = await deps.marketNews.morningNews();
    const recent = items.filter((n) => {
        const published = Date.parse(n.time || '');
        return Number.isFinite(published) && published >= Date.now() - 24 * 3600e3 &&
            published <= Date.now() + 10 * 60e3 && String(n.summary || '').trim().length >= 30;
    }).sort((a, b) => Date.parse(b.time) - Date.parse(a.time)).slice(0, BRIEF_ITEMS)
        .map((n) => ({ ...n }));
    await mapLimit(recent, 3, async (item) => {
        try { item.detail = await deps.marketNews.articleDetail(item.link, { minChars: 280, maxChars: 650, factor: 1.8 }); }
        catch (_) { item.detail = null; }
    });
    return recent;
}

async function collectBrief(users, deadline, stats) {
    if (deps.disableBrief) return []; // test hook only
    const due = [];
    const bangkok = localParts('Asia/Bangkok');
    for (const u of users) {
        const s = u.settings;
        const start = 8 * 60;
        if (bangkok.minutes >= start && bangkok.minutes < start + BRIEF_WINDOW_MIN) due.push({ s, day: bangkok.day });
    }
    stats.brief_due = due.length;
    if (!due.length) return [];
    let recent = [];
    try { recent = await loadMorningItems(); }
    catch (e) {
        log('source_error', { source: 'morning_news', reason: e.code || 'error' });
        return [];
    }
    const usDay = localParts('America/New_York').day;
    const next = new Date(Date.parse(usDay + 'T12:00:00Z') + 24 * 3600e3).toISOString().slice(0, 10);
    const events = (await fredEvents()).filter((e) => e.date === usDay || e.date === next)
        .sort((a, b) => a.date.localeCompare(b.date));
    stats.brief_items = recent.length;
    return due.flatMap(({ s, day }) => briefMessages({ day, tz: 'Asia/Bangkok', items: recent, events })
        .map((body, index) => ({
            user_id: s.user_id, category: 'digest', dedupe_key: 'brief:' + day + (index ? ':' + (index + 1) : ''),
            title: 'สรุปข่าวเช้า ' + day + (index ? ` (${index + 1})` : ''), body,
            status: 'queued', expires_at: new Date(Date.now() + 8 * 3600e3).toISOString()
        })));
}

async function getMorningBrief(userId) {
    const { settings } = await getSettings(userId);
    const tz = settings.timezone;
    const day = localParts(tz).day;
    const items = await loadMorningItems();
    return briefMessages({ day, tz, items, events: [] });
}

// Yahoo's calendar is optional per ticker. Never infer an event from a missing or old date.
async function collectCorporateEvents(users, deadline, stats) {
    const interested = users.filter((u) => u.settings.holding_news !== 'off');
    if (!interested.length) return [];
    const byUser = new Map();
    await mapLimit(interested, 4, async (u) => {
        try { byUser.set(u.settings.user_id, (await userSymbols(u.settings.user_id, 'portfolio')).slice(0, 30)); }
        catch (e) { log('source_error', { source: 'portfolio_events', reason: e.code || 'error' }); }
    });
    const symbols = [...new Set([...byUser.values()].flat())].slice(0, 60);
    const eventsBySymbol = new Map();
    await mapLimit(symbols, 4, async (symbol) => {
        if (Date.now() > deadline) return;
        try {
            const result = await deps.createYahooClient().quoteSummary(deps.toYahooSymbol(symbol), { modules: ['calendarEvents'] });
            const calendar = result?.calendarEvents || {};
            const today = new Date().toISOString().slice(0, 10);
            const lastDay = new Date(Date.now() + 72 * 3600e3).toISOString().slice(0, 10);
            const events = [
                ['earnings', calendar.earnings?.earningsDate?.[0], 'ประกาศงบ'],
                ['ex_dividend', calendar.exDividendDate, 'ขึ้นเครื่องหมาย XD'],
                ['dividend_payment', calendar.dividendDate, 'จ่ายปันผล']
            ].map(([type, raw, name]) => ({ type, date: raw instanceof Date ? raw : new Date(raw), name }))
                .filter((e) => Number.isFinite(e.date.getTime()) && e.date.toISOString().slice(0, 10) >= today &&
                    e.date.toISOString().slice(0, 10) <= lastDay);
            if (events.length) eventsBySymbol.set(symbol, events);
        } catch (e) { log('source_error', { source: 'yahoo_calendar', reason: e.code || 'error' }); }
    });
    const rows = [];
    for (const u of interested) {
        for (const symbol of byUser.get(u.settings.user_id) || []) {
            for (const ev of eventsBySymbol.get(symbol) || []) {
                const dateText = new Intl.DateTimeFormat('th-TH', { timeZone: 'UTC', dateStyle: 'medium' }).format(ev.date);
                const title = `${symbol} ${ev.name} ${dateText}`;
                rows.push({ user_id: u.settings.user_id, category: 'system',
                    dedupe_key: `event:${symbol}:${ev.type}:${ev.date.toISOString().slice(0, 10)}`,
                    title, body: `[งบและปันผล] ${title}\nวันตาม Yahoo Finance อาจเปลี่ยนได้ โปรดตรวจสอบประกาศของบริษัทอีกครั้ง\nที่มา: Yahoo Finance`,
                    symbols: [symbol], event_at: ev.date.toISOString(), status: 'queued',
                    expires_at: new Date(Date.now() + 72 * 3600e3).toISOString() });
            }
        }
    }
    stats.corporate_events = rows.length;
    return rows;
}

// Crossing rule: an armed rule fires on the first fresh quote at or beyond the target (so a target
// that is already passed when the rule is created fires on the next check). It then stays quiet
// until the price moves back across the target by rearm_pct, which re-arms it for the next crossing.
function priceRuleTransition(rule, price) {
    const target = Number(rule.target), band = Number(rule.rearm_pct) / 100;
    if (!(Number.isFinite(price) && price > 0 && Number.isFinite(target) && target > 0 &&
        Number.isFinite(band) && band >= 0 && band <= 0.5)) return 'none';
    const hit = rule.direction === 'above' ? price >= target : price <= target;
    const reset = rule.direction === 'above' ? price < target * (1 - band) : price > target * (1 + band);
    if (rule.state === 'armed' && hit) return 'trigger';
    if (rule.state === 'triggered' && reset) return 'rearm';
    return 'none';
}

async function evaluatePrices(users, deadline, stats) {
    const priceUsers = new Map(users.filter((u) => u.settings.price_alerts !== 'off').map((u) => [u.settings.user_id, u]));
    if (!priceUsers.size) return [];
    const { data: rules, error } = await db().from('price_alert_rules').select('*').eq('active', true).in('user_id', [...priceUsers.keys()]).limit(2000);
    if (error) throw error;
    if (!rules || !rules.length) return [];
    const symbols = [...new Set(rules.map((r) => r.symbol))].slice(0, 100);
    const quotes = new Map();
    await mapLimit(symbols, 4, async (sym) => {
        if (Date.now() > deadline) return;
        try {
            const q = await deps.getFastQuote(sym, { allowStale: false });
            const marketTime = Date.parse(q?.asOf || '');
            const datedAndOld = Number.isFinite(marketTime) &&
                (marketTime < Date.now() - 4 * 86400e3 || marketTime > Date.now() + 600e3);
            if (q && Number.isFinite(Number(q.last)) && Number(q.last) > 0 && !q.stale && !datedAndOld) quotes.set(sym, q);
        } catch (_) { /* no quote: rule is left untouched */ }
    });
    stats.rules = rules.length;
    stats.quotes = quotes.size;
    const rows = [];
    const now = new Date().toISOString();
    for (const r of rules) {
        const q = quotes.get(r.symbol);
        if (!q) {
            await db().from('price_alert_rules').update({ last_error: 'quote_unavailable', last_checked_at: now }).eq('id', r.id).eq('user_id', r.user_id);
            continue;
        }
        const p = Number(q.last);
        const transition = priceRuleTransition(r, p);
        const base = { last_price: p, last_checked_at: now, last_error: null };
        if (transition === 'trigger') {
            // conditional update: only one job can move this rule from armed to triggered
            const { data: moved, error: moveError } = await db().from('price_alert_rules')
                .update({ ...base, state: 'triggered', trigger_count: r.trigger_count + 1, last_triggered_at: now })
                .eq('id', r.id).eq('user_id', r.user_id).eq('active', true)
                .eq('symbol', r.symbol).eq('direction', r.direction).eq('target', r.target)
                .eq('rearm_pct', r.rearm_pct).eq('state', 'armed').eq('trigger_count', r.trigger_count).select('id');
            if (moveError) throw moveError;
            if (!moved || moved.length !== 1) continue;
            const u = priceUsers.get(r.user_id);
            const msg = priceMessage(r, q, u.settings.timezone);
            const candidate = {
                user_id: r.user_id, category: 'price', dedupe_key: `price:${r.id}:${r.trigger_count + 1}`,
                title: msg.title, body: msg.body, symbols: [r.symbol], event_at: now, status: 'queued',
                expires_at: new Date(Date.now() + 6 * 3600e3).toISOString()
            };
            try { await insertCandidates([candidate], stats); }
            catch (insertError) {
                // A failed queue write must not leave the rule silently triggered.
                const { error: rollbackError } = await db().from('price_alert_rules')
                    .update({ state: 'armed', trigger_count: r.trigger_count, last_triggered_at: r.last_triggered_at })
                    .eq('id', r.id).eq('user_id', r.user_id).eq('state', 'triggered')
                    .eq('symbol', r.symbol).eq('direction', r.direction).eq('target', r.target)
                    .eq('trigger_count', r.trigger_count + 1);
                if (rollbackError) log('price_rollback_error', { reason: rollbackError.code || 'error' });
                throw insertError;
            }
            stats.triggered += 1;
        } else if (transition === 'rearm') {
            await db().from('price_alert_rules').update({ ...base, state: 'armed' })
                .eq('id', r.id).eq('user_id', r.user_id).eq('direction', r.direction).eq('target', r.target).eq('state', 'triggered');
        } else {
            await db().from('price_alert_rules').update(base).eq('id', r.id);
        }
    }
    return rows;
}

async function setStatus(id, patch) {
    await db().from('notification_outbox').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id);
}

async function setLineDelivery(outboxId, userId, patch) {
    const { error } = await db().from('notification_deliveries').update({
        ...patch, updated_at: new Date().toISOString()
    }).eq('outbox_id', outboxId).eq('user_id', userId).eq('channel', 'line');
    if (error) throw error;
}

async function deliverLineOne(row, u, stats) {
    if (!u.lineLink || !deps.lineSendText) return 'skip';
    const client = db();
    const { error: createError } = await client.from('notification_deliveries').upsert({
        outbox_id: row.id, user_id: u.settings.user_id, channel: 'line', status: 'queued'
    }, { onConflict: 'outbox_id,channel', ignoreDuplicates: true });
    if (createError) throw createError;
    const { data: delivery, error: deliveryError } = await client.from('notification_deliveries')
        .select('status, attempts').eq('outbox_id', row.id).eq('user_id', u.settings.user_id).eq('channel', 'line').maybeSingle();
    if (deliveryError) throw deliveryError;
    if (!delivery || ['sent', 'failed', 'sending'].includes(delivery.status)) return 'skip';
    await setLineDelivery(row.id, u.settings.user_id, { status: 'sending', attempts: (delivery.attempts || 0) + 1, last_error: null });
    try {
        await deps.lineSendText(u.lineLink.line_user_id, row.body);
        await setLineDelivery(row.id, u.settings.user_id, { status: 'sent', sent_at: new Date().toISOString() });
        stats.lineSent = (stats.lineSent || 0) + 1;
        return 'sent';
    } catch (error) {
        const classified = deps.classifyLineSendError ? deps.classifyLineSendError(error) : { kind: 'transient', reason: 'send_error' };
        const attempts = (delivery.attempts || 0) + 1;
        const terminal = classified.kind === 'permanent' || attempts >= MAX_ATTEMPTS;
        await setLineDelivery(row.id, u.settings.user_id, {
            status: terminal ? 'failed' : 'retry', last_error: classified.reason
        });
        if (terminal) stats.lineFailed = (stats.lineFailed || 0) + 1;
        else stats.lineRetried = (stats.lineRetried || 0) + 1;
        return terminal ? 'failed' : 'retry';
    }
}

async function deliverLineRows(rows, u, stats) {
    if (!u.lineLink) return;
    const day = localParts(u.settings.timezone).day;
    const { data: recentlySent, error } = await db().from('notification_deliveries')
        .select('sent_at, attempts').eq('user_id', u.settings.user_id).eq('channel', 'line').eq('status', 'sent')
        .gte('sent_at', new Date(Date.now() - 36 * 3600e3).toISOString());
    if (error) throw error;
    // attempts=0 marks a component delivered inside a digest, not an additional push.
    let sentToday = (recentlySent || []).filter((r) => r.attempts > 0 && r.sent_at && localParts(u.settings.timezone, new Date(r.sent_at)).day === day).length;
    // A Messenger success must not hide a LINE retry. Channel state is authoritative here.
    const { data: retries, error: retryError } = await db().from('notification_deliveries')
        .select('outbox_id').eq('user_id', u.settings.user_id).eq('channel', 'line').in('status', ['queued', 'retry']).limit(200);
    if (retryError) throw retryError;
    let retryRows = [];
    if (retries?.length) {
        const result = await db().from('notification_outbox').select('*').eq('user_id', u.settings.user_id)
            .in('id', retries.map(r => r.outbox_id)).in('status', ['sent', 'digested'])
            .gte('expires_at', new Date().toISOString());
        if (result.error) throw result.error;
        const found = result.data || [];
        retryRows = await dropStaleSymbolRows(db(), u.settings.user_id, found, new Date().toISOString(), false);
        const retained = new Set(retryRows.map(r => r.id));
        const removed = found.filter(r => !retained.has(r.id));
        if (removed.length) {
            const stopped = await db().from('notification_deliveries').update({ status: 'failed', last_error: 'symbol_removed', updated_at: new Date().toISOString() })
                .eq('user_id', u.settings.user_id).eq('channel', 'line').in('outbox_id', removed.map(r => r.id));
            if (stopped.error) throw stopped.error;
        }
    }
    const all = [...new Map([...rows, ...retryRows].map(r => [r.id, r])).values()];
    const candidates = [...rankAlertRows(all.filter(r => r.category !== 'digest')), ...all.filter(r => r.category === 'digest')];
    const states = candidates.length ? await db().from('notification_deliveries').select('outbox_id, status')
        .eq('user_id', u.settings.user_id).eq('channel', 'line').in('outbox_id', candidates.map(r => r.id)) : { data: [] };
    if (states.error) throw states.error;
    const completed = new Set((states.data || []).filter(r => ['sent', 'failed', 'sending'].includes(r.status)).map(r => r.outbox_id));
    const delivered = new Set((states.data || []).filter(r => r.status === 'sent').map(r => r.outbox_id));
    let attempts = 0;
    for (const row of candidates.filter((r) => r.status !== 'digest' && !completed.has(r.id))) {
        if (attempts >= MAX_SENDS_PER_USER_RUN) break;
        if (sentToday >= u.settings.daily_max) {
            stats.lineSuppressed = (stats.lineSuppressed || 0) + 1;
            break;
        }
        const result = await deliverLineOne(row, u, stats);
        if (result !== 'skip') attempts += 1;
        if (result === 'sent') { sentToday += 1; delivered.add(row.id); }
    }
    return delivered;
}

async function prepareDailyDigest(rows, u, day, minutes, channel = 'messenger') {
    let items = rows.filter(r => r.status === 'digest' && !isStockNews(r))
        .sort((a, b) => CATEGORY_ORDER[a.category] - CATEGORY_ORDER[b.category]).slice(0, 50);
    if (!items.length || minutes < u.settings.digest_hour * 60) return null;
    if (channel === 'line') {
        const sent = await db().from('notification_deliveries').select('outbox_id').eq('user_id', u.settings.user_id)
            .eq('channel', 'line').eq('status', 'sent').in('outbox_id', items.map(r => r.id));
        if (sent.error) throw sent.error;
        const sentIds = new Set((sent.data || []).map(r => r.outbox_id));
        items = items.filter(r => !sentIds.has(r.id));
        if (!items.length) return null;
    }
    const shown = items.slice(0, DIGEST_ITEMS);
    const lines = shown.map((r, i) => `${i + 1}. [${CATEGORY_LABEL[r.category]}] ${r.title}`);
    const more = items.length > shown.length ? `\nและอีก ${items.length - shown.length} รายการ ดูในเว็บ Portfolio Pro` : '';
    const body = `[สรุปรวมประจำวัน ${day}] ${items.length} รายการ\n${lines.join('\n')}${more}`.slice(0, 2000);
    const key = channel === 'line' ? `digest:line:${day}` : `digest:${day}`, client = db();
    const { data, error } = await client.from('notification_outbox').upsert({
        user_id: u.settings.user_id, category: 'digest', dedupe_key: key, title: `สรุปรวม ${items.length} รายการ`, body,
        status: 'queued', expires_at: new Date(Date.now() + 12 * 3600e3).toISOString()
    }, { onConflict: 'user_id,dedupe_key', ignoreDuplicates: true }).select('id, attempts, body, category, status, title');
    if (error) throw error;
    let digest = data?.[0];
    if (!digest) {
        const result = await client.from('notification_outbox').select('id, attempts, body, category, status, title')
            .eq('user_id', u.settings.user_id).eq('dedupe_key', key).maybeSingle();
        if (result.error) throw result.error;
        digest = result.data;
    }
    // An existing daily digest has a frozen body. Only those displayed items were delivered.
    const included = new Set(String(digest?.body || '').split('\n').map(line => line.replace(/^\d+\. /, '')));
    return digest ? { row: digest, items: channel === 'line' ? items.filter(r => included.has(`[${CATEGORY_LABEL[r.category]}] ${r.title}`)) : items } : null;
}

async function deliverOne(row, u, localDay, stats) {
    const { data: claim, error } = await db().rpc('claim_notification_send', {
        p_id: row.id, p_user_id: u.settings.user_id, p_local_day: localDay, p_daily_max: u.settings.daily_max
    });
    if (error) throw error;
    if (claim === 'limit') { stats.suppressed += 1; return 'limit'; }
    if (claim !== 'claimed') return 'skip';
    try {
        await deps.sendText(u.link.psid, row.body);
        await setStatus(row.id, { status: 'sent', sent_at: new Date().toISOString(), reason: null });
        stats.sent += 1;
        return 'sent';
    } catch (e) {
        const kind = e.notifyKind || 'transient';
        const reason = e.notifyReason || 'send_error';
        if (kind === 'window') {
            await setStatus(row.id, { status: 'held', reason: 'window_closed', local_day: null });
            stats.held += 1;
            return 'window';
        }
        const attempts = (row.attempts || 0) + 1;
        if (kind === 'permanent' || attempts >= MAX_ATTEMPTS) {
            await setStatus(row.id, { status: 'failed', reason: (attempts >= MAX_ATTEMPTS && kind !== 'permanent' ? 'retry_exhausted_' : '') + reason, local_day: null });
            stats.failed += 1;
            log('delivery_failed', { category: row.category, reason, kind });
            return kind === 'permanent' ? 'stop' : 'failed';
        }
        const wait = Math.min(60, 2 ** attempts) * 60e3;
        await setStatus(row.id, { status: 'queued', reason: 'retry_' + reason, local_day: null, next_attempt_at: new Date(Date.now() + wait).toISOString() });
        stats.retried += 1;
        return 'retry';
    }
}

// A queued/held alert is written when the job runs but may be sent hours later. If the stock has been
// unwatched, its price rule deleted, or the position sold since, the alert is dropped instead of sent.
async function dropStaleSymbolRows(client, userId, rows, nowIso, persist = true) {
    if (!rows.some((r) => r.symbols?.length && ['price', 'watch_news', 'holding_news', 'system'].includes(r.category))) return rows;
    const [{ data: wl, error: wlError }, { data: rules, error: ruleError }, held] = await Promise.all([
        client.from('notification_watchlist').select('symbol').eq('user_id', userId),
        client.from('price_alert_rules').select('symbol, active').eq('user_id', userId),
        userSymbols(userId, 'portfolio')
    ]);
    if (wlError || ruleError) return rows; // cannot verify: keep the old behaviour
    const heldSet = new Set(held);
    const ruleSet = new Set((rules || []).filter((r) => r.active).map((r) => r.symbol));
    const watchSet = new Set([...(wl || []).map((r) => r.symbol), ...(rules || []).map((r) => r.symbol)]);
    const stale = (r) => {
        const syms = r.symbols || [];
        if (!syms.length) return false;
        if (r.category === 'price') return !syms.some((x) => ruleSet.has(x));
        if (r.category === 'watch_news' || r.category === 'holding_news') return !syms.some((x) => watchSet.has(x) || heldSet.has(x));
        if (r.category === 'system' && r.dedupe_key?.startsWith('event:')) return !syms.some((x) => heldSet.has(x));
        return false;
    };
    const dead = rows.filter(stale);
    if (!dead.length) return rows;
    if (persist) await client.from('notification_outbox').update({ status: 'suppressed', reason: 'symbol_removed', updated_at: nowIso })
        .in('id', dead.map((r) => r.id)).eq('user_id', userId);
    const gone = new Set(dead.map((r) => r.id));
    return rows.filter((r) => !gone.has(r.id));
}

async function deliverForUser(u, stats) {
    const s = u.settings;
    const nowIso = new Date().toISOString();
    const client = db();
    // housekeeping: expire old candidates; a row stuck in 'sending' is never re-sent (it may have gone out)
    await client.from('notification_outbox').update({ status: 'suppressed', reason: 'expired', updated_at: nowIso })
        .eq('user_id', s.user_id).in('status', ['queued', 'held', 'digest']).lt('expires_at', nowIso);
    await client.from('notification_outbox').update({ status: 'failed', reason: 'unknown_after_send', updated_at: nowIso })
        .eq('user_id', s.user_id).eq('status', 'sending').lt('updated_at', new Date(Date.now() - 15 * 60e3).toISOString());
    // stock news queued in the old format (with link, bundled) is replaced by the 'news2:' rows
    await client.from('notification_outbox').update({ status: 'suppressed', reason: 'format_changed', updated_at: nowIso })
        .eq('user_id', s.user_id).in('status', ['queued', 'held', 'digest']).like('dedupe_key', 'news:%');

    const [{ data: pending, error }, { data: sentNews, error: sentError }] = await Promise.all([
        client.from('notification_outbox')
            .select('id, category, dedupe_key, symbols, title, body, url, status, attempts, next_attempt_at, created_at')
            .eq('user_id', s.user_id).in('status', ['queued', 'held', 'digest']).lte('next_attempt_at', nowIso)
            .order('created_at', { ascending: false }).limit(200),
        client.from('notification_outbox').select('title, body, symbols, sent_at')
            .eq('user_id', s.user_id).eq('status', 'sent').in('category', ['watch_news', 'holding_news'])
            .gte('sent_at', new Date(Date.now() - Math.max(STOCK_NEWS_LOOKBACK_MS, s.news_cooldown_min * 60e3)).toISOString())
            .order('sent_at', { ascending: false }).limit(200)
    ]);
    if (error) throw error;
    if (sentError) throw sentError;
    let rows = await dropStaleSymbolRows(client, s.user_id, pending || [], nowIso);
    const routine = rows.filter((row) => isStockNews(row) && !assessStockNews({ title: row.title, summary: row.body }).important);
    if (routine.length) {
        const { error: suppressError } = await client.from('notification_outbox').update({ status: 'suppressed', reason: 'low_importance', updated_at: nowIso })
            .in('id', routine.map((row) => row.id)).eq('user_id', s.user_id);
        if (suppressError) throw suppressError;
        stats.suppressed += routine.length;
        const removed = new Set(routine.map((row) => row.id));
        rows = rows.filter((row) => !removed.has(row.id));
    }
    const recentlySentNews = (sentNews || []).filter((row) => Date.parse(row.sent_at) >= Date.now() - STOCK_NEWS_LOOKBACK_MS);
    const deduped = dedupeStockAlertRows(rankAlertRows(rows), recentlySentNews);
    if (deduped.duplicates.length) {
        const { error: duplicateError } = await client.from('notification_outbox')
            .update({ status: 'suppressed', reason: 'duplicate_event', updated_at: nowIso })
            .in('id', deduped.duplicates.map((row) => row.id)).eq('user_id', s.user_id);
        if (duplicateError) throw duplicateError;
        stats.suppressed += deduped.duplicates.length;
    }
    rows = deduped.kept;

    const { day, minutes } = localParts(s.timezone);
    if (inQuietHours(s, minutes)) {
        const ids = rows.filter((r) => r.status !== 'digest').map((r) => r.id);
        if (ids.length) await client.from('notification_outbox').update({ reason: 'quiet_hours', updated_at: nowIso }).in('id', ids).eq('user_id', s.user_id);
        return;
    }

    // LINE has no Messenger 24-hour conversation window. It receives the same
    // immediate candidates, while its own delivery state stays separate.
    const digest = u.link ? await prepareDailyDigest(rows, u, day, minutes) : null;
    const lineDigest = u.lineLink ? await prepareDailyDigest(rows, u, day, minutes, 'line') : null;
    const lineDelivered = await deliverLineRows([...rows.filter(r => r.category !== 'digest'), ...(lineDigest ? [lineDigest.row] : [])], u, stats);
    if (lineDigest && lineDelivered?.has(lineDigest.row.id) && lineDigest.items.length) {
        const marked = await client.from('notification_deliveries').upsert(lineDigest.items.map(r => ({
            outbox_id: r.id, user_id: s.user_id, channel: 'line', status: 'sent', attempts: 0,
            sent_at: new Date().toISOString(), updated_at: new Date().toISOString(), last_error: null
        })), { onConflict: 'outbox_id,channel' });
        if (marked.error) throw marked.error;
    }
    if (u.link && !deps.windowOpen(u.link.last_inbound_at)) {
        const ids = rows.filter((r) => r.status === 'queued').map((r) => r.id);
        if (ids.length) await client.from('notification_outbox').update({ status: 'held', reason: 'window_closed', updated_at: nowIso }).in('id', ids).eq('user_id', s.user_id);
        stats.held += ids.length;
        return;
    }
    if (!u.link) return 'ok';

    // news cooldown per symbol
    const since = new Date(Date.now() - s.news_cooldown_min * 60e3).toISOString();
    const cooling = new Set(s.news_cooldown_min > 0
        ? (sentNews || []).filter((r) => r.sent_at >= since).flatMap((r) => r.symbols || []) : []);

    let sends = 0;
    const instant = rows.filter((r) => r.category !== 'digest' && (r.status !== 'digest' || isStockNews(r)));
    for (const r of instant) {
        if (sends >= MAX_SENDS_PER_USER_RUN) break;
        const isNews = r.category === 'watch_news' || r.category === 'holding_news';
        if (isNews && (r.symbols || []).some((x) => cooling.has(x))) {
            await setStatus(r.id, { reason: 'cooldown' });
            continue;
        }
        const out = await deliverOne(r, u, day, stats);
        if (out === 'sent') { sends += 1; if (isNews) (r.symbols || []).forEach((x) => cooling.add(x)); }
        if (out === 'limit' || out === 'window' || out === 'stop') return out;
    }

    // digest: one message per local day at or after the chosen hour
    if (digest && ['queued', 'held'].includes(digest.row.status)) {
            const items = digest.items;
            const out = await deliverOne(digest.row, u, day, stats);
            if (out === 'sent') {
                await client.from('notification_outbox').update({ status: 'digested', digest_id: digest.row.id, updated_at: new Date().toISOString() })
                    .in('id', items.map((r) => r.id)).eq('user_id', s.user_id);
            } else if (out === 'limit') {
                await client.from('notification_outbox').update({ status: 'suppressed', reason: 'daily_limit', updated_at: new Date().toISOString() })
                    .in('id', items.map((r) => r.id)).eq('user_id', s.user_id);
            }
    }

    // One reminder before the 24h window closes (sent inside the window, so it is allowed).
    const age = Date.now() - Date.parse(u.link.last_inbound_at);
    if (s.window_reminder && age > 20 * 3600e3 && age < 23.5 * 3600e3) {
        const hours = Math.max(1, Math.round((24 * 3600e3 - age) / 3600e3));
        const { data: rem } = await client.from('notification_outbox').upsert({
            user_id: s.user_id, category: 'system', dedupe_key: 'reminder:' + u.link.last_inbound_at,
            title: 'หน้าต่างรับแจ้งเตือนใกล้ปิด',
            body: `อีกประมาณ ${hours} ชม. Messenger จะไม่อนุญาตให้ Portfolio Pro ส่งแจ้งเตือนให้คุณ ทักข้อความอะไรก็ได้ (เช่น "ต่อ") เพื่อรับแจ้งเตือนต่ออีก 24 ชม.`,
            status: 'queued', expires_at: new Date(Date.now() + 3 * 3600e3).toISOString()
        }, { onConflict: 'user_id,dedupe_key', ignoreDuplicates: true }).select('id, attempts, body, category');
        if (rem && rem[0]) await deliverOne(rem[0], u, day, stats);
    }
    return 'ok';
}

async function runJob({ trigger = 'manual', userId = null, budgetMs = 40000 } = {}) {
    const started = Date.now();
    const deadline = started + budgetMs;
    const stats = { users: 0, symbols: 0, stories: 0, econ_news: 0, econ_events: 0, corporate_events: 0, rules: 0, quotes: 0, triggered: 0, queued: 0, sent: 0, held: 0, suppressed: 0, failed: 0, retried: 0 };
    const lockName = userId ? 'user:' + userId : 'notify-run';
    const holder = crypto.randomBytes(8).toString('hex');
    const client = db();
    const { data: locked, error: lockError } = await client.rpc('acquire_notification_lock', { p_name: lockName, p_holder: holder, p_seconds: 120 });
    if (lockError) throw lockError;
    if (!locked) { log('run_skipped', { trigger, reason: 'locked' }); return { skipped: 'locked' }; }
    let runId = null;
    if (!userId) {
        const { data } = await client.from('notification_job_runs').insert({ trigger }).select('id').single();
        runId = data && data.id;
    }
    let ok = true, errText = null;
    try {
        const users = await eligibleUsers(userId);
        stats.users = users.length;
        if (users.length) {
            // Prices first: they are the most time-sensitive and must not be starved by slower news fetches.
            const rows = [
                ...(await evaluatePrices(users, deadline, stats)),
                ...(await collectCorporateEvents(users, deadline, stats)),
                ...(await collectNews(users, deadline, stats)),
                ...(await collectEconomy(users, stats)),
                ...(await collectBrief(users, deadline, stats))
            ];
            await insertCandidates(rows, stats);
            for (const u of users) {
                if (Date.now() > deadline + 10000) break;
                const out = await deliverForUser(u, stats);
                if (out === 'stop') { log('run_stopped', { trigger, reason: 'permanent_delivery_error' }); break; }
            }
        }
    } catch (e) {
        ok = false;
        errText = String(e.code || e.message || 'error').slice(0, 120);
        throw e;
    } finally {
        stats.ms = Date.now() - started;
        log('run', { trigger, scope: userId ? 'user' : 'all', ok, ...stats, error: errText });
        if (runId) await client.from('notification_job_runs').update({ finished_at: new Date().toISOString(), ok, stats, error: errText }).eq('id', runId);
        await client.rpc('release_notification_lock', { p_name: lockName, p_holder: holder });
    }
    return stats;
}

// A test message the user asks for from the settings page (not counted toward the daily limit).
async function sendTest(userId) {
    const { data: link, error } = await db().from('messenger_links').select('psid, enabled, last_inbound_at').eq('user_id', userId).maybeSingle();
    if (error) throw error;
    if (!link || !link.enabled) return { status: 'not_linked' };
    if (!deps.windowOpen(link.last_inbound_at)) return { status: 'window_closed' };
    const { settings } = await getSettings(userId);
    const u = { settings: { ...settings, user_id: userId }, link };
    const stats = { sent: 0, held: 0, suppressed: 0, failed: 0, retried: 0 };
    const { data: ins, error: insError } = await db().from('notification_outbox').insert({
        user_id: userId, category: 'system', dedupe_key: 'test:' + Date.now(), title: 'ข้อความทดสอบ',
        body: 'ข้อความทดสอบจาก Portfolio Pro: การแจ้งเตือนทาง Messenger ใช้งานได้', status: 'queued',
        expires_at: new Date(Date.now() + 600e3).toISOString()
    }).select('id, attempts, body, category').single();
    if (insError) throw insError;
    const out = await deliverOne(ins, u, localParts(settings.timezone).day, stats);
    return { status: out === 'sent' ? 'sent' : out === 'window' ? 'window_closed' : 'failed' };
}

async function opsSummary() {
    const { data: runs } = await db().from('notification_job_runs').select('trigger, started_at, finished_at, ok, stats, error').order('started_at', { ascending: false }).limit(10);
    const { data: failed } = await db().from('notification_outbox').select('category, reason, status')
        .in('status', ['failed', 'held', 'suppressed']).gte('updated_at', new Date(Date.now() - 24 * 3600e3).toISOString()).limit(2000);
    const counts = {};
    (failed || []).forEach((r) => { const k = `${r.status}:${r.reason || '-'}`; counts[k] = (counts[k] || 0) + 1; });
    return { runs: runs || [], last24h: counts };
}

module.exports = {
    configure, getSettings, saveSettings, getWatchlist, addWatchlistSymbol, importWatchlist, removeWatchlistSymbol,
    listRules, createRule, updateRule, deleteRule,
    history, runJob, sendTest, opsSummary, getMorningBrief, getCollectionNews, TIMEZONES,
    _test: { briefMessage, briefMessages, fredEvents, normalizeSettings, normalizeRule, heldSymbols, inQuietHours, localParts, newsMessage, priceMessage, priceRuleTransition, rankAlertRows, dedupeStockAlertRows, deliverForUser }
};
