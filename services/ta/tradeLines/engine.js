'use strict';

// Causal research engine. It reuses the already-running chart detector and the shared
// confirmed-pivot/pattern code; it does not modify the API-facing prototype.
const { atrSeries: prototypeAtr, detectSide } = require('../tradeLinesPrototype');
const { detectDoubleTopsAndBottoms, findConfirmedPivots } = require('../patterns');
const { swingZones } = require('../technical');

const HORIZONS = Object.freeze([5, 10, 20]);
const finite = (value) => value !== null && value !== undefined && Number.isFinite(Number(value));
const num = (value) => Number(value);

function withTime(bars) {
    return bars.map((bar) => ({ ...bar, time: bar.time || bar.date }));
}

function barValid(bar) {
    return bar && ['open', 'high', 'low', 'close'].every((field) => finite(bar[field]) && num(bar[field]) > 0)
        && num(bar.high) >= num(bar.low) && num(bar.open) >= num(bar.low) && num(bar.open) <= num(bar.high)
        && num(bar.close) >= num(bar.low) && num(bar.close) <= num(bar.high);
}

function adjustedFactor(bar) {
    const close = num(bar.close), adj = num(bar.adjClose);
    return finite(bar.adjClose) && close > 0 && adj > 0 ? adj / close : 1;
}

function rollingMean(values, end, period) {
    const start = Math.max(0, end - period + 1), window = values.slice(start, end + 1);
    if (!window.length) return null;
    return window.reduce((sum, value) => sum + value, 0) / window.length;
}

function rollingMeanAt(values, end, period) {
    const start = Math.max(0, end - period + 1), window = values.slice(start, end + 1).filter(finite);
    return window.length ? window.reduce((sum, value) => sum + Number(value), 0) / window.length : null;
}

function atrPercentile(atr, bars, end, period = 252) {
    if (!finite(atr[end]) || !finite(bars[end]?.close) || num(bars[end].close) <= 0) return null;
    const start = Math.max(0, end - period + 1);
    const window = atr.slice(start, end + 1).map((v, offset) => {
        const bar = bars[start + offset];
        return finite(v) && v > 0 && finite(bar?.close) && num(bar.close) > 0 ? v / num(bar.close) : null;
    }).filter(finite);
    if (window.length < 20) return null;
    const now = atr[end] / num(bars[end].close);
    return window.filter((v) => v <= now).length / window.length;
}

