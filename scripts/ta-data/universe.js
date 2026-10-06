'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

const SET50_H1_2026 = Object.freeze([
    'ADVANC', 'AOT', 'AWC', 'BANPU', 'BBL', 'BDMS', 'BEM', 'BH', 'BJC', 'BTS',
    'CBG', 'CCET', 'CENTEL', 'COM7', 'CPALL', 'CPF', 'CPN', 'CRC', 'DELTA', 'EGCO',
    'GPSC', 'GULF', 'HMPRO', 'IVL', 'KBANK', 'KKP', 'KTB', 'KTC', 'LH', 'MINT',
    'MTC', 'OR', 'OSP', 'PTT', 'PTTEP', 'PTTGC', 'RATCH', 'SAWAD', 'SCB', 'SCC',
    'SCGP', 'TCAP', 'TIDLOR', 'TISCO', 'TLI', 'TOP', 'TRUE', 'TTB', 'TU', 'WHA'
]);

const US_ETFS = Object.freeze(['SPY', 'QQQ', 'IWM', 'GLD', 'TLT']);
const SECTOR_SPDRS = Object.freeze(['XLB', 'XLC', 'XLE', 'XLF', 'XLI', 'XLK', 'XLP', 'XLRE', 'XLU', 'XLV', 'XLY']);
const BENCHMARKS = Object.freeze(['^SET', '^SET50', 'BTC-USD']);
const SET_SOURCE = 'https://media.set.or.th/set/Documents/2025/Dec/SET50_100_H1_2026.pdf';

function buildUniverse(groups, setMembers = SET50_H1_2026, { generatedAt = new Date().toISOString() } = {}) {
    const entries = new Map();
    const ensure = (symbol, basis) => {
        if (!entries.has(symbol)) entries.set(symbol, {
            symbol,
            market: symbol.endsWith('.BK') ? 'SET' : symbol === 'BTC-USD' ? 'CRYPTO' : symbol.startsWith('^') ? 'INDEX' : 'US',
            groups: [],
            universeBasis: [],
            yahooVerification: { status: 'pending', checkedAt: null, bars: null, reason: null }
        });
        const row = entries.get(symbol);
        if (!row.universeBasis.includes(basis)) row.universeBasis.push(basis);
        return row;
    };

    for (const group of groups || []) {
        for (const original of group.members || []) {
            const symbol = String(original).toUpperCase();
            ensure(symbol, `peerGroups:${group.id}`).groups.push({ id: group.id, label: group.label });
        }
    }
    for (const bare of setMembers || []) ensure(`${String(bare).toUpperCase()}.BK`, 'set50-h1-2026');
    for (const symbol of US_ETFS) ensure(symbol, 'prompt-etf');
    for (const symbol of SECTOR_SPDRS) ensure(symbol, 'sector-spdr');
    for (const symbol of BENCHMARKS) ensure(symbol, symbol === 'BTC-USD' ? 'prompt-crypto' : 'prompt-index');

    const symbols = [...entries.values()].map((entry) => {
        entry.groups.sort((a, b) => a.id.localeCompare(b.id));
        entry.universeBasis.sort();
        return entry;
    }).sort((a, b) => a.symbol.localeCompare(b.symbol));
    return {
        schemaVersion: 1,
        generatedAt,
        selection: {
            rationale: 'All distinct services/peerGroups members plus prompt-named broad ETFs, sector SPDRs, Thai index candidates, and BTC-USD. SET50 membership uses the latest publicly downloadable official list found for H1 2026; H2 2026 download requires SET member login and is not represented as verified.',
            set50Period: '2026-01-01/2026-06-30',
            sources: [
                { title: 'SET50 / SET50FF Index Constituents, H1 2026', publisher: 'The Stock Exchange of Thailand', url: SET_SOURCE, accessedDate: '2026-10-01' },
                { title: 'List of Stocks in SET50 / SET50FF Index and SET100 / SET100FF Index', publisher: 'The Stock Exchange of Thailand', url: 'https://www.set.or.th/en/market/information/securities-list/constituents-list-set50-set100', accessedDate: '2026-10-01', note: 'H2 2026 list is shown as available for July 1–December 31, but download requires login.' }
            ]
        },
        symbols
    };
}

async function writeUniverseFile(filePath, groups) {
    const universe = buildUniverse(groups);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, `${JSON.stringify(universe, null, 2)}\n`, 'utf8');
    return universe;
}

module.exports = { BENCHMARKS, SECTOR_SPDRS, SET50_H1_2026, US_ETFS, buildUniverse, writeUniverseFile };
