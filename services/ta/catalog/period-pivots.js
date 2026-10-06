'use strict';

const PERIODS = new Map([
    ['day', 'daily'], ['daily', 'daily'],
    ['week', 'weekly'], ['weekly', 'weekly'],
    ['month', 'monthly'], ['monthly', 'monthly']
]);

function normalizePeriod(period) {
    const normalized = PERIODS.get(String(period || '').toLowerCase());
    if (!normalized) throw new RangeError('period must be daily, weekly, or monthly');
    return normalized;
}

function parseDate(value, label) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        throw new TypeError(`${label} must be an ISO date in YYYY-MM-DD form`);
    }
    const date = new Date(`${value}T00:00:00.000Z`);
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
        throw new RangeError(`${label} must be a valid calendar date`);
    }
    return date;
}

function bucketKey(date, period) {
    if (period === 'daily') return date;
    if (period === 'monthly') return date.slice(0, 7);
    const monday = parseDate(date, 'bar.date');
    const daysSinceMonday = (monday.getUTCDay() + 6) % 7;
    monday.setUTCDate(monday.getUTCDate() - daysSinceMonday);
    return monday.toISOString().slice(0, 10);
}

function readBar(bar, index) {
    if (!bar || typeof bar !== 'object') throw new TypeError(`bars[${index}] must be an OHLC bar`);
    parseDate(bar.date, `bars[${index}].date`);
    const ohlc = Object.fromEntries(['open', 'high', 'low', 'close'].map((key) => [key, Number(bar[key])]));
    if (!Object.values(ohlc).every(Number.isFinite)) throw new TypeError(`bars[${index}] must have finite OHLC values`);
    if (ohlc.high < Math.max(ohlc.open, ohlc.close, ohlc.low) || ohlc.low > Math.min(ohlc.open, ohlc.close, ohlc.high)) {
        throw new RangeError(`bars[${index}] has inconsistent OHLC values`);
    }
    return { ...ohlc, date: bar.date, inputIndex: index };
}

function aggregateCompletedPeriods(bars, period, { asOfDate } = {}) {
    if (!Array.isArray(bars)) throw new TypeError('bars must be an array');
    const normalizedPeriod = normalizePeriod(period);
    const parsed = bars.map(readBar).sort((a, b) => a.date.localeCompare(b.date) || a.inputIndex - b.inputIndex);
    const activeKey = asOfDate == null ? null : bucketKey(asOfDate, normalizedPeriod);
    if (asOfDate != null) parseDate(asOfDate, 'asOfDate');
    const groups = new Map();
    for (const bar of parsed) {
        const key = bucketKey(bar.date, normalizedPeriod);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(bar);
    }
    const entries = [...groups.entries()];
    const trailingKey = entries.at(-1)?.[0];
    return entries
        .filter(([key]) => activeKey == null ? key !== trailingKey : key < activeKey)
        .map(([key, group]) => {
            const first = group[0], last = group.at(-1);
            const sourcePeriodStartDate = first.date, sourcePeriodEndDate = last.date;
            return {
                period: normalizedPeriod,
                periodKey: key,
                sourcePeriodStartDate,
                sourcePeriodEndDate,
                confirmedAtDate: sourcePeriodEndDate,
                open: first.open,
                high: Math.max(...group.map((bar) => bar.high)),
                low: Math.min(...group.map((bar) => bar.low)),
                close: last.close
            };
        });
}

function currentPeriodOpen(bars, period, asOfDate) {
    if (!Array.isArray(bars)) throw new TypeError('bars must be an array');
    const normalizedPeriod = normalizePeriod(period);
    const referenceDate = asOfDate ?? bars.at(-1)?.date;
    if (referenceDate == null) return { status: 'insufficient_history', period: normalizedPeriod, open: null, sourceDate: null };
    parseDate(referenceDate, 'asOfDate');
    const referenceKey = bucketKey(referenceDate, normalizedPeriod);
    const current = bars.map(readBar)
        .filter((bar) => bar.date <= referenceDate && bucketKey(bar.date, normalizedPeriod) === referenceKey)
        .sort((a, b) => a.date.localeCompare(b.date) || a.inputIndex - b.inputIndex)[0];
    if (!current) return { status: 'missing_current_period_open', period: normalizedPeriod, open: null, sourceDate: null };
    return { status: 'available', period: normalizedPeriod, open: current.open, sourceDate: current.date };
}

