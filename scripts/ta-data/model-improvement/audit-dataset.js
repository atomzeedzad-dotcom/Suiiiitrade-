'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');

const { sha256File } = require('./freeze-protocol');

const BASE_DIRECTORY = 'data/ta/incoming/alpaca-sip-multiasset/2026-10-04T14-27-58-250Z';
const EXPANDED_DIRECTORY = 'data/ta/incoming/alpaca-sip-expanded/2026-10-04';
const QUOTE_DIRECTORY = 'data/ta/incoming/alpaca-sip-quotes/2026-10-05T03-21-32-396Z';
const CUTOFF_EXCLUSIVE = '2026-05-12T00:00:00.000Z';
const BAR_MS = 5 * 60 * 1000;
const EXPECTED_SOURCE = Object.freeze({ provider: 'Alpaca', feed: 'sip', timeframe: '5Min', adjustment: 'split' });
const nyFormatter = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});

function readJson(root, relativePath) {
    return JSON.parse(fs.readFileSync(path.resolve(root, relativePath), 'utf8'));
}

function marketClock(timestamp) {
    const epoch = Date.parse(timestamp);
    if (!Number.isFinite(epoch)) throw new TypeError('Invalid ISO timestamp');
    const parts = Object.fromEntries(nyFormatter.formatToParts(new Date(epoch)).map((part) => [part.type, part.value]));
    return { date: `${parts.year}-${parts.month}-${parts.day}`, minute: Number(parts.hour) * 60 + Number(parts.minute) };
}

function buildMarketTrendRegimes(dailyCloses, windowSessions = 200) {
    if (!Array.isArray(dailyCloses) || !Number.isInteger(windowSessions) || windowSessions < 1) {
        throw new TypeError('Market trend regimes require ordered daily closes and a positive integer window');
    }
    const regimes = new Map();
    for (let index = 0; index < dailyCloses.length; index += 1) {
        const current = dailyCloses[index];
        if (!current || typeof current.date !== 'string' || !Number.isFinite(Number(current.close))
            || (index > 0 && current.date <= dailyCloses[index - 1].date)) {
            throw new Error('Daily market closes must have increasing dates and finite close values');
        }
        if (index < windowSessions) {
            regimes.set(current.date, { regime: 'insufficient_history', asOfDate: null, smaWindow: windowSessions });
            continue;
        }
        const prior = dailyCloses.slice(index - windowSessions, index);
        const sma = prior.reduce((sum, row) => sum + Number(row.close), 0) / windowSessions;
        const asOf = dailyCloses[index - 1];
        regimes.set(current.date, {
            regime: Number(asOf.close) > sma ? 'above_prior_sma200' : 'at_or_below_prior_sma200',
            asOfDate: asOf.date,
            smaWindow: windowSessions
        });
    }
    return regimes;
}

function summarizeCoverage(equities, calendarSessionDates = []) {
    const annual = new Map();
    const regimes = new Map();
    const expectedSessionsByYear = new Map();
    for (const date of calendarSessionDates) {
        const year = Number(String(date).slice(0, 4));
        expectedSessionsByYear.set(year, (expectedSessionsByYear.get(year) || 0) + 1);
    }
    for (const equity of equities) {
        for (const [yearText, coverageValue] of Object.entries(equity.byYear || {})) {
            const coverage = typeof coverageValue === 'number' ? { bars: coverageValue, sessions: 0 } : coverageValue;
            const year = Number(yearText);
            if (!Number.isInteger(year) || !Number.isFinite(coverage.bars)) throw new Error('Invalid annual coverage record');
            const row = annual.get(year) || { year, bars: 0, symbolSessionPairs: 0, symbolsWithBars: 0 };
            row.bars += Number(coverage.bars);
            row.symbolSessionPairs += Number(coverage.sessions || 0);
            if (Number(coverage.bars) > 0) row.symbolsWithBars += 1;
            annual.set(year, row);
        }
        for (const [name, coverage] of Object.entries(equity.byRegime || {})) {
            if (!Number.isFinite(coverage.bars)) throw new Error('Invalid market-regime coverage record');
            const row = regimes.get(name) || { regime: name, bars: 0, symbolSessionPairs: 0, symbolsWithBars: 0 };
            row.bars += Number(coverage.bars);
            row.symbolSessionPairs += Number(coverage.sessions || 0);
            if (Number(coverage.bars) > 0) row.symbolsWithBars += 1;
            regimes.set(name, row);
        }
    }
    return {
        byYear: [...annual.values()].sort((a, b) => a.year - b.year).map((row) => expectedSessionsByYear.has(row.year)
            ? { ...row, calendarSessions: expectedSessionsByYear.get(row.year) } : row),
        byRegime: [...regimes.values()].sort((a, b) => a.regime.localeCompare(b.regime))
    };
}

