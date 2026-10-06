'use strict';

const crypto = require('node:crypto');
const { FEATURE_VERSION, FEATURES, CONTEXT_FEATURES } = require('../../scripts/ta-data/train-short-term');
const { PACK_FEATURES, VERSION, buildSetupPatternFeatures } = require('./setupPatternFeatures');
const { SOURCE_MANIFEST_SHA256: BREADTH_SOURCE_MANIFEST_SHA256, SYMBOLS: BREADTH_UNIVERSE_SYMBOLS,
    UNIVERSE_SHA256: BREADTH_UNIVERSE_SHA256 } = require('./usEquityBreadthUniverse');

const BAR_INTERVAL_MS = 5 * 60 * 1000;
const MIN_TECHNICAL_LOOKBACK_BARS = 200;
const MAX_MARKET_CONTEXT_AGE_MS = 30 * 60 * 1000;
const FROZEN_PROVIDER = 'alpaca';
const FROZEN_FEED = 'sip';
const FROZEN_ADJUSTMENT = 'split';
const REQUIRED_MARKET_CONTEXT_SYMBOLS = Object.freeze(['GLD', 'SLV', 'SPY', 'USO']);
const NY_DATE_FORMATTER = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit'
});
const NY_CLOCK_FORMATTER = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});

const REQUIRED_CORE_FEATURES = Object.freeze(FEATURES.filter((name) => !CONTEXT_FEATURES.includes(name)));

function normalizeInterval(value) {
    const normalized = typeof value === 'string' ? value.trim().toLowerCase() : '';
    return ['5m', '5min', '5minute', '5minutes'].includes(normalized) ? '5m' : normalized;
}

function finite(value) {
    return typeof value === 'number' && Number.isFinite(value);
}

function parsedTimestamp(value) {
    if (typeof value !== 'string' || !/(?:Z|[+-]\d{2}:\d{2})$/i.test(value)) return NaN;
    const parsed = Date.parse(value);
    return Number.isSafeInteger(parsed) ? parsed : NaN;
}

