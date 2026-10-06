'use strict';

const { FEATURES: TECHNICAL_FEATURES } = require('../../scripts/ta-data/train-short-term');
const indicators = require('./indicators');
const { FEATURE_MANIFEST } = require('./features');
const { detectDoubleTopsAndBottoms } = require('./patterns');
const { detectRangeBreakouts, detectTriangles } = require('./catalog/detectors');

const VERSION = 'short-term-setup-pattern-v1';
const BAR_INTERVAL_MS = 5 * 60 * 1000;
const NY = 'America/New_York';
const MIN_PRIOR_SLOT_SESSIONS = 5;
const PRIOR_SLOT_SESSIONS = 20;
const PATTERN_MAX_AGE_BARS = 100;
const STOP_BUFFER_ATR = 0.1;
const TARGET_R_MULTIPLE = 1.5;
const PULLBACK_LOOKBACK_BARS = 3;
const SETUP_IDS = Object.freeze(['breakout_retest', 'trend_pullback', 'level_rejection']);
const CONTEXT_FEATURES = Object.freeze([
    'spyReturn15m', 'spyReturn60m', 'spyRealizedVol60m', 'spyPrior20dReturn', 'spyPrior20dRealizedVol',
    'symbolRelativeReturn15m', 'spyReturn15mAvailable', 'spyReturn60mAvailable', 'spyPriorDailyContextAvailable',
    'sampleBreadthUp15m', 'sampleBreadthDown15m', 'sampleBreadthMedian15m', 'sampleBreadthDispersion15m',
    'sampleBreadthAboveEma20', 'sampleBreadthNScaled', 'sampleBreadthAvailable',
    'gldReturn15m', 'gldReturn60m', 'gld15mAvailable', 'gld60mAvailable',
    'slvReturn15m', 'slvReturn60m', 'slv15mAvailable', 'slv60mAvailable',
    'usoReturn15m', 'usoReturn60m', 'uso15mAvailable', 'uso60mAvailable'
]);
const CONTEXT_AVAILABILITY_GROUPS = Object.freeze({
    spyReturn15mAvailable: ['spyReturn15m', 'symbolRelativeReturn15m'],
    spyReturn60mAvailable: ['spyReturn60m', 'spyRealizedVol60m'],
    spyPriorDailyContextAvailable: ['spyPrior20dReturn', 'spyPrior20dRealizedVol'],
    sampleBreadthAvailable: ['sampleBreadthUp15m', 'sampleBreadthDown15m', 'sampleBreadthMedian15m',
        'sampleBreadthDispersion15m', 'sampleBreadthAboveEma20'],
    gld15mAvailable: ['gldReturn15m'], gld60mAvailable: ['gldReturn60m'],
    slv15mAvailable: ['slvReturn15m'], slv60mAvailable: ['slvReturn60m'],
    uso15mAvailable: ['usoReturn15m'], uso60mAvailable: ['usoReturn60m']
});

