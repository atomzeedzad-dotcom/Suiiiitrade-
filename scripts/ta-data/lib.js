'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { once } = require('node:events');
const readline = require('node:readline');
const { finished } = require('node:stream/promises');

function csvCell(value) {
    const raw = value == null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
    return /[",\r\n]/.test(raw) ? `"${raw.replace(/"/g, '""')}"` : raw;
}

function createGzipCsvWriter(destination, header) {
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    const temporary = `${destination}.${process.pid}.${Date.now()}.tmp`;
    const output = fs.createWriteStream(temporary, { flags: 'wx' });
    const gzip = zlib.createGzip({ level: 9, mtime: 0 });
    gzip.on('error', (error) => output.destroy(error));
    gzip.pipe(output);
    let rowCount = 0;
    const headerLine = `${header.map(csvCell).join(',')}\n`;
    let uncompressedBytes = Buffer.byteLength(headerLine);
    let closed = false;
    const completion = finished(output);
    const headerReady = gzip.write(headerLine) ? Promise.resolve() : once(gzip, 'drain').then(() => undefined);

    return {
        get rowCount() { return rowCount; },
        get uncompressedBytes() { return uncompressedBytes; },
        async writeRows(rows) {
            if (closed) throw new Error('Cannot write to a closed gzip CSV writer');
            await headerReady;
            for (const row of rows) {
                const value = `${row.map(csvCell).join(',')}\n`;
                uncompressedBytes += Buffer.byteLength(value);
                if (!gzip.write(value)) await once(gzip, 'drain');
                rowCount++;
            }
        },
        async close() {
            if (closed) return;
            closed = true;
            try {
                await headerReady;
                gzip.end();
                await completion;
                await fs.promises.rename(temporary, destination);
            } catch (error) {
                gzip.destroy(error);
                output.destroy(error);
                await fs.promises.rm(temporary, { force: true });
                throw error;
            }
        },
        async abort() {
            closed = true;
            gzip.destroy();
            output.destroy();
            await completion.catch(() => {});
            await fs.promises.rm(temporary, { force: true });
        }
    };
}

async function forEachGzipCsvRow(file, parseRow, visit) {
    const input = fs.createReadStream(file).pipe(zlib.createGunzip());
    const lines = readline.createInterface({ input, crlfDelay: Infinity });
    let header = null;
    try {
        for await (const line of lines) {
            const cells = parseRow(line);
            if (header === null) { header = cells; continue; }
            const row = Object.fromEntries(header.map((key, index) => [key, cells[index]]));
            await visit(row, header);
        }
    } catch (error) {
        lines.close();
        input.destroy();
        throw error;
    }
    return header;
}

function stableStringify(value) {
    if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
    if (value && typeof value === 'object') {
        return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
    }
    return JSON.stringify(value);
}

function checksumRaw(value) {
    return crypto.createHash('sha256').update(stableStringify(value)).digest('hex');
}

function fileNameForSymbol(symbol) {
    const safe = String(symbol).replace(/[^A-Za-z0-9._^-]/g, '_').replace(/\.{2,}/g, '.');
    if (!safe || safe === '.' || safe === '..') throw new TypeError('Invalid symbol for data filename');
    return `${safe}.json`;
}

function purgedCutoffIndex(firstValidationIndex, purgeSessions) {
    if (!Number.isInteger(firstValidationIndex) || firstValidationIndex < 0 || !Number.isInteger(purgeSessions) || purgeSessions < 0) {
        throw new RangeError('Validation index and purge sessions must be non-negative integers');
    }
    return firstValidationIndex <= purgeSessions ? -1 : firstValidationIndex - purgeSessions - 1;
}

function hasFullForwardHorizon(eventIndex, lastIndexInPeriod, horizon) {
    return Number.isInteger(eventIndex) && Number.isInteger(lastIndexInPeriod) && Number.isInteger(horizon)
        && eventIndex >= 0 && horizon >= 0 && eventIndex + horizon <= lastIndexInPeriod;
}

function parseDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const time = Date.parse(`${value}T00:00:00Z`);
    if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== value) return null;
    return time;
}

function weekdayCountBetween(startTime, endTime) {
    let count = 0;
    for (let time = startTime + 864e5; time < endTime; time += 864e5) {
        const day = new Date(time).getUTCDay();
        if (day !== 0 && day !== 6) count++;
    }
    return count;
}

function validateBars(symbol, bars, events = {}) {
    const rows = Array.isArray(bars) ? bars : [];
    const issues = [];
    const seenDates = new Set();
    let previousDate = null;
    let previousClose = null;
    const splitDates = new Set((events.splits || []).map((event) => event && event.date).filter(Boolean));
    const add = (type, index, details = {}) => issues.push({ type, symbol, index, date: rows[index] && rows[index].date || null, ...details });

    rows.forEach((row, index) => {
        const dateTime = parseDate(row && row.date);
        if (dateTime === null) add('invalid_date', index, { value: row && row.date == null ? null : row.date });
        else {
            if (seenDates.has(row.date)) add('duplicate_date', index);
            seenDates.add(row.date);
            if (previousDate !== null && dateTime <= previousDate.time) add('non_monotonic_date', index, { previousDate: previousDate.value });
            if (previousDate !== null && dateTime > previousDate.time) {
                const weekdays = weekdayCountBetween(previousDate.time, dateTime);
                if (weekdays > 5) add('gap_over_five_weekdays', index, { from: previousDate.value, weekdayGap: weekdays });
            }
            previousDate = { time: dateTime, value: row.date };
        }

        const prices = ['open', 'high', 'low', 'close'];
        for (const field of prices) {
            const value = Number(row && row[field]);
            if (row == null || row[field] == null || !Number.isFinite(value)) add('invalid_price', index, { field, value: row && row[field] });
            else if (value <= 0) add('non_positive_price', index, { field, value });
        }
        if (row && row.adjClose != null) {
            const adjusted = Number(row.adjClose);
            if (!Number.isFinite(adjusted)) add('invalid_price', index, { field: 'adjClose', value: row.adjClose });
            else if (adjusted <= 0) add('non_positive_price', index, { field: 'adjClose', value: adjusted });
        }

        const high = Number(row && row.high), low = Number(row && row.low);
        if (Number.isFinite(high) && Number.isFinite(low) && high < low) add('high_below_low', index, { high, low });
        const open = Number(row && row.open), close = Number(row && row.close);
        if ([open, high, low, close].every(Number.isFinite) && (open > high || open < low || close > high || close < low)) {
            add('ohlc_outside_range', index, { open, high, low, close });
        }
        if (row && row.volume == null) add('missing_volume', index);
        else if (Number(row.volume) === 0) add('zero_volume', index);
        else if (!Number.isFinite(Number(row.volume)) || Number(row.volume) < 0) add('invalid_volume', index, { volume: row.volume });

        if (dateTime !== null && splitDates.has(row.date) && previousClose !== null && Number.isFinite(close) && previousClose > 0) {
            const movePct = (close / previousClose - 1) * 100;
            if (Math.abs(movePct) > 40) add('split_day_jump_over_40_percent', index, { movePct });
        }
        if (Number.isFinite(close)) previousClose = close;
    });

    const counts = issues.reduce((out, issue) => { out[issue.type] = (out[issue.type] || 0) + 1; return out; }, {});
    return { symbol, bars: rows.length, issueCount: issues.length, counts, issues };
}

module.exports = { checksumRaw, createGzipCsvWriter, fileNameForSymbol, forEachGzipCsvRow, hasFullForwardHorizon, parseDate, purgedCutoffIndex, validateBars };
