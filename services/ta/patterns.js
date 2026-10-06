'use strict';

const indicators = require('./indicators');

const finiteBar = (bar) => bar && ['open', 'high', 'low', 'close'].every((key) => Number.isFinite(Number(bar[key])));

function detectCandles(bars, { dojiBodyMax = 0.1, longShadowRatio = 2, smallShadowRatio = 0.1 } = {}) {
    const names = [
        'doji', 'longLeggedDoji', 'dragonflyDoji', 'gravestoneDoji', 'hammer', 'hangingMan', 'invertedHammer', 'shootingStar',
        'marubozu', 'bullishMarubozu', 'bearishMarubozu', 'spinningTop', 'highWave', 'beltHoldBullish', 'beltHoldBearish',
        'bullishEngulfing', 'bearishEngulfing', 'bullishHarami', 'bearishHarami', 'haramiCrossBullish', 'haramiCrossBearish',
        'piercingLine', 'darkCloudCover', 'tweezerBottom', 'tweezerTop', 'kickingBullish', 'kickingBearish',
        'counterattackBullish', 'counterattackBearish', 'separatingLinesBullish', 'separatingLinesBearish',
        'onNeck', 'inNeck', 'thrusting', 'matchingLow', 'homingPigeon', 'meetingLinesBullish', 'meetingLinesBearish',
        'insideBar', 'outsideBar', 'bullishPinBar', 'bearishPinBar', 'upsideGapTwoCrows', 'downsideGapTasuki',
        'sideBySideGapBullish', 'sideBySideGapBearish', 'morningStar', 'eveningStar', 'morningDojiStar', 'eveningDojiStar',
        'abandonedBabyBullish', 'abandonedBabyBearish', 'threeWhiteSoldiers', 'threeBlackCrows', 'advanceBlock',
        'deliberation', 'stalledPattern', 'threeInsideUp', 'threeInsideDown', 'threeOutsideUp', 'threeOutsideDown',
        'risingThreeMethods', 'fallingThreeMethods', 'matHoldBullish', 'matHoldBearish', 'upsideGapThreeMethods',
        'downsideGapThreeMethods', 'ladderBottom', 'uniqueThreeRiver', 'concealingBabySwallow', 'stickSandwich',
        'identicalThreeCrows', 'threeLineStrikeBullish', 'threeLineStrikeBearish'
    ];
    const result = Object.fromEntries(names.map((name) => [name, new Array(bars.length).fill(false)]));
    const parts = bars.map((bar) => {
        if (!finiteBar(bar)) return null;
        const open = Number(bar.open), high = Number(bar.high), low = Number(bar.low), close = Number(bar.close), range = high - low;
        if (!(range > 0)) return null;
        return { open, high, low, close, range, body: Math.abs(close - open), upper: high - Math.max(open, close), lower: Math.min(open, close) - low, bull: close > open, bear: close < open };
    });
    const near = (a, b, fraction = 0.001) => Math.abs(a - b) <= Math.max(Math.abs(a), Math.abs(b), 1) * fraction;
    for (let i = 0; i < bars.length; i++) {
        const q = parts[i];
        if (!q) continue;
        const { open, high, low, close, range, body, upper, lower, bull, bear } = q;
        const isDoji = body / range <= dojiBodyMax;
        result.doji[i] = isDoji;
        result.longLeggedDoji[i] = isDoji && upper / range >= 0.3 && lower / range >= 0.3;
        result.dragonflyDoji[i] = isDoji && upper / range <= smallShadowRatio && lower / range >= 0.6;
        result.gravestoneDoji[i] = isDoji && lower / range <= smallShadowRatio && upper / range >= 0.6;
        result.hammer[i] = lower >= longShadowRatio * Math.max(body, Number.EPSILON) && upper <= body && (body / range <= 0.4);
        result.hangingMan[i] = result.hammer[i]; // Same geometry; trend context is intentionally reported separately.
        result.invertedHammer[i] = upper >= longShadowRatio * Math.max(body, Number.EPSILON) && lower <= body && body / range <= 0.4;
        result.shootingStar[i] = upper >= longShadowRatio * Math.max(body, Number.EPSILON) && lower <= body && body / range <= 0.4;
        result.marubozu[i] = body / range >= 0.9 && upper / range <= 0.05 && lower / range <= 0.05;
        result.bullishMarubozu[i] = result.marubozu[i] && bull;
        result.bearishMarubozu[i] = result.marubozu[i] && bear;
        result.spinningTop[i] = body / range <= 0.3 && upper / range >= 0.2 && lower / range >= 0.2;
        result.highWave[i] = body / range <= 0.3 && upper / range >= 0.35 && lower / range >= 0.35;
        result.beltHoldBullish[i] = bull && (open - low) / range <= 0.05 && body / range >= 0.6;
        result.beltHoldBearish[i] = bear && (high - open) / range <= 0.05 && body / range >= 0.6;
        result.bullishPinBar[i] = lower / range >= 0.6 && close >= low + 0.65 * range;
        result.bearishPinBar[i] = upper / range >= 0.6 && close <= low + 0.35 * range;
        if (i >= 3 && parts[i - 3] && parts[i - 1]) {
            result.hangingMan[i] = result.hammer[i] && close > parts[i - 3].close;
            result.shootingStar[i] = result.shootingStar[i] && close > parts[i - 3].close;
        }
        if (i > 0 && parts[i - 1]) {
            const p = parts[i - 1];
            result.insideBar[i] = high < p.high && low > p.low;
            result.outsideBar[i] = high > p.high && low < p.low;
            const pBodyLow = Math.min(p.open, p.close), pBodyHigh = Math.max(p.open, p.close);
            const bodyLow = Math.min(open, close), bodyHigh = Math.max(open, close);
            const engulf = bodyLow <= pBodyLow && bodyHigh >= pBodyHigh;
            const harami = bodyLow >= pBodyLow && bodyHigh <= pBodyHigh && p.body > body;
            result.bullishEngulfing[i] = p.bear && bull && engulf;
            result.bearishEngulfing[i] = p.bull && bear && engulf;
            result.bullishHarami[i] = p.bear && bull && harami;
            result.bearishHarami[i] = p.bull && bear && harami;
            result.haramiCrossBullish[i] = result.bullishHarami[i] && isDoji;
            result.haramiCrossBearish[i] = result.bearishHarami[i] && isDoji;
            result.piercingLine[i] = p.bear && bull && open < p.low && close > (p.open + p.close) / 2 && close < p.open;
            result.darkCloudCover[i] = p.bull && bear && open > p.high && close < (p.open + p.close) / 2 && close > p.open;
            result.tweezerBottom[i] = p.bear && bull && near(low, p.low);
            result.tweezerTop[i] = p.bull && bear && near(high, p.high);
            result.kickingBullish[i] = result.bearishMarubozu[i - 1] && result.bullishMarubozu[i] && open > p.high;
            result.kickingBearish[i] = result.bullishMarubozu[i - 1] && result.bearishMarubozu[i] && open < p.low;
            result.counterattackBullish[i] = p.bear && bull && near(close, p.close, 0.002);
            result.counterattackBearish[i] = p.bull && bear && near(close, p.close, 0.002);
            result.separatingLinesBullish[i] = p.bear && bull && near(open, p.open, 0.002) && body / range >= 0.5;
            result.separatingLinesBearish[i] = p.bull && bear && near(open, p.open, 0.002) && body / range >= 0.5;
            result.meetingLinesBullish[i] = p.bear && bull && near(close, p.close, 0.002);
            result.meetingLinesBearish[i] = p.bull && bear && near(close, p.close, 0.002);
            result.matchingLow[i] = p.bear && bear && near(close, p.close, 0.002);
            result.homingPigeon[i] = p.bear && bear && bodyLow >= Math.min(p.open, p.close) && bodyHigh <= Math.max(p.open, p.close) && body < p.body;
            result.onNeck[i] = p.bear && bull && open < p.low && close <= p.low + 0.1 * p.range;
            result.inNeck[i] = p.bear && bull && open < p.low && close > p.low && close <= p.low + 0.25 * p.range;
            result.thrusting[i] = p.bear && bull && open < p.low && close > p.low + 0.25 * p.range && close < (p.open + p.close) / 2;
            result.upsideGapTwoCrows[i] = false;
            result.downsideGapTasuki[i] = p.bear && bull && open < p.low && close > p.close && close < p.open;
        }
        if (i >= 2 && parts[i - 1] && parts[i - 2]) {
            const a = parts[i - 2], m = parts[i - 1], prior = parts[i - 3];
            const aMid = (a.open + a.close) / 2, smallMiddle = m.body / m.range <= 0.35;
            const strongBull = a.bull && m.bull && bull && a.close < m.close && m.close < close &&
                [a, m, q].every((part) => part.body / part.range >= 0.45) && m.open >= a.open && m.open <= a.close && open >= m.open && open <= m.close;
            const strongBear = a.bear && m.bear && bear && a.close > m.close && m.close > close &&
                [a, m, q].every((part) => part.body / part.range >= 0.45) && m.open <= a.open && m.open >= a.close && open <= m.open && open >= m.close;
            result.threeWhiteSoldiers[i] = strongBull;
            result.threeBlackCrows[i] = strongBear;
            result.identicalThreeCrows[i] = strongBear && near(a.open, a.close + a.range * 0.2, 0.03) &&
                near(m.open, m.close + m.range * 0.2, 0.03) && near(open, close + range * 0.2, 0.03);
            result.morningStar[i] = a.bear && smallMiddle && bull && close > aMid;
            result.eveningStar[i] = a.bull && smallMiddle && bear && close < aMid;
            result.morningDojiStar[i] = result.morningStar[i] && m.body / m.range <= dojiBodyMax;
            result.eveningDojiStar[i] = result.eveningStar[i] && m.body / m.range <= dojiBodyMax;
            result.abandonedBabyBullish[i] = result.morningDojiStar[i] && m.high < a.low && m.high < low;
            result.abandonedBabyBearish[i] = result.eveningDojiStar[i] && m.low > a.high && m.low > high;
            result.threeInsideUp[i] = result.bullishHarami[i - 1] && bull && close > Math.max(a.open, a.close);
            result.threeInsideDown[i] = result.bearishHarami[i - 1] && bear && close < Math.min(a.open, a.close);
            result.threeOutsideUp[i] = result.bullishEngulfing[i - 1] && bull && close > bars[i - 1].close;
            result.threeOutsideDown[i] = result.bearishEngulfing[i - 1] && bear && close < bars[i - 1].close;
            result.upsideGapThreeMethods[i] = a.bull && bars[i - 1].low > a.high && bull && close > bars[i - 1].close;
            result.downsideGapThreeMethods[i] = a.bear && bars[i - 1].high < a.low && bear && close < bars[i - 1].close;
            if (prior) {
                const firstSmall = a.body / a.range >= 0.45;
                const threeBull = prior.bull && a.bull && m.bull && prior.close < a.close && a.close < m.close && prior.body / prior.range >= 0.45 && a.body / a.range >= 0.45 && m.body / m.range >= 0.45;
                const threeBear = prior.bear && a.bear && m.bear && prior.close > a.close && a.close > m.close && prior.body / prior.range >= 0.45 && a.body / a.range >= 0.45 && m.body / m.range >= 0.45;
                result.advanceBlock[i] = threeBull && prior.body > a.body && a.body > m.body;
                result.deliberation[i] = threeBull && body / range <= 0.35;
                result.stalledPattern[i] = threeBull && (prior.close - prior.open) > (a.close - a.open) && (a.close - a.open) > (m.close - m.open);
                result.ladderBottom[i] = threeBear && bull && lower >= body;
            }
        }
        if (i >= 4 && parts.slice(i - 4, i).every(Boolean)) {
            const [a, b, c, d] = parts.slice(i - 4, i);
            const downPause = b.bear && c.bear && d.bear && [b, c, d].every((q) => q.high < a.high && q.low > a.low);
            const upPause = b.bull && c.bull && d.bull && [b, c, d].every((q) => q.high < a.high && q.low > a.low);
            result.risingThreeMethods[i] = a.bull && downPause && bull && close > a.high;
            result.fallingThreeMethods[i] = a.bear && upPause && bear && close < a.low;
            result.matHoldBullish[i] = a.bull && b.bear && c.bear && d.bear && bull && close > a.high && d.low > a.low;
            result.matHoldBearish[i] = a.bear && b.bull && c.bull && d.bull && bear && close < a.low && d.high < a.high;
            result.stickSandwich[i] = a.bear && parts[i - 2].bear && bull && near(a.close, close, 0.002);
            result.uniqueThreeRiver[i] = a.bear && b.bear && c.bull && b.body < a.body && b.low < a.low && c.low < b.low && c.close < b.close;
            result.concealingBabySwallow[i] = a.bear && b.bear && c.bear && d.bear && [a, b, c, d].every((q) => q.body / q.range >= 0.8) && c.high >= b.high && d.high >= c.high;
            result.sideBySideGapBullish[i] = a.bull && b.bull && c.bull && b.low > a.high && near(b.open, c.open, 0.002) && near(b.close, c.close, 0.002);
            result.sideBySideGapBearish[i] = a.bear && b.bear && c.bear && b.high < a.low && near(b.open, c.open, 0.002) && near(b.close, c.close, 0.002);
            result.upsideGapTwoCrows[i] = a.bull && b.bear && c.bear && b.low > a.high && c.open > b.open && c.close < b.close && c.close > a.close;
            result.downsideGapTasuki[i] = a.bear && b.bear && c.bull && b.high < a.low && c.open > b.close && c.close < a.low;
            result.threeLineStrikeBullish[i] = a.bear && b.bear && c.bear && d.bull && d.open < c.close && d.close > a.open;
            result.threeLineStrikeBearish[i] = a.bull && b.bull && c.bull && d.bear && d.open > c.close && d.close < a.open;
        }
    }
    return result;
}