function newYorkDate(ms) {
    const parts = Object.fromEntries(NY_DATE_FORMATTER.formatToParts(new Date(ms)).map(({ type, value }) => [type, value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
}

function newYorkMinute(ms) {
    const parts = Object.fromEntries(NY_CLOCK_FORMATTER.formatToParts(new Date(ms)).map(({ type, value }) => [type, value]));
    return Number(parts.hour) * 60 + Number(parts.minute);
}

function barTimestamp(bar) {
    const value = bar?.timestamp ?? bar?.date ?? bar?.time;
    if (typeof value === 'number') return Number.isSafeInteger(value) ? value : NaN;
    return parsedTimestamp(value);
}

function blocked(reasonCode, extra = {}) {
    return {
        status: 'unavailable', reasonCode, probability: null, featureVector: null,
        featureNames: null, availabilityVector: null, features: null, availability: null,
        schemaVersion: VERSION, ...extra
    };
}

function preflight(input) {
    if (!input || typeof input !== 'object') return { reasonCode: 'invalid_input' };
    const interval = normalizeInterval(input.interval);
    if (interval !== '5m') return { reasonCode: 'unsupported_interval' };
    const source = input.sourceContext;
    if (!source || typeof source !== 'object') return { reasonCode: 'source_context_required' };
    if (typeof input.expectedFeed !== 'string' || input.expectedFeed.trim().toLowerCase() !== FROZEN_FEED
        || typeof source.feed !== 'string' || source.feed.trim().toLowerCase() !== FROZEN_FEED) {
        return { reasonCode: 'feed_mismatch' };
    }
    if (typeof source.provider !== 'string' || source.provider.trim().toLowerCase() !== FROZEN_PROVIDER) return { reasonCode: 'provider_mismatch' };
    if (typeof source.adjustment !== 'string' || source.adjustment.trim().toLowerCase() !== FROZEN_ADJUSTMENT) return { reasonCode: 'adjustment_mismatch' };
    const sourceInterval = normalizeInterval(source.interval ?? source.timeframe);
    if (sourceInterval !== '5m') return { reasonCode: 'source_interval_mismatch' };
    const symbol = typeof input.symbol === 'string' ? input.symbol.trim().toUpperCase() : '';
    if (!symbol || typeof source.symbol !== 'string' || source.symbol.trim().toUpperCase() !== symbol
        || (input.event?.symbol && String(input.event.symbol).trim().toUpperCase() !== symbol)) {
        return { reasonCode: 'symbol_mismatch' };
    }
    if (!Array.isArray(input.bars) || !input.bars.length || !Number.isInteger(input.closedBarCount)
        || input.closedBarCount < 1 || input.closedBarCount > input.bars.length) return { reasonCode: 'closed_prefix_required' };
    const event = input.event;
    const signalIndex = event?.signalIndex ?? event?.confirmationIndex;
    if (!Number.isInteger(signalIndex) || signalIndex < 0 || signalIndex >= input.closedBarCount) return { reasonCode: 'signal_bar_not_closed' };
    if (signalIndex + 1 < MIN_TECHNICAL_LOOKBACK_BARS) return { reasonCode: 'insufficient_technical_lookback' };
    const signalBar = input.bars[signalIndex], signalStart = barTimestamp(signalBar);
    if (!Number.isSafeInteger(signalStart) || signalStart % BAR_INTERVAL_MS !== 0
        || signalBar?.isClosed === false || signalBar?.complete === false || signalBar?.closed === false) {
        return { reasonCode: 'signal_bar_not_closed' };
    }
    const signalCutoffMs = signalStart + BAR_INTERVAL_MS;
    const eventCutoffMs = parsedTimestamp(event.signalTimestamp);
    if (!Number.isSafeInteger(eventCutoffMs) || eventCutoffMs !== signalCutoffMs) return { reasonCode: 'signal_cutoff_mismatch' };
    const sourceAsOf = parsedTimestamp(source.asOf);
    if (!Number.isSafeInteger(sourceAsOf)) return { reasonCode: 'source_timestamp_required' };
    if (sourceAsOf > signalCutoffMs) return { reasonCode: 'future_feed_context' };
    if (sourceAsOf < signalCutoffMs) return { reasonCode: 'stale_feed_context' };
    if (source.sessionDate != null && source.sessionDate !== newYorkDate(signalStart)) return { reasonCode: 'session_date_mismatch' };
    const sessionOpenMinute = source.sessionOpenMinute, sessionCloseMinute = source.sessionCloseMinute;
    if (!Number.isInteger(sessionOpenMinute) || !Number.isInteger(sessionCloseMinute)
        || sessionOpenMinute < 0 || sessionOpenMinute > 1439 || sessionCloseMinute < 1 || sessionCloseMinute > 1440
        || sessionCloseMinute <= sessionOpenMinute || (sessionCloseMinute - sessionOpenMinute) % 5 !== 0) {
        return { reasonCode: 'session_calendar_required' };
    }
    if (newYorkMinute(signalStart) < sessionOpenMinute || newYorkMinute(signalStart) + 5 > sessionCloseMinute) {
        return { reasonCode: 'outside_regular_session' };
    }
    if (signalBar.symbol && String(signalBar.symbol).trim().toUpperCase() !== symbol) return { reasonCode: 'symbol_mismatch' };

    const firstIndex = signalIndex - MIN_TECHNICAL_LOOKBACK_BARS + 1;
    let previous = null;
    for (let index = firstIndex; index <= signalIndex; index++) {
        const bar = input.bars[index], time = barTimestamp(bar);
        if (typeof bar?.symbol !== 'string' || bar.symbol.trim().toUpperCase() !== symbol) return { reasonCode: 'symbol_mismatch' };
        if (bar.provider && String(bar.provider).trim().toLowerCase() !== FROZEN_PROVIDER) return { reasonCode: 'provider_mismatch' };
        if (bar.feed && String(bar.feed).trim().toLowerCase() !== FROZEN_FEED) return { reasonCode: 'feed_mismatch' };
        if (bar.adjustment && String(bar.adjustment).trim().toLowerCase() !== FROZEN_ADJUSTMENT) return { reasonCode: 'adjustment_mismatch' };
        if (!Number.isSafeInteger(time) || time % BAR_INTERVAL_MS !== 0 || (previous != null && time <= previous)
            || bar?.isClosed === false || bar?.complete === false || bar?.closed === false) {
            return { reasonCode: 'incomplete_same_session_lookback' };
        }
        const sessionDate = newYorkDate(time), sessionBounds = source.sessionBoundsByDate?.[sessionDate];
        if (!sessionBounds || !Number.isInteger(sessionBounds.openMinute) || !Number.isInteger(sessionBounds.closeMinute)) {
            return { reasonCode: 'session_calendar_required' };
        }
        if (newYorkMinute(time) < sessionBounds.openMinute || newYorkMinute(time) + 5 > sessionBounds.closeMinute) {
            return { reasonCode: 'outside_regular_session' };
        }
        if (previous != null && newYorkDate(time) === newYorkDate(previous) && time - previous !== BAR_INTERVAL_MS) {
            return { reasonCode: 'incomplete_same_session_lookback' };
        }
        previous = time;
    }

    const technicalSource = input.technicalFeatureProvenance;
    if (!technicalSource || typeof technicalSource !== 'object') return { reasonCode: 'technical_feature_provenance_required' };
    if (String(technicalSource.symbol || '').trim().toUpperCase() !== symbol
        || String(technicalSource.provider || '').trim().toLowerCase() !== FROZEN_PROVIDER
        || String(technicalSource.feed || '').trim().toLowerCase() !== FROZEN_FEED
        || String(technicalSource.adjustment || '').trim().toLowerCase() !== FROZEN_ADJUSTMENT
        || normalizeInterval(technicalSource.interval) !== '5m'
        || technicalSource.featureVersion !== FEATURE_VERSION) return { reasonCode: 'technical_feature_provenance_mismatch' };
    const technicalAsOf = parsedTimestamp(technicalSource.asOf);
    if (!Number.isSafeInteger(technicalAsOf) || technicalAsOf > signalCutoffMs) return { reasonCode: 'future_technical_features' };
    if (technicalAsOf < signalCutoffMs) return { reasonCode: 'stale_technical_features' };
    if (CONTEXT_FEATURES.some((name) => finite(input.technicalFeatures?.[name]))) {
        const context15AsOf = parsedTimestamp(technicalSource.context15AsOf);
        if (!Number.isSafeInteger(context15AsOf) || context15AsOf > signalCutoffMs) return { reasonCode: 'future_technical_context' };
        if (signalCutoffMs - context15AsOf > MAX_MARKET_CONTEXT_AGE_MS) return { reasonCode: 'stale_technical_context' };
    }

    if (input.marketContextFeatures != null) {
        const contextSource = source.marketContext;
        if (!contextSource || typeof contextSource !== 'object') return { reasonCode: 'market_context_provenance_required' };
        if (String(contextSource.provider || '').trim().toLowerCase() !== FROZEN_PROVIDER
            || String(contextSource.feed || '').trim().toLowerCase() !== FROZEN_FEED
            || String(contextSource.adjustment || '').trim().toLowerCase() !== FROZEN_ADJUSTMENT) return { reasonCode: 'market_context_feed_mismatch' };
        const contextAsOf = parsedTimestamp(contextSource.asOf);
        if (!Number.isSafeInteger(contextAsOf) || contextAsOf > signalCutoffMs) return { reasonCode: 'future_market_context' };
        if (contextAsOf < signalCutoffMs) return { reasonCode: 'stale_market_context' };
        if (!Array.isArray(contextSource.symbols)
            || JSON.stringify([...new Set(contextSource.symbols.map((item) => String(item).trim().toUpperCase()))].sort()) !== JSON.stringify(REQUIRED_MARKET_CONTEXT_SYMBOLS)) {
            return { reasonCode: 'market_context_symbols_mismatch' };
        }
        const sourceAsOfBySymbol = contextSource.sourceAsOfBySymbol;
        const requireExactAssetTimestamp = (asset, required) => {
            if (!required) return null;
            const timestamp = parsedTimestamp(sourceAsOfBySymbol?.[asset]);
            if (!Number.isSafeInteger(timestamp)) return 'market_context_source_timestamp_required';
            if (timestamp !== signalCutoffMs) return 'stale_market_context_source';
            return null;
        };
        for (const [asset, required] of [
            ['SPY', input.marketContextFeatures.spyReturn15mAvailable === 1 || input.marketContextFeatures.spyReturn60mAvailable === 1],
            ['GLD', input.marketContextFeatures.gld15mAvailable === 1 || input.marketContextFeatures.gld60mAvailable === 1],
            ['SLV', input.marketContextFeatures.slv15mAvailable === 1 || input.marketContextFeatures.slv60mAvailable === 1],
            ['USO', input.marketContextFeatures.uso15mAvailable === 1 || input.marketContextFeatures.uso60mAvailable === 1]
        ]) {
            const reasonCode = requireExactAssetTimestamp(asset, required);
            if (reasonCode) return { reasonCode };
        }
        if (input.marketContextFeatures.spyPriorDailyContextAvailable === 1) {
            const dailyAsOf = parsedTimestamp(contextSource.priorDailyAsOf);
            if (!Number.isSafeInteger(dailyAsOf)) return { reasonCode: 'market_context_source_timestamp_required' };
            const dailyDate = newYorkDate(dailyAsOf), signalDate = newYorkDate(signalStart);
            if (dailyAsOf >= signalCutoffMs || dailyDate >= signalDate) return { reasonCode: 'future_market_context' };
            const previousSessionDate = Object.keys(source.sessionBoundsByDate || {}).filter((date) => date < signalDate).sort().at(-1);
            if (!previousSessionDate || dailyDate !== previousSessionDate) return { reasonCode: 'stale_market_context_source' };
        }
        const breadthAvailable = input.marketContextFeatures.sampleBreadthAvailable === 1;
        const universe = contextSource.selectedUniverseSymbols;
        const normalizedUniverse = Array.isArray(universe) ? universe.map((item) => String(item).trim().toUpperCase()).sort() : [];
        const universeHash = normalizedUniverse.length
            ? crypto.createHash('sha256').update(`${normalizedUniverse.join('\n')}\n`, 'utf8').digest('hex') : null;
        if (normalizedUniverse.length !== BREADTH_UNIVERSE_SYMBOLS.length
            || new Set(normalizedUniverse).size !== BREADTH_UNIVERSE_SYMBOLS.length
            || JSON.stringify(normalizedUniverse) !== JSON.stringify(BREADTH_UNIVERSE_SYMBOLS)
            || universeHash !== BREADTH_UNIVERSE_SHA256
            || contextSource.selectedUniverseSha256 !== BREADTH_UNIVERSE_SHA256
            || contextSource.selectedUniverseManifestSha256 !== BREADTH_SOURCE_MANIFEST_SHA256) {
            return { reasonCode: 'selected_breadth_universe_mismatch' };
        }
        if (breadthAvailable) {
            const asOfBySymbol = contextSource.selectedUniverseAsOf;
            if (!asOfBySymbol || typeof asOfBySymbol !== 'object' || Array.isArray(asOfBySymbol)
                || JSON.stringify(Object.keys(asOfBySymbol).map((item) => item.toUpperCase()).sort()) !== JSON.stringify(normalizedUniverse)) {
                return { reasonCode: 'selected_breadth_universe_mismatch' };
            }
            for (const timestampValue of Object.values(asOfBySymbol)) {
                if (parsedTimestamp(timestampValue) !== signalCutoffMs) return { reasonCode: 'stale_market_context_source' };
            }
        }
    }
    const technical = input.technicalFeatures;
    if (!technical || typeof technical !== 'object') return { reasonCode: 'core_feature_unavailable' };
    const missingCoreFeature = REQUIRED_CORE_FEATURES.find((name) => !finite(technical[name]));
    if (missingCoreFeature) return { reasonCode: 'core_feature_unavailable', missingFeature: missingCoreFeature };
    return { signalIndex, signalTimestamp: new Date(signalCutoffMs).toISOString(), symbol, interval, feed: source.feed };
}

function buildShortTermSetupFeatures(input = {}) {
    const gate = preflight(input);
    if (gate.reasonCode) return blocked(gate.reasonCode, gate.missingFeature ? { missingFeature: gate.missingFeature } : {});
    try {
        const built = buildSetupPatternFeatures(input);
        const orderedNames = [...PACK_FEATURES.F3];
        const featureVector = orderedNames.map((name) => built.features[name] ?? null);
        const availabilityVector = orderedNames.map((name) => Boolean(built.availability[name]));
        return {
            status: 'features_ready', reasonCode: 'features_ready', probability: null,
            schemaVersion: built.schemaVersion, featureCutoffAt: built.signalTimestamp,
            symbol: gate.symbol, feed: gate.feed, interval: gate.interval,
            featureNames: orderedNames, featureVector, availabilityVector,
            features: built.features, availability: built.availability, patterns: built.patterns,
            limitations: built.limitations, details: built.details
        };
    } catch (error) {
        if (/^trade plan /.test(error.message)) return blocked('trade_plan_mismatch');
        if (/context availability flag|unavailable context group|available context group/.test(error.message)) return blocked('invalid_market_context_availability');
        return blocked('invalid_event');
    }
}

module.exports = { MAX_MARKET_CONTEXT_AGE_MS, MIN_TECHNICAL_LOOKBACK_BARS, REQUIRED_CORE_FEATURES, buildShortTermSetupFeatures, normalizeInterval };
