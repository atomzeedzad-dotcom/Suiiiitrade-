'use strict';

const crypto = require('node:crypto');

const REQUIRED_PERMISSIONS = Object.freeze([
    ['storeRaw', 'storage_rights_not_approved'],
    ['train', 'training_rights_not_approved'],
    ['retainModel', 'model_retention_rights_not_approved'],
    ['appDerivedSignals', 'app_output_rights_not_approved'],
    ['cloudProcessing', 'cloud_processing_rights_not_approved']
]);
const NEW_YORK_TIME = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
const NEW_YORK_DATE = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SHA256_RE = /^[a-f0-9]{64}$/i;

function unique(values) { return [...new Set(values)]; }

function validateShortTermManifest(manifest) {
    const reasons = [];
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) return { eligible: false, reasons: ['manifest_invalid'] };
    if (manifest.schemaVersion !== 1) reasons.push('manifest_schema_unsupported');
    for (const field of ['provider', 'product', 'sourceVersion', 'dataFile']) {
        if (typeof manifest[field] !== 'string' || !manifest[field].trim()) reasons.push(`manifest_${field}_missing`);
    }
    const path = require('node:path');
    const relativeFiles = [manifest.dataFile, manifest.adjustmentEvidence?.file, manifest.universe?.securityMasterFile,
        manifest.calendar?.file, manifest.rights?.evidenceFile, manifest.costModel?.evidenceFile].filter((value) => value != null);
    if (relativeFiles.some((file) => typeof file !== 'string' || !file.trim() || file.includes('..') || path.isAbsolute(file))) reasons.push('manifest_file_path_invalid');
    if (manifest.market !== 'US') reasons.push('unsupported_market');
    if (manifest.instrumentScope !== 'US_PRIMARY_COMMON_STOCKS') reasons.push('unsupported_instrument_scope');
    if (manifest.interval !== '5m') reasons.push('unsupported_interval');
    if (manifest.session !== 'regular') reasons.push('unsupported_session');
    if (manifest.timezone !== 'America/New_York') reasons.push('unsupported_timezone');
    if (manifest.timestampConvention !== 'bar_start') reasons.push('unsupported_timestamp_convention');
    if (manifest.format !== 'jsonl') reasons.push('unsupported_data_format');
    if (manifest.priceAdjustmentPolicy !== 'split_adjusted_ohlcv') reasons.push('split_adjustment_policy_missing');
    if (!manifest.adjustmentEvidence || typeof manifest.adjustmentEvidence.file !== 'string' || !manifest.adjustmentEvidence.file.trim()
        || typeof manifest.adjustmentEvidence.version !== 'string' || !manifest.adjustmentEvidence.version.trim()
        || !SHA256_RE.test(manifest.adjustmentEvidence.sha256 || '')) reasons.push('adjustment_evidence_missing');
    if (!Number.isFinite(Date.parse(manifest.fetchedAt || ''))) reasons.push('manifest_fetched_at_invalid');
    if (typeof manifest.sha256 !== 'string' || !SHA256_RE.test(manifest.sha256)) reasons.push('data_hash_invalid');

    const coverage = manifest.coverage;
    if (!coverage || !DATE_RE.test(coverage.from || '') || !DATE_RE.test(coverage.through || '')
        || Date.parse(coverage.from) > Date.parse(coverage.through) || !Number.isInteger(coverage.symbolCount) || coverage.symbolCount < 1
        || !Number.isInteger(coverage.instrumentCount) || coverage.instrumentCount < 1) {
        reasons.push('coverage_invalid');
    }
    if (!manifest.universe || manifest.universe.pointInTime !== true || manifest.universe.includesDelisted !== true
        || typeof manifest.universe.securityMasterVersion !== 'string' || !manifest.universe.securityMasterVersion.trim()
        || typeof manifest.universe.securityMasterFile !== 'string' || !manifest.universe.securityMasterFile.trim()
        || !SHA256_RE.test(manifest.universe.securityMasterSha256 || '')) reasons.push('point_in_time_universe_missing');
    if (!manifest.calendar || typeof manifest.calendar.version !== 'string' || !manifest.calendar.version.trim()
        || typeof manifest.calendar.file !== 'string' || !manifest.calendar.file.trim() || !SHA256_RE.test(manifest.calendar.sha256 || '')) reasons.push('exchange_calendar_missing');

    const cost = manifest.costModel;
    if (!cost || !Number.isFinite(cost.roundTripCostFraction) || cost.roundTripCostFraction <= 0
        || cost.roundTripCostFraction >= 1) reasons.push('round_trip_cost_missing');
    if (!cost || typeof cost.evidenceUrl !== 'string' || !/^https:\/\//i.test(cost.evidenceUrl.trim())
        || typeof cost.evidenceFile !== 'string' || !cost.evidenceFile.trim() || !SHA256_RE.test(cost.evidenceSha256 || '')
        || !cost.reviewedBy || !Number.isFinite(Date.parse(cost.reviewedAt || ''))
        || !cost.components || !['commission', 'fees', 'spread', 'slippage'].every((key) => Number.isFinite(cost.components[key]) && cost.components[key] >= 0)
        || Math.abs(['commission', 'fees', 'spread', 'slippage'].reduce((sum, key) => sum + Number(cost?.components?.[key] || 0), 0)
            - Number(cost?.roundTripCostFraction)) > 1e-8) reasons.push('round_trip_cost_evidence_missing');
    if (!cost || cost.market !== 'US' || cost.instrumentScope !== 'US_PRIMARY_COMMON_STOCKS'
        || !DATE_RE.test(cost.applicableFrom || '') || !DATE_RE.test(cost.applicableThrough || '')
        || !coverage || cost.applicableFrom > coverage.from || cost.applicableThrough < coverage.through) reasons.push('round_trip_cost_scope_invalid');

    const rights = manifest.rights;
    if (!rights || typeof rights !== 'object' || rights.status !== 'approved') reasons.push('rights_not_approved');
    if (!rights || typeof rights.evidenceUrl !== 'string' || !/^https:\/\//i.test(rights.evidenceUrl.trim())) reasons.push('rights_evidence_missing');
    if (!rights || typeof rights.evidenceFile !== 'string' || !rights.evidenceFile.trim() || !SHA256_RE.test(rights.evidenceSha256 || '')
        || typeof rights.evidenceVersion !== 'string' || !rights.evidenceVersion.trim()) reasons.push('rights_snapshot_missing');
    if (!rights || !rights.reviewedBy || !Number.isFinite(Date.parse(rights.reviewedAt || ''))) reasons.push('rights_review_record_missing');
    if (!rights || !DATE_RE.test(rights.effectiveFrom || '') || !DATE_RE.test(rights.effectiveThrough || '')
        || !coverage || rights.effectiveFrom > coverage.from || rights.effectiveThrough < coverage.through) reasons.push('rights_effective_period_invalid');
    for (const [permission, reason] of REQUIRED_PERMISSIONS) {
        if (rights?.permissions?.[permission] !== true) reasons.push(reason);
    }
    const clean = unique(reasons);
    return { eligible: clean.length === 0, reasons: clean };
}

