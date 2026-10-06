'use strict';
// Time frames for the technical tab (TradingView-style): interval + visible range, with the limits Yahoo Finance
// publishes for each interval. Intraday bars use epoch seconds as `time`; daily/weekly bars use 'YYYY-MM-DD'.
const INTERVALS = Object.freeze({
    '1m': { yahoo: '1m', seconds: 60, intraday: true, maxDays: 7, fetchDays: 6, label: '1 นาที' },
    '2m': { yahoo: '2m', seconds: 120, intraday: true, maxDays: 60, fetchDays: 58, label: '2 นาที' },
    '5m': { yahoo: '5m', seconds: 300, intraday: true, maxDays: 60, fetchDays: 58, label: '5 นาที' },
    '15m': { yahoo: '15m', seconds: 900, intraday: true, maxDays: 60, fetchDays: 58, label: '15 นาที' },
    '30m': { yahoo: '30m', seconds: 1800, intraday: true, maxDays: 60, fetchDays: 58, label: '30 นาที' },
    '1h': { yahoo: '60m', seconds: 3600, intraday: true, maxDays: 730, fetchDays: 700, label: '1 ชั่วโมง' },
    '90m': { yahoo: '90m', seconds: 5400, intraday: true, maxDays: 60, fetchDays: 58, label: '90 นาที' },
    '1d': { yahoo: '1d', seconds: 86400, intraday: false, maxDays: Infinity, fetchDays: null, label: 'รายวัน' },
    '1wk': { yahoo: '1wk', seconds: 604800, intraday: false, maxDays: Infinity, fetchDays: null, label: 'รายสัปดาห์' },
    '1mo': { yahoo: '1mo', seconds: 2592000, intraday: false, maxDays: Infinity, fetchDays: null, label: 'รายเดือน' }
});
// visible window in calendar days (ytd and 1d are resolved against the last bar)
const RANGES = Object.freeze({ '1d': 1, '5d': 5, '1mo': 31, '3mo': 93, '6mo': 186, 'ytd': null, '1y': 365, '2y': 730, '5y': 1825, 'max': 36500 });
const MAX_DAILY_RANGE_DAYS = 1825; // 5y of daily bars; anything longer must use weekly bars
const MIN_BARS_DAILY = { '1d': 20, '1wk': 20 };

const CUSTOM_UNITS = Object.freeze({ d: { max: 30, label: 'วันซื้อขาย' }, wk: { max: 52, label: 'สัปดาห์' }, mo: { max: 120, label: 'เดือน' }, y: { max: 10, label: 'ปี' } });
function describeInterval(interval) {
    const calendar = /^(\d{1,4})(d|wk|mo|y)$/.exec(String(interval));
    if (calendar && interval !== '1d') {
        const count = Number(calendar[1]), unit = calendar[2];
        if (count < 1 || count > CUSTOM_UNITS[unit].max) return null;
        return { ...INTERVALS['1d'], sourceInterval: '1d', derived: true, calendarUnit: unit, calendarCount: count,
            label: count + ' ' + CUSTOM_UNITS[unit].label, minRangeDays: unit === 'd' ? 31 : unit === 'y' ? 365 : 150 };
    }
    if (Object.prototype.hasOwnProperty.call(INTERVALS, interval)) return { ...INTERVALS[interval], sourceInterval: interval, derived: false };
    const match = /^(\d{1,4})(m|h)$/.exec(String(interval));
    if (!match) return null;
    const minutes = Number(match[1]) * (match[2] === 'h' ? 60 : 1);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) return null;
    // Prefer deeper source history, then the largest compatible divisor within that history limit.
    const base = ['1h', '90m', '30m', '15m', '5m', '2m', '1m'].find((key) => minutes * 60 % INTERVALS[key].seconds === 0);
    const cfg = INTERVALS[base];
    return { ...cfg, seconds: minutes * 60, sourceInterval: base, derived: minutes * 60 !== cfg.seconds,
        label: match[2] === 'h' ? Number(match[1]) + ' ชั่วโมง' : minutes + ' นาที' };
}