function computeCausalLines(bars, index, atr) {
    const lastBar = bars[index], currentAtr = atr[index];
    if (!lastBar || !finite(currentAtr) || currentAtr <= 0) return [];
    const lines = [];
    const lookbackStart = Math.max(0, index - 180);
    const prefixStart = withTime(bars.slice(lookbackStart, index + 1));
    const localEnd = prefixStart.length - 1;
    const localAtr = atr.slice(lookbackStart, index + 1);

    // This detector is shared with the live API prototype. Passing only the prefix
    // prevents later pivots from affecting a historical evaluation.
    for (const side of ['support', 'resistance']) {
        const localDetected = detectSide(prefixStart, localAtr, localEnd, side);
        if (!localDetected) continue;
        const offset = lookbackStart;
        const detected = { ...localDetected, i1: localDetected.i1 + offset, i2: localDetected.i2 + offset, at: (i) => localDetected.at(i - offset) };
        const at = detected.at(index);
        const pivotWidth = 5;
        const pivots = findConfirmedPivots(prefixStart, pivotWidth);
        const opposite = pivots[side === 'support' ? 'high' : 'low'].filter((p) => p && p.confirmedAt <= localEnd && p.index >= detected.i1 - offset);
        const offsets = opposite.map((p) => Math.log(p.price) - (Math.log(detected.p1) + detected.slope * (p.index - detected.i1)));
        const channelOffset = offsets.length ? (side === 'support' ? Math.max(...offsets) : Math.min(...offsets)) : null;
        const points = [detected.i1, index].map((i) => ({ index: i, date: bars[i].date, price: Math.exp(Math.log(detected.p1) + detected.slope * (i - detected.i1)) }));
        const logFitErrors = pivots[side === 'support' ? 'low' : 'high']
            .filter((p) => p && p.confirmedAt <= localEnd && p.index >= detected.i1 - offset && p.index <= localEnd)
            .map((p) => Math.abs(Math.log(p.price) - (Math.log(detected.p1) + detected.slope * (p.index + offset - detected.i1))));
        lines.push({
            id: `${side}_trendline`, type: `trendline_${side}`, side, points,
            value: at, slopeLogPerBar: detected.slope,
            slopeAtrPerBar: detected.slope * at / currentAtr,
            ageBars: index - detected.i1, anchorSpacing: detected.i2 - detected.i1,
            touches: detected.touches, fitErrorLog: logFitErrors.length ? logFitErrors.reduce((a, b) => a + b, 0) / logFitErrors.length : null,
            strength: detected.touches, status: detected.status, channelOffsetLog: channelOffset,
            anchors: [{ index: detected.i1, price: detected.p1 }, { index: detected.i2, price: detected.at(detected.i2) }],
            repaintRisk: true, confirmedAt: Math.max(detected.i1, detected.i2 + pivotWidth)
        });
        if (finite(channelOffset) && Math.abs(channelOffset) > 1e-8) {
            lines.push({
                id: `${side}_parallel_channel`, type: 'parallel_channel', side, points,
                value: Math.exp(Math.log(detected.p1) + detected.slope * (index - detected.i1) + channelOffset),
                slopeLogPerBar: detected.slope, slopeAtrPerBar: detected.slope * at / currentAtr,
                ageBars: index - detected.i1, anchorSpacing: detected.i2 - detected.i1,
                touches: opposite.length, fitErrorLog: null, strength: opposite.length,
                anchors: [{ index: detected.i1, price: detected.p1 }],
                status: 'forming', repaintRisk: true, confirmedAt: index
            });
        }
    }

    // Reuse the current API's zone clustering. It is evaluated on the prefix only.
    const zoneStart = Math.max(0, index - 251);
    const zones = swingZones(withTime(bars.slice(zoneStart, index + 1)), currentAtr);
    for (const [side, entries] of [['support', zones.support], ['resistance', zones.resistance]]) {
        for (let j = 0; j < entries.length; j++) {
            const z = entries[j];
            lines.push({
                id: `${side}_zone_${j + 1}`, type: `horizontal_${side}_zone`, side,
                points: [{ index, date: lastBar.date, price: num(z.price) }], value: num(z.price),
                slopeLogPerBar: 0, slopeAtrPerBar: 0, ageBars: null, anchorSpacing: null,
                touches: z.touches, fitErrorLog: null, strength: z.touches, status: 'active',
                repaintRisk: true, confirmedAt: index
            });
        }
    }

    // The existing pattern detector timestamps its neckline event at the confirming
    // breakout close. Running it on this prefix makes its future search causal here.
    const patternStart = Math.max(0, index - 120);
    const patternPrefix = withTime(bars.slice(patternStart, index + 1));
    const patterns = detectDoubleTopsAndBottoms(patternPrefix, { pivotWidth: 3 });
    for (const [j, pattern] of patterns.filter((p) => p.confirmIndex === patternPrefix.length - 1).entries()) {
        lines.push({
            id: `neckline_${pattern.type}_${j + 1}`, type: 'pattern_neckline', side: pattern.type === 'double_top' ? 'support' : 'resistance',
            points: [{ index, date: lastBar.date, price: pattern.neckline }], value: pattern.neckline,
            slopeLogPerBar: 0, slopeAtrPerBar: 0, ageBars: patternPrefix.length - 1 - pattern.secondPivotIndex,
            anchorSpacing: pattern.secondPivotIndex - pattern.firstPivotIndex, touches: 2,
            fitErrorLog: null, strength: 2, status: 'broken', repaintRisk: true, confirmedAt: index,
            measuredTarget: pattern.target
        });
    }
    return lines;
}