const F0_EXTRA = Object.freeze([
    'side_long', 'side_short', 'risk_atr', 'reward_risk', 'minutes_since_rth_open'
]);
const F1_EXTRA = Object.freeze([
    ...SETUP_IDS.map((id) => `setup_${id}`), 'confirmation_age_bars', 'distance_to_invalidation_atr',
    'breakout_strength_atr', 'retest_recovery_atr', 'volume_vs_prior_same_slot'
]);
const F2_EXTRA = Object.freeze([
    'double_top_present', 'double_top_height_atr', 'double_top_symmetry_atr', 'double_top_anchor_separation_bars',
    'double_top_age_bars', 'double_top_failed_count', 'double_bottom_present', 'double_bottom_height_atr',
    'double_bottom_symmetry_atr', 'double_bottom_anchor_separation_bars', 'double_bottom_age_bars',
    'double_bottom_failed_count', 'compression_candidate_present', 'compression_height_atr',
    'compression_upper_slope_atr_per_bar', 'compression_lower_slope_atr_per_bar', 'compression_touch_count',
    'compression_symmetry', 'compression_anchor_separation_bars', 'compression_age_bars', 'compression_confirmed',
    'compression_broken', 'compression_retest', 'compression_invalidated', 'flag_present', 'flag_height_atr',
    'flag_upper_slope_atr_per_bar', 'flag_lower_slope_atr_per_bar', 'flag_touch_count', 'flag_symmetry',
    'flag_anchor_separation_bars', 'flag_age_bars', 'flag_failed', 'pullback_trend_alignment',
    'pullback_recovery_strength_atr', 'pullback_age_bars', 'rectangle_present', 'rectangle_height_atr',
    'rectangle_touch_count', 'rectangle_symmetry', 'rectangle_anchor_separation_bars', 'rectangle_age_bars',
    'confirmed_pattern_break_count', 'double_pattern_retest_count', 'confirmed_double_pattern_invalidated_count'
]);
const INTERACTION_FEATURES = Object.freeze(['trend_x_setup_strength', 'cost_risk_x_atr_regime']);
const PACK_FEATURES = Object.freeze({
    F0: Object.freeze([...TECHNICAL_FEATURES, ...F0_EXTRA]),
    F1: Object.freeze([...TECHNICAL_FEATURES, ...F0_EXTRA, ...F1_EXTRA]),
    F2: Object.freeze([...TECHNICAL_FEATURES, ...F0_EXTRA, ...F1_EXTRA, ...F2_EXTRA]),
    F3: Object.freeze([...TECHNICAL_FEATURES, ...F0_EXTRA, ...F1_EXTRA, ...F2_EXTRA, ...CONTEXT_FEATURES, ...INTERACTION_FEATURES])
});
const SETUP_NAMES = new Set(SETUP_IDS);
const CONTEXT_AVAILABILITY = Object.freeze({
    spyReturn15m: 'spyReturn15mAvailable',
    spyReturn60m: 'spyReturn60mAvailable',
    spyRealizedVol60m: 'spyReturn60mAvailable',
    spyPrior20dReturn: 'spyPriorDailyContextAvailable',
    spyPrior20dRealizedVol: 'spyPriorDailyContextAvailable',
    symbolRelativeReturn15m: 'spyReturn15mAvailable',
    sampleBreadthUp15m: 'sampleBreadthAvailable',
    sampleBreadthDown15m: 'sampleBreadthAvailable',
    sampleBreadthMedian15m: 'sampleBreadthAvailable',
    sampleBreadthDispersion15m: 'sampleBreadthAvailable',
    sampleBreadthAboveEma20: 'sampleBreadthAvailable',
    gldReturn15m: 'gld15mAvailable', gldReturn60m: 'gld60mAvailable',
    slvReturn15m: 'slv15mAvailable', slvReturn60m: 'slv60mAvailable',
    usoReturn15m: 'uso15mAvailable', usoReturn60m: 'uso60mAvailable'
});
const DATE_FORMATTER = new Intl.DateTimeFormat('en-US', {
    timeZone: NY, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    hourCycle: 'h23'
});
const BASE_FEATURE_DEFINITIONS = new Map(FEATURE_MANIFEST.map((item) => [item.name, item]));
const CUSTOM_TECHNICAL_DEFINITIONS = Object.freeze({
    roc3: { type: 'continuous', definition: 'adjustedClose[t]/adjustedClose[t-3]-1 within the current contiguous intraday segment', lookback: 3, nanPolicy: 'null_until_three_prior_bars' },
    context15_close_ema20_atr: { type: 'continuous', definition: '(completed 15-minute close - EMA20) / ATR14 for the latest completed 15-minute bucket', lookback: 20, nanPolicy: 'null_if_no_fresh_completed_bucket' },
    context15_ema20_ema50_atr: { type: 'continuous', definition: '(EMA20 - EMA50) / ATR14 on the latest completed 15-minute bucket', lookback: 50, nanPolicy: 'null_if_no_fresh_completed_bucket' },
    context15_ema20_slope4: { type: 'continuous', definition: 'EMA20[t]/EMA20[t-4]-1 on completed 15-minute buckets', lookback: 5, nanPolicy: 'null_if_no_fresh_completed_bucket' },
    context15_rsi14: { type: 'continuous', definition: 'Wilder RSI14 on completed 15-minute buckets', lookback: 15, nanPolicy: 'null_if_no_fresh_completed_bucket' },
    context15_atr_pct: { type: 'continuous', definition: 'ATR14 / close on completed 15-minute buckets', lookback: 14, nanPolicy: 'null_if_no_fresh_completed_bucket' },
    support_level_present: { type: 'binary', definition: 'One when the nearest confirmed pivot low within the 180-bar window is at or below the signal close.', lookback: 180, nanPolicy: 'zero_means_no_confirmed_level_in_window' },
    support_level_distance_atr: { type: 'continuous|null', definition: '(close - nearest confirmed pivot support) / ATR14.', lookback: 180, nanPolicy: 'zero_only_when_no_level_is_available; consult support_level_present' },
    resistance_level_present: { type: 'binary', definition: 'One when the nearest confirmed pivot high within the 180-bar window is at or above the signal close.', lookback: 180, nanPolicy: 'zero_means_no_confirmed_level_in_window' },
    resistance_level_distance_atr: { type: 'continuous|null', definition: '(nearest confirmed pivot resistance - close) / ATR14.', lookback: 180, nanPolicy: 'zero_only_when_no_level_is_available; consult resistance_level_present' },
    higher_high: { type: 'binary', definition: 'One when the latest confirmed pivot high is above the preceding confirmed pivot high.', lookback: 180, nanPolicy: 'zero_means_condition_not_present_or_insufficient_pair' },
    higher_low: { type: 'binary', definition: 'One when the latest confirmed pivot low is above the preceding confirmed pivot low.', lookback: 180, nanPolicy: 'zero_means_condition_not_present_or_insufficient_pair' },
    lower_high: { type: 'binary', definition: 'One when the latest confirmed pivot high is below the preceding confirmed pivot high.', lookback: 180, nanPolicy: 'zero_means_condition_not_present_or_insufficient_pair' },
    lower_low: { type: 'binary', definition: 'One when the latest confirmed pivot low is below the preceding confirmed pivot low.', lookback: 180, nanPolicy: 'zero_means_condition_not_present_or_insufficient_pair' },
    support_line_present: { type: 'binary', definition: 'One when the confirmed-pivot support-line detector returns a line at the signal prefix.', lookback: 180, nanPolicy: 'zero_means_no_line_candidate' },
    support_line_distance_atr: { type: 'continuous|null', definition: 'Signal close distance from the projected confirmed support line divided by ATR14.', lookback: 180, nanPolicy: 'zero_only_when_no_line_is_available; consult support_line_present' },
    support_line_break: { type: 'binary', definition: 'One when signal close is at least 0.5 ATR below the projected confirmed support line.', lookback: 180, nanPolicy: 'zero_means_condition_not_present' },
    resistance_line_present: { type: 'binary', definition: 'One when the confirmed-pivot resistance-line detector returns a line at the signal prefix.', lookback: 180, nanPolicy: 'zero_means_no_line_candidate' },
    resistance_line_distance_atr: { type: 'continuous|null', definition: 'Signal close distance from the projected confirmed resistance line divided by ATR14.', lookback: 180, nanPolicy: 'zero_only_when_no_line_is_available; consult resistance_line_present' },
    resistance_line_break: { type: 'binary', definition: 'One when signal close is at least 0.5 ATR above the projected confirmed resistance line.', lookback: 180, nanPolicy: 'zero_means_condition_not_present' }
});
const MARKET_CONTEXT_DEFINITIONS = Object.freeze({
    spyReturn15m: 'SPY close return over three completed five-minute bars, constrained to a contiguous same-session segment.',
    spyReturn60m: 'SPY close return over twelve completed five-minute bars, constrained to a contiguous same-session segment.',
    spyRealizedVol60m: 'Population standard deviation of twelve contiguous one-bar log returns for SPY.',
    spyPrior20dReturn: 'Prior daily SPY 20-session return supplied by the researched daily context.',
    spyPrior20dRealizedVol: 'Prior daily SPY 20-session realized volatility supplied by the researched daily context.',
    symbolRelativeReturn15m: 'Symbol 15-minute close return minus SPY 15-minute close return.',
    spyReturn15mAvailable: 'One when the SPY 15-minute return is available at the exact signal close.',
    spyReturn60mAvailable: 'One when SPY 60-minute return and realized volatility are both available at the exact signal close.',
    spyPriorDailyContextAvailable: 'One when both prior 20-session daily SPY context values are available.',
    sampleBreadthUp15m: 'Fraction of selected-universe observations with positive symbol 15-minute return at this signal timestamp.',
    sampleBreadthDown15m: 'Fraction of selected-universe observations with negative symbol 15-minute return at this signal timestamp.',
    sampleBreadthMedian15m: 'Median symbol 15-minute return across selected-universe observations at this signal timestamp.',
    sampleBreadthDispersion15m: 'Population standard deviation of symbol 15-minute returns across selected-universe observations at this signal timestamp.',
    sampleBreadthAboveEma20: 'Fraction of selected-universe observations whose close is above EMA20 at this signal timestamp.',
    sampleBreadthNScaled: 'min(1, available selected-universe observations / 70); reports sample coverage, not market-wide breadth.',
    sampleBreadthAvailable: 'One only when at least 35 of the selected 70 equities contribute a valid observation at this timestamp.',
    gldReturn15m: 'GLD proxy close return over three completed five-minute bars, when available.',
    gldReturn60m: 'GLD proxy close return over twelve completed five-minute bars, when available.',
    gld15mAvailable: 'One when GLD proxy 15-minute return is available.', gld60mAvailable: 'One when GLD proxy 60-minute return is available.',
    slvReturn15m: 'SLV proxy close return over three completed five-minute bars, when available.',
    slvReturn60m: 'SLV proxy close return over twelve completed five-minute bars, when available.',
    slv15mAvailable: 'One when SLV proxy 15-minute return is available.', slv60mAvailable: 'One when SLV proxy 60-minute return is available.',
    usoReturn15m: 'USO proxy close return over three completed five-minute bars, when available.',
    usoReturn60m: 'USO proxy close return over twelve completed five-minute bars, when available.',
    uso15mAvailable: 'One when USO proxy 15-minute return is available.', uso60mAvailable: 'One when USO proxy 60-minute return is available.'
});

