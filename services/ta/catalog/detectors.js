'use strict';

const indicators = require('../indicators');
const { detectDoubleTopsAndBottoms, findConfirmedPivots } = require('../patterns');
const { aggregateCompletedWeeks, fibonacciFromConfirmedSwings, pivotFamilies } = require('../structure');
const { buildPivotLevels, buildPreviousPeriodLevels, currentPeriodOpen } = require('./period-pivots');

const n = (value) => Number(value);
const valid = (bar) => bar && ['open', 'high', 'low', 'close'].every((key) => Number.isFinite(n(bar[key])));

function detectZigZag(bars, { mode = 'percent', threshold = 0.05, atrPeriod = 14 } = {}) {
    if (!['percent', 'atr'].includes(mode)) throw new RangeError('mode must be percent or atr');
    if (!(threshold > 0)) throw new RangeError('threshold must be positive');
    const atr = mode === 'atr' ? indicators.atr(bars, atrPeriod) : null;
    const points = [];
    if (!bars.length || !bars.every(valid)) return points;
    let direction = 0, extreme = n(bars[0].close), extremeIndex = 0;
    for (let i = 1; i < bars.length; i++) {
        const price = n(bars[i].close), scale = mode === 'atr' ? atr[i] : Math.abs(extreme) * threshold;
        if (!(scale > 0)) {
            if (direction === 0 && price !== extreme) { extreme = price; extremeIndex = i; }
            continue;
        }
        const delta = price - extreme;
        if (direction === 0) {
            if (delta >= (mode === 'percent' ? Math.abs(extreme) * threshold : scale)) {
                points.push({ index: extremeIndex, price: extreme, type: 'low', confirmedAt: i, mode, threshold });
                direction = 1; extreme = price; extremeIndex = i;
            } else if (delta <= -(mode === 'percent' ? Math.abs(extreme) * threshold : scale)) {
                points.push({ index: extremeIndex, price: extreme, type: 'high', confirmedAt: i, mode, threshold });
                direction = -1; extreme = price; extremeIndex = i;
            } else if (direction === 0 && ((price < extreme) || (price === extreme && i > extremeIndex))) {
                extreme = price; extremeIndex = i;
            }
            continue;
        }
        if (direction > 0) {
            if (price >= extreme) { extreme = price; extremeIndex = i; continue; }
            const reversal = mode === 'percent' ? extreme * threshold : scale;
            if (extreme - price >= reversal) {
                points.push({ index: extremeIndex, price: extreme, type: 'high', confirmedAt: i, mode, threshold });
                direction = -1; extreme = price; extremeIndex = i;
            }
        } else {
            if (price <= extreme) { extreme = price; extremeIndex = i; continue; }
            const reversal = mode === 'percent' ? Math.abs(extreme) * threshold : scale;
            if (price - extreme >= reversal) {
                points.push({ index: extremeIndex, price: extreme, type: 'low', confirmedAt: i, mode, threshold });
                direction = 1; extreme = price; extremeIndex = i;
            }
        }
    }
    return points;
}

function detectStructure(bars, { pivotWidth = 3 } = {}) {
    const pivots = findConfirmedPivots(bars, pivotWidth), points = [
        ...pivots.high.filter((point) => point && point.confirmedAt < bars.length).map((point) => ({ ...point, type: 'high' })),
        ...pivots.low.filter((point) => point && point.confirmedAt < bars.length).map((point) => ({ ...point, type: 'low' }))
    ].sort((a, b) => a.index - b.index || a.type.localeCompare(b.type));
    const events = [];
    for (const type of ['high', 'low']) {
        const sequence = points.filter((point) => point.type === type);
        for (let i = 1; i < sequence.length; i++) {
            const previous = sequence[i - 1], current = sequence[i];
            const higher = type === 'high' ? current.price > previous.price : current.price > previous.price;
            const lower = current.price < previous.price;
            events.push({ id: type === 'high' ? (higher ? 'higher_high' : lower ? 'lower_high' : 'equal_high') : (higher ? 'higher_low' : lower ? 'lower_low' : 'equal_low'), type, previousIndex: previous.index, index: current.index, price: current.price, confirmedAt: current.confirmedAt });
        }
    }
    const levels = { high: [], low: [] };
    for (const point of points) levels[point.type].push(point);
    let trend = null;
    for (const high of levels.high.slice(-2)) void high;
    if (levels.high.length >= 2 && levels.low.length >= 2) {
        const h = levels.high.slice(-2), l = levels.low.slice(-2);
        trend = h[1].price > h[0].price && l[1].price > l[0].price ? 'up' : h[1].price < h[0].price && l[1].price < l[0].price ? 'down' : 'mixed';
    }
    const confirmed = points.filter((point) => point.confirmedAt < bars.length);
    if (confirmed.length && valid(bars.at(-1))) {
        const priorHigh = [...confirmed].reverse().find((point) => point.type === 'high');
        const priorLow = [...confirmed].reverse().find((point) => point.type === 'low');
        const close = n(bars.at(-1).close);
        const broken = close > (priorHigh?.price ?? Infinity) ? { level: priorHigh.price, side: 'up' } : close < (priorLow?.price ?? -Infinity) ? { level: priorLow.price, side: 'down' } : null;
        if (broken) events.push({ id: trend && (trend === 'up' && broken.side === 'down' || trend === 'down' && broken.side === 'up') ? 'choch_candidate' : 'bos_candidate', type: broken.side, index: bars.length - 1, level: broken.level, confirmedAt: bars.length - 1, status: 'candidate' });
    }
    return { trend, pivots: confirmed, events: events.sort((a, b) => a.confirmedAt - b.confirmedAt) };
}

function detectGaps(bars, { minimumAtr = 0, atrPeriod = 14 } = {}) {
    const gaps = [];
    const atr = minimumAtr > 0 ? indicators.atr(bars, atrPeriod) : null;
    for (let i = 1; i < bars.length; i++) {
        if (!valid(bars[i]) || !valid(bars[i - 1])) continue;
        const previous = bars[i - 1], current = bars[i];
        if (n(current.low) > n(previous.high) && (minimumAtr === 0 || atr[i] > 0 && (n(current.low) - n(previous.high)) / atr[i] >= minimumAtr)) gaps.push({ type: 'gap_up', index: i, confirmedAt: i, lower: n(previous.high), upper: n(current.low), points: [{ index: i - 1, price: n(previous.high) }, { index: i, price: n(current.low) }] });
        else if (n(current.high) < n(previous.low) && (minimumAtr === 0 || atr[i] > 0 && (n(previous.low) - n(current.high)) / atr[i] >= minimumAtr)) gaps.push({ type: 'gap_down', index: i, confirmedAt: i, lower: n(current.high), upper: n(previous.low), points: [{ index: i - 1, price: n(previous.low) }, { index: i, price: n(current.high) }] });
    }
    return gaps;
}