function catalog() {
    return { sources: Object.keys(INTERVALS).map((id) => { const cfg = describeInterval(id); return { id, ...cfg, maxDays: Number.isFinite(cfg.maxDays) ? cfg.maxDays : null }; }),
        presets: ['1m', '2m', '3m', '5m', '10m', '15m', '30m', '45m', '1h', '90m', '2h', '4h', '1d', '2d', '3d', '1wk', '2wk', '1mo', '3mo', '6mo', '1y'],
        customUnits: CUSTOM_UNITS, customMaxMinutes: 1440, rangeDays: RANGES, dailyMaxDays: MAX_DAILY_RANGE_DAYS, multiPeriodMinDays: 150 };
}

function rangeDays(range, asOfMs) {
    if (range === 'ytd') {
        const d = new Date(asOfMs);
        return Math.max(1, Math.ceil((asOfMs - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86400000) + 1);
    }
    return RANGES[range];
}

// Validates a combination; returns { ok, interval, range, error } where error explains the data limit in Thai.
function resolve(intervalIn, rangeIn, now = Date.now()) {
    const interval = intervalIn || '1d', range = rangeIn || '6mo';
    const cfg = describeInterval(interval);
    if (!cfg) return { ok: false, error: 'จำนวนกรอบเวลาเกินขอบเขตที่รองรับ (นาที/ชั่วโมง/วัน/สัปดาห์/เดือน/ปี)' };
    if (!Object.prototype.hasOwnProperty.call(RANGES, range)) return { ok: false, error: 'Unsupported range' };
    const days = rangeDays(range, now);
    if (cfg.intraday && days > cfg.maxDays) return { ok: false, error: `กรอบ ${cfg.label} ย้อนหลังได้ไม่เกิน ${cfg.maxDays} วัน (ข้อจำกัดของแหล่งข้อมูล)` };
    if (interval === '1d' && (days > MAX_DAILY_RANGE_DAYS || range === '1d' || range === '5d')) return { ok: false, error: 'กรอบรายวันใช้กับช่วง 1 เดือนถึง 5 ปี' };
    if (cfg.calendarUnit && days < cfg.minRangeDays) return { ok: false, error: 'ช่วงย้อนหลังสั้นเกินไปสำหรับกรอบ ' + cfg.label }; 
    return { ok: true, interval, range, cfg, days };
}

// Calendar days of history to request so indicators (EMA200, swing zones) are warm before the visible window.
function fetchSpanDays(interval, days) {
    const cfg = describeInterval(interval);
    if (cfg.intraday) return cfg.fetchDays;
    if (cfg.calendarUnit) return 36500;
    if (interval === '1wk') return Math.min(36500, Math.max(days + 4200, 4400));
    if (interval === '1mo') return Math.min(36500, Math.max(days + 8400, 8800));
    return days + 420;
}

const finite = (v) => v !== null && v !== undefined && Number.isFinite(Number(v));

// Intraday rows: { date: Date|string|number, open, high, low, close, volume } -> sorted unique epoch-second bars.
function normalizeIntraday(rows) {
    const byTime = new Map();
    for (const r of Array.isArray(rows) ? rows : []) {
        const t = r && r.date !== undefined && r.date !== null ? new Date(r.date).getTime() : NaN;
        if (!Number.isFinite(t)) continue;
        const open = Number(r.open), high = Number(r.high), low = Number(r.low), close = Number(r.close);
        if (![open, high, low, close].every((v) => Number.isFinite(v) && v > 0)) continue;
        if (high < Math.max(open, close) - 1e-9 || low > Math.min(open, close) + 1e-9) continue;
        const vol = Number(r.volume);
        byTime.set(Math.floor(t / 1000), { time: Math.floor(t / 1000), open, high, low, close, volume: finite(r.volume) && vol >= 0 ? vol : null });
    }
    return [...byTime.values()].sort((a, b) => a.time - b.time);
}

const dateFormatters = new Map();
function sessionDateKey(time, timezone = 'UTC') {
    if (!dateFormatters.has(timezone)) {
        dateFormatters.set(timezone, new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }));
        if (dateFormatters.size > 32) dateFormatters.delete(dateFormatters.keys().next().value);
    }
    return dateFormatters.get(timezone).format(new Date(time * 1000));
}