function summarizeQuoteScale(comparisons, tolerance = 0.02) {
    if (!Number.isFinite(tolerance) || tolerance < 0) throw new RangeError('Quote scale tolerance must be nonnegative');
    const bySymbol = new Map();
    for (const comparison of comparisons) {
        if (typeof comparison.symbol !== 'string' || !Number.isFinite(comparison.ratio) || comparison.ratio <= 0) {
            throw new Error('Quote scale comparison is missing a symbol or positive price ratio');
        }
        if (!bySymbol.has(comparison.symbol)) bySymbol.set(comparison.symbol, []);
        bySymbol.get(comparison.symbol).push(comparison);
    }
    return [...bySymbol].sort(([a], [b]) => a.localeCompare(b)).map(([symbol, rows]) => {
        const ratios = rows.map((row) => row.ratio).sort((a, b) => a - b);
        const middle = Math.floor(ratios.length / 2);
        const median = ratios.length % 2 ? ratios[middle] : (ratios[middle - 1] + ratios[middle]) / 2;
        return {
            symbol,
            sampleRows: rows.length,
            ratioWithinTwoPercent: rows.filter((row) => Math.abs(row.ratio - 1) <= tolerance).length,
            midInsideBarRange: rows.filter((row) => row.midInsideBarRange).length,
            medianRawQuoteToSplitAdjustedCloseRatio: Number(median.toFixed(6))
        };
    });
}

function addSessionCoverage(byYear, byRegime, { date, regime }) {
    const year = date.slice(0, 4);
    if (!byYear[year]) byYear[year] = { bars: 0, sessions: 0, _lastSession: null };
    byYear[year].bars += 1;
    if (byYear[year]._lastSession !== date) {
        byYear[year].sessions += 1;
        byYear[year]._lastSession = date;
    }
    const regimeName = regime || 'unavailable';
    if (!byRegime[regimeName]) byRegime[regimeName] = { bars: 0, sessions: 0, _lastSession: null };
    byRegime[regimeName].bars += 1;
    if (byRegime[regimeName]._lastSession !== date) {
        byRegime[regimeName].sessions += 1;
        byRegime[regimeName]._lastSession = date;
    }
}

function cleanCoverageAccumulator(coverage) {
    return Object.fromEntries(Object.entries(coverage).map(([key, value]) => {
        const { _lastSession, ...clean } = value;
        return [key, clean];
    }));
}

function parseClock(value) {
    const match = /^(\d{1,2}):(\d{2})$/.exec(String(value || ''));
    if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) return null;
    return Number(match[1]) * 60 + Number(match[2]);
}

function validateBarRecord(bar, { symbol, cutoffExclusive = null, sessions = null, expectedSource = EXPECTED_SOURCE } = {}) {
    const errors = [];
    if (!bar || typeof bar !== 'object' || Array.isArray(bar)) return ['malformed_json'];
    if (bar.symbol !== symbol) errors.push('wrong_symbol');
    const epoch = Date.parse(bar.timestamp || '');
    if (!Number.isFinite(epoch) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(bar.timestamp || '')) {
        errors.push('invalid_timestamp');
    } else {
        if (cutoffExclusive && epoch >= Date.parse(cutoffExclusive)) errors.push('at_or_after_cutoff');
        if (sessions) {
            const clock = marketClock(bar.timestamp);
            const session = sessions.get(clock.date);
            const open = parseClock(session?.open);
            const close = parseClock(session?.close);
            if (!session || open == null || close == null || clock.minute < open || clock.minute >= close) {
                errors.push('off_calendar_or_session');
            }
        }
    }
    const values = ['open', 'high', 'low', 'close', 'volume'].map((key) => Number(bar[key]));
    if (!values.every(Number.isFinite)) errors.push('malformed_ohlc');
    else {
        const [open, high, low, close, volume] = values;
        if (!(low > 0) || !(open > 0) || !(close > 0) || high < Math.max(open, close, low)
            || low > Math.min(open, close, high) || volume < 0) errors.push('invalid_ohlc');
    }
    if (!expectedSource || !bar.source || Object.entries(expectedSource).some(([key, value]) => bar.source[key] !== value)) {
        errors.push('wrong_source_metadata');
    }
    return errors;
}

function inspectTimestampTransition(previousTimestamp, currentTimestamp) {
    const previous = Date.parse(previousTimestamp || '');
    const current = Date.parse(currentTimestamp || '');
    if (!Number.isFinite(previous) || !Number.isFinite(current) || current <= previous) {
        return { error: 'duplicate_or_out_of_order', missingIntervals: 0 };
    }
    const delta = current - previous;
    if (delta % BAR_MS !== 0) return { error: 'off_5m_grid', missingIntervals: 0 };
    const sameUtcDate = String(previousTimestamp).slice(0, 10) === String(currentTimestamp).slice(0, 10);
    return { error: null, missingIntervals: sameUtcDate ? Math.max(0, delta / BAR_MS - 1) : 0 };
}

