'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const API_URL = 'https://data.alpaca.markets/v1/corporate-actions';
const START_DATE = '2020-04-01';
const END_DATE = '2026-10-02';
const DATASET_DATE = '2026-10-05';
const MANIFEST_PATH = path.resolve('data/ta/incoming/alpaca-corporate-actions', DATASET_DATE, 'manifest-v2.json');
const DATA_PATH = path.resolve('data/ta/incoming/alpaca-corporate-actions', DATASET_DATE, 'corporate-actions-v2.json');

function sha256(value) {
    return crypto.createHash('sha256').update(value).digest('hex');
}

function readEquitySymbols() {
    const roots = [
        'data/ta/incoming/alpaca-sip-multiasset/2026-10-04T14-27-58-250Z/manifest.json',
        'data/ta/incoming/alpaca-sip-expanded/2026-10-04/manifest.json'
    ];
    const symbols = new Set();
    for (const file of roots) {
        const manifest = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'));
        for (const item of manifest.symbols || []) {
            if (item.group === 'us-listed-equity') symbols.add(item.symbol);
        }
    }
    if (symbols.size !== 70) throw new Error('Frozen source manifests must resolve to exactly 70 equity symbols');
    return [...symbols].sort();
}

async function fetchAll(symbols, keyId, secret) {
    const rows = [];
    let pageToken = null;
    let page = 0;
    do {
        const url = new URL(API_URL);
        url.searchParams.set('symbols', symbols.join(','));
        url.searchParams.set('start', START_DATE);
        url.searchParams.set('end', END_DATE);
        url.searchParams.set('limit', '1000');
        url.searchParams.set('sort', 'asc');
        if (pageToken) url.searchParams.set('page_token', pageToken);
        const response = await fetch(url, {
            headers: {
                'APCA-API-KEY-ID': keyId,
                'APCA-API-SECRET-KEY': secret,
                accept: 'application/json'
            },
            signal: AbortSignal.timeout(30000)
        });
        if (!response.ok) throw new Error('Alpaca corporate-actions request failed with HTTP ' + response.status);
        const payload = await response.json();
        const actionRows = Array.isArray(payload.corporate_actions)
            ? payload.corporate_actions
            : payload.corporate_actions && typeof payload.corporate_actions === 'object'
                ? Object.entries(payload.corporate_actions).filter(([, value]) => Array.isArray(value))
                    .flatMap(([group, value]) => value.map((row) => ({ ...row, action_type: group })))
                : null;
        if (!Array.isArray(actionRows)) {
            const shape = Object.fromEntries(Object.entries(payload || {}).map(([key, value]) => [key,
                Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value]));
            throw new Error('Alpaca corporate-actions response has an unknown schema: ' + JSON.stringify(shape));
        }
        rows.push(...actionRows);
        pageToken = payload.next_page_token || null;
        page++;
        process.stdout.write('Retrieved corporate-action page ' + page + ': ' + actionRows.length + ' rows\n');
        if (page > 500) throw new Error('Corporate-action pagination exceeded the safety limit');
    } while (pageToken);
    return rows;
}

function summarize(rows) {
    const byType = {}, bySymbol = {};
    for (const row of rows) {
        const type = row.action_type || row.type || 'unknown';
        const symbol = row.symbol || 'unknown';
        byType[type] = (byType[type] || 0) + 1;
        bySymbol[symbol] = (bySymbol[symbol] || 0) + 1;
    }
    return { byType, symbolsWithActions: Object.keys(bySymbol).length, bySymbol };
}

async function main() {
    require('dotenv').config({ path: path.resolve('.env') });
    const keyId = process.env.APCA_API_KEY_ID;
    const secret = process.env.APCA_API_SECRET_KEY;
    if (!keyId || !secret) throw new Error('APCA_API_KEY_ID and APCA_API_SECRET_KEY must be configured locally');
    if (fs.existsSync(MANIFEST_PATH) || fs.existsSync(DATA_PATH)) throw new Error('Refusing to overwrite an existing corporate-action dataset');

    const symbols = readEquitySymbols();
    const rows = await fetchAll(symbols, keyId, secret);
    const uniqueRows = [...new Map(rows.map((row, index) => [row.id || row.corporate_action_id || `${row.symbol}:${row.type}:${row.process_date}:${index}`, row])).values()]
        .sort((left, right) => String(left.process_date || '').localeCompare(String(right.process_date || ''))
            || String(left.symbol || '').localeCompare(String(right.symbol || '')));
    const dataText = JSON.stringify(uniqueRows, null, 2) + '\n';
    fs.mkdirSync(path.dirname(DATA_PATH), { recursive: true });
    fs.writeFileSync(DATA_PATH, dataText, { flag: 'wx' });
    const manifest = {
        schemaVersion: 'alpaca-us-equity-corporate-actions-local-research-v2',
        createdAt: new Date().toISOString(),
        provider: 'Alpaca',
        endpoint: API_URL,
        startDate: START_DATE,
        endDate: END_DATE,
        dateSemantics: 'Alpaca orders the query interval by process_date; returned action event dates are preserved without reinterpretation.',
        requestedEquitySymbols: symbols,
        returnedRows: uniqueRows.length,
        dataFile: path.basename(DATA_PATH),
        dataSha256: sha256(dataText),
        summary: summarize(uniqueRows),
        rights: {
            basis: 'User confirmed rights for local training/use in this conversation.',
            use: 'Local exploratory research only; raw records are not shared externally.',
            modelWeightsRetained: false,
            appForecastApproved: false
        },
        limitations: [
            'This corporate-actions endpoint is not a point-in-time security master and does not supply a delisted-complete universe.',
            'The query begins 2020-04-01 and therefore does not repair earlier corporate-action coverage.',
            'Current action records do not establish what announcement details were known to the model at each historical timestamp; do not use them as announcement-time forecast features.',
            'The price corpus is split-adjusted; do not apply split factors again without a row-level adjustment audit.'
        ]
    };
    fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
    process.stdout.write(JSON.stringify({ status: 'downloaded', manifestPath: MANIFEST_PATH, dataPath: DATA_PATH,
        returnedRows: uniqueRows.length, symbolsWithActions: manifest.summary.symbolsWithActions,
        dataSha256: manifest.dataSha256, weightsRetained: false }, null, 2) + '\n');
}

if (require.main === module) main().catch((error) => {
    process.stderr.write((error.stack || error.message || String(error)).replace(/(APCA_API_KEY_ID|APCA_API_SECRET_KEY)[^\n]*/g, '$1=[redacted]') + '\n');
    process.exitCode = 1;
});

module.exports = { readEquitySymbols, summarize };
