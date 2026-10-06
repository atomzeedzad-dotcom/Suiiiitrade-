'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROUND_TRIP_COST_BPS = Object.freeze([0, 5, 10]);
const QUOTE_SAMPLE_DIRECTORY = 'data/ta/incoming/alpaca-sip-quotes/2026-10-05T03-21-32-396Z';
const LOCAL_TIME = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});

function getCostScenario(roundTripBps) {
    if (!ROUND_TRIP_COST_BPS.includes(roundTripBps)) {
        throw new RangeError('Only the declared round-trip scenarios 0, 5, and 10 bps are supported');
    }
    return {
        roundTripBps,
        costFraction: roundTripBps / 10000,
        scenarioId: `round-trip-${roundTripBps}bps-v1`,
        source: 'declared_all_in_sensitivity_scenario',
        upperBound: false
    };
}

function requirePositive(value, name) {
    if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${name} must be a finite positive number`);
}

function calculateCostRiskRatio({ plannedEntryPrice, initialRiskPerShare, roundTripBps } = {}) {
    requirePositive(plannedEntryPrice, 'planned entry price');
    requirePositive(initialRiskPerShare, 'initial risk');
    const scenario = getCostScenario(roundTripBps);
    const costPerShare = plannedEntryPrice * scenario.costFraction;
    return Number((costPerShare / initialRiskPerShare).toFixed(12));
}

function calculateNetR({ side, entryPrice, exitPrice, initialRiskPerShare, roundTripBps, executed = true } = {}) {
    if (!['long', 'short'].includes(side)) throw new RangeError('Side must be long or short');
    requirePositive(entryPrice, 'entry price');
    requirePositive(exitPrice, 'exit price');
    requirePositive(initialRiskPerShare, 'initial risk');
    const scenario = getCostScenario(roundTripBps);
    if (executed === false) {
        return {
            grossR: 0, roundTripCostPerShare: 0, costR: 0, netR: 0, executed: false,
            costAppliedOnce: false, costSource: 'no_fill_zero_outcome',
            executableSideStatus: side === 'long' ? 'long_proxy' : 'hypothetical_only_borrow_unverified'
        };
    }
    if (executed !== true) throw new TypeError('Executed must be an explicit boolean');
    const direction = side === 'long' ? 1 : -1;
    const grossMovePerShare = direction * (exitPrice - entryPrice);
    const roundTripCostPerShare = entryPrice * scenario.costFraction;
    const grossR = grossMovePerShare / initialRiskPerShare;
    const costR = roundTripCostPerShare / initialRiskPerShare;
    return {
        grossR: Number(grossR.toFixed(12)),
        roundTripCostPerShare: Number(roundTripCostPerShare.toFixed(12)),
        costR: Number(costR.toFixed(12)),
        netR: Number((grossR - costR).toFixed(12)),
        executed: true,
        costAppliedOnce: true,
        costSource: 'declared_all_in_round_trip_scenario',
        scenarioId: scenario.scenarioId,
        executableSideStatus: side === 'long' ? 'long_proxy' : 'hypothetical_only_borrow_unverified'
    };
}

function quantile(values, probability) {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const index = (sorted.length - 1) * probability;
    const lower = Math.floor(index), upper = Math.ceil(index);
    return sorted[lower] + (sorted[upper] - sorted[lower]) * (index - lower);
}

function distribution(values) {
    if (!values.length) return { count: 0, median: null, p90: null, maximum: null };
    return {
        count: values.length,
        median: Number(quantile(values, 0.5).toFixed(6)),
        p90: Number(quantile(values, 0.9).toFixed(6)),
        maximum: Number(Math.max(...values).toFixed(6))
    };
}

function localSessionClock(timestamp) {
    const epoch = Date.parse(timestamp || '');
    if (!Number.isFinite(epoch)) throw new Error('Quote sample contains an invalid timestamp');
    const parts = Object.fromEntries(LOCAL_TIME.formatToParts(new Date(epoch)).map((part) => [part.type, part.value]));
    return { date: `${parts.year}-${parts.month}-${parts.day}`, minute: Number(parts.hour) * 60 + Number(parts.minute) };
}

function timeOfDayBucket(minute) {
    if (minute < 600) return 'opening';
    if (minute < 720) return 'morning';
    if (minute < 840) return 'midday';
    if (minute < 930) return 'afternoon';
    if (minute < 960) return 'closing';
    return 'outside_regular_session';
}

function increment(counts, key) { counts[key] = (counts[key] || 0) + 1; }

function summarizeQuoteSample({ events, quotes } = {}) {
    if (!Array.isArray(events) || !Array.isArray(quotes) || !events.length || !quotes.length) {
        throw new Error('Quote summary requires selected events and quote rows');
    }
    const eventIds = new Set();
    const bySymbolEvents = Object.create(null);
    const byFold = Object.create(null), byRegime = Object.create(null), byYear = Object.create(null), byTimeOfDay = Object.create(null);
    for (const event of events) {
        const identity = `${event.symbol}|${event.signalTimestamp}`;
        if (!event.symbol || !Number.isFinite(Date.parse(event.signalTimestamp || '')) || eventIds.has(identity)) {
            throw new Error('Selected quote sample contains duplicate or malformed events');
        }
        eventIds.add(identity);
        increment(bySymbolEvents, event.symbol);
        increment(byFold, event.foldId || 'unspecified');
        increment(byRegime, event.spyRegime || 'unspecified');
        increment(byYear, event.sessionDate?.slice(0, 4) || event.signalTimestamp.slice(0, 4));
        const clock = localSessionClock(event.signalTimestamp);
        if (clock.date !== event.sessionDate) throw new Error('Selected event date disagrees with New York session date');
        increment(byTimeOfDay, timeOfDayBucket(clock.minute));
    }
    const spreads = [];
    const ages = [];
    const quoteRowsBySymbol = Object.create(null);
    for (const row of quotes) {
        const eventTime = Date.parse(row.eventTimestamp || '');
        const quoteTime = Date.parse(row.quote?.t || '');
        const bid = Number(row.quote?.bp), ask = Number(row.quote?.ap), age = Number(row.quoteAgeMs);
        if (!eventTime || !quoteTime || quoteTime > eventTime || !(bid > 0) || !(ask >= bid)
            || !Number.isFinite(age) || age < 0 || Math.abs(eventTime - quoteTime - age) > 1) {
            throw new Error('Quote sample has invalid, future-dated, or inconsistent quote/age data');
        }
        const midpoint = (bid + ask) / 2;
        spreads.push((ask - bid) / midpoint * 10000);
        ages.push(age);
        increment(quoteRowsBySymbol, row.symbol);
    }
    const symbolNames = [...new Set([...Object.keys(bySymbolEvents), ...Object.keys(quoteRowsBySymbol)])].sort();
    return {
        selectedEventCount: events.length,
        quoteRowCount: quotes.length,
        symbols: symbolNames,
        bySymbol: symbolNames.map((symbol) => ({ symbol, events: bySymbolEvents[symbol] || 0, quotes: quoteRowsBySymbol[symbol] || 0 })),
        byFold,
        byRegime,
        byYear,
        byTimeOfDay,
        spreadBps: distribution(spreads),
        quoteAgeMs: distribution(ages),
        quoteTimestampPolicy: 'latest historical quote at or before event time; source selection limits quote lookback to 30 seconds',
        summaryOnly: true
    };
}

function sha256File(filePath) {
    return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function readJson(root, relativePath) {
    return JSON.parse(fs.readFileSync(path.resolve(root, relativePath), 'utf8'));
}

function buildExecutionAssumptions({ root = path.resolve(__dirname, '../..'), createdAt = new Date().toISOString() } = {}) {
    const manifestPath = path.posix.join(QUOTE_SAMPLE_DIRECTORY, 'manifest.json');
    const manifest = readJson(root, manifestPath);
    const quotePath = path.posix.join(QUOTE_SAMPLE_DIRECTORY, manifest.output?.file || '');
    const absoluteQuotePath = path.resolve(root, quotePath);
    if (!manifest.output?.file || sha256File(absoluteQuotePath) !== manifest.output.sha256) throw new Error('Quote sample hash does not match its manifest');
    if (manifest.rights?.rawDataSharedExternally !== false || manifest.rights?.modelWeightsRetained !== false
        || manifest.rights?.appForecastApproved !== false) throw new Error('Local-only quote rights gate changed');
    const quotes = fs.readFileSync(absoluteQuotePath, 'utf8').trim().split(/\r?\n/).map((line) => JSON.parse(line));
    if (quotes.length !== manifest.output.rowCount) throw new Error('Quote sample row count disagrees with manifest');
    const quoteSummary = summarizeQuoteSample({ events: manifest.protocol?.selectedEvents, quotes });
    const audit = readJson(root, 'data/ta/model-improvement/dataset-audit-v3.json');
    if (audit.status !== 'pass' || audit.source?.quoteScaleAudit?.quotePriceScaleJoinedToBars !== false) {
        throw new Error('T18 quote-scale audit is missing or reports a forbidden price join');
    }
    return {
        schemaVersion: 'private-short-term-execution-assumptions-v1',
        createdAt,
        status: 'research_sensitivity_scenarios_only',
        protocolVersion: 'us-setup-net-outcome-pilot-v1',
        roundTripScenarios: ROUND_TRIP_COST_BPS.map((bps) => ({
            ...getCostScenario(bps),
            interpretation: bps === 0 ? 'diagnostic zero-cost baseline; not executable performance'
                : bps === 5 ? 'primary declared assumed round-trip cost; not measured fills'
                    : 'stress sensitivity scenario; not a worst-case upper bound'
        })),
        application: {
            reference: 'entry notional, round trip',
            costPriceFormula: 'entryPrice * roundTripBps / 10000 (applied exactly once)',
            netRFormula: '(directionAdjustedExitMinusEntry - roundTripCostPerShare) / signalTimeInitialRiskPerShare',
            costRiskRatioFormula: '(plannedEntryPrice * roundTripBps / 10000) / signalTimeInitialRiskPerShare',
            noFillOutcome: 'netR = 0; no cost is charged; report separately from executed trade win rate',
            stopAndTargetPrices: 'OHLC proxies; no simulated NBBO fill, queue priority, or market impact'
        },
        componentAccounting: {
            commissionBps: null,
            regulatoryAndExchangeFeesBps: null,
            spreadRoundTripBps: null,
            slippageRoundTripBps: null,
            status: 'unidentified_for_each_trade',
            rule: '0/5/10 bps are all-in sensitivity totals. The quote spread sample is reported separately and must not be added on top or double-counted as an actual fill. Replace fixed scenarios only with complete entry/exit/fee evidence.'
        },
        quoteSample: {
            manifestPath,
            manifestSha256: sha256File(path.resolve(root, manifestPath)),
            dataPath: quotePath,
            dataSha256: manifest.output.sha256,
            provider: manifest.source?.provider || 'Alpaca',
            feed: manifest.source?.feed || 'sip',
            rights: 'private local descriptive research; raw rows are not shared; no weights retained; no app output approved',
            missingCoveragePercent: manifest.output.missingCoveragePercent,
            selectionRule: manifest.protocol.selectionRule,
            timestampRange: { first: manifest.output.firstEventTimestamp, last: manifest.output.lastEventTimestamp },
            audit: quoteSummary,
            scaleMismatchRowsAgainstSplitAdjustedBars: audit.source.quoteScaleAudit.rowsOutsideTwoPercent,
            priceLevelsJoinedToAdjustedBars: false,
            use: 'Dimensionless quote spread and snapshot age are descriptive only; do not infer execution fills or market-wide costs.'
        },
        costRiskPolicy: {
            ratioAvailableAtSignal: true,
            thresholdStatus: 'not_selected_in_T20',
            thresholdSelectionSplit: 'policy_only',
            rule: 'Expose costRiskRatio to the policy stage; select any no-trade cutoff using only the policy split, never tune/calibration/outer outcomes.'
        },
        shortSide: {
            status: 'hypothetical_only',
            executable: false,
            missingEvidence: ['point-in-time borrow availability', 'borrow fees', 'locate constraints', 'short-sale execution evidence']
        },
        limitations: [
            'The historical quote sample contains 100 selected events and 200 quote snapshots for five representative symbols, from 2020-12-04 through 2025-08-26; it does not represent all 70 equities or current market conditions.',
            'Quoted spread p90 and maximum describe this small stratified sample only; the maximum observed sample spread can exceed the 10 bps sensitivity scenario.',
            'No actual trades, fill records, complete commission/fee schedule, queue model, or market-impact evidence are present; all-in scenarios are assumptions, not observed net returns.',
            'The current runtime source differs from the research source, so no shadow or web forecast is approved.'
        ]
    };
}

function writeExecutionAssumptions(root, assumptions) {
    const output = path.resolve(root, 'data/ta/model-improvement/execution-assumptions-v1.json');
    fs.writeFileSync(output, JSON.stringify(assumptions, null, 2) + '\n', { flag: 'wx' });
    return output;
}

function main(argv = process.argv.slice(2)) {
    const rootIndex = argv.indexOf('--root');
    const root = rootIndex >= 0 ? path.resolve(argv[rootIndex + 1] || '') : path.resolve(__dirname, '../..');
    const assumptions = buildExecutionAssumptions({ root });
    const output = writeExecutionAssumptions(root, assumptions);
    process.stdout.write(JSON.stringify({ status: assumptions.status, scenariosBps: assumptions.roundTripScenarios.map((row) => row.roundTripBps),
        quoteRows: assumptions.quoteSample.audit.quoteRowCount, selectedEvents: assumptions.quoteSample.audit.selectedEventCount,
        spreadBps: assumptions.quoteSample.audit.spreadBps, output: path.relative(root, output).split(path.sep).join('/') }, null, 2) + '\n');
}

if (require.main === module) {
    try { main(); } catch (error) {
        process.stderr.write((error.stack || error.message || String(error)) + '\n');
        process.exitCode = 1;
    }
}

module.exports = {
    ROUND_TRIP_COST_BPS,
    buildExecutionAssumptions,
    calculateCostRiskRatio,
    calculateNetR,
    getCostScenario,
    summarizeQuoteSample,
    writeExecutionAssumptions
};