function assertNoQualityErrors(errors, label, ignore = new Set()) {
    const found = Object.entries(errors || {}).filter(([key, value]) => key !== 'bars' && !ignore.has(key) && Number(value) !== 0);
    if (found.length) throw new Error(`${label} QC quality errors: ${JSON.stringify(Object.fromEntries(found))}`);
}

function validateDatasetQc(manifest, qc, kind = 'base') {
    if (!manifest || !qc || qc.result !== 'pass') throw new Error(`${kind} QC did not pass`);
    if (kind === 'base') {
        if (qc.datasetSha256 !== manifest.dataSha256 || qc.calendarSha256 !== manifest.calendarSha256) {
            throw new Error('Base QC manifest hash mismatch');
        }
        assertNoQualityErrors(qc.quality, 'Base');
        if (qc.rowsChecked !== qc.quality?.bars || !qc.rowsChecked) throw new Error('Base QC row count mismatch');
        const manifestYears = new Map((manifest.stats?.perYear || []).map((item) => [item.year, item]));
        for (const item of qc.perYear || []) {
            const expected = manifestYears.get(item.year);
            if (!expected || expected.bars !== item.bars || expected.sha256 !== item.sha256) {
                throw new Error('Base QC per-year manifest hash or count mismatch: ' + item.year);
            }
        }
        return { rows: qc.rowsChecked, symbols: manifest.symbols.length, sessions: manifest.coverage?.calendarSessions ?? null };
    }
    if (kind === 'expanded') {
        const summary = qc.summary || {};
        assertNoQualityErrors(summary, 'Expanded', new Set(['symbols', 'rows']));
        if (summary.symbols !== manifest.symbols?.length || summary.rows !== manifest.totals?.rthBars) {
            throw new Error('Expanded QC row or symbol count mismatch');
        }
        const qcBySymbol = new Map((qc.perSymbol || []).map((item) => [item.symbol, item]));
        for (const item of manifest.symbols || []) {
            const check = qcBySymbol.get(item.symbol);
            if (!check || check.sha256Matches !== true || check.bars !== item.bars || check.manifestBars !== item.bars
                || Object.values(check.errors || {}).some((value) => Number(value) !== 0)) {
                throw new Error('Expanded per-symbol QC/hash mismatch: ' + item.symbol);
            }
        }
        return { rows: summary.rows, symbols: summary.symbols, sessions: qc.calendarSessions };
    }
    throw new RangeError('Unknown QC report type: ' + kind);
}

function buildCalendar(calendarRows) {
    if (!Array.isArray(calendarRows) || !calendarRows.length) throw new Error('Exchange calendar is empty');
    const sessions = new Map();
    for (const row of calendarRows) {
        const open = parseClock(row.open), close = parseClock(row.close);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date || '') || open == null || close == null || close <= open
            || sessions.has(row.date)) throw new Error('Exchange calendar contains invalid or duplicate sessions');
        sessions.set(row.date, { date: row.date, open: row.open, close: row.close });
    }
    return sessions;
}

function sourceSnapshotMap(snapshot) {
    return new Map((snapshot?.files || []).map((item) => [item.path, item]));
}

function verifySnapshotFiles(root, snapshot, predicate) {
    const entries = (snapshot?.files || []).filter((item) => predicate(item.path));
    if (!entries.length) throw new Error('Source snapshot is missing required data files');
    for (const entry of entries) {
        const currentHash = sha256File(path.resolve(root, entry.path));
        if (currentHash !== entry.sha256) throw new Error('Frozen data source changed after protocol freeze: ' + entry.path);
        if (entry.manifestSha256 && currentHash.toLowerCase() !== entry.manifestSha256.toLowerCase()) {
            throw new Error('Frozen data source no longer matches manifest: ' + entry.path);
        }
    }
    return { files: entries.length, bytes: entries.reduce((sum, item) => sum + item.bytes, 0) };
}

