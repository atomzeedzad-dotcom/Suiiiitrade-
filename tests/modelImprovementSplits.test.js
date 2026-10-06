'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const {
    assessEventForBlock,
    buildNestedFoldSchedule,
    utcEpochForZonedWallTime
} = require('../scripts/ta-data/model-improvement/splits');

test('New York session boundary conversion accounts for standard and daylight time', () => {
    assert.equal(new Date(utcEpochForZonedWallTime('2024-01-16', '09:30', 'America/New_York')).toISOString(), '2024-01-16T14:30:00.000Z');
    assert.equal(new Date(utcEpochForZonedWallTime('2024-07-16', '09:30', 'America/New_York')).toISOString(), '2024-07-16T13:30:00.000Z');
});

test('nested split schedule uses ordered shared sessions and gives floor remainders to fit', () => {
    const dates = Array.from({ length: 30 }, (_, index) => new Date(Date.UTC(2024, 0, 1 + index)).toISOString().slice(0, 10));
    const result = buildNestedFoldSchedule({
        sessionDates: dates,
        outerWindows: [{ id: 'fold-1', startDate: dates[20], endDateExclusive: dates[25] }],
        ratios: { fit: 0.6, tune: 0.2, calibration: 0.1, policy: 0.1 },
        cutoffExclusive: dates[29]
    });
    const fold = result.folds[0];

    assert.deepEqual(fold.innerSplits.map((split) => [split.role, split.sessionCount]), [
        ['fit', 12], ['tune', 4], ['calibration', 2], ['policy', 2]
    ]);
    assert.equal(fold.outerValidation.sessionCount, 5);
    assert.equal(fold.innerSplits[0].startDate, dates[0]);
    assert.equal(fold.innerSplits.at(-1).endDateExclusive, dates[20]);
    assert.equal(result.outerUsedForNewSelection, false);
    assert.equal(result.futureEvaluationStart.status, 'pending_candidate_freeze');
});

test('event purge is strict at each split boundary and rejects features after signal', () => {
    const block = { role: 'fit', startTimestamp: '2024-01-01T14:30:00.000Z', endTimestampExclusive: '2024-02-01T14:30:00.000Z' };
    const eligible = { signalAt: '2024-01-31T19:30:00.000Z', featureCutoffAt: '2024-01-31T19:30:00.000Z',
        labelEndAt: '2024-01-31T19:45:00.000Z', contiguousBars: true };

    assert.deepEqual(assessEventForBlock(eligible, block), { eligible: true, reasonCode: null });
    assert.equal(assessEventForBlock({ ...eligible, labelEndAt: block.endTimestampExclusive }, block).reasonCode, 'label_crosses_split_boundary');
    assert.equal(assessEventForBlock({ ...eligible, featureCutoffAt: '2024-01-31T20:00:00.001Z' }, block).reasonCode, 'feature_after_signal');
    assert.equal(assessEventForBlock({ ...eligible, signalAt: block.endTimestampExclusive }, block).reasonCode, 'signal_outside_split');
    assert.equal(assessEventForBlock({ ...eligible, labelEndAt: '2024-02-01T14:29:00.000Z' }, block).reasonCode, 'label_crosses_session');
    assert.equal(assessEventForBlock({ ...eligible, contiguousBars: false }, block).reasonCode, 'incomplete_or_gapped_bars');
    assert.equal(assessEventForBlock({ ...eligible, contiguousBars: undefined }, block).reasonCode, 'contiguity_status_missing');
});