function detectGapPatternCandidates(bars, { atrPeriod = 14, minGapAtr = 0.5, trendBars = 20, rangeLookback = 20, exhaustionFillBars = 5 } = {}) {
    const atr = indicators.atr(bars, atrPeriod), events = [];
    for (const gap of detectGaps(bars, { minimumAtr: minGapAtr, atrPeriod })) {
        const current = bars[gap.index], priorStart = Math.max(0, gap.index - rangeLookback), prior = bars.slice(priorStart, gap.index);
        const trendStart = Math.max(0, gap.index - trendBars), trendWindow = bars.slice(trendStart, gap.index);
        if (!prior.length || !trendWindow.length || !(atr[gap.index] > 0)) continue;
        const priorHigh = Math.max(...prior.map((bar) => n(bar.high))), priorLow = Math.min(...prior.map((bar) => n(bar.low)));
        const gapSize = gap.upper - gap.lower, upward = gap.type === 'gap_up';
        const establishedTrend = upward ? n(trendWindow.at(-1).close) > n(trendWindow[0].close) : n(trendWindow.at(-1).close) < n(trendWindow[0].close);
        const outsideRange = upward ? gap.upper > priorHigh : gap.lower < priorLow;
        if (outsideRange) events.push({ id: 'breakaway_gap', kind: 'breakaway', direction: upward ? 'up' : 'down', gapIndex: gap.index, gapSizeAtr: gapSize / atr[gap.index], priorRange: { high: priorHigh, low: priorLow }, confirmedAt: gap.confirmedAt, points: gap.points, status: 'confirmed' });
        else if (establishedTrend) events.push({ id: 'runaway_gap', kind: 'runaway', direction: upward ? 'up' : 'down', gapIndex: gap.index, gapSizeAtr: gapSize / atr[gap.index], priorRange: { high: priorHigh, low: priorLow }, confirmedAt: gap.confirmedAt, points: gap.points, status: 'confirmed' });
        if (establishedTrend) {
            const fillIndex = bars.findIndex((bar, index) => index > gap.index && index <= gap.index + exhaustionFillBars && (upward ? n(bar.close) <= gap.lower : n(bar.close) >= gap.upper));
            if (fillIndex >= 0) events.push({ id: 'exhaustion_gap', kind: 'exhaustion', direction: upward ? 'up' : 'down', gapIndex: gap.index, gapSizeAtr: gapSize / atr[gap.index], filledAt: fillIndex, confirmedAt: fillIndex, status: 'filled_reversal_candidate', points: gap.points });
        }
        void current;
    }
    return events.sort((a, b) => a.confirmedAt - b.confirmedAt || a.kind.localeCompare(b.kind));
}

function detectIslandReversals(bars, { maxGapSeparation = 10 } = {}) {
    const gaps = detectGaps(bars), events = [];
    for (let i = 0; i < gaps.length - 1; i++) {
        const first = gaps[i];
        for (let j = i + 1; j < gaps.length; j++) {
            const second = gaps[j], separation = second.index - first.index;
            if (separation > maxGapSeparation) break;
            if (first.type === second.type) continue;
            const island = bars.slice(first.index, second.index);
            if (!island.length) continue;
            if (first.type === 'gap_up' && second.type === 'gap_down') {
                const islandLow = Math.min(...island.map((bar) => n(bar.low)));
                if (n(bars[second.index].high) < islandLow) events.push({ id: 'island_top', type: 'island_reversal', direction: 'down', startIndex: first.index, endIndex: second.index, gapUp: first, gapDown: second, islandHigh: Math.max(...island.map((bar) => n(bar.high))), islandLow, confirmedAt: second.confirmedAt, status: 'confirmed', repaintRisk: false });
            } else if (first.type === 'gap_down' && second.type === 'gap_up') {
                const islandHigh = Math.max(...island.map((bar) => n(bar.high)));
                if (n(bars[second.index].low) > islandHigh) events.push({ id: 'island_bottom', type: 'island_reversal', direction: 'up', startIndex: first.index, endIndex: second.index, gapDown: first, gapUp: second, islandHigh, islandLow: Math.min(...island.map((bar) => n(bar.low))), confirmedAt: second.confirmedAt, status: 'confirmed', repaintRisk: false });
            }
        }
    }
    return events.sort((a, b) => a.confirmedAt - b.confirmedAt);
}

function regress(points) {
    const count = points.length;
    if (count < 2) return null;
    const meanX = points.reduce((sum, row) => sum + row.x, 0) / count, meanY = points.reduce((sum, row) => sum + row.y, 0) / count;
    let cov = 0, variance = 0;
    for (const row of points) { cov += (row.x - meanX) * (row.y - meanY); variance += (row.x - meanX) ** 2; }
    const slope = variance ? cov / variance : 0, intercept = meanY - slope * meanX;
    const residuals = points.map((row) => row.y - (intercept + slope * row.x));
    const sigma = Math.sqrt(residuals.reduce((sum, value) => sum + value * value, 0) / Math.max(1, count - 2));
    return { slope, intercept, sigma };
}

function regressionChannel(bars, { period = 60, deviations = 2, scale = 'linear' } = {}) {
    if (!['linear', 'log'].includes(scale)) throw new RangeError('scale must be linear or log');
    const start = Math.max(0, bars.length - period), points = [];
    for (let i = start; i < bars.length; i++) {
        if (!valid(bars[i]) || n(bars[i].close) <= 0) continue;
        points.push({ x: i - start, y: scale === 'log' ? Math.log(n(bars[i].close)) : n(bars[i].close) });
    }
    const fit = regress(points);
    if (!fit || points.length < Math.min(period, 20)) return { status: 'insufficient_history', center: null, upper: null, lower: null };
    const at = (x, offset = 0) => scale === 'log' ? Math.exp(fit.intercept + fit.slope * x + offset) : fit.intercept + fit.slope * x + offset;
    const end = points.at(-1).x, band = deviations * fit.sigma;
    return { status: 'available', scale, period: points.length, deviations, slope: fit.slope, sigma: fit.sigma, center: [{ index: start, price: at(0) }, { index: bars.length - 1, price: at(end) }], upper: [{ index: start, price: at(0, band) }, { index: bars.length - 1, price: at(end, band) }], lower: [{ index: start, price: at(0, -band) }, { index: bars.length - 1, price: at(end, -band) }], confirmedAt: bars.length - 1, repaintRisk: true };
}

