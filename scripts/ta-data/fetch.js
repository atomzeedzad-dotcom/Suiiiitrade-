'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { checksumRaw, fileNameForSymbol, validateBars } = require('./lib');

const DATA_SOURCE = 'Yahoo Finance chart via yahoo-finance2 and services/valuationData.js';
const MAX_RETRIES = 3;
const RETRY_BASE_MS = 1000;
const MAX_HISTORY_YEARS = 20;

function safeMessage(error) {
    return String(error && error.message || 'Unknown data source error').replace(/https?:\/\/\S+/g, '[source URL]').slice(0, 240);
}

function historyStart(now) {
    const start = new Date(now);
    start.setUTCFullYear(start.getUTCFullYear() - MAX_HISTORY_YEARS);
    return start;
}

async function writeJson(filePath, value) {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    const tempPath = `${filePath}.tmp`;
    await fs.writeFile(tempPath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
    await fs.rename(tempPath, filePath);
}

async function fetchOne(symbol, loadBars, { nowFn, sleepFn, retries = MAX_RETRIES }) {
    let error = null;
    for (let attempt = 0; attempt <= retries; attempt++) {
        try {
            const fetchedAt = nowFn().toISOString();
            const response = await loadBars(symbol, historyStart(new Date(fetchedAt)));
            const bars = response && Array.isArray(response.bars) ? response.bars : [];
            const events = response && response.events || { dividends: [], splits: [] };
            if (bars.length === 0) return { status: 'unavailable', fetchedAt, bars, events, error: 'Yahoo returned no daily bars' };
            return { status: 'verified', fetchedAt, bars, events, error: null };
        } catch (caught) {
            error = caught;
            if (attempt >= retries) break;
            await sleepFn(RETRY_BASE_MS * (2 ** attempt));
        }
    }
    return { status: 'unavailable', fetchedAt: nowFn().toISOString(), bars: [], events: { dividends: [], splits: [] }, error: safeMessage(error) };
}

function summarizeValidation(symbolValidations) {
    const summary = { symbols: symbolValidations.length, bars: 0, issueCount: 0, byType: {} };
    const issues = [];
    for (const result of symbolValidations) {
        summary.bars += result.bars;
        summary.issueCount += result.issueCount;
        issues.push(...result.issues);
        for (const [type, count] of Object.entries(result.counts)) summary.byType[type] = (summary.byType[type] || 0) + count;
    }
    return { summary, issues };
}

async function fetchDataset({
    universePath,
    outDir,
    loadBars,
    concurrency = 2,
    symbols = null,
    sleepFn = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    nowFn = () => new Date(),
    retries = MAX_RETRIES,
    onProgress = () => {}
}) {
    if (typeof loadBars !== 'function') throw new TypeError('loadBars function is required');
    const universe = JSON.parse(await fs.readFile(universePath, 'utf8'));
    const requestedSymbols = symbols ? new Set(symbols.map((symbol) => symbol.toUpperCase())) : null;
    const candidates = (universe.symbols || []).filter((entry) => !requestedSymbols || requestedSymbols.has(entry.symbol.toUpperCase()));
    if (!candidates.length) throw new Error('No matching universe symbols');
    const rawDir = path.join(outDir, 'raw');
    await fs.mkdir(rawDir, { recursive: true });
    const manifestRows = [];
    const validations = [];

    for (let offset = 0; offset < candidates.length; offset += Math.max(1, concurrency)) {
        const batch = candidates.slice(offset, offset + Math.max(1, concurrency));
        const completed = await Promise.all(batch.map(async (candidate) => {
            const { symbol } = candidate;
            const result = await fetchOne(symbol, loadBars, { nowFn, sleepFn, retries });
            const raw = {
                symbol,
                source: DATA_SOURCE,
                fetched_at: result.fetchedAt,
                bars: result.bars,
                events: result.events,
                fetch_error: result.error
            };
            const rawText = `${JSON.stringify(raw, null, 2)}\n`;
            const checksum = checksumRaw(raw);
            await fs.writeFile(path.join(rawDir, fileNameForSymbol(symbol)), rawText, 'utf8');
            const validation = validateBars(symbol, result.bars, result.events);
            validations.push(validation);
            const hasUsableOhlc = result.bars.some((row) => row && ['open', 'high', 'low', 'close'].every((field) => Number.isFinite(Number(row[field])) && Number(row[field]) > 0)
                && Number(row.high) >= Number(row.low) && Number(row.open) >= Number(row.low) && Number(row.open) <= Number(row.high)
                && Number(row.close) >= Number(row.low) && Number(row.close) <= Number(row.high));
            const status = result.status === 'verified' && !hasUsableOhlc ? 'invalid_data' : result.status;
            const statusReason = status === 'invalid_data' ? 'Yahoo returned bars but none have usable positive OHLC values' : result.error;
            const dates = result.bars.map((row) => row.date).filter((value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value));
            const manifestRow = {
                symbol,
                market: candidate.market,
                groups: candidate.groups,
                universe_basis: candidate.universeBasis,
                status,
                first_date: dates.length ? dates.reduce((a, b) => a < b ? a : b) : null,
                last_date: dates.length ? dates.reduce((a, b) => a > b ? a : b) : null,
                bars: result.bars.length,
                gaps_over_five_weekdays: validation.counts.gap_over_five_weekdays || 0,
                validation_issues: validation.issueCount,
                source: DATA_SOURCE,
                fetched_at: result.fetchedAt,
                checksum,
                file: `raw/${fileNameForSymbol(symbol)}`,
                error: statusReason
            };
            candidate.yahooVerification = {
                status,
                checkedAt: result.fetchedAt,
                bars: result.bars.length,
                reason: statusReason
            };
            return manifestRow;
        }));
        manifestRows.push(...completed);
        await writeJson(universePath, universe);
        const validation = summarizeValidation(validations);
        await writeJson(path.join(outDir, 'manifest.json'), {
            source: DATA_SOURCE,
            fetched_at: nowFn().toISOString(),
            requested_history_start: historyStart(nowFn()).toISOString().slice(0, 10),
            license_note: 'Yahoo Finance data is retained for internal personal/analytical use only; raw provider rows are stored locally and are not redistributed.',
            symbols: manifestRows.sort((a, b) => a.symbol.localeCompare(b.symbol))
        });
        await writeJson(path.join(outDir, 'validation.json'), { generated_at: nowFn().toISOString(), weekday_gap_method: 'Counts intervening Monday–Friday calendar dates; exchange holidays are not excluded.', ...validation });
        onProgress({ completed: manifestRows.length, total: candidates.length });
    }

    const validation = summarizeValidation(validations);
    const manifest = JSON.parse(await fs.readFile(path.join(outDir, 'manifest.json'), 'utf8'));
    return { manifest, validation };
}

async function main(argv = process.argv.slice(2)) {
    const universePath = path.resolve(__dirname, '../../knowledge-base/technical-analysis/universe.json');
    const outDir = path.resolve(__dirname, '../../data/ta');
    const original = JSON.parse(await fs.readFile(universePath, 'utf8'));
    const requested = argv.find((arg) => arg.startsWith('--symbols='));
    const symbols = requested ? requested.slice('--symbols='.length).split(',').filter(Boolean) : null;
    const YahooFinance = require('yahoo-finance2').default;
    const yf = new YahooFinance({ suppressNotices: ['yahooSurvey'] });
    const valuationData = require('../../services/valuationData');
    const result = await fetchDataset({
        universePath,
        outDir,
        symbols,
        concurrency: 2,
        loadBars: (symbol, period1) => valuationData.loadDailyBars(yf, symbol, { period1, includeMeta: true }),
        onProgress: ({ completed, total }) => process.stdout.write(`Fetched ${completed}/${total}\n`)
    });
    const counts = result.manifest.symbols.reduce((out, row) => { out[row.status] = (out[row.status] || 0) + 1; out.bars = (out.bars || 0) + row.bars; return out; }, {});
    process.stdout.write(`${JSON.stringify({ counts, issues: result.validation.summary.issueCount }, null, 2)}\n`);
}

if (require.main === module) main().catch((error) => { process.stderr.write(`${error.name}: ${error.message}\n`); process.exitCode = 1; });

module.exports = { DATA_SOURCE, MAX_HISTORY_YEARS, fetchDataset, fetchOne, historyStart, main };
