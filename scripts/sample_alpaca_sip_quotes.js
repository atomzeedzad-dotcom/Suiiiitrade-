'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const readline = require('node:readline');
const dotenv = require('dotenv');

const ROOT = path.resolve(__dirname, '..');
dotenv.config({ path: path.join(ROOT, '.env'), quiet: true });

const OUTPUT_ROOT = path.join(ROOT, 'data/ta/incoming/alpaca-sip-quotes');
const EXPANDED_ROOT = path.join(ROOT, 'data/ta/incoming/alpaca-sip-expanded/2026-10-04');
const BASE_ROOT = path.join(ROOT, 'data/ta/incoming/alpaca-sip-multiasset/2026-10-04T14-27-58-250Z');
const CANDIDATE_REPORT = path.join(ROOT, 'data/ta/us-model-exploratory/expanded-two-stage-sip-2026-10-04T22-47-35-744Z.json');
const HOLDOUT_START = '2026-05-12';
const HOLDOUT_CUTOFF = Date.parse('2026-05-12T00:00:00.000Z');
const SAMPLE_LIMIT = 100;
const SYMBOL_LIMIT = 5;
const SAMPLE_SYMBOLS = ['AAPL', 'JPM', 'XOM', 'NVDA', 'TSLA'];
const ROWS_PER_SYMBOL = 20;
const SEED = 'T16-alpaca-sip-quote-calibration-v1';
const QUOTE_LOOKBACK_MS = 30000;
const REQUEST_GAP_MS = 410;
const PERSIST_BATCH_SIZE = 5;
const QUOTE_ENDPOINT = 'https://data.alpaca.markets/v2/stocks/quotes';
const REGIME_ORDER = ['bull', 'bear', 'range'];
let activeManifestPath = null;
let activeManifest = null;

function sha256(bytes) {
    return crypto.createHash('sha256').update(bytes).digest('hex');
}

function hashText(text) {
    return sha256(Buffer.from(text, 'utf8'));
}

function readJson(filePath) {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

async function hashDevelopmentPrefix(filePath, timestampMillisFromLine) {
    const hash = crypto.createHash('sha256');
    const input = fs.createReadStream(filePath, { encoding: 'utf8' });
    const lines = readline.createInterface({ input, crlfDelay: Infinity });
    let rows = 0;
    for await (const line of lines) {
        if (!line.trim()) continue;
        if (timestampMillisFromLine(line) >= HOLDOUT_CUTOFF) {
            lines.close();
            input.destroy();
            break;
        }
        hash.update(line + '\n', 'utf8');
        rows++;
    }
    return { sha256: hash.digest('hex'), developmentRows: rows };
}

function wait(milliseconds) {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function writeJsonFile(filePath, value) {
    const text = JSON.stringify(value, null, 2) + '\n';
    const fd = fs.openSync(filePath, 'w');
    try {
        fs.writeFileSync(fd, text, 'utf8');
        fs.fsyncSync(fd);
    } finally {
        fs.closeSync(fd);
    }
}

function appendDurably(filePath, text) {
    const fd = fs.openSync(filePath, 'a');
    try {
        fs.writeFileSync(fd, text, 'utf8');
        fs.fsyncSync(fd);
    } finally {
        fs.closeSync(fd);
    }
}

function minuteOfDayEastern(timestamp) {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    }).formatToParts(new Date(timestamp)).map((part) => [part.type, part.value]));
    return Number(parts.hour) * 60 + Number(parts.minute);
}

function keepFrozenCadence(row) {
    const minute = minuteOfDayEastern(row.signalTimestamp);
    return minute >= 575 && (minute - 575) % 30 === 0;
}

function trendRegime(regime) {
    if (!regime || !Number.isFinite(regime.return20)) return null;
    if (regime.return20 >= 0.05) return 'bull';
    if (regime.return20 <= -0.05) return 'bear';
    return 'range';
}

function regimeForDate(regimes, date) {
    return trendRegime(regimes.get(date));
}

function foldForDate(date, folds) {
    return folds.find((fold) => date >= fold.validationStartDate && date < fold.validationEndDateExclusive) ?? null;
}