async function auditOldDevelopmentPartitions(root, baseManifest, sessions, snapshot) {
    const rootDirectory = path.join(root, BASE_DIRECTORY);
    const inputHashes = new Map(baseManifest.symbols.map((item) => [item.symbol, crypto.createHash('sha256')]));
    const stats = new Map(baseManifest.symbols.map((item) => [item.symbol, {
        symbol: item.symbol, bars: 0, firstTimestamp: null, lastTimestamp: null,
        missingSameDayIntervals: 0, byYear: Object.create(null), byRegime: Object.create(null)
    }]));
    const lastBySymbol = new Map();
    const cutoff = Date.parse(CUTOFF_EXCLUSIVE);
    const expectedMetadata = EXPECTED_SOURCE;
    let invalidJson = 0, invalidBars = 0, timestampErrors = 0, offSession = 0, postCutoff = 0;
    let inputLines = 0;
    const sessionDates = sessions;
    for (const file of baseManifest.files.filter((name) => /^bars-\d{4}\.jsonl$/.test(name)).sort()) {
        const input = fs.createReadStream(path.join(rootDirectory, file), { encoding: 'utf8' });
        const lines = readline.createInterface({ input, crlfDelay: Infinity });
        for await (const line of lines) {
            if (!line) continue;
            inputLines++;
            let bar;
            try { bar = JSON.parse(line); } catch { invalidJson++; continue; }
            const epoch = Date.parse(bar.timestamp || '');
            if (!Number.isFinite(epoch)) { timestampErrors++; continue; }
            if (epoch >= cutoff) { postCutoff++; break; }
            const previous = lastBySymbol.get(bar.symbol);
            const transition = previous ? inspectTimestampTransition(previous, bar.timestamp) : { error: null, missingIntervals: 0 };
            if (transition.error) { timestampErrors++; continue; }
            const errors = validateBarRecord(bar, { symbol: bar.symbol, cutoffExclusive: CUTOFF_EXCLUSIVE,
                sessions: sessionDates, expectedSource: expectedMetadata });
            if (errors.includes('off_calendar_or_session')) offSession++;
            if (errors.some((error) => !['off_calendar_or_session'].includes(error))) invalidBars++;
            if (errors.length) continue;
            const hash = inputHashes.get(bar.symbol), record = stats.get(bar.symbol);
            if (!hash || !record) throw new Error('Unexpected symbol in original base input: ' + bar.symbol);
            hash.update(line + '\n');
            record.bars++;
            record.firstTimestamp ||= bar.timestamp;
            record.lastTimestamp = bar.timestamp;
            record.missingSameDayIntervals += transition.missingIntervals;
            const sessionDate = bar.timestamp.slice(0, 10);
            const marketRegime = sessions.marketRegimes?.get(sessionDate)?.regime;
            addSessionCoverage(record.byYear, record.byRegime, { date: sessionDate, regime: marketRegime });
            lastBySymbol.set(bar.symbol, bar.timestamp);
        }
    }
    if (invalidJson || invalidBars || timestampErrors || offSession) {
        throw new Error(`Derived development source rows failed QC: ${JSON.stringify({ invalidJson, invalidBars, timestampErrors, offSession })}`);
    }
    const snapshotByPath = sourceSnapshotMap(snapshot);
    for (const [symbol, hash] of inputHashes) {
        const filePath = `${EXPANDED_DIRECTORY}/symbols-development/${symbol}.jsonl`;
        const expected = hash.digest('hex');
        const frozenFile = snapshotByPath.get(filePath);
        if (!frozenFile || expected !== frozenFile.sha256) throw new Error('Derived cutoff partition differs from original bars: ' + symbol);
    }
    return { sourceRowsReadBeforeCutoff: [...stats.values()].reduce((sum, row) => sum + row.bars, 0),
        annualInputLinesRead: inputLines, rowsAtOrAfterCutoffSkipped: postCutoff,
        invalidJson, invalidBars, timestampErrors, offSession,
        symbols: [...stats.values()].map((row) => ({ ...row, byYear: cleanCoverageAccumulator(row.byYear),
            byRegime: cleanCoverageAccumulator(row.byRegime) })) };
}

async function summarizeSymbolPrefix(filePath, symbol, cutoffExclusive, marketRegimes = null) {
    const input = fs.createReadStream(filePath, { encoding: 'utf8' });
    const lines = readline.createInterface({ input, crlfDelay: Infinity });
    const cutoff = Date.parse(cutoffExclusive);
    let bars = 0, firstTimestamp = null, lastTimestamp = null, missingSameDayIntervals = 0;
    let timestampErrors = 0, skippedAtOrAfterCutoff = 0;
    const byYear = Object.create(null), byRegime = Object.create(null);
    for await (const line of lines) {
        if (!line) continue;
        const match = /"timestamp"\s*:\s*"([^"\\]+)"/.exec(line);
        const timestamp = match?.[1];
        const epoch = Date.parse(timestamp || '');
        if (!Number.isFinite(epoch)) { timestampErrors++; continue; }
        if (epoch >= cutoff) { skippedAtOrAfterCutoff++; break; }
        if (lastTimestamp) {
            const transition = inspectTimestampTransition(lastTimestamp, timestamp);
            if (transition.error) { timestampErrors++; continue; }
            missingSameDayIntervals += transition.missingIntervals;
        }
        firstTimestamp ||= timestamp;
        lastTimestamp = timestamp;
        bars++;
        const sessionDate = timestamp.slice(0, 10);
        addSessionCoverage(byYear, byRegime, { date: sessionDate, regime: marketRegimes?.get(sessionDate)?.regime });
    }
    if (timestampErrors) throw new Error('Invalid or unordered timestamps in ' + symbol + ' prefix: ' + timestampErrors);
    return { symbol, bars, firstTimestamp, lastTimestamp, missingSameDayIntervals,
        byYear: cleanCoverageAccumulator(byYear), byRegime: cleanCoverageAccumulator(byRegime),
        hasLaterRows: skippedAtOrAfterCutoff > 0 };
}