function aggregateIntraday(rows, seconds, timezone) {
    const bars = normalizeIntraday(rows), sessions = new Map();
    for (const bar of bars) { const day = sessionDateKey(bar.time, timezone || 'UTC'); if (!sessions.has(day)) sessions.set(day, []); sessions.get(day).push(bar); }
    const result = [];
    // The fetched first session may start midway through a session; do not infer an opening anchor from it.
    for (const session of [...sessions.values()].slice(1)) {
        const anchor = session[0].time, buckets = new Map();
        for (const bar of session) {
            const t = anchor + Math.floor((bar.time - anchor) / seconds) * seconds;
            const item = buckets.get(t);
            if (!item) buckets.set(t, { date: new Date(t * 1000), open: bar.open, high: bar.high, low: bar.low, close: bar.close, volume: bar.volume, sourceBarCount: 1 });
            else { item.high = Math.max(item.high, bar.high); item.low = Math.min(item.low, bar.low); item.close = bar.close;
                item.volume = item.volume == null || bar.volume == null ? null : item.volume + bar.volume; item.sourceBarCount++; }
        }
        result.push(...buckets.values());
    }
    return result;
}

// Calendar periods use actual exchange-date daily bars. No filler bars or inferred volume.
function aggregateCalendar(rows, cfg) {
    const bars = require('../stockChart').normalizeBars(rows), buckets = new Map();
    const unit = cfg.calendarUnit, count = cfg.calendarCount;
    for (let i = 0; i < bars.length; i++) {
        const b = bars[i], d = new Date(b.time + 'T00:00:00Z'); let key;
        if (unit === 'd') key = bars[Math.floor(i / count) * count].time;
        else if (unit === 'wk') { const anchor = Date.UTC(1970, 0, 5), span = count * 7 * 864e5; key = new Date(anchor + Math.floor((d.getTime() - anchor) / span) * span).toISOString().slice(0, 10); }
        else { const months = unit === 'y' ? count * 12 : count, index = d.getUTCFullYear() * 12 + d.getUTCMonth(), start = Math.floor(index / months) * months; key = new Date(Date.UTC(Math.floor(start / 12), start % 12, 1)).toISOString().slice(0, 10); }
        const item = buckets.get(key);
        if (!item) buckets.set(key, { date: key, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume, lastObservedDate: b.time, sourceBarCount: 1 });
        else { item.high = Math.max(item.high, b.high); item.low = Math.min(item.low, b.low); item.close = b.close; item.volume = item.volume == null || b.volume == null ? null : item.volume + b.volume; item.lastObservedDate = b.time; item.sourceBarCount++; }
    }
    const out = [...buckets.values()];
    // Do not present a fetched/listing fragment as a full initial calendar period.
    if (unit !== 'd' && out.length && out[0].date < bars[0].time) out.shift();
    return out;
}

// Completion is separate from OHLCV validity: an observed candle may still be forming.
function markBarCompletion(rows, cfg, meta = {}, timezone = 'UTC', now = Date.now()) {
    const today = sessionDateKey(Math.floor(now / 1000), timezone);
    const endValue = meta.currentTradingPeriod?.regular?.end;
    const endMs = typeof endValue === 'number' ? endValue * 1000 : new Date(endValue).getTime();
    const endDay = Number.isFinite(endMs) ? sessionDateKey(Math.floor(endMs / 1000), timezone) : null;
    const dailyClosed = (day) => day < today || (day === today && endDay === day && now >= endMs);
    return rows.map((row) => {
        let isClosed = false;
        if (cfg.intraday) {
            const start = new Date(row.date).getTime();
            if (Number.isFinite(start)) {
                const day = sessionDateKey(Math.floor(start / 1000), timezone);
                const boundary = endDay === day ? Math.min(start + cfg.seconds * 1000, endMs) : start + cfg.seconds * 1000;
                isClosed = day < today || (day === today && now >= boundary);
            }
        } else if (!cfg.calendarUnit) isClosed = dailyClosed(String(row.date).slice(0, 10));
        else if (cfg.calendarUnit === 'd') isClosed = row.sourceBarCount >= cfg.calendarCount && dailyClosed(row.lastObservedDate);
        else {
            const next = new Date(row.date + 'T00:00:00Z');
            if (cfg.calendarUnit === 'wk') next.setUTCDate(next.getUTCDate() + cfg.calendarCount * 7);
            else next.setUTCMonth(next.getUTCMonth() + cfg.calendarCount * (cfg.calendarUnit === 'y' ? 12 : 1));
            isClosed = Number.isFinite(next.getTime()) && today >= next.toISOString().slice(0, 10);
        }
        return { ...row, isClosed: Boolean(isClosed) };
    });
}

