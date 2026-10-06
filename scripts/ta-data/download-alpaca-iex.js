#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const API_URL = 'https://data.alpaca.markets/v2/stocks/bars';
const INCOMING_ROOT = path.resolve(process.cwd(), 'data/ta/incoming/alpaca-iex');
const MAX_SYMBOLS = 30;
const MAX_RANGE_DAYS = 14;
const MAX_PAGES = 20;
const PAGE_LIMIT = 10000;

function parseArgs(argv) {
    const options = {};
    for (let index = 0; index < argv.length; index += 1) {
        const key = argv[index];
        if (key === '--help' || key === '-h') return { help: true };
        if (!['--symbols', '--start', '--end'].includes(key)) {
            throw new Error(`Unknown option: ${key}`);
        }
        const value = argv[index + 1];
        if (!value || value.startsWith('--')) throw new Error(`Missing value for ${key}`);
        options[key.slice(2)] = value;
        index += 1;
    }
    return options;
}

function parseDate(value, optionName) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) {
        throw new Error(`${optionName} must use YYYY-MM-DD`);
    }
    const timestamp = Date.parse(`${value}T00:00:00.000Z`);
    if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== value) {
        throw new Error(`${optionName} is not a valid calendar date`);
    }
    return timestamp;
}

function currentNewYorkDate() {
    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(new Date());
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day}`;
}

function validateOptions(options) {
    if (!options.symbols || !options.start || !options.end) {
        throw new Error('Required options: --symbols AAPL,MSFT --start YYYY-MM-DD --end YYYY-MM-DD');
    }

    const symbols = [...new Set(options.symbols.split(',').map((symbol) => symbol.trim().toUpperCase()).filter(Boolean))];
    if (!symbols.length || symbols.length > MAX_SYMBOLS
        || symbols.some((symbol) => !/^[A-Z][A-Z0-9.-]{0,14}$/.test(symbol) || /\.BK|\^|=/.test(symbol))) {
        throw new Error(`Provide 1-${MAX_SYMBOLS} comma-separated U.S. stock symbols`);
    }

    const startMs = parseDate(options.start, '--start');
    const endMs = parseDate(options.end, '--end');
    const rangeDays = Math.floor((endMs - startMs) / 86400000);
    if (rangeDays < 0) throw new Error('--end must be the same as or after --start');
    if (rangeDays >= MAX_RANGE_DAYS) throw new Error(`This local QA downloader is limited to ${MAX_RANGE_DAYS} calendar dates per run`);
    if (options.end > currentNewYorkDate()) throw new Error("--end cannot be after today's New York date");

    return { symbols, start: options.start, end: options.end };
}

function makeOutputDirectory() {
    const projectRoot = fs.realpathSync(process.cwd());
    let currentDirectory = projectRoot;
    for (const segment of ['data', 'ta', 'incoming', 'alpaca-iex']) {
        currentDirectory = path.join(currentDirectory, segment);
        if (fs.existsSync(currentDirectory)) {
            const entry = fs.lstatSync(currentDirectory);
            if (entry.isSymbolicLink() || !entry.isDirectory()) {
                throw new Error(`Refusing unsafe incoming data path component: ${segment}`);
            }
        } else {
            fs.mkdirSync(currentDirectory);
        }
    }
    const incomingRoot = fs.realpathSync(currentDirectory);
    if (path.resolve(incomingRoot) !== path.resolve(currentDirectory)) {
        throw new Error('Incoming data directory must resolve to its expected project path');
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const outputDirectory = path.resolve(incomingRoot, stamp);
    const relative = path.relative(incomingRoot, outputDirectory);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
        throw new Error('Unsafe output path');
    }
    fs.mkdirSync(outputDirectory, { recursive: false });
    return outputDirectory;
}

async function fetchBars({ symbols, start, end }, apiKey, secretKey) {
    const bars = [];
    let pageToken;
    let pageCount = 0;
    const symbolCounts = Object.fromEntries(symbols.map((symbol) => [symbol, 0]));
    const seenBars = new Set();
    const startMs = Date.parse(`${start}T00:00:00.000Z`);
    const endMs = Date.parse(`${end}T23:59:59.999Z`);
    const seenPageTokens = new Set();

    do {
        if (pageCount >= MAX_PAGES) throw new Error(`Alpaca exceeded the ${MAX_PAGES}-page safety limit; no files were written`);
        const url = new URL(API_URL);
        url.searchParams.set('symbols', symbols.join(','));
        url.searchParams.set('timeframe', '5Min');
        url.searchParams.set('start', `${start}T00:00:00.000Z`);
        url.searchParams.set('end', `${end}T23:59:59.999Z`);
        url.searchParams.set('feed', 'iex');
        url.searchParams.set('adjustment', 'split');
        url.searchParams.set('sort', 'asc');
        url.searchParams.set('limit', String(PAGE_LIMIT));
        if (pageToken) url.searchParams.set('page_token', pageToken);

        let response;
        try {
            response = await fetch(url, {
                headers: {
                    'APCA-API-KEY-ID': apiKey,
                    'APCA-API-SECRET-KEY': secretKey,
                    Accept: 'application/json'
                },
                signal: AbortSignal.timeout(30000)
            });
        } catch (error) {
            throw new Error(`Alpaca request failed (${error?.name === 'TimeoutError' ? 'timeout' : 'network error'}); no credentials were logged`);
        }

        if (!response.ok) {
            const requestId = response.headers.get('x-request-id');
            throw new Error(`Alpaca returned HTTP ${response.status}${requestId ? ` (request ${requestId})` : ''}; response body and credentials were not logged`);
        }

        let payload;
        try {
            payload = await response.json();
        } catch {
            throw new Error('Alpaca returned invalid JSON');
        }
        if (!payload || typeof payload.bars !== 'object' || Array.isArray(payload.bars)) {
            throw new Error('Alpaca response did not contain the expected symbol-to-bars object');
        }

        pageCount += 1;
        for (const [symbol, rows] of Object.entries(payload.bars)) {
            if (!Object.hasOwn(symbolCounts, symbol)) continue;
            if (!Array.isArray(rows)) throw new Error(`Alpaca returned an invalid bars list for requested symbol ${symbol}`);
            for (const row of rows) {
                if (!row || typeof row.t !== 'string' || !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(row.t)) {
                    throw new Error(`Alpaca returned a row with an invalid timestamp for ${symbol}`);
                }
                const timestampMs = Date.parse(row.t);
                if (!Number.isFinite(timestampMs) || timestampMs < startMs || timestampMs > endMs) {
                    throw new Error(`Alpaca returned a timestamp outside the requested range for ${symbol}`);
                }
                const prices = [row.o, row.h, row.l, row.c].map(Number);
                const volume = Number(row.v);
                const [open, high, low, close] = prices;
                if (!prices.every((value) => Number.isFinite(value) && value > 0)
                    || !Number.isFinite(volume) || volume < 0
                    || high < Math.max(open, close) || low > Math.min(open, close) || low > high) {
                    throw new Error(`Alpaca returned invalid OHLCV values for ${symbol}`);
                }
                const barKey = `${symbol}|${row.t}`;
                if (seenBars.has(barKey)) throw new Error(`Alpaca returned a duplicate bar for ${symbol}`);
                seenBars.add(barKey);
                bars.push({
                    source: 'alpaca',
                    feed: 'iex',
                    timeframe: '5Min',
                    adjustment: 'split',
                    symbol,
                    timestamp: row.t,
                    open,
                    high,
                    low,
                    close,
                    volume,
                    tradeCount: row.n,
                    vwap: row.vw
                });
                symbolCounts[symbol] += 1;
            }
        }

        pageToken = typeof payload.next_page_token === 'string' && payload.next_page_token
            ? payload.next_page_token : null;
        if (pageToken) {
            if (seenPageTokens.has(pageToken)) throw new Error('Alpaca repeated a pagination token; stopping without writing files');
            seenPageTokens.add(pageToken);
        }
    } while (pageToken);

    return { bars, pageCount, symbolCounts };
}

async function main(argv = process.argv.slice(2)) {
    const options = parseArgs(argv);
    if (options.help) {
        process.stdout.write([
            'Download a small local-only Alpaca IEX 5-minute sample for schema and pipeline QA.',
            'This writes under data/ta/incoming/alpaca-iex and is never trainer-approved.',
            '',
            'Usage:',
            '  node scripts/ta-data/download-alpaca-iex.js --symbols AAPL,MSFT --start 2026-09-01 --end 2026-09-05',
            '',
            `Limits: ${MAX_SYMBOLS} symbols and at most ${MAX_RANGE_DAYS} calendar dates per run.`,
            'Required local environment variables: APCA_API_KEY_ID and APCA_API_SECRET_KEY.'
        ].join('\n') + '\n');
        return;
    }

    const request = validateOptions(options);
    require('dotenv').config({ path: path.resolve(process.cwd(), '.env'), quiet: true });
    const apiKey = process.env.APCA_API_KEY_ID?.trim();
    const secretKey = process.env.APCA_API_SECRET_KEY?.trim();
    if (!apiKey || !secretKey) {
        throw new Error('Missing APCA_API_KEY_ID and/or APCA_API_SECRET_KEY in the local environment; do not paste credentials into chat');
    }

    const result = await fetchBars(request, apiKey, secretKey);
    if (!result.bars.length) throw new Error('Alpaca returned no IEX bars for this request; no files were written');
    const outputDirectory = makeOutputDirectory();
    const barsFile = path.join(outputDirectory, 'bars.jsonl');
    const manifestFile = path.join(outputDirectory, 'manifest.json');
    const manifest = {
        schemaVersion: 'alpaca-iex-local-qa-v1',
        provider: 'Alpaca',
        endpoint: API_URL,
        feed: 'iex',
        timeframe: '5Min',
        adjustment: 'split',
        request: request,
        fetchedAt: new Date().toISOString(),
        pageCount: result.pageCount,
        barCount: result.bars.length,
        symbolCounts: result.symbolCounts,
        rightsStatus: 'review_required',
        trainingApproved: false,
        forecastApproved: false,
        purpose: 'Local schema and ingestion QA only; not approved for training, retained model weights, cloud processing, or app forecasts.'
    };

    fs.writeFileSync(barsFile, result.bars.map((bar) => JSON.stringify(bar)).join('\n') + (result.bars.length ? '\n' : ''), { flag: 'wx' });
    fs.writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`, { flag: 'wx' });
    process.stdout.write(`Fetched ${result.bars.length} IEX bars across ${Object.keys(result.symbolCounts).length} requested symbols.\n`);
    process.stdout.write(`Local QA files: ${path.relative(process.cwd(), manifestFile)}\n`);
    process.stdout.write('This data is not approved for model training or web forecasts.\n');
}

if (require.main === module) {
    main().catch((error) => {
        process.stderr.write(`${error.message || 'Alpaca download failed'}\n`);
        process.exitCode = 1;
    });
}

module.exports = { parseArgs, parseDate, validateOptions, fetchBars, main };