async function readSpyTrendRegimes(filePath, cutoffExclusive) {
    const input = fs.createReadStream(filePath, { encoding: 'utf8' });
    const lines = readline.createInterface({ input, crlfDelay: Infinity });
    const daily = [];
    let currentDate = null;
    let currentClose = null;
    const cutoff = Date.parse(cutoffExclusive);
    for await (const line of lines) {
        if (!line) continue;
        const timestampMatch = /"timestamp"\s*:\s*"([^"\\]+)"/.exec(line);
        const closeMatch = /"close"\s*:\s*(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(line);
        const timestamp = timestampMatch?.[1];
        const epoch = Date.parse(timestamp || '');
        const close = Number(closeMatch?.[1]);
        if (!Number.isFinite(epoch) || !Number.isFinite(close)) throw new Error('SPY trend audit found a malformed row');
        if (epoch >= cutoff) break;
        const date = timestamp.slice(0, 10);
        if (date !== currentDate) {
            if (currentDate) daily.push({ date: currentDate, close: currentClose });
            currentDate = date;
        }
        currentClose = close;
    }
    if (currentDate) daily.push({ date: currentDate, close: currentClose });
    return { regimes: buildMarketTrendRegimes(daily, 200), sessions: daily.length,
        firstDate: daily[0]?.date || null, lastDate: daily.at(-1)?.date || null,
        definition: 'Coverage-only label for a session: previous regular-session SPY close above its 200-session mean, or at/below it. Uses only completed sessions; first 200 dates are warmup.' };
}

async function auditQuotePriceScale(root, quoteManifest, expandedManifest, baseManifest) {
    const quoteRelative = path.posix.join(QUOTE_DIRECTORY, quoteManifest.output?.file || '');
    if (!quoteManifest.output?.file || !quoteManifest.output?.sha256
        || sha256File(path.resolve(root, quoteRelative)) !== quoteManifest.output.sha256) {
        throw new Error('Historical quote sample does not match its manifest hash');
    }
    const quoteLines = fs.createReadStream(path.resolve(root, quoteRelative), { encoding: 'utf8' });
    const quoteReader = readline.createInterface({ input: quoteLines, crlfDelay: Infinity });
    const sample = [];
    for await (const line of quoteReader) {
        if (!line) continue;
        let row;
        try { row = JSON.parse(line); } catch { throw new Error('Historical quote sample contains invalid JSON'); }
        const quote = row?.quote;
        const quoteEpoch = Date.parse(quote?.t || '');
        if (!row.symbol || !Number.isFinite(quoteEpoch) || !Number.isFinite(Number(quote.bp))
            || !Number.isFinite(Number(quote.ap)) || Number(quote.bp) <= 0 || Number(quote.ap) < Number(quote.bp)) {
            throw new Error('Historical quote sample contains invalid bid/ask data');
        }
        sample.push({ symbol: row.symbol, epoch: quoteEpoch, midpoint: (Number(quote.bp) + Number(quote.ap)) / 2 });
    }
    if (sample.length !== quoteManifest.output.rowCount) throw new Error('Historical quote sample row count disagrees with manifest');
    const requestsBySymbol = new Map();
    for (const row of sample) {
        if (!requestsBySymbol.has(row.symbol)) requestsBySymbol.set(row.symbol, new Set());
        requestsBySymbol.get(row.symbol).add(Math.floor(row.epoch / BAR_MS) * BAR_MS);
    }
    const comparisons = [];
    for (const [symbol, intervals] of requestsBySymbol) {
        const expanded = expandedManifest.symbols.find((item) => item.symbol === symbol);
        const isBase = baseManifest.symbols.some((item) => item.symbol === symbol);
        if (!expanded && !isBase) throw new Error('Quote sample includes a symbol outside the frozen data cohort: ' + symbol);
        const relativePath = expanded
            ? path.posix.join(EXPANDED_DIRECTORY, 'symbols', expanded.file)
            : path.posix.join(EXPANDED_DIRECTORY, 'symbols-development', symbol + '.jsonl');
        const reader = fs.createReadStream(path.resolve(root, relativePath), { encoding: 'utf8' });
        const rows = readline.createInterface({ input: reader, crlfDelay: Infinity });
        const needed = new Set(intervals);
        const bars = new Map();
        for await (const line of rows) {
            if (!line) continue;
            const match = /"timestamp"\s*:\s*"([^"\\]+)"/.exec(line);
            const epoch = Date.parse(match?.[1] || '');
            const slot = Math.floor(epoch / BAR_MS) * BAR_MS;
            if (!needed.has(slot)) continue;
            let bar;
            try { bar = JSON.parse(line); } catch { throw new Error('Matched historical bar contains invalid JSON'); }
            if (bar.symbol !== symbol || bar.source?.adjustment !== 'split' || !(Number(bar.close) > 0)
                || !(Number(bar.low) > 0) || !(Number(bar.high) >= Number(bar.low))) {
                throw new Error('Matched historical bar does not satisfy the split-adjusted price contract: ' + symbol);
            }
            bars.set(slot, bar);
        }
        for (const quote of sample.filter((row) => row.symbol === symbol)) {
            const slot = Math.floor(quote.epoch / BAR_MS) * BAR_MS;
            const bar = bars.get(slot);
            if (!bar) throw new Error('Missing same-interval split-adjusted bar for quote sample: ' + symbol);
            comparisons.push({ symbol, ratio: quote.midpoint / Number(bar.close),
                midInsideBarRange: quote.midpoint >= Number(bar.low) * 0.9995 && quote.midpoint <= Number(bar.high) * 1.0005 });
        }
    }
    const perSymbol = summarizeQuoteScale(comparisons);
    const compatibleRows = perSymbol.reduce((sum, row) => sum + row.ratioWithinTwoPercent, 0);
    const matchedRows = comparisons.length;
    return {
        quoteProvider: quoteManifest.source?.provider || 'Alpaca',
        quoteRows: sample.length,
        matchedSameFiveMinuteIntervalRows: matchedRows,
        symbolCount: requestsBySymbol.size,
        ratioToleranceFraction: 0.02,
        rowsWithinTwoPercentOfSplitAdjustedBarClose: compatibleRows,
        rowsOutsideTwoPercent: matchedRows - compatibleRows,
        perSymbol,
        conclusion: 'Historical quote midpoints are raw event-time prices; split-adjusted bars are on a different price scale for some pre-split events. Do not join quote price levels to adjusted bars without a verified point-in-time split factor. The sample is descriptive and does not validate every historical adjustment.'
    };
}

