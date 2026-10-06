'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { validateShortTermManifest, validateShortTermBars } = require('../services/ta/shortTermForecastDataset');

function manifest(overrides = {}) {
    return {
        schemaVersion: 1, provider: 'Example Data', product: 'US regular-session OHLCV',
        sourceVersion: 'sample-1', fetchedAt: '2026-10-04T12:00:00.000Z',
        market: 'US', instrumentScope: 'US_PRIMARY_COMMON_STOCKS', interval: '5m',
        session: 'regular', timezone: 'America/New_York', timestampConvention: 'bar_start', format: 'jsonl', priceAdjustmentPolicy: 'split_adjusted_ohlcv',
        coverage: { from: '2024-01-02', through: '2026-10-02', symbolCount: 1, instrumentCount: 1 },
        adjustmentEvidence: { version: 'adjustments-v1', file: 'evidence/adjustments.txt', sha256: 'f'.repeat(64) },
        universe: { pointInTime: true, includesDelisted: true, securityMasterVersion: 'master-2026-10', securityMasterFile: 'security-master.json', securityMasterSha256: '1'.repeat(64) },
        calendar: { version: 'nyse-calendar-2026', file: 'calendar.json', sha256: '2'.repeat(64) },
        dataFile: 'bars.jsonl', sha256: 'a'.repeat(64),
        costModel: { roundTripCostFraction: 0.001, components: { commission: 0, fees: 0.0001, spread: 0.0006, slippage: 0.0003 },
            market: 'US', instrumentScope: 'US_PRIMARY_COMMON_STOCKS', applicableFrom: '2024-01-02', applicableThrough: '2026-10-02',
            evidenceUrl: 'https://provider.example/costs', evidenceFile: 'evidence/costs.txt', evidenceSha256: '3'.repeat(64), reviewedBy: 'owner', reviewedAt: '2026-10-04T11:00:00.000Z' },
        rights: { status: 'approved', reviewedAt: '2026-10-04T11:00:00.000Z', reviewedBy: 'owner', effectiveFrom: '2024-01-02', effectiveThrough: '2026-10-02',
            evidenceUrl: 'https://provider.example/terms', evidenceFile: 'evidence/terms.txt', evidenceSha256: '4'.repeat(64), evidenceVersion: 'terms-2026-10',
            permissions: { storeRaw: true, train: true, retainModel: true, appDerivedSignals: true, cloudProcessing: true } },
        ...overrides
    };
}
function bar(timestamp, overrides = {}) {
    return { symbol: 'MSFT', instrumentId: 'cusip:594918104', timestamp, open: 100, high: 101, low: 99, close: 100.5, volume: 1000, interval: '5m', session: 'regular',
        priceAdjustmentBasis: 'split_adjusted', adjustmentVersion: 'adjustments-v1', ...overrides };
}
function assets({ close = '16:00' } = {}) {
    return {
        securityMaster: { version: 'master-2026-10', records: [{ instrumentId: 'cusip:594918104', symbol: 'MSFT', securityType: 'COMMON_STOCK',
            isPrimaryListing: true, country: 'US', listingExchange: 'XNAS', validFrom: '1986-03-13', validThrough: null }] },
        calendar: { version: 'nyse-calendar-2026', timezone: 'America/New_York', sessions: [{ date: '2026-10-02', open: '09:30', close }] }
    };
}

test('manifest is eligible only when all required data rights and provenance fields are explicit', () => {
    assert.deepEqual(validateShortTermManifest(manifest()), { eligible: true, reasons: [] });
    const noTrain = manifest({ rights: { ...manifest().rights, permissions: { ...manifest().rights.permissions, train: false } } });
    assert.ok(validateShortTermManifest(noTrain).reasons.includes('training_rights_not_approved'));
    const noApp = manifest({ rights: { ...manifest().rights, permissions: { ...manifest().rights.permissions, appDerivedSignals: false } } });
    assert.ok(validateShortTermManifest(noApp).reasons.includes('app_output_rights_not_approved'));
    const noCost = manifest({ costModel: null });
    assert.ok(validateShortTermManifest(noCost).reasons.includes('round_trip_cost_missing'));
    const zeroCost = manifest({ costModel: { ...manifest().costModel, roundTripCostFraction: 0, components: { commission: 0, fees: 0, spread: 0, slippage: 0 } } });
    assert.ok(validateShortTermManifest(zeroCost).reasons.includes('round_trip_cost_missing'));
    const noAdjustment = manifest({ priceAdjustmentPolicy: 'raw' });
    assert.ok(validateShortTermManifest(noAdjustment).reasons.includes('split_adjustment_policy_missing'));
    assert.ok(validateShortTermManifest(manifest({ timestampConvention: 'bar_close' })).reasons.includes('unsupported_timestamp_convention'));
});

