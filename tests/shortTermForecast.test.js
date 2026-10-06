'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildShortTermForecastStatus, SHORT_TERM_TARGET } = require('../services/ta/shortTermForecast');

const context = { symbol: 'MSFT', market: 'US', instrumentType: 'COMMON_STOCK', interval: '5m', asOf: '2026-10-02T19:55:00.000Z',
    nowMs: Date.parse('2026-10-02T19:56:00.000Z'), closedBarCount: 900, sourceApproved: false, forecastResult: null };
const validatedArtifact = Object.freeze({
    artifactVerified: true, sourceRightsApproved: true, developmentGatePassed: true, calibrationPassed: true,
    prospectiveShadowPassed: true, universeContainsSymbol: true, modelVersion: 'model-1', dataVersion: 'data-1',
    hashes: { data: 'a'.repeat(64), code: 'b'.repeat(64), features: 'c'.repeat(64), labels: 'd'.repeat(64), config: 'e'.repeat(64) }
});

test('unapproved source returns an explicit unavailable status with no probability', () => {
    const result = buildShortTermForecastStatus(context);
    assert.equal(result.status, 'unavailable');
    assert.equal(result.reasonCode, 'training_data_unavailable');
    assert.equal(result.probabilities, null);
    assert.equal(result.direction, null);
    assert.equal(result.horizonMinutes, 15);
    assert.equal(result.interval, '5m');
});

test('only US common stocks and the trained five-minute interval are eligible', () => {
    assert.equal(buildShortTermForecastStatus({ ...context, symbol: 'PTT.BK', market: 'SET', sourceApproved: true }).reasonCode, 'unsupported_market');
    assert.equal(buildShortTermForecastStatus({ ...context, symbol: 'BTC-USD', market: 'OTHER', sourceApproved: true }).reasonCode, 'unsupported_market');
    assert.equal(buildShortTermForecastStatus({ ...context, instrumentType: null, sourceApproved: true }).reasonCode, 'unsupported_market');
    assert.equal(buildShortTermForecastStatus({ ...context, interval: '1m', sourceApproved: true }).reasonCode, 'unsupported_interval');
    assert.equal(SHORT_TERM_TARGET.id, 'us-equity-5m-15m-v1');
});

test('missing or unsupported artifact never falls back to indicator scores', () => {
    const result = buildShortTermForecastStatus({ ...context, sourceApproved: true, forecastResult: { status: 'exploratory_only', score: 99 } });
    assert.equal(result.status, 'unavailable');
    assert.equal(result.reasonCode, 'model_not_supported');
    assert.equal(result.probabilities, null);
});

test('self-asserted validation flags and hashes cannot enable probabilities', () => {
    const result = buildShortTermForecastStatus({ ...context, sourceApproved: true, forecastResult: {
        status: 'supported', targetId: SHORT_TERM_TARGET.id, modelVersion: 'model-1', dataVersion: 'data-1',
        ...validatedArtifact,
        probabilities: { down: 0.2, sideways: 0.3, up: 0.5 }, technicalContext: { trend15m: 'up', trigger: 'close_above_resistance' }
    } });
    assert.equal(result.status, 'unavailable');
    assert.equal(result.reasonCode, 'artifact_not_validated');
    assert.equal(result.direction, null);
    assert.equal(result.probabilities, null);
    const malformed = buildShortTermForecastStatus({ ...context, sourceApproved: true, forecastResult: {
        status: 'supported', targetId: SHORT_TERM_TARGET.id, ...validatedArtifact, probabilities: { up: 0.8, down: 0.8, sideways: 0.1 }
    } });
    assert.equal(malformed.status, 'unavailable');
    assert.equal(malformed.probabilities, null);
});

test('incomplete and stale results remain unavailable until a server-owned artifact loader exists', () => {
    const incomplete = buildShortTermForecastStatus({ ...context, sourceApproved: true, forecastResult: {
        status: 'supported', targetId: SHORT_TERM_TARGET.id, probabilities: { down: 0.2, sideways: 0.3, up: 0.5 }
    } });
    assert.equal(incomplete.reasonCode, 'artifact_not_validated');
    const stale = buildShortTermForecastStatus({ ...context, sourceApproved: true,
        nowMs: Date.parse('2026-10-02T20:30:00.000Z'), forecastResult: {
            status: 'supported', targetId: SHORT_TERM_TARGET.id, ...validatedArtifact,
            probabilities: { down: 0.2, sideways: 0.3, up: 0.5 }
        } });
    assert.equal(stale.reasonCode, 'artifact_not_validated');
    assert.equal(stale.probabilities, null);
});

test('missing approved dataset is the primary readiness reason even when selected history is short', () => {
    const result = buildShortTermForecastStatus({ ...context, closedBarCount: 78, sourceApproved: false });
    assert.equal(result.reasonCode, 'training_data_unavailable');
});