async function runAudit({ root = path.resolve(__dirname, '../../..'), createdAt = new Date().toISOString() } = {}) {
    const dataRoot = path.join(root, 'data/ta/model-improvement');
    const protocol = readJson(root, 'data/ta/model-improvement/protocol-v1.json');
    const snapshot = readJson(root, 'data/ta/model-improvement/source-snapshot.json');
    if (protocol.status !== 'frozen_for_pilot_before_new_candidate_training' || protocol.dataCutoffExclusive !== CUTOFF_EXCLUSIVE
        || protocol.historicalHoldout?.previouslyEvaluated !== true) throw new Error('No matching frozen protocol; run STF01 before auditing data');
    const manifest = readJson(root, protocol.source.expandedManifest || 'data/ta/incoming/alpaca-sip-expanded/2026-10-04/manifest.json');
    const baseManifest = readJson(root, 'data/ta/incoming/alpaca-sip-multiasset/2026-10-04T14-27-58-250Z/manifest.json');
    const baseQc = readJson(root, BASE_DIRECTORY + '/dataset-qc.json');
    const expandedQc = readJson(root, EXPANDED_DIRECTORY + '/dataset-qc.json');
    const quoteManifest = readJson(root, QUOTE_DIRECTORY + '/manifest.json');
    const baseQcSummary = validateDatasetQc(baseManifest, baseQc, 'base');
    const expandedQcSummary = validateDatasetQc(manifest, expandedQc, 'expanded');
    if (expandedQc.calendarSessions !== 2703) throw new Error('Expanded exchange-calendar session count changed');
    const allSources = verifySnapshotFiles(root, snapshot, (relativePath) => relativePath.startsWith('data/ta/incoming/'));
    const sessionRows = readJson(root, BASE_DIRECTORY + '/calendar.json');
    const sessions = buildCalendar(sessionRows);
    const spyMetadata = manifest.symbols.find((item) => item.symbol === 'SPY');
    if (!spyMetadata) throw new Error('Frozen expanded source is missing the SPY trend benchmark');
    const spyTrend = await readSpyTrendRegimes(path.join(root, EXPANDED_DIRECTORY, 'symbols', spyMetadata.file), CUTOFF_EXCLUSIVE);
    sessions.marketRegimes = spyTrend.regimes;
    const earlyCloseSessions = [...sessions.values()].filter((session) => parseClock(session.close) < 16 * 60).length;

    const baseEquities = baseManifest.symbols.filter((item) => item.group === 'us-listed-equity');
    const newEquities = manifest.symbols.filter((item) => item.group === 'us-listed-equity');
    const equitySymbols = [...baseEquities, ...newEquities].map((item) => item.symbol);
    if (equitySymbols.length !== 70 || new Set(equitySymbols).size !== 70
        || equitySymbols.some((symbol) => !protocol.cohort.symbols.includes(symbol))) {
        throw new Error('Inputs no longer match the frozen 70-equity cohort');
    }
    const oldPartitions = await auditOldDevelopmentPartitions(root, baseManifest, sessions, snapshot);
    const newDevelopmentSymbols = [...newEquities, ...manifest.symbols.filter((item) => item.group === 'market-regime-benchmark-only')];
    const newPrefixRows = [];
    for (const item of newDevelopmentSymbols) {
        newPrefixRows.push(await summarizeSymbolPrefix(path.join(root, EXPANDED_DIRECTORY, 'symbols', item.file), item.symbol,
            CUTOFF_EXCLUSIVE, spyTrend.regimes));
    }
    const newEquityRows = new Map(newPrefixRows.filter((row) => newEquities.some((item) => item.symbol === row.symbol)).map((row) => [row.symbol, row]));
    const equityCoverage = [
        ...oldPartitions.symbols.filter((row) => baseEquities.some((item) => item.symbol === row.symbol))
            .map((row) => ({ symbol: row.symbol, input: 'partitioned_base', barsBeforeCutoff: row.bars, firstTimestamp: row.firstTimestamp,
                lastTimestamp: row.lastTimestamp, sameSessionMissingSlots: row.missingSameDayIntervals, byYear: row.byYear, byRegime: row.byRegime })),
        ...newEquities.map((item) => {
            const row = newEquityRows.get(item.symbol);
            if (!row) throw new Error('No expanded prefix coverage for ' + item.symbol);
            return { symbol: row.symbol, input: 'expanded', barsBeforeCutoff: row.bars, firstTimestamp: row.firstTimestamp,
                lastTimestamp: row.lastTimestamp, sameSessionMissingSlots: row.missingSameDayIntervals, byYear: row.byYear, byRegime: row.byRegime };
        })
    ].sort((a, b) => a.symbol.localeCompare(b.symbol));
    if (equityCoverage.length !== 70) throw new Error('Cutoff coverage does not include exactly 70 equities');
    const contextCoverage = [
        ...oldPartitions.symbols.filter((row) => ['GLD', 'SLV', 'USO'].includes(row.symbol))
            .map((row) => ({ symbol: row.symbol, input: 'partitioned_base', barsBeforeCutoff: row.bars, firstTimestamp: row.firstTimestamp,
                lastTimestamp: row.lastTimestamp, byYear: row.byYear, byRegime: row.byRegime })),
        ...newPrefixRows.filter((row) => row.symbol === 'SPY')
            .map((row) => ({ symbol: row.symbol, input: 'expanded', barsBeforeCutoff: row.bars, firstTimestamp: row.firstTimestamp,
                lastTimestamp: row.lastTimestamp, byYear: row.byYear, byRegime: row.byRegime }))
    ];
    if (contextCoverage.length !== 4) throw new Error('SPY and GLD/SLV/USO causal context coverage is incomplete');
    const quoteScaleAudit = await auditQuotePriceScale(root, quoteManifest, manifest, baseManifest);
    const coverageSummary = summarizeCoverage(equityCoverage, [...sessions.keys()]);

    const result = {
        schemaVersion: 'private-short-term-model-dataset-audit-v1',
        createdAt,
        status: 'pass',
        protocolVersion: protocol.protocolVersion,
        developmentCutoffExclusive: CUTOFF_EXCLUSIVE,
        source: { provider: 'Alpaca', feed: 'sip', timeframe: '5Min', adjustment: 'split', session: 'RTH America/New_York',
            quotePriceScaleJoinedToBars: false,
            quoteScaleAudit: { ...quoteScaleAudit, quotePriceScaleJoinedToBars: false } },
        runtimeSourceParity: {
            endpoint: '/api/technical',
            runtimeBarsProvider: 'Yahoo Finance chart via createYahooClient and timeframes.loadBars',
            researchBarsProvider: 'Alpaca SIP 5Min split-adjusted bars',
            status: 'different_provider_blocks_shadow',
            forecastCurrentlyEnabled: false,
            evidence: 'The route does not set shortTermSourceApproved, whose default is false; artifactIsValidated always returns false until a server-owned verified loader exists.'
        },
        universe: { equities: 70, newExpandedEquities: newEquities.length, originalBaseEquities: baseEquities.length,
            pointInTimeComplete: false, delistedComplete: false },
        qualityControl: {
            baseSourceReport: { ...baseQcSummary, quality: baseQc.quality, reportSha256: sha256File(path.join(root, BASE_DIRECTORY, 'dataset-qc.json')) },
            expandedSourceReport: { ...expandedQcSummary, errors: expandedQc.summary, reportSha256: sha256File(path.join(root, EXPANDED_DIRECTORY, 'dataset-qc.json')) },
            sourceFilesReverified: allSources,
            exchangeCalendar: { rows: sessions.size, earlyCloseSessions, firstDate: sessionRows[0].date, lastDate: sessionRows.at(-1).date,
                daylightSavingHandledWith: 'America/New_York IANA time-zone rules; exchange calendar provides each session open/close.' },
            spyTrendCoverageRegime: { dates: spyTrend.sessions, firstDate: spyTrend.firstDate, lastDate: spyTrend.lastDate,
                historyWindowSessions: 200, definedUsingCompletedPriorSessions: true, definition: spyTrend.definition },
            rebuiltDerivedPartitions: {
                symbols: oldPartitions.symbols.length,
                sourceRowsReadBeforeCutoff: oldPartitions.sourceRowsReadBeforeCutoff,
                inputLinesRead: oldPartitions.annualInputLinesRead,
                rowsAtOrAfterCutoffSkipped: oldPartitions.rowsAtOrAfterCutoffSkipped,
                invalidJson: oldPartitions.invalidJson,
                invalidBars: oldPartitions.invalidBars,
                timestampErrors: oldPartitions.timestampErrors,
                offSession: oldPartitions.offSession,
                exactHashMatchesAgainstFrozenPartitions: oldPartitions.symbols.length
            }
        },
        developmentPrefix: {
            interval: '5m', cutoffExclusive: CUTOFF_EXCLUSIVE,
            equityBars: equityCoverage.reduce((sum, row) => sum + row.barsBeforeCutoff, 0),
            contextBars: contextCoverage.reduce((sum, row) => sum + row.barsBeforeCutoff, 0),
            equities: equityCoverage,
            context: contextCoverage,
            coverageSummary,
            sameSessionTimestampGaps: 'Counted as missing intervals; source data cannot establish whether each absent bar means no trade or provider omission. Labels must require contiguous bars across their outcome horizon.'
        },
        limitations: {
            splitTreatment: 'All bars declare split adjustment. The sampled historical quote midpoints differ from adjusted bar prices for some pre-split intervals. Quote prices remain audit-only; no quote-price join or synthetic split conversion is applied.',
            timestampConvention: 'Bars are five-minute interval start timestamps; next-bar-open entry uses the next observed bar and is only an OHLC proxy.',
            runtimeParity: 'The current /api/technical runtime retrieves Yahoo chart bars while research uses Alpaca SIP bars. Adjustment/feed equivalence is unverified; do not record a shadow decision until the same-source bar path or a point-in-time alignment audit is implemented.',
            coverage: 'Original 12 equity and 3 ETF base partitions end before the development cutoff; expanded 58 equities and SPY have post-cutoff bytes in source files, but this audit counts development-prefix rows only.',
            dataRights: 'Private local research only; no raw records were shared; appForecastApproved remains false.'
        }
    };
    return result;
}