function selectRows(rows, regimes, cohortSymbols, folds) {
    const eligible = rows.map((row) => ({
        ...row,
        spyRegime: regimeForDate(regimes, row.sessionDate),
        foldId: foldForDate(row.sessionDate, folds)?.id ?? null
    })).filter((row) => row.spyRegime && row.foldId && row.sessionDate < HOLDOUT_START
        && Date.parse(row.labelEndTimestamp) < HOLDOUT_CUTOFF && keepFrozenCadence(row));
    const eligibleSymbols = new Set(eligible.map((row) => row.symbol));
    const selectedSymbols = cohortSymbols.filter((symbol) => eligibleSymbols.has(symbol));
    const symbolSet = new Set(selectedSymbols);
    const cells = new Map();
    for (const symbol of selectedSymbols) {
        for (const fold of folds) {
            for (const regime of REGIME_ORDER) cells.set(`${symbol}|${fold.id}|${regime}`, []);
        }
    }
    for (const row of eligible) {
        if (!symbolSet.has(row.symbol)) continue;
        const rankKey = `${SEED}|row|${row.symbol}|${row.foldId}|${row.spyRegime}|${row.sessionDate}|${row.signalTimestamp}`;
        cells.get(`${row.symbol}|${row.foldId}|${row.spyRegime}`).push({ ...row, selectionRank: hashText(rankKey) });
    }
    for (const values of cells.values()) values.sort((a, b) => a.selectionRank.localeCompare(b.selectionRank)
        || a.signalTimestamp.localeCompare(b.signalTimestamp));

    const selected = [];
    const offsets = new Map([...cells.keys()].map((key) => [key, 0]));
    const cellOrder = selectedSymbols.flatMap((symbol) => folds.flatMap((fold) => REGIME_ORDER.map((regime) => `${symbol}|${fold.id}|${regime}`)));
    // First pass guarantees one example for every non-empty symbol x SPY regime cell.
    for (const key of cellOrder) {
        const row = cells.get(key)[0];
        if (!row) continue;
        selected.push(row);
        offsets.set(key, 1);
    }
    // Round-robin by symbol and SPY regime keeps 20 rows per name when available.
    const perSymbolCounts = new Map(selectedSymbols.map((symbol) => [symbol,
        cellOrder.filter((key) => key.startsWith(`${symbol}|`)).reduce((sum, key) => sum + (cells.get(key)[0] ? 1 : 0), 0)
    ]));
    const cellCursors = new Map(selectedSymbols.map((symbol) => [symbol, 0]));
    const cellsBySymbol = new Map(selectedSymbols.map((symbol) => [symbol, cellOrder.filter((key) => key.startsWith(`${symbol}|`))]));
    while (selected.length < SAMPLE_LIMIT) {
        let added = false;
        for (const symbol of selectedSymbols) {
            if (selected.length >= SAMPLE_LIMIT) break;
            if (perSymbolCounts.get(symbol) >= ROWS_PER_SYMBOL) continue;
            const symbolCells = cellsBySymbol.get(symbol);
            for (let step = 0; step < symbolCells.length; step++) {
                const cursor = cellCursors.get(symbol);
                const cellIndex = (cursor + step) % symbolCells.length;
                const key = symbolCells[cellIndex];
                const index = offsets.get(key);
                const row = cells.get(key)[index];
                if (!row) continue;
                selected.push(row);
                offsets.set(key, index + 1);
                perSymbolCounts.set(symbol, perSymbolCounts.get(symbol) + 1);
                cellCursors.set(symbol, (cellIndex + 1) % symbolCells.length);
                added = true;
                break;
            }
        }
        if (!added) break;
    }
    return { eligible, selectedSymbols, cells, selected };
}

function timestampFromBar(bar) {
    const timestamp = Date.parse(bar.timestamp);
    if (!Number.isFinite(timestamp)) throw new Error('Frozen bar timestamp is invalid');
    return timestamp;
}