function finite(value) {
    return typeof value === 'number' && Number.isFinite(value);
}

function record(value) {
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function timestampMs(bar) {
    const value = bar?.timestamp ?? bar?.date ?? bar?.time;
    if (typeof value === 'number') return Number.isSafeInteger(value) ? value : NaN;
    if (typeof value !== 'string' || !/(?:Z|[+-]\d{2}:\d{2})$/i.test(value)) return NaN;
    const parsed = Date.parse(value);
    return Number.isSafeInteger(parsed) ? parsed : NaN;
}

function isoClose(bar) {
    const value = timestampMs(bar);
    return Number.isSafeInteger(value) ? new Date(value + BAR_INTERVAL_MS).toISOString() : null;
}

function zonedParts(ms) {
    const parts = Object.fromEntries(DATE_FORMATTER.formatToParts(new Date(ms)).map(({ type, value }) => [type, value]));
    return { date: `${parts.year}-${parts.month}-${parts.day}`, minute: Number(parts.hour) * 60 + Number(parts.minute) };
}

function prefixView(bars, length) {
    return new Proxy(bars, {
        get(target, property, receiver) {
            if (property === 'length') return length;
            return Reflect.get(target, property, receiver);
        }
    });
}

function validateClosedBarSeries(bars) {
    if (!Array.isArray(bars) || !bars.length) throw new TypeError('closed five-minute bars are required');
    let previous = null;
    for (let index = 0; index < bars.length; index++) {
        const bar = bars[index], time = timestampMs(bar);
        if (!Number.isSafeInteger(time) || time % BAR_INTERVAL_MS !== 0 || (previous != null && time <= previous)) {
            throw new RangeError(`closed bar ${index} has an invalid or non-chronological timestamp`);
        }
        if (bar?.isClosed === false || bar?.complete === false || bar?.closed === false) throw new RangeError(`bar ${index} is not closed`);
        const values = [bar.open, bar.high, bar.low, bar.close];
        if (!values.every((value) => finite(value) && value > 0)
            || bar.high < Math.max(bar.open, bar.close) || bar.low > Math.min(bar.open, bar.close) || bar.high < bar.low) {
            throw new RangeError(`closed bar ${index} has invalid OHLC`);
        }
        previous = time;
    }
}

function validateBarsAndEvent(bars, event, prepared = null) {
    if (!Array.isArray(bars) || !bars.length) throw new TypeError('closed five-minute bars are required');
    if (!event || !['long', 'short'].includes(event.side) || !SETUP_NAMES.has(event.type)) {
        throw new TypeError('a supported setup event with a trade side is required');
    }
    const signalIndex = event.signalIndex ?? event.confirmationIndex;
    if (!Number.isInteger(signalIndex) || signalIndex < 0 || signalIndex >= bars.length) throw new RangeError('event signalIndex is outside the bars');
    const prefix = prepared ? prefixView(bars, signalIndex + 1) : bars.slice(0, signalIndex + 1);
    if (!prepared) validateClosedBarSeries(prefix);
    const signalBar = prefix.at(-1), signalStart = timestampMs(signalBar), signalTimestamp = new Date(signalStart + BAR_INTERVAL_MS).toISOString();
    if (event.confirmationIndex != null && (!Number.isInteger(event.confirmationIndex) || event.confirmationIndex > signalIndex || event.confirmationIndex < 0)) {
        throw new RangeError('event confirmationIndex must be at or before signalIndex');
    }
    for (const name of ['anchorIndex', 'anchorConfirmationIndex', 'breakoutIndex', 'setupWindowStartIndex', 'setupWindowEndIndex']) {
        if (event[name] == null) continue;
        if (!Number.isInteger(event[name]) || event[name] < 0) throw new RangeError(`event ${name} is invalid`);
        if (event[name] > signalIndex) throw new RangeError(`event ${name} is after the signal cutoff`);
    }
    if (event.signalTimestamp != null && (typeof event.signalTimestamp !== 'string'
        || !/(?:Z|[+-]\d{2}:\d{2})$/i.test(event.signalTimestamp)
        || Date.parse(event.signalTimestamp) !== signalStart + BAR_INTERVAL_MS)) {
        throw new RangeError('event signalTimestamp must be zoned and equal the signal bar close');
    }
    for (const name of ['plannedEntry', 'stop', 'target', 'initialRisk']) {
        if (!finite(event[name]) || event[name] <= 0) throw new RangeError(`event ${name} must be finite and positive`);
    }
    if (!Number.isInteger(event.setupWindowStartIndex) || !Number.isInteger(event.setupWindowEndIndex)
        || event.setupWindowStartIndex > event.setupWindowEndIndex) throw new RangeError('trade plan requires a valid setup window');
    if (event.setupWindowEndIndex !== signalIndex) throw new RangeError('trade plan setup window must end at the signal bar');
    if (event.type === 'breakout_retest'
        ? !Number.isInteger(event.breakoutIndex) || event.setupWindowStartIndex !== event.breakoutIndex
        : event.breakoutIndex != null) throw new RangeError('trade plan setup window does not match setup type');
    if (event.type === 'trend_pullback'
        && (event.setupWindowStartIndex !== signalIndex - PULLBACK_LOOKBACK_BARS
            || !Number.isInteger(event.anchorIndex) || event.anchorIndex < event.setupWindowStartIndex || event.anchorIndex >= signalIndex)) {
        throw new RangeError('trade plan setup window does not match trend-pullback rules');
    }
    if (event.type === 'level_rejection'
        && (!Number.isInteger(event.anchorIndex) || event.setupWindowStartIndex !== event.anchorIndex || event.anchorIndex >= signalIndex)) {
        throw new RangeError('trade plan setup window does not match level-rejection rules');
    }
    const atr = prepared?.atr || indicators.atr(prefix, 14);
    const signalAtr = atr[signalIndex];
    if (!finite(signalAtr) || signalAtr <= 0) throw new RangeError('trade plan requires signal-time ATR14');
    const window = prefix.slice(event.setupWindowStartIndex, event.setupWindowEndIndex + 1);
    if (window.length !== event.setupWindowEndIndex - event.setupWindowStartIndex + 1) throw new RangeError('trade plan setup window is incomplete');
    const extreme = event.side === 'long' ? Math.min(...window.map((bar) => Number(bar.low))) : Math.max(...window.map((bar) => Number(bar.high)));
    const expectedEntry = Number(signalBar.close);
    const expectedStop = extreme + (event.side === 'long' ? -1 : 1) * STOP_BUFFER_ATR * signalAtr;
    const expectedRisk = Math.abs(expectedEntry - expectedStop);
    const expectedTarget = expectedEntry + (event.side === 'long' ? 1 : -1) * TARGET_R_MULTIPLE * expectedRisk;
    const tolerance = (a, b) => Math.max(1e-8, Number.EPSILON * Math.max(1, Math.abs(a), Math.abs(b)) * 16);
    if (!(expectedRisk > 0)
        || Math.abs(event.plannedEntry - expectedEntry) > tolerance(event.plannedEntry, expectedEntry)
        || Math.abs(event.stop - expectedStop) > tolerance(event.stop, expectedStop)
        || Math.abs(event.initialRisk - expectedRisk) > tolerance(event.initialRisk, expectedRisk)
        || Math.abs(event.target - expectedTarget) > tolerance(event.target, expectedTarget)) {
        throw new RangeError('trade plan does not match causal signal-close, setup-window, ATR14 and 1.5R rules');
    }
    return { prefix, signalIndex, signalBar, signalTimestamp, atr, signalAtr };
}

function validateContextAvailability(context) {
    for (const [flag, values] of Object.entries(CONTEXT_AVAILABILITY_GROUPS)) {
        const flagValue = context[flag];
        if (flagValue == null) {
            if (values.some((name) => finite(context[name]) && context[name] !== 0)) throw new TypeError(`unavailable context values require ${flag}`);
            continue;
        }
        if (!finite(flagValue) || (flagValue !== 0 && flagValue !== 1)) throw new TypeError(`context availability flag ${flag} must be 0, 1, or null`);
        const nonPlaceholderValues = values.filter((name) => finite(context[name]) && context[name] !== 0).length;
        const availableValues = values.filter((name) => finite(context[name])).length;
        if (flagValue === 0 && nonPlaceholderValues > 0) throw new TypeError(`unavailable context group ${flag} contains numeric values`);
        if (flagValue === 1 && availableValues !== values.length) throw new TypeError(`available context group ${flag} has missing values`);
    }
}

function median(values) {
    const sorted = [...values].sort((a, b) => a - b), middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function volumeAtPriorSameSlot(prefix, signalIndex) {
    const current = prefix[signalIndex], currentMs = timestampMs(current), currentMinute = zonedParts(currentMs).minute;
    const bySession = new Map();
    for (let index = 0; index < signalIndex; index++) {
        const bar = prefix[index], ms = timestampMs(bar), parts = zonedParts(ms);
        const date = parts.date;
        const volume = Number(bar.volume);
        if (parts.minute !== currentMinute || date >= zonedParts(currentMs).date || !finite(volume) || volume <= 0) continue;
        const old = bySession.get(date);
        if (!old || timestampMs(old) < ms) bySession.set(date, bar);
    }
    const prior = [...bySession.entries()].sort(([dateA], [dateB]) => dateA.localeCompare(dateB)).slice(-PRIOR_SLOT_SESSIONS);
    const volumes = prior.map(([, bar]) => Number(bar.volume));
    const reference = volumes.length >= MIN_PRIOR_SLOT_SESSIONS ? median(volumes) : null;
    return {
        value: reference > 0 && finite(Number(current.volume)) && Number(current.volume) > 0 ? Number(current.volume) / reference : null,
        available: reference > 0 && finite(Number(current.volume)) && Number(current.volume) > 0,
        count: volumes.length,
        referenceMedian: reference
    };
}

function buildPriorSlotVolumeSeries(bars) {
    const historyByMinute = new Map(), values = new Array(bars.length);
    for (let index = 0; index < bars.length; index++) {
        const bar = bars[index], currentMs = timestampMs(bar), { date, minute } = zonedParts(currentMs);
        const history = historyByMinute.get(minute) || [];
        const prior = history.filter((item) => item.date < date && finite(item.volume) && item.volume > 0).slice(-PRIOR_SLOT_SESSIONS);
        const volumes = prior.map((item) => item.volume);
        const reference = volumes.length >= MIN_PRIOR_SLOT_SESSIONS ? median(volumes) : null;
        const currentVolume = Number(bar.volume);
        const available = reference > 0 && finite(currentVolume) && currentVolume > 0;
        values[index] = {
            value: available ? currentVolume / reference : null,
            available,
            count: volumes.length,
            referenceMedian: reference
        };

        if (finite(currentVolume) && currentVolume > 0) {
            const last = history.at(-1);
            if (last?.date === date) last.volume = currentVolume;
            else history.push({ date, volume: currentVolume });
        }
        if (history.length > PRIOR_SLOT_SESSIONS + 1) history.splice(0, history.length - PRIOR_SLOT_SESSIONS - 1);
        historyByMinute.set(minute, history);
    }
    return values;
}

function toCloseAt(prefix, index) {
    return Number.isInteger(index) && index >= 0 && index < prefix.length ? isoClose(prefix[index]) : null;
}

function lifecycleDouble(pattern, prefix, signalIndex, atr) {
    const isTop = pattern.type === 'double_top';
    const formationIndex = pattern.secondPivotIndex + 3;
    let retestIndex = null, invalidatedIndex = null;
    for (let index = pattern.confirmIndex + 1; index <= signalIndex; index++) {
        const bar = prefix[index];
        if (retestIndex == null && Number(bar.low) <= pattern.neckline && Number(bar.high) >= pattern.neckline) retestIndex = index;
        if (isTop ? Number(bar.close) >= pattern.invalidation : Number(bar.close) <= pattern.invalidation) {
            invalidatedIndex = index;
            break;
        }
    }
    const atrAtConfirm = atr[pattern.confirmIndex];
    return {
        id: pattern.type,
        type: pattern.type,
        status: invalidatedIndex == null ? 'confirmed' : 'invalidated',
        formingAt: toCloseAt(prefix, formationIndex),
        confirmedAt: toCloseAt(prefix, pattern.confirmIndex),
        brokenAt: toCloseAt(prefix, pattern.confirmIndex),
        retestAt: toCloseAt(prefix, retestIndex),
        invalidatedAt: toCloseAt(prefix, invalidatedIndex),
        firstPivotIndex: pattern.firstPivotIndex,
        secondPivotIndex: pattern.secondPivotIndex,
        anchorSeparationBars: pattern.secondPivotIndex - pattern.firstPivotIndex,
        heightAtr: finite(atrAtConfirm) && atrAtConfirm > 0 ? Math.abs(pattern.peak - pattern.neckline) / atrAtConfirm : null,
        symmetryAtr: finite(atrAtConfirm) && atrAtConfirm > 0 ? Math.abs(prefix[pattern.firstPivotIndex][isTop ? 'high' : 'low'] - prefix[pattern.secondPivotIndex][isTop ? 'high' : 'low']) / atrAtConfirm : null,
        ageBars: signalIndex - pattern.confirmIndex,
        repaintRisk: false
    };
}

function lineSlopeAt(line, index, atr) {
    if (!line?.start || !line?.end || !(atr > 0)) return null;
    const bars = line.end.index - line.start.index;
    if (bars <= 0) return null;
    const slopePerBar = (line.end.price - line.start.price) / bars;
    return { slope: slopePerBar / atr, price: line.end.price + slopePerBar * (index - line.end.index) };
}

function buildPatternSnapshots(prefix, signalIndex, atr) {
    const windowStart = Math.max(0, signalIndex - PATTERN_MAX_AGE_BARS + 1);
    const scan = prefix.slice(windowStart);
    const patterns = { doubleTops: [], doubleBottoms: [], triangles: [], rectangles: [], flags: { status: 'unavailable', reason: 'detector_not_implemented' } };
    const availability = {
        doubleTop: prefix.length >= 15,
        doubleBottom: prefix.length >= 15,
        triangle: prefix.length >= 16 && finite(atr[signalIndex]) && atr[signalIndex] > 0,
        rectangle: prefix.length >= 61 && finite(atr[signalIndex]) && atr[signalIndex] > 0,
        flag: false
    };

    if (availability.doubleTop || availability.doubleBottom) {
        const doubles = detectDoubleTopsAndBottoms(scan, { pivotWidth: 3, minSeparation: 5, maxSeparation: 60, toleranceAtr: 0.5, atrPeriod: 14 })
            .map((pattern) => ({ ...pattern, firstPivotIndex: pattern.firstPivotIndex + windowStart, secondPivotIndex: pattern.secondPivotIndex + windowStart, confirmIndex: pattern.confirmIndex + windowStart }));
        for (const pattern of doubles) {
            if (signalIndex - pattern.confirmIndex > PATTERN_MAX_AGE_BARS) continue;
            const lifecycle = lifecycleDouble(pattern, prefix, signalIndex, atr);
            (pattern.type === 'double_top' ? patterns.doubleTops : patterns.doubleBottoms).push(lifecycle);
        }
    }

    if (availability.triangle) {
        const candidate = detectTriangles(scan, { lookback: 100, pivotWidth: 2, toleranceAtr: 0.5 })[0];
        if (candidate) {
            const offset = windowStart;
            const upper = { start: { ...candidate.resistance.start, index: candidate.resistance.start.index + offset }, end: { ...candidate.resistance.end, index: candidate.resistance.end.index + offset } };
            const lower = { start: { ...candidate.support.start, index: candidate.support.start.index + offset }, end: { ...candidate.support.end, index: candidate.support.end.index + offset } };
            const highLine = lineSlopeAt(upper, signalIndex, atr[signalIndex]), lowLine = lineSlopeAt(lower, signalIndex, atr[signalIndex]);
            const points = candidate.points.map((point) => ({ ...point, index: point.index + offset }));
            const formingIndex = candidate.confirmedAt + offset;
            const initialWidth = upper.start.price - lower.start.price, currentWidth = highLine && lowLine ? highLine.price - lowLine.price : null;
            patterns.triangles.push({
                id: candidate.type, type: candidate.type, status: 'forming_candidate',
                formingAt: toCloseAt(prefix, formingIndex), confirmedAt: null, brokenAt: null, retestAt: null, invalidatedAt: null,
                heightAtr: finite(currentWidth) && currentWidth > 0 ? currentWidth / atr[signalIndex] : null,
                upperSlopeAtrPerBar: highLine?.slope ?? null, lowerSlopeAtrPerBar: lowLine?.slope ?? null,
                touchCount: points.length,
                symmetry: highLine && lowLine && Math.abs(highLine.slope) + Math.abs(lowLine.slope) > 0
                    ? Math.abs(Math.abs(highLine.slope) - Math.abs(lowLine.slope)) / (Math.abs(highLine.slope) + Math.abs(lowLine.slope)) : null,
                anchorSeparationBars: Math.max(...points.map((point) => point.index)) - Math.min(...points.map((point) => point.index)),
                ageBars: signalIndex - formingIndex,
                initialHeightAtr: finite(initialWidth) && initialWidth > 0 ? initialWidth / atr[signalIndex] : null,
                repaintRisk: true
            });
        }
    }

    if (availability.rectangle) {
        const candidates = detectRangeBreakouts(scan, { lookback: 60, pivotWidth: 2, atrPeriod: 14, toleranceAtr: 0.5, breakoutAtr: 0.1, minTouches: 2 });
        const rectangles = candidates.filter((pattern) => pattern.id === 'rectangle' && pattern.confirmedAt === scan.length - 1);
        for (const pattern of rectangles) {
            const points = pattern.points || [];
            const priorOffset = windowStart + scan.length - 1 - 60;
            const formingIndex = points.length ? Math.max(...points.map((point) => point.confirmedAt + priorOffset)) : pattern.startIndex + windowStart;
            const top = pattern.resistance, bottom = pattern.support;
            const highTouches = points.filter((point) => point.type === 'resistance').map((point) => point.price);
            const lowTouches = points.filter((point) => point.type === 'support').map((point) => point.price);
            const spread = (values) => values.length ? Math.max(...values) - Math.min(...values) : null;
            const highSpread = spread(highTouches), lowSpread = spread(lowTouches), height = top - bottom;
            patterns.rectangles.push({
                id: 'rectangle', type: 'rectangle', status: 'confirmed',
                formingAt: toCloseAt(prefix, formingIndex), confirmedAt: toCloseAt(prefix, signalIndex),
                brokenAt: toCloseAt(prefix, signalIndex), retestAt: null, invalidatedAt: null,
                heightAtr: height > 0 && atr[signalIndex] > 0 ? height / atr[signalIndex] : null,
                touchCount: points.length,
                symmetry: highSpread != null && lowSpread != null && height > 0 ? Math.abs(highSpread - lowSpread) / height : null,
                anchorSeparationBars: points.length > 1 ? Math.max(...points.map((point) => point.index + priorOffset)) - Math.min(...points.map((point) => point.index + priorOffset)) : null,
                ageBars: signalIndex - formingIndex,
                repaintRisk: true
            });
        }
    }
    return { patterns, availability };
}

function buildFeatureSchema() {
    const definitions = {};
    for (const name of TECHNICAL_FEATURES) {
        const base = BASE_FEATURE_DEFINITIONS.get(name), custom = CUSTOM_TECHNICAL_DEFINITIONS[name];
        const spec = base || custom;
        if (!spec) throw new Error(`Feature schema lacks a source definition for ${name}`);
        definitions[name] = {
            family: spec.family || 'short_term_context_or_structure',
            type: `${spec.type}|null`, source: base ? 'services/ta/features.js' : 'scripts/ta-data/train-short-term.js',
            definition: spec.definition, lookbackBars: spec.lookback, missingValue: null,
            sourceNanPolicy: spec.nanPolicy, availability: `availability.${name}`
        };
    }
    const descriptions = {
        side_long: 'One when the known trade-plan side is long.', side_short: 'One when the known trade-plan side is short.',
        risk_atr: 'Initial planned risk divided by ATR14 at the signal close.', reward_risk: 'Absolute planned reward divided by initial risk.',
        minutes_since_rth_open: 'Signal close minute offset from 09:30 America/New_York; null outside regular hours.',
        confirmation_age_bars: 'Signal index minus setup confirmation index; zero for a setup at its confirming signal.',
        distance_to_invalidation_atr: 'Side-aligned signal close to explicit setup invalidation level, divided by signal ATR14.',
        breakout_strength_atr: 'Side-aligned breakout-bar close beyond setup level divided by ATR14 on the breakout bar.',
        retest_recovery_atr: 'Side-aligned signal close beyond retested setup level divided by signal ATR14.',
        volume_vs_prior_same_slot: 'Signal volume divided by the median volume for the same 5-minute New York clock slot across up to 20 earlier sessions; available only with at least five sessions.'
    };
    for (const name of F0_EXTRA) definitions[name] = { type: 'number|null', source: 'known_trade_plan', definition: descriptions[name], missingValue: null, availability: `availability.${name}` };
    for (const name of F1_EXTRA) definitions[name] = { type: 'number|null', source: 'known_setup_event_or_prior_bars', definition: descriptions[name] || (name.startsWith('setup_') ? 'One-hot value for the causal setup event type.' : 'Known at signal close only.'), missingValue: null, availability: `availability.${name}` };
    const patternDefinitions = {
        double_top_present: 'One if a detector-confirmed double top was found in the preceding 100 bars; the array retains its later invalidated state.',
        double_top_height_atr: 'Absolute mean top price minus neckline divided by ATR14 at the neckline-break confirmation.',
        double_top_symmetry_atr: 'Absolute difference between the two confirmed top prices divided by ATR14 at confirmation.',
        double_top_anchor_separation_bars: 'Bar distance between the first and second confirmed top pivots.',
        double_top_age_bars: 'Bars since the double-top neckline-break confirmation; null if no confirmed pattern exists.',
        double_top_failed_count: 'Count of confirmed double tops invalidated by a later close through the detector invalidation price within the 100-bar window.',
        double_bottom_present: 'One if a detector-confirmed double bottom was found in the preceding 100 bars; the array retains its later invalidated state.',
        double_bottom_height_atr: 'Absolute mean bottom price minus neckline divided by ATR14 at the neckline-break confirmation.',
        double_bottom_symmetry_atr: 'Absolute difference between the two confirmed bottom prices divided by ATR14 at confirmation.',
        double_bottom_anchor_separation_bars: 'Bar distance between the first and second confirmed bottom pivots.',
        double_bottom_age_bars: 'Bars since the double-bottom neckline-break confirmation; null if no confirmed pattern exists.',
        double_bottom_failed_count: 'Count of confirmed double bottoms invalidated by a later close through the detector invalidation price within the 100-bar window.',
        compression_candidate_present: 'One if the existing pivot-geometry detector returns a forming triangle/wedge candidate at the signal prefix.',
        compression_height_atr: 'Positive distance between candidate boundary projections at the signal bar divided by signal ATR14.',
        compression_upper_slope_atr_per_bar: 'Slope through the detector upper-boundary anchor endpoints per bar, divided by signal ATR14.',
        compression_lower_slope_atr_per_bar: 'Slope through the detector lower-boundary anchor endpoints per bar, divided by signal ATR14.',
        compression_touch_count: 'Number of confirmed high and low pivots used by the candidate geometry.',
        compression_symmetry: 'Absolute difference between upper and lower absolute slopes divided by their sum.',
        compression_anchor_separation_bars: 'Distance from the earliest to latest high/low pivot used by the candidate geometry.',
        compression_age_bars: 'Bars since the latest pivot confirmation that made the candidate geometry observable.',
        compression_confirmed: 'Unavailable: the current geometry detector does not implement a causal close-break confirmation rule.',
        compression_broken: 'Unavailable: a forming triangle/wedge candidate has no implemented boundary-break lifecycle.',
        compression_retest: 'Unavailable: post-break retest state is not implemented for triangle/wedge candidates.',
        compression_invalidated: 'Unavailable: invalidation rules are not implemented for triangle/wedge candidates.',
        flag_present: 'Unavailable until an objective flag detector is implemented and benchmarked; trend_pullback is a separate setup.',
        flag_height_atr: 'Unavailable until an objective flag detector is implemented and benchmarked.',
        flag_upper_slope_atr_per_bar: 'Unavailable until an objective flag detector is implemented and benchmarked.',
        flag_lower_slope_atr_per_bar: 'Unavailable until an objective flag detector is implemented and benchmarked.',
        flag_touch_count: 'Unavailable until an objective flag detector is implemented and benchmarked.',
        flag_symmetry: 'Unavailable until an objective flag detector is implemented and benchmarked.',
        flag_anchor_separation_bars: 'Unavailable until an objective flag detector is implemented and benchmarked.',
        flag_age_bars: 'Unavailable until an objective flag detector is implemented and benchmarked.',
        flag_failed: 'Unavailable until an objective flag detector and failure lifecycle are implemented and benchmarked.',
        pullback_trend_alignment: 'For trend_pullback only: sign(EMA20 slope) multiplied by trade-side sign; otherwise unavailable.',
        pullback_recovery_strength_atr: 'For trend_pullback only: side-aligned signal close beyond the prior bar extreme, divided by signal ATR14.',
        pullback_age_bars: 'For trend_pullback only: bars from its recorded touch anchor through the signal bar.',
        rectangle_present: 'One only when the existing rectangle detector confirms a close breakout on the current signal bar.',
        rectangle_height_atr: 'Confirmed prior rectangle range height divided by signal ATR14.',
        rectangle_touch_count: 'Count of confirmed top and bottom pivots used by the rectangle breakout detector.',
        rectangle_symmetry: 'Absolute difference between top-pivot spread and bottom-pivot spread divided by rectangle height.',
        rectangle_anchor_separation_bars: 'Distance from the earliest to latest confirmed rectangle pivot anchor.',
        rectangle_age_bars: 'Bars from the latest pivot confirmation used by the rectangle through its breakout signal.',
        confirmed_pattern_break_count: 'Count of detector-confirmed double-pattern neckline breaks in the recent window plus a rectangle breakout on the current signal bar.',
        double_pattern_retest_count: 'Count of confirmed double tops/bottoms with a later bar range that crosses the exact neckline before invalidation.',
        confirmed_double_pattern_invalidated_count: 'Count of confirmed double tops/bottoms later invalidated by a close through their frozen invalidation price.'
    };
    for (const name of F2_EXTRA) definitions[name] = { type: 'number|null', source: name.startsWith('flag_') ? 'unimplemented_detector' : 'causal_pattern_snapshot', definition: patternDefinitions[name], missingValue: null, availability: `availability.${name}` };
    for (const name of CONTEXT_FEATURES) definitions[name] = {
        type: 'number|null', source: 'scripts/ta-data/train-researched-context.js',
        definition: MARKET_CONTEXT_DEFINITIONS[name], missingValue: null, availability: `availability.${name}`
    };
    definitions.trend_x_setup_strength = { type: 'number|null', source: 'frozen_interaction', definition: 'sign(ema20_slope20) * sign(trade side) * distance_to_invalidation_atr.', missingValue: null, availability: 'availability.trend_x_setup_strength' };
    definitions.cost_risk_x_atr_regime = { type: 'number|null', source: 'declared_cost_sensitivity', definition: '(roundTripCostBps / 10000) / atr14_pct; this is a scenario, not an observed spread or fill cost.', missingValue: null, availability: 'availability.cost_risk_x_atr_regime' };
    const packInfo = {};
    for (const [name, featureNames] of Object.entries(PACK_FEATURES)) packInfo[name] = { featureNames: [...featureNames], count: featureNames.length };
    return {
        version: VERSION,
        target: 'US equities, five-minute bars, 15-minute forecast horizon research',
        cutoff: 'Only completed bars at or before the event signal close are visible. All lifecycle timestamps are observation times, never anchor backdates.',
        packs: packInfo,
        featureDefinitions: definitions,
        lifecycleFields: ['formingAt', 'confirmedAt', 'brokenAt', 'retestAt', 'invalidatedAt'],
        limitations: {
            sampleBreadth: 'selected 70 US equities only; this is a sample breadth proxy and may contain survivorship and coverage bias.',
            flagPattern: 'unavailable: the repository has no objective parallel-flag detector; trend_pullback is a separate causal setup and is not labeled as a flag.',
            triangle: 'forming candidate geometry only; the current detector does not confirm a breakout or define failed/retest lifecycle states.',
            rectangle: 'available only on the detector breakout bar; post-break failure/retest lifecycle is not currently persisted.',
            contextCoverage: 'context numeric values retain their source values; source availability masks must be honored.',
            quoteFeatures: 'excluded from this pilot because coverage is not established.',
            datasetIntegration: 'feature packs are built locally by this module; the T22 event JSONL has not been rewritten. Offline/runtime parity remains T24 work.'
        },
        parameters: { barIntervalMinutes: 5, atrPeriod: 14, doublePivotWidth: 3, trianglePivotWidth: 2, rectangleLookbackBars: 60, patternMaxAgeBars: PATTERN_MAX_AGE_BARS, priorSameSlotSessions: PRIOR_SLOT_SESSIONS, minimumPriorSameSlotSessions: MIN_PRIOR_SLOT_SESSIONS }
    };
}

function buildSetupPatternFeatures(input = {}) {
    const state = validateBarsAndEvent(input.bars, input.event);
    state.volume = volumeAtPriorSameSlot(state.prefix, state.signalIndex);
    state.snapshots = buildPatternSnapshots(state.prefix, state.signalIndex, state.atr);
    return buildSetupPatternFeaturesCore(input, state);
}

function createPreparedSetupPatternFeatureBuilder(bars) {
    validateClosedBarSeries(bars);
    const atr = indicators.atr(bars, 14), volumeByBar = buildPriorSlotVolumeSeries(bars);
    let cachedPatternIndex = -1, cachedSnapshots = null;
    return Object.freeze({
        build(input = {}) {
            if (input.bars != null && input.bars !== bars) throw new TypeError('prepared feature builder must use its original frozen bar series');
            const state = validateBarsAndEvent(bars, input.event, { atr });
            if (state.signalIndex !== cachedPatternIndex) {
                cachedSnapshots = buildPatternSnapshots(state.prefix, state.signalIndex, atr);
                cachedPatternIndex = state.signalIndex;
            }
            state.volume = volumeByBar[state.signalIndex];
            state.snapshots = cachedSnapshots;
            return buildSetupPatternFeaturesCore(input, state);
        }
    });
}

function buildSetupPatternFeaturesCore({ event, technicalFeatures, marketContextFeatures, roundTripCostBps } = {}, state) {
    const { prefix, signalIndex, signalBar, signalTimestamp, atr, signalAtr, volume, snapshots } = state;
    const raw = record(technicalFeatures), context = record(marketContextFeatures);
    validateContextAvailability(context);
    const features = Object.create(null), availability = Object.create(null);
    const assign = (name, value, available = finite(value)) => {
        const isAvailable = Boolean(available && finite(value));
        features[name] = isAvailable ? value : null;
        availability[name] = isAvailable;
    };

    for (const name of TECHNICAL_FEATURES) assign(name, raw[name], finite(raw[name]));
    const sideSign = event.side === 'long' ? 1 : -1;
    const timeParts = zonedParts(Date.parse(signalTimestamp));
    const minutesSinceOpen = timeParts.minute >= 570 && timeParts.minute <= 960 ? timeParts.minute - 570 : null;
    assign('side_long', Number(event.side === 'long'));
    assign('side_short', Number(event.side === 'short'));
    assign('risk_atr', finite(signalAtr) && signalAtr > 0 ? event.initialRisk / signalAtr : null);
    assign('reward_risk', Math.abs(event.target - event.plannedEntry) / event.initialRisk);
    assign('minutes_since_rth_open', minutesSinceOpen);

    const invalidation = finite(event.invalidationLevel) ? event.invalidationLevel : finite(event.level) ? event.level : null;
    const distanceToInvalidation = finite(signalAtr) && signalAtr > 0 && finite(invalidation)
        ? sideSign * (signalBar.close - invalidation) / signalAtr : null;
    const breakoutIndex = event.breakoutIndex;
    const breakoutAtr = Number.isInteger(breakoutIndex) && breakoutIndex >= 0 ? atr[breakoutIndex] : null;
    const breakoutStrength = Number.isInteger(breakoutIndex) && breakoutIndex < prefix.length && finite(event.level) && finite(breakoutAtr) && breakoutAtr > 0
        ? sideSign * (prefix[breakoutIndex].close - event.level) / breakoutAtr : null;
    const retestRecovery = finite(signalAtr) && signalAtr > 0 && finite(event.level)
        ? sideSign * (signalBar.close - event.level) / signalAtr : null;
    const confirmationIndex = event.confirmationIndex ?? signalIndex;
    const confirmationAge = signalIndex - confirmationIndex;
    const setupStrength = distanceToInvalidation;

    for (const setup of SETUP_IDS) assign(`setup_${setup}`, Number(setup === event.type));
    assign('confirmation_age_bars', confirmationAge);
    assign('distance_to_invalidation_atr', distanceToInvalidation);
    assign('breakout_strength_atr', breakoutStrength);
    assign('retest_recovery_atr', event.type === 'breakout_retest' ? retestRecovery : null, event.type === 'breakout_retest' && finite(retestRecovery));
    assign('volume_vs_prior_same_slot', volume.value, volume.available);

    const latest = (items) => [...items].sort((a, b) => Date.parse(b.confirmedAt || b.formingAt || 0) - Date.parse(a.confirmedAt || a.formingAt || 0))[0] || null;
    const top = latest(snapshots.patterns.doubleTops), bottom = latest(snapshots.patterns.doubleBottoms);
    const triangle = latest(snapshots.patterns.triangles), rectangle = latest(snapshots.patterns.rectangles);
    const doubleFeatures = (prefixName, pattern, familyAvailable) => {
        assign(`${prefixName}_present`, Number(Boolean(pattern)), familyAvailable);
        assign(`${prefixName}_height_atr`, pattern?.heightAtr ?? null, Boolean(pattern && finite(pattern.heightAtr)));
        assign(`${prefixName}_symmetry_atr`, pattern?.symmetryAtr ?? null, Boolean(pattern && finite(pattern.symmetryAtr)));
        assign(`${prefixName}_anchor_separation_bars`, pattern?.anchorSeparationBars ?? null, Boolean(pattern && finite(pattern.anchorSeparationBars)));
        assign(`${prefixName}_age_bars`, pattern?.ageBars ?? null, Boolean(pattern && finite(pattern.ageBars)));
        const familyPatterns = prefixName === 'double_top' ? snapshots.patterns.doubleTops : snapshots.patterns.doubleBottoms;
        assign(`${prefixName}_failed_count`, familyPatterns.filter((item) => item.status === 'invalidated').length, familyAvailable);
    };
    doubleFeatures('double_top', top, snapshots.availability.doubleTop);
    doubleFeatures('double_bottom', bottom, snapshots.availability.doubleBottom);
    assign('compression_candidate_present', Number(Boolean(triangle)), snapshots.availability.triangle);
    assign('compression_height_atr', triangle?.heightAtr ?? null, Boolean(triangle && finite(triangle.heightAtr)));
    assign('compression_upper_slope_atr_per_bar', triangle?.upperSlopeAtrPerBar ?? null, Boolean(triangle && finite(triangle.upperSlopeAtrPerBar)));
    assign('compression_lower_slope_atr_per_bar', triangle?.lowerSlopeAtrPerBar ?? null, Boolean(triangle && finite(triangle.lowerSlopeAtrPerBar)));
    assign('compression_touch_count', triangle?.touchCount ?? null, Boolean(triangle && finite(triangle.touchCount)));
    assign('compression_symmetry', triangle?.symmetry ?? null, Boolean(triangle && finite(triangle.symmetry)));
    assign('compression_anchor_separation_bars', triangle?.anchorSeparationBars ?? null, Boolean(triangle && finite(triangle.anchorSeparationBars)));
    assign('compression_age_bars', triangle?.ageBars ?? null, Boolean(triangle && finite(triangle.ageBars)));
    for (const name of ['compression_confirmed', 'compression_broken', 'compression_retest', 'compression_invalidated']) assign(name, null, false);
    for (const name of F2_EXTRA.filter((item) => item.startsWith('flag_'))) assign(name, null, false);

    const isPullback = event.type === 'trend_pullback';
    const previousBar = prefix[signalIndex - 1];
    const pullbackRecovery = isPullback && previousBar && finite(signalAtr) && signalAtr > 0
        ? (event.side === 'long' ? (signalBar.close - previousBar.high) : (previousBar.low - signalBar.close)) / signalAtr : null;
    assign('pullback_trend_alignment', isPullback && finite(raw.ema20_slope20) ? Math.sign(raw.ema20_slope20) * sideSign : null, isPullback && finite(raw.ema20_slope20));
    assign('pullback_recovery_strength_atr', pullbackRecovery);
    assign('pullback_age_bars', isPullback && Number.isInteger(event.anchorIndex) ? signalIndex - event.anchorIndex : null, isPullback && Number.isInteger(event.anchorIndex));

    assign('rectangle_present', Number(Boolean(rectangle)), snapshots.availability.rectangle);
    assign('rectangle_height_atr', rectangle?.heightAtr ?? null, Boolean(rectangle && finite(rectangle.heightAtr)));
    assign('rectangle_touch_count', rectangle?.touchCount ?? null, Boolean(rectangle && finite(rectangle.touchCount)));
    assign('rectangle_symmetry', rectangle?.symmetry ?? null, Boolean(rectangle && finite(rectangle.symmetry)));
    assign('rectangle_anchor_separation_bars', rectangle?.anchorSeparationBars ?? null, Boolean(rectangle && finite(rectangle.anchorSeparationBars)));
    assign('rectangle_age_bars', rectangle?.ageBars ?? null, Boolean(rectangle && finite(rectangle.ageBars)));
    const lifecycle = [...snapshots.patterns.doubleTops, ...snapshots.patterns.doubleBottoms, ...snapshots.patterns.triangles, ...snapshots.patterns.rectangles];
    const lifecycleAvailable = snapshots.availability.doubleTop || snapshots.availability.triangle || snapshots.availability.rectangle;
    assign('confirmed_pattern_break_count', lifecycle.filter((pattern) => pattern.brokenAt != null).length, lifecycleAvailable);
    assign('double_pattern_retest_count', [...snapshots.patterns.doubleTops, ...snapshots.patterns.doubleBottoms].filter((pattern) => pattern.retestAt != null).length,
        snapshots.availability.doubleTop);
    assign('confirmed_double_pattern_invalidated_count', [...snapshots.patterns.doubleTops, ...snapshots.patterns.doubleBottoms].filter((pattern) => pattern.invalidatedAt != null).length,
        snapshots.availability.doubleTop);

    for (const name of CONTEXT_FEATURES) {
        const value = context[name];
        const availabilityName = CONTEXT_AVAILABILITY[name];
        const sourceAvailable = name === 'sampleBreadthNScaled'
            ? finite(value) && value > 0
            : availabilityName ? Number(context[availabilityName]) === 1 : finite(value);
        assign(name, sourceAvailable ? value : null, sourceAvailable && finite(value));
    }

    const trendSign = finite(raw.ema20_slope20) ? Math.sign(raw.ema20_slope20) : null;
    assign('trend_x_setup_strength', trendSign == null || !finite(setupStrength) ? null : trendSign * sideSign * setupStrength, trendSign != null && finite(setupStrength));
    const roundTripCost = finite(roundTripCostBps) && roundTripCostBps >= 0 ? roundTripCostBps : null;
    const atrPercent = finite(raw.atr14_pct) && raw.atr14_pct > 0 ? raw.atr14_pct : null;
    assign('cost_risk_x_atr_regime', roundTripCost == null || atrPercent == null ? null : (roundTripCost / 10000) / atrPercent, roundTripCost != null && atrPercent != null);

    const featurePacks = {};
    for (const [name, featureNames] of Object.entries(PACK_FEATURES)) featurePacks[name] = featureNames.map((featureName) => features[featureName] ?? null);
    const patternAvailability = { ...snapshots.availability };
    return {
        schemaVersion: VERSION,
        signalTimestamp,
        features: Object.fromEntries(Object.entries(features)),
        availability: Object.fromEntries(Object.entries(availability)),
        featurePacks,
        patterns: snapshots.patterns,
        details: { sameSlotVolumePriorSessionCount: volume.count, sameSlotVolumeReferenceMedian: volume.referenceMedian, signalIndex, closedBarCount: prefix.length },
        limitations: { sampleBreadth: 'selected_70_us_equities_only', flagPattern: snapshots.patterns.flags.reason, triangle: 'forming_candidate_only', rectangle: 'current_breakout_snapshot_only' },
        patternAvailability
    };
}

module.exports = { CONTEXT_FEATURES, PACK_FEATURES, VERSION, buildFeatureSchema, buildSetupPatternFeatures,
    createPreparedSetupPatternFeatureBuilder };