const cache = new Map();
function remember(key, ttl, fn) {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.t < ttl) return Promise.resolve(hit.v);
    return Promise.resolve().then(fn).then((v) => {
        cache.set(key, { t: Date.now(), v });
        if (cache.size > 300) cache.delete(cache.keys().next().value);
        return v;
    });
}

// Intraday, daily and weekly bars straight from Yahoo's chart endpoint. Returns { rows, timezone }.
async function loadBars(yf, symbol, interval, range, now = Date.now()) {
    const r = resolve(interval, range, now);
    if (!r.ok) throw new RangeError(r.error);
    const cfg = r.cfg;
    const span = fetchSpanDays(interval, r.days);
    const stamp = cfg.intraday ? Math.floor(now / 30000) : Math.floor(now / 600000);
    const key = `tf:${symbol}:${interval}:${span}:${stamp}`;
    return remember(key, cfg.intraday ? 30000 : 600000, async () => {
        const period1 = cfg.calendarUnit ? new Date('1970-01-01T00:00:00Z') : new Date(now - span * 864e5);
        const req = { period1, interval: cfg.yahoo };
        if (cfg.intraday) req.includePrePost = false; // regular session only, like the default TradingView chart
        const c = await yf.chart(symbol, req, { validateResult: false });
        const timezone = (c.meta && (c.meta.exchangeTimezoneName || c.meta.timezone)) || 'UTC';
        const rows = (c.quotes || []).filter((q) => q && q.date && finite(q.close)).map((q) => ({ date: cfg.intraday ? q.date : sessionDateKey(Math.floor(new Date(q.date).getTime() / 1000), timezone), open: q.open, high: q.high, low: q.low, close: q.close, volume: q.volume }));

        const aggregated = cfg.calendarUnit ? aggregateCalendar(rows, cfg) : cfg.derived ? aggregateIntraday(rows, cfg.seconds, timezone) : rows;
        const completed = markBarCompletion(aggregated, cfg, c.meta || {}, timezone, now);
        return { rows: completed, timezone,
            timeframe: { interval, label: cfg.label, sourceInterval: cfg.sourceInterval, sourceLabel: INTERVALS[cfg.sourceInterval].label,
                derived: cfg.derived, lastBarClosed: completed.length ? completed[completed.length - 1].isClosed : null,
                completionPolicy: 'elapsed_interval_or_regular_close; calendar_period_boundary; multi_day_source_count',
                maxHistoryDays: Number.isFinite(cfg.maxDays) ? cfg.maxDays : null,
                aggregation: cfg.calendarUnit ? 'exchange_calendar_daily_ohlcv' : cfg.derived ? 'observed_regular_session_ohlcv' : 'provider_native',
                notice: cfg.calendarUnit ? 'รวม OHLCV จากแท่งรายวันจริง; หลายวันนับวันซื้อขาย สัปดาห์/เดือน/ปีจัดตามปฏิทินตลาด; ประวัติเริ่มปี 1970 หรือวันแรกที่แหล่งข้อมูลมี ตัดงวดปฏิทินแรกที่ไม่ครบออก และแท่งปัจจุบันอาจยังไม่ปิด' : cfg.derived ? 'รวมแท่งจริงจากกรอบ ' + INTERVALS[cfg.sourceInterval].label + ' ตามวันซื้อขายของตลาด; ตัดวันแรกที่ข้อมูลอาจไม่ครบออก และแท่งล่าสุดอาจยังไม่ปิด' : null } };
    });
}

module.exports = { INTERVALS, RANGES, CUSTOM_UNITS, aggregateCalendar, markBarCompletion, describeInterval, catalog, sessionDateKey, aggregateIntraday, resolve, rangeDays, fetchSpanDays, normalizeIntraday, loadBars, finite };