function eventTimesForRow(row, barsByTimestamp) {
    const signalCloseMs = Date.parse(row.signalTimestamp);
    const signalBarStart = new Date(signalCloseMs - 5 * 60 * 1000).toISOString();
    const signalBar = barsByTimestamp.get(signalBarStart);
    if (!signalBar) throw new Error('Built row does not map to a frozen signal bar');
    const index = signalBar.index;
    const entryBar = signalBar.bars[index + 1];
    const exitBar = signalBar.bars[index + 3];
    if (!entryBar || !exitBar) throw new Error('Built row lacks its frozen entry or exit bar');
    const signalSession = row.sessionDate;
    const entryTimestamp = new Date(timestampFromBar(entryBar)).toISOString();
    const exitTimestamp = new Date(timestampFromBar(exitBar) + 5 * 60 * 1000).toISOString();
    if (entryTimestamp !== row.signalTimestamp
        || exitTimestamp !== row.labelEndTimestamp) {
        throw new Error('Built label timestamps disagree with the frozen next-open/third-close protocol');
    }
    const entryDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(entryTimestamp));
    const exitDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(exitTimestamp));
    if (entryDate !== signalSession || exitDate !== signalSession) {
        throw new Error('Sample row crosses a regular-session boundary');
    }
    return {
        symbol: row.symbol,
        sessionDate: row.sessionDate,
        spyRegime: row.spyRegime,
        foldId: row.foldId,
        signalTimestamp: row.signalTimestamp,
        entryTimestamp,
        exitTimestamp,
        labelEndTimestamp: row.labelEndTimestamp
    };
}

function uniqueQuotePoints(events) {
    const points = new Map();
    for (const event of events) {
        for (const [role, timestamp] of [
            ['signal', event.signalTimestamp], ['entry', event.entryTimestamp], ['exit', event.exitTimestamp]
        ]) {
            const key = `${event.symbol}|${timestamp}`;
            if (!points.has(key)) points.set(key, { symbol: event.symbol, timestamp, roles: [], eventIds: [] });
            const point = points.get(key);
            if (!point.roles.includes(role)) point.roles.push(role);
            point.eventIds.push(`${event.symbol}|${event.signalTimestamp}`);
        }
    }
    return [...points.values()].map((point) => ({
        ...point,
        roles: point.roles.sort(),
        eventIds: [...new Set(point.eventIds)].sort()
    })).sort((a, b) => a.symbol.localeCompare(b.symbol) || a.timestamp.localeCompare(b.timestamp));
}

async function fetchSnapshot(point, headers, state) {
    const eventMs = Date.parse(point.timestamp);
    const start = new Date(eventMs - QUOTE_LOOKBACK_MS).toISOString();
    const end = new Date(eventMs).toISOString();
    const params = new URLSearchParams({
        symbols: point.symbol,
        start,
        end,
        feed: 'sip',
        sort: 'desc',
        limit: '1'
    });
    const url = `${QUOTE_ENDPOINT}?${params.toString()}`;
    for (let attempt = 0; attempt < 4; attempt++) {
        const waitFor = REQUEST_GAP_MS - (Date.now() - state.lastRequestAt);
        if (waitFor > 0) await wait(waitFor);
        state.lastRequestAt = Date.now();
        state.requests++;
        let response;
        try {
            response = await fetch(url, { headers });
        } catch (_) {
            if (attempt === 3) throw new Error('Alpaca historical quote request could not reach the API');
            await wait(1000 * (attempt + 1));
            continue;
        }
        if (response.status === 429) {
            if (attempt === 3) throw new Error('Alpaca historical quote API rate limit persisted after retries');
            const retryAfter = Number(response.headers.get('retry-after'));
            await wait(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 3000 * (attempt + 1));
            continue;
        }
        if (!response.ok) {
            let code = null;
            try { code = (await response.json()).code ?? null; } catch (_) { /* omit response body */ }
            throw new Error(`Alpaca historical quote API returned HTTP ${response.status}${code ? ` (code ${code})` : ''}`);
        }
        let payload;
        try { payload = await response.json(); }
        catch (_) { throw new Error('Alpaca historical quote API returned invalid JSON'); }
        if (!payload.quotes || typeof payload.quotes !== 'object' || Array.isArray(payload.quotes)) {
            throw new Error(`Alpaca historical quote API returned an unexpected response shape (${Object.keys(payload).join(',')})`);
        }
        const quotes = payload.quotes[point.symbol];
        if (quotes === undefined) return { quote: null, start, end, requestId: payload.request_id ?? null };
        if (!Array.isArray(quotes)) throw new Error('Alpaca quote response had an invalid symbol result');
        const quote = quotes[0] ?? null;
        if (quote && Date.parse(quote.t) > eventMs) throw new Error('Alpaca returned a quote after the event timestamp');
        if (quote && eventMs - Date.parse(quote.t) > QUOTE_LOOKBACK_MS) {
            return { quote: null, start, end, requestId: payload.request_id ?? null };
        }
        return { quote, start, end, requestId: payload.request_id ?? null };
    }
    throw new Error('Alpaca historical quote request exhausted retries');
}