function buildLineFeaturesAt(symbol, allBars, evalIndex) {
    if (!Number.isInteger(evalIndex) || evalIndex < 0 || evalIndex >= allBars.length) throw new RangeError('evalIndex must refer to an available bar');
    const bars = allBars.slice(0, evalIndex + 1);
    const lastBar = bars.at(-1);
    if (!bars.every(barValid) || !lastBar) return [];
    const atr = prototypeAtr(withTime(bars), 14), currentAtr = atr.at(-1);
    if (!finite(currentAtr) || currentAtr <= 0) return [];
    const lines = computeCausalLines(bars, bars.length - 1, atr);
    const closes = bars.map((bar) => num(bar.close));
    const sma50 = rollingMean(closes, bars.length - 1, 50), sma200 = rollingMean(closes, bars.length - 1, 200);
    const avgVol20 = rollingMeanAt(bars.map((bar) => finite(bar.volume) ? num(bar.volume) : null), bars.length - 1, 20);
    const avgTurnover20 = rollingMeanAt(bars.map((bar) => finite(bar.volume) ? num(bar.volume) * num(bar.close) : null), bars.length - 1, 20);
    const v = num(lastBar.volume);
    const currentClose = num(lastBar.close);
    const volatilityPercentile = atrPercentile(atr, bars, bars.length - 1);
    const regime = sma50 == null || sma200 == null ? null : currentClose > sma50 && sma50 > sma200 ? 'trend_up' : currentClose < sma50 && sma50 < sma200 ? 'trend_down' : 'range_or_mixed';
    const zones = lines.filter((line) => line.type === 'horizontal_support_zone' || line.type === 'horizontal_resistance_zone');
    return lines.map((line) => {
        const distance = (currentClose - line.value) / currentAtr;
        const otherZoneDistance = zones.filter((zone) => zone.id !== line.id).map((zone) => Math.abs(zone.value - line.value) / currentAtr);
        let zoneBreakRetest = false;
        if (line.type === 'horizontal_resistance_zone' || line.type === 'horizontal_support_zone') {
            const direction = line.type === 'horizontal_resistance_zone' ? 1 : -1;
            const start = Math.max(0, bars.length - 7);
            for (let cross = start; cross < bars.length - 1 && !zoneBreakRetest; cross++) {
                const before = num(bars[cross - 1]?.close), close = num(bars[cross].close);
                const broke = direction > 0 ? before <= line.value && close > line.value : before >= line.value && close < line.value;
                if (!broke) continue;
                for (let retest = cross + 1; retest < bars.length; retest++) {
                    const b = bars[retest];
                    const hit = direction > 0 ? num(b.low) <= line.value + 0.25 * currentAtr && num(b.close) > line.value : num(b.high) >= line.value - 0.25 * currentAtr && num(b.close) < line.value;
                    if (hit && retest === bars.length - 1) zoneBreakRetest = true;
                }
            }
        }
        return {
            symbol, bar_index: evalIndex, line_id: line.id, line_type: line.type, side: line.side,
            date: lastBar.date, features_available_through: lastBar.date,
            bar_close: currentClose,
            setup_flags: { zone_break_retest: zoneBreakRetest },
            geometry: {
                value: line.value, slope_atr_per_bar: line.slopeAtrPerBar,
                length_bars: line.ageBars, age_bars: line.ageBars, touch_count: line.touches,
                anchor_spacing_bars: line.anchorSpacing, fit_error_log: line.fitErrorLog,
                anchors: line.anchors,
                price_distance_atr: distance, strength: line.strength, status: line.status
            },
            context: {
                atr14: currentAtr, atr_pct: currentAtr / currentClose,
                atr_percentile_252: volatilityPercentile, volatility_bucket: volatilityPercentile == null ? null : volatilityPercentile >= 0.8 ? 'high' : volatilityPercentile <= 0.2 ? 'low' : 'middle',
                trend_regime_sma50_200: regime, adx_bucket: null,
                volume_ratio_20: finite(v) && avgVol20 ? v / avgVol20 : null,
                average_turnover_20: avgTurnover20,
                liquidity_bucket_proxy: avgTurnover20 == null ? null : avgTurnover20 >= 1e7 ? 'large_turnover' : avgTurnover20 < 1e6 ? 'small_turnover' : 'mid_turnover',
                nearest_other_zone_atr: otherZoneDistance.length ? Math.min(...otherZoneDistance) : null,
                higher_timeframe_agreement: null
            },
            repaint_risk: line.repaintRisk,
            detector: { confirmed_at: bars[line.points[0].index]?.date || lastBar.date, pivot_width: 5, observation_scope: 'prefix_only' }
        };
    });
}