function clusterHorizontalLevels(bars, { pivotWidth = 3, lookback = 252, toleranceAtr = 0.5, minTouches = 2 } = {}) {
    const offset = Math.max(0, bars.length - lookback), prefix = bars.slice(offset), atr = indicators.atr(prefix, 14).at(-1);
    if (!(atr > 0)) return [];
    const pivots = findConfirmedPivots(prefix, pivotWidth), raw = [];
    for (const side of ['resistance', 'support']) {
        const key = side === 'resistance' ? 'high' : 'low';
        for (const point of pivots[key]) if (point && point.confirmedAt < prefix.length) raw.push({ side, index: point.index + offset, price: point.price, confirmedAt: point.confirmedAt + offset });
    }
    raw.sort((a, b) => a.price - b.price);
    const clusters = [];
    for (const point of raw) {
        let cluster = clusters.find((item) => item.side === point.side && Math.abs(item.total / item.points.length - point.price) <= toleranceAtr * atr);
        if (!cluster) { cluster = { side: point.side, total: 0, points: [] }; clusters.push(cluster); }
        cluster.total += point.price; cluster.points.push(point);
    }
    return clusters.filter((cluster) => cluster.points.length >= minTouches).map((cluster) => {
        const price = cluster.total / cluster.points.length;
        return { side: cluster.side, price, lower: price - toleranceAtr * atr / 2, upper: price + toleranceAtr * atr / 2, touches: cluster.points.length, anchors: cluster.points.map(({ index, price: anchorPrice }) => ({ index, price: anchorPrice })), confirmedAt: Math.max(...cluster.points.map((point) => point.confirmedAt)), repaintRisk: true };
    }).sort((a, b) => b.touches - a.touches || a.price - b.price);
}

function detectTriangles(bars, { lookback = 100, pivotWidth = 2, toleranceAtr = 0.5 } = {}) {
    if (bars.length < pivotWidth * 4 + 8) return [];
    const offset = Math.max(0, bars.length - lookback), prefix = bars.slice(offset), atr = indicators.atr(prefix, 14).at(-1);
    if (!(atr > 0)) return [];
    const pivots = findConfirmedPivots(prefix, pivotWidth);
    const highs = pivots.high.filter((point) => point && point.confirmedAt < prefix.length).slice(-4).map((point) => ({ ...point, index: point.index + offset, confirmedAt: point.confirmedAt + offset }));
    const lows = pivots.low.filter((point) => point && point.confirmedAt < prefix.length).slice(-4).map((point) => ({ ...point, index: point.index + offset, confirmedAt: point.confirmedAt + offset }));
    if (highs.length < 2 || lows.length < 2) return [];
    const hs = highs.at(-1).price - highs[0].price, ls = lows.at(-1).price - lows[0].price;
    const flat = toleranceAtr * atr, converging = hs * ls < 0 && Math.abs(hs) + Math.abs(ls) > flat;
    let type = null;
    if (Math.abs(hs) <= flat && ls > flat) type = 'ascending_triangle';
    else if (Math.abs(ls) <= flat && hs < -flat) type = 'descending_triangle';
    else if (converging && hs < -flat && ls > flat) type = 'symmetrical_triangle';
    else if (hs > flat && ls > flat && hs < ls - flat) type = 'rising_wedge';
    else if (hs < -flat && ls < -flat && Math.abs(ls) < Math.abs(hs) - flat) type = 'falling_wedge';
    if (!type) return [];
    const lastConfirmed = Math.max(highs.at(-1).confirmedAt, lows.at(-1).confirmedAt);
    return [{ id: type, type, startIndex: Math.min(highs[0].index, lows[0].index), endIndex: bars.length - 1, resistance: { start: { index: highs[0].index, price: highs[0].price }, end: { index: highs.at(-1).index, price: highs.at(-1).price } }, support: { start: { index: lows[0].index, price: lows[0].price }, end: { index: lows.at(-1).index, price: lows.at(-1).price } }, points: [...highs.map((point) => ({ index: point.index, price: point.price })), ...lows.map((point) => ({ index: point.index, price: point.price }))].sort((a, b) => a.index - b.index), confirmedAt: lastConfirmed, status: 'forming', repaintRisk: true }];
}

function detectRangeBreakouts(bars, { lookback = 60, pivotWidth = 2, atrPeriod = 14, toleranceAtr = 0.5, breakoutAtr = 0.1, minTouches = 2, minPriorAdvance = 0.2 } = {}) {
    if (bars.length < Math.max(lookback + 1, pivotWidth * 4 + 8)) return [];
    const current = bars.at(-1), currentIndex = bars.length - 1, atr = indicators.atr(bars, atrPeriod).at(-1);
    if (!(atr > 0)) return [];
    const prior = bars.slice(-lookback - 1, -1), pivots = findConfirmedPivots(prior, pivotWidth);
    const highs = pivots.high.filter((point) => point && point.confirmedAt < prior.length).slice(-8), lows = pivots.low.filter((point) => point && point.confirmedAt < prior.length).slice(-8);
    const topValues = highs.map((point) => point.price).sort((a, b) => a - b), bottomValues = lows.map((point) => point.price).sort((a, b) => a - b);
    if (highs.length < minTouches || lows.length < minTouches) return [];
    const top = topValues[Math.floor(topValues.length / 2)], bottom = bottomValues[Math.floor(bottomValues.length / 2)];
    const topTouches = highs.filter((point) => Math.abs(point.price - top) <= toleranceAtr * atr), bottomTouches = lows.filter((point) => Math.abs(point.price - bottom) <= toleranceAtr * atr);
    if (topTouches.length < minTouches || bottomTouches.length < minTouches || !(top > bottom) || top - bottom > 20 * atr) return [];
    const out = [];
    const geometry = {
        startIndex: Math.max(0, currentIndex - lookback), endIndex: currentIndex,
        points: [...topTouches.map((point) => ({ ...point, type: 'resistance' })), ...bottomTouches.map((point) => ({ ...point, type: 'support' }))],
        resistance: top, support: bottom, height: top - bottom, repaintRisk: true
    };
    if (n(current.close) > top + breakoutAtr * atr) {
        out.push({ id: 'rectangle', type: 'rectangle', family: 'continuation', direction: 'up', ...geometry, breakoutLevel: top, target: top + geometry.height, invalidation: bottom, confirmedAt: currentIndex, status: 'confirmed' });
        const startClose = n(prior[0].close), endClose = n(prior.at(-1).close);
        if (startClose > 0 && endClose / startClose - 1 >= minPriorAdvance) out.push({ id: 'flat_base', type: 'flat_base', family: 'continuation', direction: 'up', ...geometry, breakoutLevel: top, target: top + geometry.height, invalidation: bottom, confirmedAt: currentIndex, status: 'confirmed' });
    } else if (n(current.close) < bottom - breakoutAtr * atr) {
        out.push({ id: 'rectangle', type: 'rectangle', family: 'continuation', direction: 'down', ...geometry, breakoutLevel: bottom, target: bottom - geometry.height, invalidation: top, confirmedAt: currentIndex, status: 'confirmed' });
    }
    const channel = regressionChannel(prior, { period: Math.min(lookback, prior.length), deviations: 2, scale: 'linear' });
    if (channel.status === 'available') {
        const upper = channel.upper.at(-1).price, lower = channel.lower.at(-1).price;
        if (n(current.close) > upper + breakoutAtr * atr || n(current.close) < lower - breakoutAtr * atr) {
            const direction = n(current.close) > upper ? 'up' : 'down';
            out.push({ id: 'channel_breakout', type: 'channel_breakout', family: 'channel', direction, startIndex: currentIndex - channel.period, endIndex: currentIndex, breakoutLevel: direction === 'up' ? upper : lower, target: direction === 'up' ? upper + (upper - lower) : lower - (upper - lower), invalidation: direction === 'up' ? channel.center.at(-1).price : channel.center.at(-1).price, channel, confirmedAt: currentIndex, status: 'confirmed', repaintRisk: true });
        }
    }
    return out;
}

