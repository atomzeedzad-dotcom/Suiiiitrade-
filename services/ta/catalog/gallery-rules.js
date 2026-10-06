'use strict';

function isVolatilityContraction(shortVolatility, longVolatility) {
    if (shortVolatility == null || longVolatility == null) return false;
    const shortValue = Number(shortVolatility), longValue = Number(longVolatility);
    return Number.isFinite(shortValue) && Number.isFinite(longValue) && shortValue >= 0 && longValue >= 0 && shortValue < longValue;
}

function roundNumberCandidate(close) {
    const price = Number(close);
    if (!Number.isFinite(price) || price <= 0) throw new RangeError('close must be a positive finite price');
    const step = Math.max(1, 10 ** Math.floor(Math.log10(price) - 1));
    const level = Math.round(price / step) * step;
    const side = level < price ? 'support_candidate' : level > price ? 'resistance_candidate' : 'at_close';
    return { step, price: level, side };
}

module.exports = { isVolatilityContraction, roundNumberCandidate };