function labelLineFuture(bars, evalIndex, { horizons = HORIZONS, line = null, touchAtr = 0.5, breakAtr = 0.5, costsPerSide = 0 } = {}) {
    if (!Number.isInteger(evalIndex) || evalIndex < 0 || evalIndex >= bars.length) throw new RangeError('evalIndex must refer to an available bar');
    const origin = bars[evalIndex], originClose = num(origin.adjClose ?? origin.close);
    const output = { horizons: [], touch: null, respect: null, break: null, breakVolumeConfirmed: null, falseBreak: null, retest: null, afterTouch: null, afterBreak: null };
    for (const horizon of horizons) {
        const end = evalIndex + horizon;
        if (!Number.isInteger(horizon) || horizon < 1) throw new RangeError('horizons must be positive integers');
        if (end >= bars.length) { output.horizons.push({ horizon, status: 'censored', endDate: null, forwardReturn: null, mfe: null, mae: null }); continue; }
        const future = bars.slice(evalIndex + 1, end + 1);
        const adjusted = (bar, field) => num(bar[field]) * adjustedFactor(bar);
        const adjustedOrigin = originClose;
        output.horizons.push({
            horizon, status: 'measured', endDate: bars[end].date,
            forwardReturn: num(bars[end].adjClose ?? bars[end].close) / adjustedOrigin - 1 - 2 * costsPerSide,
            mfe: Math.max(...future.map((bar) => adjusted(bar, 'high'))) / adjustedOrigin - 1,
            mae: Math.min(...future.map((bar) => adjusted(bar, 'low'))) / adjustedOrigin - 1
        });
    }
    if (line && finite(line.value) && finite(line.atr14) && line.atr14 > 0) {
        let touched = false, touchIndex = null, broken = false, breakIndex = null, breakVolConfirmed = null, retested = false, returned = false;
        const end = Math.min(bars.length - 1, evalIndex + (line.horizon || 20));
        for (let i = evalIndex + 1; i <= end; i++) {
            const level = typeof line.valueAt === 'function' ? line.valueAt(i) : line.value;
            const bar = bars[i];
            const side = line.side || 'support';
            const touchNow = side === 'support' ? num(bar.low) <= level + touchAtr * line.atr14 : num(bar.high) >= level - touchAtr * line.atr14;
            const breakNow = side === 'support' ? num(bar.close) < level - breakAtr * line.atr14 : num(bar.close) > level + breakAtr * line.atr14;
            if (touchNow && !touched) { touched = true; touchIndex = i; }
            if (breakNow && !broken) {
                broken = true; breakIndex = i;
                const volumeWindow = bars.slice(Math.max(0, i - 20), i).map((item) => num(item.volume)).filter((v) => Number.isFinite(v) && v > 0);
                const averageVolume = volumeWindow.length ? volumeWindow.reduce((a,b)=>a+b,0)/volumeWindow.length : null;
                breakVolConfirmed = Number.isFinite(averageVolume) && averageVolume > 0 && Number.isFinite(num(bar.volume)) && num(bar.volume) / averageVolume >= 1.5;
            }
            if (broken && i > breakIndex) {
                const revisit = side === 'support' ? num(bar.high) >= level - touchAtr * line.atr14 : num(bar.low) <= level + touchAtr * line.atr14;
                if (revisit && !retested) {
                    retested = side === 'support' ? num(bar.close) < level : num(bar.close) > level;
                    returned = side === 'support' ? num(bar.close) >= level : num(bar.close) <= level;
                }
            }
        }
        output.touch = touched;
        output.break = broken;
        output.breakVolumeConfirmed = breakVolConfirmed;
        output.falseBreak = broken && returned && breakIndex != null && bars.slice(breakIndex + 1, Math.min(bars.length, breakIndex + 6)).some((bar) => line.side === 'support' ? num(bar.close) >= (typeof line.valueAt === 'function' ? line.valueAt(bars.indexOf(bar)) : line.value) : num(bar.close) <= (typeof line.valueAt === 'function' ? line.valueAt(bars.indexOf(bar)) : line.value));
        output.retest = retested;
        const postEvent = (eventIndex) => {
            if (eventIndex == null) return null;
            const base = num(bars[eventIndex].adjClose ?? bars[eventIndex].close), rows=[];
            for(const h of horizons){const last=eventIndex+h;if(last>=bars.length){rows.push({horizon:h,status:'censored',forwardReturn:null,mfe:null,mae:null});continue;}
                const future=bars.slice(eventIndex+1,last+1), factor=(bar,field)=>num(bar[field])*adjustedFactor(bar);
                rows.push({horizon:h,status:'measured',forwardReturn:num(bars[last].adjClose??bars[last].close)/base-1-2*costsPerSide,mfe:Math.max(...future.map((bar)=>factor(bar,'high')))/base-1,mae:Math.min(...future.map((bar)=>factor(bar,'low')))/base-1});}
            return {date:bars[eventIndex].date,index:eventIndex,metrics:rows};
        };
        output.afterTouch=postEvent(touchIndex); output.afterBreak=postEvent(breakIndex);
        if(touchIndex!=null){
            const touchLevel=typeof line.valueAt==='function'?line.valueAt(touchIndex):line.value;
            const next=Math.min(bars.length-1,touchIndex+Math.min(10,line.horizon||20));
            const move=bars.slice(touchIndex+1,next+1);
            const favorable=move.length?(line.side==='support'?Math.max(...move.map((bar)=>num(bar.high)))-touchLevel:touchLevel-Math.min(...move.map((bar)=>num(bar.low)))):0;
            output.respect=favorable>=0.5*line.atr14;
        }
    }
    return output;
}