test('manifest rejects daily, non-US, wrong session, and missing rights evidence', () => {
    assert.ok(validateShortTermManifest(manifest({ interval: '1d' })).reasons.includes('unsupported_interval'));
    assert.ok(validateShortTermManifest(manifest({ market: 'SET' })).reasons.includes('unsupported_market'));
    assert.ok(validateShortTermManifest(manifest({ session: 'extended' })).reasons.includes('unsupported_session'));
    assert.ok(validateShortTermManifest(manifest({ rights: { ...manifest().rights, evidenceUrl: '' } })).reasons.includes('rights_evidence_missing'));
});

test('valid bars are accepted without filling missing timestamps', () => {
    const rows = [bar('2026-10-02T13:30:00.000Z'), bar('2026-10-02T13:35:00.000Z')];
    const result = validateShortTermBars(rows, manifest(), assets());
    assert.equal(result.ok, true);
    assert.equal(result.accepted.length, 2);
    assert.equal(result.rejected.length, 0);
});

test('bars reject invalid OHLCV, duplicate/out-of-order timestamps, non-US symbols, and unfinished rows', () => {
    const rows = [
        bar('2026-10-02T13:30:00.000Z'),
        bar('2026-10-02T13:35:00.000Z', { high: 98 }),
        bar('2026-10-02T13:35:00.000Z'),
        bar('2026-10-02T13:34:00.000Z'),
        bar('2026-10-02T13:40:00.000Z', { symbol: 'PTT.BK' }),
        bar('2026-10-02T13:45:00.000Z', { isClosed: false })
    ];
    const result = validateShortTermBars(rows, manifest(), assets());
    assert.equal(result.ok, false);
    const reasons = result.rejected.flatMap((row) => row.reasons);
    assert.ok(reasons.includes('invalid_ohlc'));
    assert.ok(reasons.includes('duplicate_timestamp_or_identity'));
    assert.ok(reasons.includes('out_of_order_timestamp'));
    assert.ok(reasons.includes('non_us_symbol'));
    assert.ok(reasons.includes('unfinished_bar'));
    assert.ok(validateShortTermBars([bar('2026-10-02T13:30:00.000Z', { instrumentId: '' })], manifest(), assets()).rejected[0].reasons.includes('stable_instrument_id_missing'));
    assert.ok(validateShortTermBars([bar('2026-10-02T13:30:00.000Z', { volume: null })], manifest(), assets()).rejected[0].reasons.includes('invalid_volume'));
    assert.ok(validateShortTermBars([bar('2026-10-02T17:00:00.000Z')], manifest(), assets({ close: '13:00' })).rejected[0].reasons.includes('outside_regular_session'));
    assert.ok(validateShortTermBars([bar('2026-10-03T13:30:00.000Z')], manifest(), assets()).rejected[0].reasons.includes('date_not_in_exchange_calendar'));
    assert.ok(validateShortTermBars([bar('2026-10-02T13:30:00.000Z', { instrumentId: 'unknown' })], manifest(), assets()).rejected[0].reasons.includes('security_master_identity_or_listing_mismatch'));
});

test('bars cannot be processed if the manifest fails the rights gate', () => {
    const blocked = manifest({ rights: { ...manifest().rights, status: 'unknown' } });
    const result = validateShortTermBars([bar('2026-10-02T13:30:00.000Z')], blocked, assets());
    assert.equal(result.ok, false);
    assert.deepEqual(result.accepted, []);
    assert.ok(result.reasons.includes('manifest_ineligible'));
});
