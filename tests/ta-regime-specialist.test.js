'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { trainingVolatilityThreshold, selectHighVolatilityRows } = require('../data/ta/us-model-exploratory/train-regime-specialist');

test('volatility threshold uses training dates only and interpolates the requested quantile', () => {
    const trainRows = ['d1', 'd2', 'd3', 'd4'].map((sessionDate) => ({ sessionDate }));
    const regimes = new Map([
        ['d1', { realizedVol20: 0.1 }], ['d2', { realizedVol20: 0.2 }],
        ['d3', { realizedVol20: 0.3 }], ['d4', { realizedVol20: 0.4 }],
        ['validation-only', { realizedVol20: 99 }]
    ]);

    assert.equal(trainingVolatilityThreshold(trainRows, regimes, 0.75), 0.325);
});

test('high-volatility selection includes threshold ties and ignores missing regimes', () => {
    const rows = ['low', 'edge', 'high', 'missing'].map((sessionDate) => ({ sessionDate }));
    const regimes = new Map([
        ['low', { realizedVol20: 0.2 }], ['edge', { realizedVol20: 0.3 }],
        ['high', { realizedVol20: 0.5 }]
    ]);

    assert.deepEqual(selectHighVolatilityRows(rows, regimes, 0.3), [rows[1], rows[2]]);
});