async function main(argv = process.argv.slice(2)) {
    const rootIndex = argv.indexOf('--root');
    const root = rootIndex >= 0 ? path.resolve(argv[rootIndex + 1] || '') : path.resolve(__dirname, '../../..');
    const output = await runAudit({ root });
    const outputPath = path.join(root, 'data/ta/model-improvement/dataset-audit.json');
    fs.writeFileSync(outputPath, JSON.stringify(output, null, 2) + '\n', { flag: 'wx' });
    process.stdout.write(JSON.stringify({ status: output.status, equities: output.universe.equities,
        expandedEquities: output.universe.newExpandedEquities, cutoffEquityBars: output.developmentPrefix.equityBars,
        sourceFilesReverified: output.qualityControl.sourceFilesReverified.files,
        oldPartitionsRebuilt: output.qualityControl.rebuiltDerivedPartitions.symbols,
        output: path.relative(root, outputPath).split(path.sep).join('/') }, null, 2) + '\n');
}

if (require.main === module) {
    main().catch((error) => {
        process.stderr.write((error.stack || error.message || String(error)) + '\n');
        process.exitCode = 1;
    });
}

module.exports = { auditOldDevelopmentPartitions, buildCalendar, buildMarketTrendRegimes, inspectTimestampTransition,
    marketClock, runAudit, summarizeCoverage, summarizeQuoteScale, validateBarRecord, validateDatasetQc };