function buildPreviousPeriodLevels(bars, period, options = {}) {
    const normalizedPeriod = normalizePeriod(period);
    const completed = aggregateCompletedPeriods(bars, normalizedPeriod, options);
    const previous = completed.at(-1);
    if (!previous) {
        return { status: 'insufficient_history', period: normalizedPeriod, levels: null, sourcePeriodStartDate: null, sourcePeriodEndDate: null, confirmedAtDate: null };
    }
    return {
        status: 'available',
        ...previous,
        levels: { O: previous.open, H: previous.high, L: previous.low, C: previous.close }
    };
}

function buildPivotLevels(previousOhlc, family, { currentOpen } = {}) {
    const normalizedFamily = String(family || '').toLowerCase();
    if (!['classic', 'woodie', 'camarilla', 'fibonacci', 'demark'].includes(normalizedFamily)) {
        throw new RangeError('family must be classic, woodie, camarilla, fibonacci, or demark');
    }
    if (!previousOhlc || typeof previousOhlc !== 'object') throw new TypeError('previousOhlc is required');
    const open = Number(previousOhlc.open), high = Number(previousOhlc.high), low = Number(previousOhlc.low), close = Number(previousOhlc.close);
    if (![open, high, low, close].every(Number.isFinite)) throw new TypeError('previousOhlc must have finite OHLC values');
    if (high < Math.max(open, close, low) || low > Math.min(open, close, high)) throw new RangeError('previousOhlc has inconsistent OHLC values');

    if (!(low > 0)) throw new RangeError('previousOhlc.low must be positive');
    const range = high - low;
    const classicPivot = (high + low + close) / 3;
    let levels;
    if (normalizedFamily === 'classic') {
        levels = {
            P: classicPivot,
            R1: 2 * classicPivot - low,
            S1: 2 * classicPivot - high,
            R2: classicPivot + range,
            S2: classicPivot - range,
            R3: classicPivot + 2 * range,
            S3: classicPivot - 2 * range,
            R4: classicPivot + 3 * range,
            S4: classicPivot - 3 * range
        };
    } else if (normalizedFamily === 'woodie') {
        if (currentOpen == null || !Number.isFinite(Number(currentOpen))) throw new TypeError('currentOpen is required for Woodie pivots');
        const pivot = (high + low + 2 * Number(currentOpen)) / 4;
        const r3 = high + 2 * (pivot - low), s3 = low - 2 * (high - pivot);
        levels = {
            P: pivot,
            R1: 2 * pivot - low,
            S1: 2 * pivot - high,
            R2: pivot + range,
            S2: pivot - range,
            R3: r3,
            S3: s3,
            R4: r3 + range,
            S4: s3 - range
        };
    } else if (normalizedFamily === 'camarilla') {
        levels = { P: classicPivot };
        [12, 6, 4, 2].forEach((divisor, index) => {
            const offset = range * 1.1 / divisor;
            levels[`R${index + 1}`] = close + offset;
            levels[`S${index + 1}`] = close - offset;
        });
        levels.R5 = high / low * close;
        levels.S5 = close - (levels.R5 - close);
    } else if (normalizedFamily === 'fibonacci') {
        levels = { P: classicPivot };
        [0.382, 0.618, 1].forEach((ratio, index) => {
            const offset = range * ratio;
            levels[`R${index + 1}`] = classicPivot + offset;
            levels[`S${index + 1}`] = classicPivot - offset;
        });
    } else {
        const x = close < open ? high + 2 * low + close : close > open ? 2 * high + low + close : high + low + 2 * close;
        levels = { P: x / 4, R1: x / 2 - low, S1: x / 2 - high };
    }

    return {
        family: normalizedFamily,
        pivot: levels.P ?? null,
        levels,
        period: previousOhlc.period ?? null,
        sourcePeriodStartDate: previousOhlc.sourcePeriodStartDate ?? previousOhlc.date ?? null,
        sourcePeriodEndDate: previousOhlc.sourcePeriodEndDate ?? previousOhlc.date ?? null,
        confirmedAtDate: previousOhlc.confirmedAtDate ?? previousOhlc.sourcePeriodEndDate ?? previousOhlc.date ?? null
    };
}

module.exports = { aggregateCompletedPeriods, buildPivotLevels, buildPreviousPeriodLevels, currentPeriodOpen };
