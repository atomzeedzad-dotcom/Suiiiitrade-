'use strict';

function labelForwardReturns(bars, indices = bars.map((_, i) => i), horizons = [5, 10, 20]) {
    const result = {};
    for (const index of indices) {
        if (!Number.isInteger(index) || index < 0 || index >= bars.length) throw new RangeError(`Invalid label index: ${index}`);
            const origin = Number(bars[index].adjClose ?? bars[index].close);
        result[index] = {};
        for (const horizon of horizons) {
            if (!Number.isInteger(horizon) || horizon < 1) throw new RangeError('horizons must be positive integers');
            const end = index + horizon;
            if (end >= bars.length || !Number.isFinite(origin) || origin <= 0) { result[index][horizon] = null; continue; }
            const future = bars.slice(index + 1, end + 1);
            if (future.length !== horizon || future.some((bar) => !Number.isFinite(Number(bar.high)) || !Number.isFinite(Number(bar.low)) || !Number.isFinite(Number(bar.close)))) { result[index][horizon] = null; continue; }
            const adjustedPrice = (bar, field) => {
                const factor = bar.adjClose != null && Number.isFinite(Number(bar.adjClose)) && Number(bar.close) > 0 ? Number(bar.adjClose) / Number(bar.close) : 1;
                return Number(bar[field]) * factor;
            };
            result[index][horizon] = {
                horizon,
                entryDate: bars[index].date,
                exitDate: bars[end].date,
                forwardReturn: Number(bars[end].adjClose ?? bars[end].close) / origin - 1,
                mfe: Math.max(...future.map((bar) => adjustedPrice(bar, 'high'))) / origin - 1,
                mae: Math.min(...future.map((bar) => adjustedPrice(bar, 'low'))) / origin - 1
            };
        }
    }
    return result;
}

module.exports = { labelForwardReturns };