function detectMultiPivotReversals(bars, { pivotWidth = 3, minSeparation = 5, maxSeparation = 60, toleranceAtr = 0.5, headHeightAtr = 0.5, atrPeriod = 14 } = {}) {
    const pivots = findConfirmedPivots(bars, pivotWidth), atr = indicators.atr(bars, atrPeriod), events = [];
    const patterns = [
        { side: 'high', id: 'triple_top', necklineSide: 'low', direction: -1 },
        { side: 'low', id: 'triple_bottom', necklineSide: 'high', direction: 1 }
    ];
    for (const definition of patterns) {
        const points = pivots[definition.side].filter((point) => point && point.confirmedAt < bars.length);
        for (let firstIndex = 0; firstIndex < points.length - 2; firstIndex++) {
            for (let middleIndex = firstIndex + 1; middleIndex < points.length - 1; middleIndex++) {
                const firstSpan = points[middleIndex].index - points[firstIndex].index;
                if (firstSpan < minSeparation) continue;
                if (firstSpan > maxSeparation) break;
                for (let lastIndex = middleIndex + 1; lastIndex < points.length; lastIndex++) {
                    const secondSpan = points[lastIndex].index - points[middleIndex].index;
                    if (secondSpan < minSeparation) continue;
                    if (secondSpan > maxSeparation) break;
                    const selected = [points[firstIndex], points[middleIndex], points[lastIndex]];
                    const [first, middle, last] = selected;
                    const atrAtConfirmation = atr[last.confirmedAt];
                    if (!(atrAtConfirmation > 0) || Math.max(...selected.map((point) => point.price)) - Math.min(...selected.map((point) => point.price)) > toleranceAtr * atrAtConfirmation) continue;
                    const between = bars.slice(first.index + 1, last.index);
                    if (!between.length) continue;
                    const neckline = definition.necklineSide === 'low' ? Math.min(...between.map((bar) => n(bar.low))) : Math.max(...between.map((bar) => n(bar.high)));
                    const patternHeight = Math.abs(selected.reduce((sum, point) => sum + point.price, 0) / selected.length - neckline);
                    if (patternHeight < headHeightAtr * atrAtConfirmation) continue;
                    let breakIndex = -1;
                    for (let index = last.confirmedAt + 1; index < bars.length; index++) {
                        if (definition.direction < 0 ? n(bars[index].close) < neckline : n(bars[index].close) > neckline) {
                            breakIndex = index;
                            break;
                        }
                    }
                    if (breakIndex < 0) continue;
                    const average = selected.reduce((sum, point) => sum + point.price, 0) / selected.length;
                    events.push({
                        id: definition.id, type: definition.id, family: 'reversal', direction: definition.direction,
                        points: selected.map((point) => ({ ...point, type: definition.side })),
                        neckline, target: neckline + definition.direction * patternHeight,
                        invalidation: definition.direction < 0 ? Math.max(...selected.map((point) => point.price)) + atr[breakIndex] : Math.min(...selected.map((point) => point.price)) - atr[breakIndex],
                        averageAnchorPrice: average, startIndex: first.index, endIndex: breakIndex,
                        confirmedAt: breakIndex, status: 'confirmed', repaintRisk: false
                    });
                }
            }
        }
    }

    const shoulders = [
        { side: 'high', id: 'head_and_shoulders', oppositeSide: 'low', direction: -1 },
        { side: 'low', id: 'inverse_head_and_shoulders', oppositeSide: 'high', direction: 1 }
    ];
    for (const definition of shoulders) {
        const points = pivots[definition.side].filter((point) => point && point.confirmedAt < bars.length);
        for (let firstIndex = 0; firstIndex < points.length - 2; firstIndex++) {
            for (let middleIndex = firstIndex + 1; middleIndex < points.length - 1; middleIndex++) {
                for (let lastIndex = middleIndex + 1; lastIndex < points.length; lastIndex++) {
                    const [left, head, right] = [points[firstIndex], points[middleIndex], points[lastIndex]];
                    const spans = [head.index - left.index, right.index - head.index];
                    if (spans.some((span) => span < minSeparation || span > maxSeparation)) continue;
                    const atrAtConfirmation = atr[right.confirmedAt];
                    if (!(atrAtConfirmation > 0) || Math.abs(left.price - right.price) > toleranceAtr * atrAtConfirmation) continue;
                    const headProminence = definition.direction < 0 ? head.price - Math.max(left.price, right.price) : Math.min(left.price, right.price) - head.price;
                    if (headProminence < headHeightAtr * atrAtConfirmation) continue;
                    const firstBetween = bars.slice(left.index + 1, head.index), secondBetween = bars.slice(head.index + 1, right.index);
                    if (!firstBetween.length || !secondBetween.length) continue;
                    const firstNeckIndex = left.index + 1 + firstBetween.reduce((best, bar, index) => definition.direction < 0 ? (n(bar.low) < n(firstBetween[best].low) ? index : best) : (n(bar.high) > n(firstBetween[best].high) ? index : best), 0);
                    const secondNeckIndex = head.index + 1 + secondBetween.reduce((best, bar, index) => definition.direction < 0 ? (n(bar.low) < n(secondBetween[best].low) ? index : best) : (n(bar.high) > n(secondBetween[best].high) ? index : best), 0);
                    const firstNeckPrice = definition.direction < 0 ? n(bars[firstNeckIndex].low) : n(bars[firstNeckIndex].high);
                    const secondNeckPrice = definition.direction < 0 ? n(bars[secondNeckIndex].low) : n(bars[secondNeckIndex].high);
                    const at = (index) => firstNeckPrice + (secondNeckPrice - firstNeckPrice) * (index - firstNeckIndex) / Math.max(1, secondNeckIndex - firstNeckIndex);
                    const breakIndex = bars.findIndex((bar, index) => index > right.confirmedAt && (definition.direction < 0 ? n(bar.close) < at(index) : n(bar.close) > at(index)));
                    if (breakIndex < 0) continue;
                    const necklineAtBreak = at(breakIndex), measuredHeight = Math.abs(head.price - (firstNeckPrice + secondNeckPrice) / 2);
                    events.push({
                        id: definition.id, type: definition.id, family: 'reversal', direction: definition.direction,
                        points: [
                            { ...left, type: definition.side },
                            { index: firstNeckIndex, confirmedAt: Math.max(left.confirmedAt, head.confirmedAt), price: firstNeckPrice, type: definition.oppositeSide },
                            { ...head, type: definition.side },
                            { index: secondNeckIndex, confirmedAt: Math.max(head.confirmedAt, right.confirmedAt), price: secondNeckPrice, type: definition.oppositeSide },
                            { ...right, type: definition.side }
                        ],
                        neckline: { points: [{ index: firstNeckIndex, price: firstNeckPrice }, { index: secondNeckIndex, price: secondNeckPrice }], atBreak: necklineAtBreak },
                        target: necklineAtBreak + definition.direction * measuredHeight,
                        invalidation: definition.direction < 0 ? head.price + atr[breakIndex] : head.price - atr[breakIndex],
                        startIndex: left.index, endIndex: breakIndex, confirmedAt: breakIndex,
                        status: 'confirmed', repaintRisk: false
                    });
                }
            }
        }
    }
    return events.sort((a, b) => a.confirmedAt - b.confirmedAt || a.id.localeCompare(b.id));
}