function simulatePlanOutcome(bars, startIndex, plan, { horizon = 20, costPerSide = 0.001 } = {}) {
    if (!['long', 'short'].includes(plan.direction)) throw new RangeError('direction must be long or short');
    const entry = num(plan.entry), stop = num(plan.stop), target = num(plan.target);
    const risk = plan.direction === 'long' ? entry - stop : stop - entry;
    if (!(risk > 0) || ![entry, stop, target].every(Number.isFinite)) return { outcome: 'invalid_plan', realizedR: null, endDate: null, endIndex: startIndex };
    const sign = plan.direction === 'long' ? 1 : -1;
    const end = Math.min(bars.length - 1, startIndex + horizon);
    for (let i = startIndex + 1; i <= end; i++) {
        const bar = bars[i];
        const stopHit = plan.direction === 'long' ? num(bar.low) <= stop : num(bar.high) >= stop;
        const targetHit = plan.direction === 'long' ? num(bar.high) >= target : num(bar.low) <= target;
        if (stopHit) return { outcome: 'stopped_first', realizedR: -1 - 2 * costPerSide * entry / risk, endDate: bar.date, endIndex: i };
        if (targetHit) return { outcome: 'hit_target_first', realizedR: sign * (target - entry) / risk - 2 * costPerSide * entry / risk, endDate: bar.date, endIndex: i };
    }
    const close = num(bars[end].close);
    return { outcome: end - startIndex < horizon ? 'censored' : 'time_out', realizedR: sign * (close - entry) / risk - 2 * costPerSide * entry / risk, endDate: bars[end].date, endIndex: end };
}

function buildTradeLineRows(symbol, bars, { stride = 5, minHistory = 220, labelHorizons = HORIZONS, costPerSide = 0 } = {}) {
    if (!Number.isInteger(stride) || stride < 1) throw new RangeError('stride must be a positive integer');
    const maxHorizon = Math.max(...labelHorizons);
    const rows = [];
    for (let index = minHistory - 1; index + maxHorizon < bars.length; index += stride) {
        const features = buildLineFeaturesAt(symbol, bars, index);
        for (const feature of features) {
            const geometry = feature.geometry;
            const line = {
                value: geometry.value, atr14: feature.context.atr14, side: feature.side, horizon: maxHorizon,
                valueAt: (futureIndex) => {
                    const elapsed = futureIndex - index;
                    const startPrice = geometry.value;
                    return startPrice * Math.exp((geometry.slope_atr_per_bar * feature.context.atr14 / startPrice) * elapsed);
                }
            };
            const repaintIndex = Math.min(bars.length - 1, index + Math.max(stride, 20));
            const futureLines = repaintIndex > index ? buildLineFeaturesAt(symbol, bars, repaintIndex) : [];
            const later = futureLines.find((candidate) => candidate.line_id === feature.line_id);
            const anchorA = feature.geometry.anchors || [], anchorB = later?.geometry?.anchors || [];
            const repaintChanged = !later || anchorA.length !== anchorB.length || anchorA.some((anchor, i) =>
                !anchorB[i] || anchor.index !== anchorB[i].index || Math.abs(anchor.price / anchorB[i].price - 1) > 1e-8);
            rows.push({
                ...feature,
                repaint_measurement: { compared_at: bars[repaintIndex].date, horizon_bars: repaintIndex - index, changed: repaintChanged },
                labels: labelLineFuture(bars, index, { horizons: labelHorizons, line, costsPerSide: costPerSide })
            });
        }
    }
    return rows;
}

module.exports = { HORIZONS, buildLineFeaturesAt, buildTradeLineRows, labelLineFuture, simulatePlanOutcome };