function parseTimestamp(value) {
    if (typeof value === 'number' && Number.isFinite(value)) {
        const millis = value < 1e12 ? value * 1000 : value;
        return Number.isFinite(millis) ? millis : NaN;
    }
    if (typeof value !== 'string' || !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)) return NaN;
    return Date.parse(value);
}

function normalizeShortTermBar(row) {
    const timestampMs = parseTimestamp(row?.timestamp ?? row?.time ?? row?.date);
    return {
        symbol: typeof row?.symbol === 'string' ? row.symbol.trim().toUpperCase() : '',
        instrumentId: typeof row?.instrumentId === 'string' ? row.instrumentId.trim() : '',
        timestamp: Number.isFinite(timestampMs) ? new Date(timestampMs).toISOString() : null,
        timestampMs,
        open: Number(row?.open), high: Number(row?.high), low: Number(row?.low), close: Number(row?.close), volume: Number(row?.volume),
        interval: row?.interval || '5m', session: row?.session || 'regular', isClosed: row?.isClosed
    };
}

function validateShortTermBars(rows, manifest, { securityMaster, calendar } = {}) {
    const manifestCheck = validateShortTermManifest(manifest);
    if (!manifestCheck.eligible) return { ok: false, reasons: ['manifest_ineligible', ...manifestCheck.reasons], accepted: [], rejected: [], counts: { accepted: 0, rejected: 0 } };
    if (!Array.isArray(rows)) return { ok: false, reasons: ['bars_invalid'], accepted: [], rejected: [], counts: { accepted: 0, rejected: 0 } };
    if (!securityMaster || securityMaster.version !== manifest.universe.securityMasterVersion || !Array.isArray(securityMaster.records)) {
        return { ok: false, reasons: ['security_master_unavailable'], accepted: [], rejected: [], counts: { accepted: 0, rejected: rows.length } };
    }
    if (!calendar || calendar.version !== manifest.calendar.version || calendar.timezone !== 'America/New_York' || !Array.isArray(calendar.sessions)) {
        return { ok: false, reasons: ['exchange_calendar_unavailable'], accepted: [], rejected: [], counts: { accepted: 0, rejected: rows.length } };
    }

    const accepted = [], rejected = [], seenByInstrumentTime = new Set(), seenBySymbolTime = new Set(), lastByInstrument = new Map(), allReasons = [];
    const fetchedAt = Date.parse(manifest.fetchedAt);
    const sessionMap = new Map();
    const listingsByIdentity = new Map();
    for (const listing of securityMaster.records) {
        if (!listing || typeof listing.instrumentId !== 'string' || !listing.instrumentId.trim() || typeof listing.symbol !== 'string') continue;
        const key = `${listing.instrumentId}|${listing.symbol}`;
        if (!listingsByIdentity.has(key)) listingsByIdentity.set(key, []);
        listingsByIdentity.get(key).push(listing);
    }
    let calendarInvalid = false;
    for (const session of calendar.sessions) {
        if (!session || !DATE_RE.test(session.date || '') || sessionMap.has(session.date)
            || new Date(`${session.date}T00:00:00.000Z`).getUTCDay() === 0 || new Date(`${session.date}T00:00:00.000Z`).getUTCDay() === 6
            || !/^\d{2}:\d{2}$/.test(session.open || '') || !/^\d{2}:\d{2}$/.test(session.close || '')) { calendarInvalid = true; break; }
        const openMinute = Number(session.open.slice(0, 2)) * 60 + Number(session.open.slice(3));
        const closeMinute = Number(session.close.slice(0, 2)) * 60 + Number(session.close.slice(3));
        if (openMinute < 0 || openMinute >= closeMinute || closeMinute > 1440 || (closeMinute - openMinute) % 5 !== 0) { calendarInvalid = true; break; }
        sessionMap.set(session.date, session);
    }
    if (calendarInvalid || sessionMap.size === 0) return { ok: false, reasons: ['exchange_calendar_invalid'], accepted: [], rejected: [], counts: { accepted: 0, rejected: rows.length } };
    rows.forEach((source, rowIndex) => {
        const bar = normalizeShortTermBar(source), reasons = [];
        if (!/^[A-Z][A-Z0-9.-]{0,14}$/.test(bar.symbol) || /\.BK$|\^|=/.test(bar.symbol)) reasons.push('non_us_symbol');
        if (!bar.instrumentId) reasons.push('stable_instrument_id_missing');
        if (!Number.isFinite(bar.timestampMs) || !bar.timestamp) reasons.push('timestamp_invalid');
        else {
            if (bar.timestampMs % 300000 !== 0) reasons.push('timestamp_not_interval_aligned');
            const local = Object.fromEntries(NEW_YORK_TIME.formatToParts(new Date(bar.timestampMs)).map((part) => [part.type, part.value]));
            const localMinute = Number(local.hour) * 60 + Number(local.minute);
            const sessionDate = NEW_YORK_DATE.format(new Date(bar.timestampMs)), session = sessionMap.get(sessionDate);
            if (!session) reasons.push('date_not_in_exchange_calendar');
            else {
                const openMinute = Number(session.open.slice(0, 2)) * 60 + Number(session.open.slice(3));
                const closeMinute = Number(session.close.slice(0, 2)) * 60 + Number(session.close.slice(3));
                if (localMinute < openMinute || localMinute >= closeMinute || Number(local.second) !== 0) reasons.push('outside_regular_session');
                else if ((localMinute - openMinute) % 5 !== 0 || localMinute + 5 > closeMinute) reasons.push('timestamp_not_session_aligned');
            }
            if (bar.timestampMs + 300000 > fetchedAt) reasons.push('unfinished_bar');
            const instrumentKey = `${bar.instrumentId}|${bar.timestampMs}`, symbolKey = `${bar.symbol}|${bar.timestampMs}`;
            if (seenByInstrumentTime.has(instrumentKey) || seenBySymbolTime.has(symbolKey)) reasons.push('duplicate_timestamp_or_identity');
            seenByInstrumentTime.add(instrumentKey); seenBySymbolTime.add(symbolKey);
            const previous = lastByInstrument.get(bar.instrumentId);
            if (previous != null && bar.timestampMs < previous) reasons.push('out_of_order_timestamp');
            if (previous == null || bar.timestampMs > previous) lastByInstrument.set(bar.instrumentId, bar.timestampMs);
            const matchingListings = (listingsByIdentity.get(`${bar.instrumentId}|${bar.symbol}`) || []).filter((listing) =>
                listing?.securityType === 'COMMON_STOCK' && listing?.isPrimaryListing === true && listing?.country === 'US'
                && DATE_RE.test(listing.validFrom || '') && listing.validFrom <= sessionDate
                && (listing.validThrough == null || (DATE_RE.test(listing.validThrough) && listing.validThrough >= sessionDate)));
            if (matchingListings.length !== 1) reasons.push('security_master_identity_or_listing_mismatch');
        }
        if (source?.interval && source.interval !== '5m') reasons.push('row_interval_mismatch');
        if (source?.session && source.session !== 'regular') reasons.push('row_session_mismatch');
        if (source?.priceAdjustmentBasis !== 'split_adjusted' || source?.adjustmentVersion !== manifest.adjustmentEvidence.version) reasons.push('row_adjustment_provenance_mismatch');
        if (source?.isClosed === false) reasons.push('unfinished_bar');
        const prices = [bar.open, bar.high, bar.low, bar.close];
        if (!prices.every((value) => Number.isFinite(value) && value > 0)
            || bar.high < Math.max(bar.open, bar.close) || bar.low > Math.min(bar.open, bar.close) || bar.high < bar.low) reasons.push('invalid_ohlc');
        if (typeof source?.volume !== 'number' || !Number.isFinite(source.volume) || !Number.isFinite(bar.volume) || bar.volume < 0) reasons.push('invalid_volume');
        const cleanReasons = unique(reasons);
        if (cleanReasons.length) {
            rejected.push({ rowIndex, symbol: bar.symbol || null, timestamp: bar.timestamp, reasons: cleanReasons });
            allReasons.push(...cleanReasons);
        } else accepted.push({ symbol: bar.symbol, instrumentId: bar.instrumentId, timestamp: bar.timestamp, open: bar.open, high: bar.high, low: bar.low, close: bar.close, volume: bar.volume, interval: '5m', session: 'regular' });
    });
    const reasons = unique(allReasons);
    return { ok: rejected.length === 0 && accepted.length > 0, reasons, accepted, rejected, counts: { accepted: accepted.length, rejected: rejected.length } };
}

function sha256(content) { return crypto.createHash('sha256').update(content).digest('hex'); }

module.exports = { normalizeShortTermBar, sha256, validateShortTermBars, validateShortTermManifest };