function detectChartPatterns(bars, options = {}) {
    const triangles = detectTriangles(bars, options).map((pattern) => ({ ...pattern, family: 'triangle_wedge' }));
    const doubles = detectDoubleTopsAndBottoms(bars, { pivotWidth: options.pivotWidth || 3, minSeparation: options.minSeparation || 5, maxSeparation: options.maxSeparation || 60, toleranceAtr: options.toleranceAtr ?? 0.5 }).map((pattern) => ({ id: pattern.type, type: pattern.type, family: 'reversal', startIndex: pattern.firstPivotIndex, endIndex: pattern.confirmIndex, confirmedAt: pattern.confirmIndex, neckline: pattern.neckline, target: pattern.target, invalidation: pattern.invalidation, status: 'confirmed', repaintRisk: false }));
    const multiPivot = detectMultiPivotReversals(bars, options);
    const ranges = detectRangeBreakouts(bars, options);
    return [...triangles, ...doubles, ...multiPivot, ...ranges];
}

function detectHarmonicCandidates(bars, { pivotWidth = 3, tolerance = 0.03 } = {}) {
    const pivots = findConfirmedPivots(bars, pivotWidth), points = [
        ...pivots.high.filter((point) => point && point.confirmedAt < bars.length).map((point) => ({ ...point, type: 'high' })),
        ...pivots.low.filter((point) => point && point.confirmedAt < bars.length).map((point) => ({ ...point, type: 'low' }))
    ].sort((a, b) => a.index - b.index);
    const out = [];
    for (let end = 5; end <= points.length; end++) {
        const [x, a, b, c, d] = points.slice(end - 5, end);
        if (new Set([x.type, a.type, b.type, c.type, d.type]).size !== 2 || x.type !== b.type || b.type !== d.type || a.type !== c.type) continue;
        const xa = Math.abs(a.price - x.price), ab = Math.abs(b.price - a.price), bc = Math.abs(c.price - b.price), cd = Math.abs(d.price - c.price);
        if (!(xa > 0 && ab > 0 && bc > 0)) continue;
        const bRatio = ab / xa, dRatio = Math.abs(d.price - x.price) / xa, bcRatio = bc / ab, cdRatio = cd / ab;
        const near = (value, target, band = tolerance) => Math.abs(value - target) <= band;
        const inRange = (value, low, high) => value >= low - tolerance && value <= high + tolerance;
        const candidates = [
            { id: 'harmonic_gartley', ok: near(bRatio, 0.618) && near(dRatio, 0.786) && inRange(bcRatio, 1.13, 1.618) && inRange(cdRatio, 0.9, 1.3) },
            { id: 'harmonic_bat', ok: inRange(bRatio, 0.382, 0.618) && near(dRatio, 0.886) && inRange(bcRatio, 1.618, 2.618) },
            { id: 'harmonic_alternate_bat', ok: bRatio <= 0.382 + tolerance && dRatio >= 0.886 - tolerance && dRatio <= 1.13 + tolerance && bcRatio >= 2.0 - tolerance },
            { id: 'harmonic_butterfly', ok: near(bRatio, 0.786) && near(dRatio, 1.27) && inRange(bcRatio, 1.618, 2.618) },
            { id: 'harmonic_crab', ok: inRange(bRatio, 0.382, 0.618) && near(dRatio, 1.618) && inRange(bcRatio, 2.24, 3.618) },
            { id: 'harmonic_deep_crab', ok: near(bRatio, 0.886) && near(dRatio, 1.618) && inRange(bcRatio, 2.24, 3.618) }
        ];
        for (const candidate of candidates.filter((row) => row.ok)) out.push({ id: candidate.id, type: candidate.id, points: [x, a, b, c, d].map(({ index, price, type }) => ({ index, price, type })), ratios: { B_XA: bRatio, D_XA: dRatio, BC_AB: bcRatio, CD_AB: cdRatio }, tolerance, confirmedAt: d.confirmedAt, status: 'research_candidate', subjectivity: 'semi', repaintRisk: true });
    }
    return out;
}

function detectWyckoffCandidates(bars, { lookback = 20, penetrationAtr = 0 } = {}) {
    const atr = indicators.atr(bars, 14), events = [];
    for (let i = lookback; i < bars.length; i++) {
        if (!valid(bars[i]) || !(atr[i] > 0)) continue;
        const prior = bars.slice(i - lookback, i), floor = Math.min(...prior.map((bar) => n(bar.low))), ceiling = Math.max(...prior.map((bar) => n(bar.high))), bar = bars[i];
        if (n(bar.low) < floor - penetrationAtr * atr[i] && n(bar.close) > floor) events.push({ id: 'spring_candidate', index: i, confirmedAt: i, boundary: floor, closeLocation: (2 * n(bar.close) - n(bar.high) - n(bar.low)) / Math.max(n(bar.high) - n(bar.low), Number.EPSILON), volumeRatio: null, status: 'candidate_only' });
        if (n(bar.high) > ceiling + penetrationAtr * atr[i] && n(bar.close) < ceiling) events.push({ id: 'upthrust_candidate', index: i, confirmedAt: i, boundary: ceiling, closeLocation: (2 * n(bar.close) - n(bar.high) - n(bar.low)) / Math.max(n(bar.high) - n(bar.low), Number.EPSILON), volumeRatio: null, status: 'candidate_only' });
    }
    return events;
}