function findConfirmedPivots(bars, width = 3) {
    if (!Number.isInteger(width) || width < 1) throw new RangeError('width must be a positive integer');
    const high = new Array(bars.length).fill(null), low = new Array(bars.length).fill(null);
    for (let i = width; i < bars.length - width; i++) {
        const segment = bars.slice(i - width, i + width + 1);
        if (!segment.every(finiteBar)) continue;
        const hi = Number(bars[i].high), lo = Number(bars[i].low);
        if (segment.every((bar, j) => j === width || hi > Number(bar.high))) high[i] = { index: i, confirmedAt: i + width, price: hi };
        if (segment.every((bar, j) => j === width || lo < Number(bar.low))) low[i] = { index: i, confirmedAt: i + width, price: lo };
    }
    return { high, low };
}

function detectDoubleTopsAndBottoms(bars, { pivotWidth = 3, minSeparation = 5, maxSeparation = 60, toleranceAtr = 0.5, atrPeriod = 14 } = {}) {
    const pivots = findConfirmedPivots(bars, pivotWidth), atr = indicators.atr(bars, atrPeriod), events = [];
    for (const type of ['high', 'low']) {
        const points = pivots[type].filter(Boolean);
        for (let j = 1; j < points.length; j++) {
            const first = points[j - 1], second = points[j];
            const separation = second.index - first.index;
            if (separation < minSeparation || separation > maxSeparation || atr[second.confirmedAt] == null) continue;
            if (Math.abs(second.price - first.price) > toleranceAtr * atr[second.confirmedAt]) continue;
            const between = bars.slice(first.index + 1, second.index);
            if (!between.length) continue;
            const neckline = type === 'high' ? Math.min(...between.map((bar) => Number(bar.low))) : Math.max(...between.map((bar) => Number(bar.high)));
            const breakoutIndex = bars.findIndex((bar, i) => i > second.confirmedAt && (type === 'high' ? Number(bar.close) < neckline : Number(bar.close) > neckline));
            if (breakoutIndex < 0) continue;
            const peak = (first.price + second.price) / 2;
            const target = type === 'high' ? neckline - (peak - neckline) : neckline + (neckline - peak);
            events.push({ type: type === 'high' ? 'double_top' : 'double_bottom', firstPivotIndex: first.index, secondPivotIndex: second.index, confirmIndex: breakoutIndex, neckline, peak, target, invalidation: type === 'high' ? Math.max(first.price, second.price) + atr[breakoutIndex] : Math.min(first.price, second.price) - atr[breakoutIndex] });
        }
    }
    return events.sort((a, b) => a.confirmIndex - b.confirmIndex);
}

module.exports = { detectCandles, detectDoubleTopsAndBottoms, findConfirmedPivots };
