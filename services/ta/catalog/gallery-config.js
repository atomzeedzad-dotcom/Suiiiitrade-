'use strict';

const SAMPLE_ENDPOINTS_PER_SYMBOL = 12;
const selectionNote = `Candlestick flags are scanned on every cached daily bar using only current/prior OHLC. Other detectors use up to ${SAMPLE_ENDPOINTS_PER_SYMBOL} fixed-seed stratified endpoints per verified symbol. Up to five positive examples per detector are selected by seeded reservoir sampling. Every stored window ends at the detector confirmation date; examples are educational, not a test set.`;

module.exports = { SAMPLE_ENDPOINTS_PER_SYMBOL, selectionNote };