function closeOnlyPointFigure(bars, { boxSize, reversalBoxes = 3 } = {}) {
    if (!(boxSize > 0) || !Number.isInteger(reversalBoxes) || reversalBoxes < 1) throw new RangeError('positive boxSize and reversalBoxes are required');
    const columns = [],maxMaterializedBoxes=100000;
    let direction = null, top = null, bottom = null, totalBoxes = 0;
    for (let i = 0; i < bars.length; i++) {
        if (!valid(bars[i])) continue;
        const close = n(bars[i].close), box = Math.floor(close / boxSize);
        if (!Number.isSafeInteger(box)) return { method:'close_only_daily_approximation',boxSize,reversalBoxes,columns:[],status:'unavailable_box_index_overflow',reason:'Price/box-size ratio exceeds safe integer precision.',caveat:'Daily closes omit intrabar high/low ordering; this is not a full OHLC Point & Figure path.' };
        if (direction == null) { direction = 'X'; top = box; bottom = box; totalBoxes=1;columns.push({ direction, startIndex: i, endIndex: i, boxes: [box] }); continue; }
        const current = columns.at(-1);
        if (direction === 'X') {
            if (box > top) { const steps=box-top;if(totalBoxes+steps>maxMaterializedBoxes)return {method:'close_only_daily_approximation',boxSize,reversalBoxes,columns:[],status:'unavailable_box_count_limit',reason:`More than ${maxMaterializedBoxes} boxes would be materialized.`,caveat:'Daily closes omit intrabar high/low ordering; this is not a full OHLC Point & Figure path.'};for (let k = top + 1; k <= box; k++) current.boxes.push(k);top = box;totalBoxes+=steps;current.endIndex = i; }
            else if (box <= top - reversalBoxes) { if(totalBoxes+reversalBoxes>maxMaterializedBoxes)return {method:'close_only_daily_approximation',boxSize,reversalBoxes,columns:[],status:'unavailable_box_count_limit',reason:`More than ${maxMaterializedBoxes} boxes would be materialized.`,caveat:'Daily closes omit intrabar high/low ordering; this is not a full OHLC Point & Figure path.'};direction = 'O'; bottom = top - reversalBoxes + 1;columns.push({ direction, startIndex: i, endIndex: i, boxes: Array.from({ length: top - bottom + 1 }, (_, j) => top - j) });totalBoxes+=reversalBoxes; }
        } else {
            if (box < bottom) { const steps=bottom-box;if(totalBoxes+steps>maxMaterializedBoxes)return {method:'close_only_daily_approximation',boxSize,reversalBoxes,columns:[],status:'unavailable_box_count_limit',reason:`More than ${maxMaterializedBoxes} boxes would be materialized.`,caveat:'Daily closes omit intrabar high/low ordering; this is not a full OHLC Point & Figure path.'};for (let k = bottom - 1; k >= box; k--) current.boxes.push(k);bottom = box;totalBoxes+=steps;current.endIndex = i; }
            else if (box >= bottom + reversalBoxes) { if(totalBoxes+reversalBoxes>maxMaterializedBoxes)return {method:'close_only_daily_approximation',boxSize,reversalBoxes,columns:[],status:'unavailable_box_count_limit',reason:`More than ${maxMaterializedBoxes} boxes would be materialized.`,caveat:'Daily closes omit intrabar high/low ordering; this is not a full OHLC Point & Figure path.'};direction = 'X'; top = bottom + reversalBoxes - 1;columns.push({ direction, startIndex: i, endIndex: i, boxes: Array.from({ length: top - bottom + 1 }, (_, j) => bottom + j) });totalBoxes+=reversalBoxes; }
        }
    }
    return { method: 'close_only_daily_approximation', boxSize, reversalBoxes, columns, caveat: 'Daily closes omit intrabar high/low ordering; this is not a full OHLC Point & Figure path.' };
}

function previousLevels(bars, { periods = [20, 60, 252] } = {}) {
    return periods.map((period) => {
        if (!Number.isInteger(period) || period < 1) throw new RangeError('periods must be positive integers');
        if (bars.length <= period) return { period, status: 'insufficient_history', high: null, low: null };
        const prior = bars.slice(-period - 1, -1);
        return { period, status: 'available', high: Math.max(...prior.map((bar) => n(bar.high))), low: Math.min(...prior.map((bar) => n(bar.low))), confirmedAt: bars.length - 1 };
    });
}

function previousPeriodLevels(bars, period = 'daily', options = {}) {
    const asOfDate = options.asOfDate ?? bars.at(-1)?.date;
    return buildPreviousPeriodLevels(bars, period, { asOfDate });
}

function periodPivotFamilies(bars, period = 'daily', options = {}) {
    const asOfDate = options.asOfDate ?? bars.at(-1)?.date;
    const previous = buildPreviousPeriodLevels(bars, period, { asOfDate });
    if (previous.status !== 'available') {
        return { status: previous.status, period: previous.period, families: null, ...previous };
    }
    const activePeriod = currentPeriodOpen(bars, period, asOfDate);
    if (activePeriod.status !== 'available') {
        return { status: 'missing_current_period_open', period: previous.period, families: null, ...previous };
    }
    const families = Object.fromEntries(['classic', 'woodie', 'camarilla', 'fibonacci', 'demark'].map((family) => [
        family,
        buildPivotLevels(previous, family, { currentOpen: activePeriod.open })
    ]));
    return { status: 'available', period: previous.period, currentPeriodOpen: activePeriod.open, currentPeriodOpenDate: activePeriod.sourceDate, families, ...previous };
}

function confirmedAlternatingSwings(bars, pivotWidth = 3) {
    const pivots = findConfirmedPivots(bars, pivotWidth), byIndex = new Map();
    for (const type of ['high', 'low']) for (const point of pivots[type]) {
        if (!point || point.confirmedAt >= bars.length) continue;
        if (!byIndex.has(point.index)) byIndex.set(point.index, []);
        byIndex.get(point.index).push({ ...point, type });
    }
    const unique = [...byIndex.entries()].sort((a, b) => a[0] - b[0])
        .filter(([, points]) => points.length === 1)
        .map(([, points]) => points[0]);
    const alternating = [];
    for (const point of unique) {
        const prior = alternating.at(-1);
        if (prior?.type === point.type) {
            const moreExtreme = point.type === 'high' ? point.price > prior.price : point.price < prior.price;
            if (moreExtreme) alternating[alternating.length - 1] = point;
        } else alternating.push(point);
    }
    return alternating;
}

function fibonacciAbcProjection(bars, { pivotWidth = 3, atrPeriod = 14, minRetracement = 0.382, maxRetracement = 0.886, ratios = [0.618, 1, 1.272, 1.618] } = {}) {
    const anchors = confirmedAlternatingSwings(bars, pivotWidth).slice(-3);
    if (anchors.length < 3) return { status: 'insufficient_confirmed_swings', anchors, levels: null, confirmedAt: null };
    const [a, b, c] = anchors, impulse = b.price - a.price, length = Math.abs(impulse);
    if (!(length > 0)) return { status: 'invalid_impulse', anchors, levels: null, confirmedAt: null };
    const retracement = Math.abs(b.price - c.price) / length;
    if (!(retracement >= minRetracement && retracement <= maxRetracement)) return { status: 'outside_retracement_range', anchors, retracement, levels: null, confirmedAt: c.confirmedAt };
    const direction = Math.sign(impulse);
    const levels = Object.fromEntries(ratios.map((ratio) => [ratio, c.price + direction * length * ratio]));
    return { status: 'available', anchors, direction: direction > 0 ? 'up' : 'down', retracement, retracementRange: [minRetracement, maxRetracement], ratios, levels, confirmedAt: Math.max(...anchors.map((point) => point.confirmedAt)), repaintRisk: true, caveat: 'The last three confirmed pivots can change as later swings confirm; past prefix outputs remain fixed.' };
}