async function main() {
    const key = process.env.APCA_API_KEY_ID;
    const secret = process.env.APCA_API_SECRET_KEY;
    if (!key || !secret) throw new Error('Alpaca environment credentials are unavailable');

    const { buildRows } = require('../scripts/ta-data/train-short-term');
    const study = require('../data/ta/us-model-exploratory/train-expanded-experiment');
    const baseManifestPath = path.join(BASE_ROOT, 'manifest.json');
    const expandedManifestPath = path.join(EXPANDED_ROOT, 'manifest.json');
    const baseManifest = readJson(baseManifestPath);
    const expandedManifest = readJson(expandedManifestPath);
    const baseSymbols = new Set(baseManifest.symbols.map((entry) => entry.symbol));
    const candidateReport = readJson(CANDIDATE_REPORT);
    const equitySymbols = candidateReport.instruments?.equities?.requestedSymbols;
    const validationFolds = candidateReport.instruments?.equities?.validation?.folds;
    if (!Array.isArray(equitySymbols) || equitySymbols.length !== 70 || new Set(equitySymbols).size !== 70) {
        throw new Error('Frozen candidate report does not declare the expected 70-symbol development equity cohort');
    }
    if (!Array.isArray(validationFolds) || validationFolds.length !== 6) {
        throw new Error('Frozen candidate report does not declare the six development validation folds');
    }

    const spyPath = path.join(EXPANDED_ROOT, 'symbols', 'SPY.jsonl');
    const spyPrefix = await hashDevelopmentPrefix(spyPath, study.timestampMillisFromLine);
    const spyBars = await study.readSymbolBars('SPY', spyPath);
    const spyRegimes = study.makeSpyRegimes(spyBars);
    spyBars.length = 0;

    const selectedSymbols = SAMPLE_SYMBOLS.slice();
    if (selectedSymbols.some((symbol) => !equitySymbols.includes(symbol))) {
        throw new Error('Requested representative symbols are not in the frozen candidate cohort');
    }
    const rows = [];
    const inputFiles = [{ symbol: 'SPY', relativePath: path.relative(ROOT, spyPath).replace(/\\/g, '/'),
        sha256: spyPrefix.sha256, developmentBars: spyPrefix.developmentRows }];
    for (let index = 0; index < selectedSymbols.length; index++) {
        const symbol = selectedSymbols[index];
        const filePath = baseSymbols.has(symbol)
            ? path.join(EXPANDED_ROOT, 'symbols-development', `${symbol}.jsonl`)
            : path.join(EXPANDED_ROOT, 'symbols', `${symbol}.jsonl`);
        if (!fs.existsSync(filePath)) throw new Error(`Frozen development bars are missing for ${symbol}`);
        const inputPrefix = await hashDevelopmentPrefix(filePath, study.timestampMillisFromLine);
        const bars = await study.readSymbolBars(symbol, filePath);
        const sourceRows = buildRows(bars, { roundTripCost: 0 });
        const kept = sourceRows.filter((row) => row.sessionDate < HOLDOUT_START
            && Date.parse(row.labelEndTimestamp) < HOLDOUT_CUTOFF && keepFrozenCadence(row));
        rows.push(...kept);
        inputFiles.push({
            symbol,
            relativePath: path.relative(ROOT, filePath).replace(/\\/g, '/'),
            sha256: inputPrefix.sha256,
            developmentBars: bars.length,
            builtForecastRows: kept.length
        });
        process.stdout.write(`Built development rows ${index + 1}/${selectedSymbols.length}: ${symbol} (${kept.length})\n`);
        bars.length = 0;
        sourceRows.length = 0;
        kept.length = 0;
        if (global.gc && index % 4 === 3) global.gc();
    }

    const selected = selectRows(rows, spyRegimes, selectedSymbols, validationFolds);
    if (!selected.selected.length) throw new Error('No eligible development rows remain after symbol/regime stratification');
    const events = [];
    for (const symbol of selected.selectedSymbols) {
        const filePath = baseSymbols.has(symbol)
            ? path.join(EXPANDED_ROOT, 'symbols-development', `${symbol}.jsonl`)
            : path.join(EXPANDED_ROOT, 'symbols', `${symbol}.jsonl`);
        const bars = await study.readSymbolBars(symbol, filePath);
        const byTimestamp = new Map();
        for (let index = 0; index < bars.length; index++) {
            const timestamp = new Date(timestampFromBar(bars[index])).toISOString();
            byTimestamp.set(timestamp, { index, bars });
        }
        for (const row of selected.selected.filter((item) => item.symbol === symbol)) {
            events.push(eventTimesForRow(row, byTimestamp));
        }
        bars.length = 0;
    }
    events.sort((a, b) => a.symbol.localeCompare(b.symbol) || a.signalTimestamp.localeCompare(b.signalTimestamp));
    const points = uniqueQuotePoints(events);
    const headers = {
        'APCA-API-KEY-ID': key,
        'APCA-API-SECRET-KEY': secret,
        'accept': 'application/json'
    };
    const state = { requests: 0, lastRequestAt: 0 };
    const quoteRows = [], missing = [];
    const generatedAt = new Date().toISOString();
    const runId = generatedAt.replace(/[:.]/g, '-');
    fs.mkdirSync(OUTPUT_ROOT, { recursive: true });
    const runDir = path.join(OUTPUT_ROOT, runId);
    fs.mkdirSync(runDir, { recursive: false });
    const quotePath = path.join(runDir, 'quotes.jsonl');
    const manifestPath = path.join(runDir, 'manifest.json');
    fs.writeFileSync(quotePath, '', { flag: 'wx' });
    const selectedCellCounts = {};
    for (const event of events) {
        const cell = `${event.symbol}|${event.foldId}|${event.spyRegime}`;
        selectedCellCounts[cell] = (selectedCellCounts[cell] || 0) + 1;
    }
    const snapshotsByRole = Object.fromEntries(['signal', 'entry', 'exit'].map((role) => [
        role, points.filter((point) => point.roles.includes(role)).length
    ]));
    const manifest = {
        schemaVersion: 'alpaca-sip-quote-calibration-sample-v1',
        createdAt: generatedAt,
        status: 'in_progress',
        source: {
            provider: 'Alpaca',
            endpoint: QUOTE_ENDPOINT,
            feed: 'sip',
            data: 'Historical NBBO/top-of-book quote events; latest quote at or before each event timestamp, within a 30-second lookback.',
            requestCount: 0,
            newPaidSubscriptionOrPurchase: false,
            quoteSelection: 'feed=sip, sort=desc, limit=1, end=event timestamp, start=event timestamp minus 30 seconds; no look-ahead quotes.'
        },
        frozenDevelopmentSource: {
            provider: 'Alpaca',
            feed: 'sip',
            timeframe: '5Min',
            adjustment: 'split',
            session: 'Regular US equity session, America/New_York',
            baseManifest: path.relative(ROOT, baseManifestPath).replace(/\\/g, '/'),
            baseManifestSha256: sha256(fs.readFileSync(baseManifestPath)),
            expandedManifest: path.relative(ROOT, expandedManifestPath).replace(/\\/g, '/'),
            expandedManifestSha256: sha256(fs.readFileSync(expandedManifestPath)),
            candidateCohortReport: path.relative(ROOT, CANDIDATE_REPORT).replace(/\\/g, '/'),
            candidateCohortReportSha256: sha256(fs.readFileSync(CANDIDATE_REPORT)),
            barsThroughExclusive: '2026-05-12T00:00:00.000Z',
            finalHoldoutStart: HOLDOUT_START,
            finalHoldoutUsed: false,
            sourceFiles: inputFiles,
            buildCode: 'scripts/ta-data/train-short-term.js#buildRows; data/ta/us-model-exploratory/train-expanded-experiment.js#cadence rule',
            buildCodeSha256: sha256(fs.readFileSync(path.join(ROOT, 'scripts/ta-data/train-short-term.js'))),
            samplerCodeSha256: sha256(fs.readFileSync(__filename))
        },
        protocol: {
            objective: 'Descriptive spread/execution-cost calibration only; quote data is not model prediction input.',
            forecastRows: 'Built from frozen 5-minute development bars using the existing short-term row builder; 15-minute label horizon.',
            signalTimestamp: 'Close time of the signal bar, as emitted by the frozen label builder.',
            entryTimestamp: 'Open time of the next 5-minute bar, derived from the frozen bar timestamp; coincides with signalTimestamp under this label convention.',
            exitTimestamp: 'Close time of the third future 5-minute bar, derived from that bar timestamp plus 5 minutes.',
            selectionRule: `Use the fixed representative symbols ${selected.selectedSymbols.join(', ')} from the frozen ${equitySymbols.length}-symbol cohort. Keep only actual built rows within the six frozen validation folds (no training-only or locked development-tail rows), before ${HOLDOUT_START}. Group by symbol, fold, and SPY trend regime (bull >= +5%, bear <= -5%, else range); take one row per non-empty cell, then round-robin cells within each symbol up to ${ROWS_PER_SYMBOL} rows per name and ${SAMPLE_LIMIT} total. Each cell is SHA-256 ranked using only symbol/fold/regime/date/signal timestamp, never label outcome.`,
            selectionSeed: SEED,
            selectedSymbols: selected.selectedSymbols,
            selectedCellCounts,
            validationFolds: validationFolds.map((fold) => ({ id: fold.id, start: fold.validationStartDate, endExclusive: fold.validationEndDateExclusive })),
            sampleLimit: SAMPLE_LIMIT,
            selectedForecastRows: events.length,
            uniqueQuoteSnapshotsRequested: points.length,
            snapshotsFound: 0,
            snapshotsMissing: 0,
            uniqueSnapshotsByEventRole: snapshotsByRole,
            quoteLookbackSeconds: QUOTE_LOOKBACK_MS / 1000,
            samplingResolution: 'One nearest prior quote event per unique symbol/timestamp; signal and entry commonly share the same instant.',
            selectedEvents: events,
            missingSnapshots: [],
            lastCompletedSnapshotTimestamp: null
        },
        rights: {
            basis: 'User-reported Alpaca Support permission for private local training; user confirmed rights for this local quote calibration phase. Supporting correspondence was not shared with or processed by AI.',
            use: 'Local descriptive spread/execution-cost calibration on this computer only.',
            rawDataSharedExternally: false,
            modelWeightsRetained: false,
            appForecastApproved: false
        },
        progress: { completedSnapshotRequests: 0, batchSize: PERSIST_BATCH_SIZE },
        output: {
            file: 'quotes.jsonl',
            rowCount: 0,
            sha256: sha256(Buffer.alloc(0)),
            selectedEventsSha256: hashText(JSON.stringify(events)),
            symbols: [],
            firstEventTimestamp: null,
            lastEventTimestamp: null,
            missingCoveragePercent: null
        }
    };
    activeManifestPath = manifestPath;
    activeManifest = manifest;
    writeJsonFile(manifestPath, manifest);
    const pendingQuoteRows = [];
    for (let index = 0; index < points.length; index++) {
        const point = points[index];
        const result = await fetchSnapshot(point, headers, state);
        manifest.source.requestCount = state.requests;
        const requestWindow = { start: result.start, end: result.end };
        if (!result.quote) {
            missing.push({ symbol: point.symbol, timestamp: point.timestamp, roles: point.roles, requestWindow });
        } else {
            const quoteRow = {
                symbol: point.symbol,
                eventTimestamp: point.timestamp,
                eventRoles: point.roles,
                eventIds: point.eventIds,
                requestWindow,
                quoteAgeMs: Date.parse(point.timestamp) - Date.parse(result.quote.t),
                quote: result.quote
            };
            quoteRows.push(quoteRow);
            pendingQuoteRows.push(quoteRow);
        }
        if ((index + 1) % PERSIST_BATCH_SIZE === 0 || index + 1 === points.length) {
            if (pendingQuoteRows.length) {
                appendDurably(quotePath, pendingQuoteRows.map((row) => JSON.stringify(row)).join('\n') + '\n');
                pendingQuoteRows.length = 0;
            }
            manifest.source.requestCount = state.requests;
            manifest.protocol.snapshotsFound = quoteRows.length;
            manifest.protocol.snapshotsMissing = missing.length;
            manifest.protocol.missingSnapshots = missing;
            manifest.protocol.lastCompletedSnapshotTimestamp = point.timestamp;
            manifest.progress.completedSnapshotRequests = index + 1;
            const partialBytes = fs.readFileSync(quotePath);
            manifest.output.rowCount = quoteRows.length;
            manifest.output.sha256 = sha256(partialBytes);
            manifest.output.symbols = [...new Set(quoteRows.map((row) => row.symbol))].sort();
            manifest.output.firstEventTimestamp = quoteRows.length
                ? quoteRows.reduce((minimum, row) => row.eventTimestamp < minimum ? row.eventTimestamp : minimum, quoteRows[0].eventTimestamp) : null;
            manifest.output.lastEventTimestamp = quoteRows.length
                ? quoteRows.reduce((maximum, row) => row.eventTimestamp > maximum ? row.eventTimestamp : maximum, quoteRows[0].eventTimestamp) : null;
            manifest.output.missingCoveragePercent = points.length
                ? Number((missing.length / (index + 1) * 100).toFixed(2)) : 0;
            writeJsonFile(manifestPath, manifest);
            process.stdout.write(`Historical quote snapshots ${index + 1}/${points.length}\n`);
        }
    }
    if (!quoteRows.length) throw new Error('No SIP quote snapshots matched the bounded event windows');
    const quoteBytes = fs.readFileSync(quotePath);
    manifest.status = 'complete';
    manifest.source.requestCount = state.requests;
    manifest.protocol.snapshotsFound = quoteRows.length;
    manifest.protocol.snapshotsMissing = missing.length;
    manifest.protocol.missingSnapshots = missing;
    manifest.progress.completedSnapshotRequests = points.length;
    manifest.output.rowCount = quoteRows.length;
    manifest.output.sha256 = sha256(quoteBytes);
    manifest.output.symbols = [...new Set(quoteRows.map((row) => row.symbol))].sort();
    manifest.output.firstEventTimestamp = quoteRows.reduce((minimum, row) => row.eventTimestamp < minimum ? row.eventTimestamp : minimum, quoteRows[0].eventTimestamp);
    manifest.output.lastEventTimestamp = quoteRows.reduce((maximum, row) => row.eventTimestamp > maximum ? row.eventTimestamp : maximum, quoteRows[0].eventTimestamp);
    manifest.output.missingCoveragePercent = Number((missing.length / points.length * 100).toFixed(2));
    writeJsonFile(manifestPath, manifest);
    process.stdout.write(JSON.stringify({
        status: 'complete',
        output: path.relative(ROOT, runDir).replace(/\\/g, '/'),
        selectedRows: events.length,
        selectedSymbols: selected.selectedSymbols.length,
        uniqueSnapshotRequests: points.length,
        quoteSnapshotsFound: quoteRows.length,
        snapshotsMissing: missing.length,
        finalHoldoutUsed: false,
        hashes: { quotes: manifest.output.sha256, selectedEvents: manifest.output.selectedEventsSha256 }
    }, null, 2) + '\n');
}

main().catch((error) => {
    if (activeManifest && activeManifestPath) {
        activeManifest.status = 'failed';
        activeManifest.failureReason = error.message;
        activeManifest.source.requestCount = activeManifest.source.requestCount || 0;
        try { writeJsonFile(activeManifestPath, activeManifest); } catch (_) { /* keep the original failure */ }
    }
    process.stderr.write(`Quote sample stopped: ${error.message}\n`);
    process.exitCode = 1;
});
