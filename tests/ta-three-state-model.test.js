'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildThreeStateTarget, combineMulticlassMetrics, correctClassWeightedProbabilities, fitSoftmax, multiclassMetrics, predictSoftmax, softmax, stationaryBlockBootstrapCI } = require('../scripts/ta-data/three-state-model');

test('three-state target uses strict ATR-scaled boundaries', () => {
    const horizon = 4, atrFraction = 0.02;
    assert.equal(buildThreeStateTarget(0.021, atrFraction, horizon), 2);
    assert.equal(buildThreeStateTarget(0.02, atrFraction, horizon), 1);
    assert.equal(buildThreeStateTarget(-0.02, atrFraction, horizon), 1);
    assert.equal(buildThreeStateTarget(-0.021, atrFraction, horizon), 0);
});

test('softmax stays finite and normalized for large logits', () => {
    const probabilities = softmax([1000, 1001, 999]);
    assert.ok(probabilities.every(Number.isFinite));
    assert.ok(Math.abs(probabilities.reduce((sum, value) => sum + value, 0) - 1) < 1e-12);
    assert.equal(probabilities[1], Math.max(...probabilities));
});

test('softmax logistic model separates a simple three-class signal', () => {
    const rows = [];
    for (let repeat = 0; repeat < 40; repeat++) {
        rows.push({ x: [-1], target: 0 }, { x: [0], target: 1 }, { x: [1], target: 2 });
    }
    const model = fitSoftmax(rows, { iterations: 300, learningRate: 0.2, l2: 0.01 });
    for (const target of [0, 1, 2]) {
        const probabilities = predictSoftmax([target - 1], model);
        assert.equal(probabilities.indexOf(Math.max(...probabilities)), target);
    }
});

test('multiclass metrics score a calibrated perfect three-class prediction', () => {
    const rows = [{ target: 0 }, { target: 1 }, { target: 2 }];
    const metrics = multiclassMetrics(rows, [[0.8, 0.1, 0.1], [0.1, 0.8, 0.1], [0.1, 0.1, 0.8]]);
    assert.equal(metrics.accuracy, 1);
    assert.equal(metrics.balancedAccuracy, 1);
    assert.ok(Math.abs(metrics.brier - 0.02) < 1e-12);
    assert.ok(Math.abs(metrics.logLoss + Math.log(0.8)) < 1e-12);
});

test('date-block bootstrap reports a fixed score exactly', () => {
    const result = stationaryBlockBootstrapCI([[0.25, 0.25, 0.25], [0.25, 0.25]], { resamples: 1000, blockLength: 2 });
    assert.equal(result.mean, 0.25);
    assert.equal(result.lower, 0.25);
    assert.equal(result.upper, 0.25);
    assert.equal(result.dateClusters, 5);
});

test('combined fold metrics equal metrics over the pooled observations', () => {
    const rows = [{ target: 0 }, { target: 1 }, { target: 2 }, { target: 1 }];
    const probabilities = [[0.7, 0.2, 0.1], [0.2, 0.7, 0.1], [0.1, 0.2, 0.7], [0.1, 0.8, 0.1]];
    const first = multiclassMetrics(rows.slice(0, 2), probabilities.slice(0, 2));
    const second = multiclassMetrics(rows.slice(2), probabilities.slice(2));
    const combined = combineMulticlassMetrics([first, second]);
    const pooled = multiclassMetrics(rows, probabilities);
    assert.deepEqual(combined.confusionMatrix, pooled.confusionMatrix);
    assert.deepEqual(combined.classRates, pooled.classRates);
    assert.ok(Math.abs(combined.brier - pooled.brier) < 1e-12);
    assert.ok(Math.abs(combined.logLoss - pooled.logLoss) < 1e-12);
});

test('class weights balance the fitted prior when features have no signal', () => {
    const rows = [];
    for (let index = 0; index < 90; index++) rows.push({ x: [0], target: 1 });
    for (let index = 0; index < 30; index++) rows.push({ x: [0], target: 0 }, { x: [0], target: 2 });
    const model = fitSoftmax(rows, { classWeights: [1.6666666667, 0.5555555556, 1.6666666667], iterations: 300, learningRate: 0.2, l2: 0 });
    const probabilities = predictSoftmax([0], model);
    assert.ok(Math.max(...probabilities) - Math.min(...probabilities) < 0.01);
});

test('class-weight correction restores the original posterior scale', () => {
    const corrected = correctClassWeightedProbabilities([0.2, 0.6, 0.2], [2, 1, 4]);
    assert.ok(Math.abs(corrected[0] - 2 / 15) < 1e-12);
    assert.ok(Math.abs(corrected[1] - 0.8) < 1e-12);
    assert.ok(Math.abs(corrected[2] - 1 / 15) < 1e-12);
    assert.ok(Math.abs(corrected.reduce((sum, value) => sum + value, 0) - 1) < 1e-12);
});