function fibonacciTimeZones(bars, { pivotWidth = 3, ratios = [1, 2, 3, 5, 8, 13, 21, 34, 55] } = {}) {
    const anchors = confirmedAlternatingSwings(bars, pivotWidth).slice(-2);
    if (anchors.length < 2) return { status: 'insufficient_confirmed_swings', anchors, zones: [], asOfIndex: bars.length - 1 };
    const [a, b] = anchors, interval = b.index - a.index;
    if (!(interval > 0)) return { status: 'invalid_swing_interval', anchors, zones: [], asOfIndex: bars.length - 1 };
    const allZones = ratios.map((ratio) => ({ ratio, index: b.index + Math.round(interval * ratio) }));
    return { status: 'available', anchors, interval, ratios, zones: allZones.filter((zone) => zone.index > bars.length - 1), elapsedZones: allZones.filter((zone) => zone.index <= bars.length - 1), asOfIndex: bars.length - 1, confirmedAt: Math.max(a.confirmedAt, b.confirmedAt), repaintRisk: true };
}

function fibonacciClusters(bars, { pivotWidth = 3, atrPeriod = 14, toleranceAtr = 0.25, minConfluence = 2, lookback = 252, ratios = [0.382, 0.5, 0.618] } = {}) {
    const offset = Math.max(0, bars.length - lookback), prefix = bars.slice(offset), atr = indicators.atr(prefix, atrPeriod).at(-1);
    if (!(atr > 0)) return [];
    const swings = confirmedAlternatingSwings(prefix, pivotWidth), levels = [];
    for (let i = 1; i < swings.length; i++) {
        const a = swings[i - 1], b = swings[i], low = Math.min(a.price, b.price), high = Math.max(a.price, b.price), range = high - low;
        if (!(range > 0)) continue;
        for (const ratio of ratios) levels.push({ price: a.price < b.price ? high - range * ratio : low + range * ratio, ratio, from: a, to: b, confirmedAt: Math.max(a.confirmedAt, b.confirmedAt) });
    }
    levels.sort((a, b) => a.price - b.price);
    const clusters = [];
    for (const level of levels) {
        let cluster = clusters.find((item) => Math.abs(item.total / item.levels.length - level.price) <= toleranceAtr * atr);
        if (!cluster) { cluster = { total: 0, levels: [] }; clusters.push(cluster); }
        cluster.total += level.price;
        cluster.levels.push(level);
    }
    return clusters.filter((item) => item.levels.length >= minConfluence).map((item) => ({
        price: item.total / item.levels.length, lower: item.total / item.levels.length - toleranceAtr * atr / 2,
        upper: item.total / item.levels.length + toleranceAtr * atr / 2, confluence: item.levels.length,
        components: item.levels.map(({ price, ratio, from, to, confirmedAt }) => ({ price, ratio, from: { index: from.index, price: from.price }, to: { index: to.index, price: to.price }, confirmedAt: confirmedAt + offset })),
        confirmedAt: Math.max(...item.levels.map((level) => level.confirmedAt)) + offset, repaintRisk: true
    })).sort((a, b) => b.confluence - a.confluence || a.price - b.price);
}

function kdeLevelPeaks(bars, { pivotWidth = 3, atrPeriod = 14, bandwidthAtr = 0.5, minPivots = 2, maxPeaks = 8, lookback = 252 } = {}) {
    const offset = Math.max(0, bars.length - lookback), prefix = bars.slice(offset), atr = indicators.atr(prefix, atrPeriod).at(-1);
    if (!(atr > 0)) return { status: 'insufficient_volatility_history', peaks: [] };
    const pivots = findConfirmedPivots(prefix, pivotWidth), observations = ['high', 'low'].flatMap((type) => pivots[type].filter((point) => point && point.confirmedAt < prefix.length).map((point) => ({ ...point, type, index: point.index + offset, confirmedAt: point.confirmedAt + offset })));
    if (observations.length < minPivots) return { status: 'insufficient_confirmed_pivots', peaks: [] };
    const bandwidth = Math.max(Number.EPSILON, atr * bandwidthAtr), prices = observations.map((point) => point.price), min = Math.min(...prices), max = Math.max(...prices);
    const step = bandwidth / 2, count = Math.min(512, Math.max(1, Math.ceil((max - min) / step)));
    const grid = Array.from({ length: count + 1 }, (_, i) => min + (max - min) * i / count);
    const density = grid.map((price) => observations.reduce((sum, point) => sum + Math.exp(-0.5 * ((price - point.price) / bandwidth) ** 2), 0));
    const peaks = [];
    for (let i = 1; i < grid.length - 1; i++) if (density[i] >= density[i - 1] && density[i] > density[i + 1]) {
        const anchors = observations.filter((point) => Math.abs(point.price - grid[i]) <= bandwidth);
        peaks.push({ price: grid[i], bandwidth, density: density[i], touches: anchors.length, anchors: anchors.map(({ index, price, type, confirmedAt }) => ({ index, price, type, confirmedAt })), confirmedAt: Math.max(...anchors.map((point) => point.confirmedAt)), side: grid[i] >= Number(bars.at(-1).close) ? 'resistance' : 'support' });
    }
    return { status: 'available', bandwidth, peaks: peaks.filter((peak) => peak.touches >= minPivots).sort((a, b) => b.density - a.density).slice(0, maxPeaks), repaintRisk: true, method: 'Gaussian kernel over confirmed pivot prices' };
}

function dailyVolumeWeightedZones(bars, { lookback = 60, atrPeriod = 14, binAtr = 0.5, maxZones = 8, maxBins = 500 } = {}) {
    const window = bars.slice(-lookback), atr = indicators.atr(bars, atrPeriod).at(-1);
    if (!window.length || !(atr > 0)) return { status: 'insufficient_history', zones: [], caveat: 'Daily OHLCV does not reveal intraday volume-at-price.' };
    let binWidth = Math.max(Number.EPSILON, atr * binAtr), minimum = Math.min(...window.map((bar) => n(bar.low))), maximum = Math.max(...window.map((bar) => n(bar.high)));
    if (Math.ceil((maximum - minimum) / binWidth) > maxBins) binWidth = (maximum - minimum) / maxBins;
    const bins = new Map();
    for (const bar of window) {
        const volume = n(bar.volume);
        if (!(volume > 0)) continue;
        const first = Math.floor(n(bar.low) / binWidth), last = Math.floor(n(bar.high) / binWidth), count = Math.max(1, last - first + 1), share = volume / count;
        for (let key = first; key <= last; key++) bins.set(key, (bins.get(key) || 0) + share);
    }
    const zones = [...bins.entries()].map(([bin, weightedVolume]) => ({ lower: bin * binWidth, upper: (bin + 1) * binWidth, price: (bin + 0.5) * binWidth, weightedVolume })).sort((a, b) => b.weightedVolume - a.weightedVolume).slice(0, maxZones);
    return { status: zones.length ? 'approximate_daily_volume' : 'unavailable_volume', zones, binWidth, lookback: window.length, confirmedAt: bars.length - 1, caveat: 'Each daily bar volume is spread uniformly across its full low-to-high range; this is not true volume-at-price and can create broad, approximate zones.' };
}

function detectRoleReversals(bars, { pivotWidth = 3, atrPeriod = 14, breakoutAtr = 0.25, touchAtr = 0.5, retestWindow = 20 } = {}) {
    const pivots = findConfirmedPivots(bars, pivotWidth), atr = indicators.atr(bars, atrPeriod), events = [];
    for (const side of ['high', 'low']) for (const pivot of pivots[side].filter(Boolean)) {
        if (!(atr[pivot.confirmedAt] > 0)) continue;
        const brokeUp = side === 'high';
        let breakoutIndex = -1, retestIndex = -1;
        for (let i = pivot.confirmedAt + 1; i < bars.length; i++) {
            if (breakoutIndex < 0) {
                const crossed = brokeUp ? n(bars[i].close) > pivot.price + breakoutAtr * atr[i] : n(bars[i].close) < pivot.price - breakoutAtr * atr[i];
                if (crossed) breakoutIndex = i;
            } else if (i - breakoutIndex <= retestWindow) {
                const touched = brokeUp ? n(bars[i].low) <= pivot.price + touchAtr * atr[i] : n(bars[i].high) >= pivot.price - touchAtr * atr[i];
                const held = brokeUp ? n(bars[i].close) >= pivot.price : n(bars[i].close) <= pivot.price;
                if (touched && held) { retestIndex = i; break; }
            } else break;
        }
        if (breakoutIndex >= 0 && retestIndex >= 0) events.push({
            id: brokeUp ? 'resistance_to_support' : 'support_to_resistance', type: 'role_reversal', side: brokeUp ? 'support' : 'resistance',
            price: pivot.price, pivotIndex: pivot.index, breakoutIndex, confirmedAt: retestIndex, retestIndex,
            status: 'confirmed', repaintRisk: false
        });
    }
    return events.sort((a, b) => a.confirmedAt - b.confirmedAt || a.price - b.price);
}

function detectDisplacementZones(bars, { kind = 'supply_demand', baseBars = 3, breakoutLookback = 20, atrPeriod = 14, displacementAtr = 1 } = {}) {
    if (!['supply_demand', 'order_block'].includes(kind)) throw new RangeError('kind must be supply_demand or order_block');
    const atr = indicators.atr(bars, atrPeriod), found = new Map();
    for (let i = Math.max(atrPeriod, breakoutLookback); i < bars.length; i++) {
        if (!(atr[i] > 0)) continue;
        const prior = bars.slice(Math.max(0, i - breakoutLookback), i);
        const priorHigh = Math.max(...prior.map((bar) => n(bar.high))), priorLow = Math.min(...prior.map((bar) => n(bar.low)));
        for (const side of ['demand', 'supply']) {
            const start = Math.max(0, i - baseBars), bases = bars.slice(start, i);
            let baseIndex = -1;
            for (let j = bases.length - 1; j >= 0; j--) {
                const bar = bases[j];
                if (side === 'demand' ? n(bar.close) < n(bar.open) : n(bar.close) > n(bar.open)) { baseIndex = start + j; break; }
            }
            if (baseIndex < 0) continue;
            const base = bars[baseIndex], displaced = kind === 'order_block'
                ? (side === 'demand' ? n(bars[i].close) > priorHigh && n(bars[i].close) - n(bars[i].open) >= displacementAtr * atr[i] : n(bars[i].close) < priorLow && n(bars[i].open) - n(bars[i].close) >= displacementAtr * atr[i])
                : (side === 'demand' ? n(bars[i].close) > n(base.high) + displacementAtr * atr[i] : n(bars[i].close) < n(base.low) - displacementAtr * atr[i]);
            if (!displaced) continue;
            const id = `${side}:${baseIndex}`;
            if (found.has(id)) continue;
            const lower = side === 'demand' ? n(base.low) : n(base.open), upper = side === 'demand' ? n(base.open) : n(base.high);
            let invalidationIndex = -1;
            for (let j = i + 1; j < bars.length; j++) if (side === 'demand' ? n(bars[j].close) < lower : n(bars[j].close) > upper) { invalidationIndex = j; break; }
            found.set(id, {
                id: kind === 'order_block' ? `${side === 'demand' ? 'bullish' : 'bearish'}_order_block` : `${side}_zone`,
                type: kind, side, lower, upper, baseIndex, confirmedAt: i, displacementIndex: i,
                invalidationIndex: invalidationIndex < 0 ? null : invalidationIndex,
                status: invalidationIndex < 0 ? 'active_candidate' : 'invalidated', repaintRisk: false,
                caveat: 'Daily OHLCV does not reveal actual unfilled orders or participant intent; these are geometry-based candidates.'
            });
        }
    }
    return [...found.values()].sort((a, b) => a.confirmedAt - b.confirmedAt || a.lower - b.lower);
}

function detectSupplyDemandZones(bars, options = {}) { return detectDisplacementZones(bars, { ...options, kind: 'supply_demand', breakoutLookback: options.breakoutLookback || 3 }); }
function detectOrderBlocks(bars, options = {}) { return detectDisplacementZones(bars, { ...options, kind: 'order_block' }); }

function approximateDailyAnchoredVwap(bars, startIndex = 0) {
    if (!Number.isInteger(startIndex) || startIndex < 0 || startIndex >= bars.length) throw new RangeError('startIndex must be a valid bar index');
    let pv = 0, volume = 0;
    for (let i = startIndex; i < bars.length; i++) {
        const bar = bars[i], v = n(bar.volume);
        if (!valid(bar) || !(v > 0)) continue;
        pv += ((n(bar.high) + n(bar.low) + n(bar.close)) / 3) * v;
        volume += v;
    }
    return { status: volume ? 'approximate_daily' : 'unavailable_volume', value: volume ? pv / volume : null, startIndex, endIndex: bars.length - 1, confirmedAt: bars.length - 1, caveat: 'Typical-price times daily volume is an approximation; true intraday VWAP requires intraday trades.' };
}

function dailyVolumeProfile() {
    return { status: 'unavailable_daily_ohlcv', reason: 'Daily OHLCV cannot recover the intraday distribution of volume by price.' };
}

function familyReuse(bars, options = {}) {
    const periodPivots = Object.fromEntries(['daily', 'weekly', 'monthly'].map((period) => [period, periodPivotFamilies(bars, period, options)]));
    return { weekly: aggregateCompletedWeeks(bars), fibonacci: fibonacciFromConfirmedSwings(bars), pivots: pivotFamilies(bars), periodPivots, volumeProfile: dailyVolumeProfile() };
}

module.exports = { approximateDailyAnchoredVwap, closeOnlyPointFigure, clusterHorizontalLevels, dailyVolumeProfile, dailyVolumeWeightedZones, detectChartPatterns, detectDisplacementZones, detectGapPatternCandidates, detectGaps, detectHarmonicCandidates, detectIslandReversals, detectMultiPivotReversals, detectOrderBlocks, detectRangeBreakouts, detectRoleReversals, detectStructure, detectSupplyDemandZones, detectTriangles, detectWyckoffCandidates, familyReuse, fibonacciAbcProjection, fibonacciClusters, fibonacciTimeZones, kdeLevelPeaks, periodPivotFamilies, previousLevels, previousPeriodLevels, regressionChannel, detectZigZag };
