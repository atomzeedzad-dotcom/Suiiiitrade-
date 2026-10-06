'use strict';

// Presentation policy only. The frozen research detector and its historical statistics keep their original rules.
const { findConfirmedPivots } = require('./patterns');
const { atrSeries, buildPlans, constants } = require('./tradeLinesPrototype');
const { enumerateTradeLineCandidates } = require('./tradeLineCandidates');
const finite = (value) => value != null && Number.isFinite(Number(value));
const round = (value) => finite(value) ? Number(Number(value).toFixed(4)) : null;

function assessTradeLineDisplay(bars, layer, { startIndex = 0, pivotWidth = constants.PIVOT_WIDTH, touchAtr = 0.5, breakAtr = 0.5, closedEndIndex = bars.length - 1, searchCandidates = false, zones = null } = {}) {
    const n = bars.length - 1, atr = atrSeries(bars, 14);
    const indices = new Map(bars.map((bar, index) => [bar.time, index]));
    const confirmedEnd = Math.min(n, closedEndIndex);
    const pivots = findConfirmedPivots(bars.slice(0, confirmedEnd + 1), pivotWidth);
    const selection = { mode: 'one_primary_structure', primaryId: null, secondaryIds: [], lineStyle: 'solid', maxDefaultLines: 2, maxExpandedLines: 4,
        selectionRules: ['unbroken_before_broken', 'active_before_forming', 'latest_confirmed_touch', 'touch_count', 'touch_error_atr', 'distance_atr', 'anchor_span'],
        verdict: 'descriptive_only', status_th: 'กฎเลือกเส้นเพื่อแสดงผล ยังไม่ได้วัดความแม่นยำของการจัดอันดับ' };
    const candidates = searchCandidates ? enumerateTradeLineCandidates(bars, { pivotWidth, closedEndIndex: confirmedEnd }) : layer.tradeLines || [];
    let rows = candidates.map((line) => {
        const anchors = line.anchors || [], first = indices.get(anchors[0]?.time), second = indices.get(anchors[1]?.time);
        const unavailable = { ...line, status: 'unavailable', displayRole: 'secondary', points: [], channel: null, brokenAt: null, returnedInside: false,
            style: { lineStyle: 'solid', lineWidth: 1 }, channelMeta: { status: 'unavailable', touchCount: 0, anchors: [] } };
        if (!['support', 'resistance'].includes(line.side) || first == null || second == null || first >= second || second + pivotWidth > confirmedEnd
            || !finite(anchors[0]?.price) || !finite(anchors[1]?.price) || anchors.some((p) => p.price <= 0) || !finite(atr[confirmedEnd]) || atr[confirmedEnd] <= 0) return unavailable;
        const anchorPivots = pivots[line.side === 'support' ? 'low' : 'high'];
        if (!anchorPivots[first] || !anchorPivots[second] || anchors.some((p, i) => Math.abs(p.price - anchorPivots[i ? second : first].price) > p.price * 1e-6)) return unavailable;
        const slope = Math.log(anchors[1].price / anchors[0].price) / (second - first);
        const at = (index) => anchors[0].price * Math.exp(slope * (index - first));
        const isSupport = line.side === 'support', availableAt = second + pivotWidth;
        // Early candles have no seeded ATR yet. Use an ATR observed by this assessment,
        // preferentially at confirmation, rather than silently omitting their violations.
        const seededAtr = atr[availableAt] || atr.slice(0, confirmedEnd + 1).find((a) => finite(a) && a > 0);
        const toleranceAt = (index) => atr[index] || seededAtr;
        if (isSupport ? slope <= 0 : slope >= 0) return unavailable;
        // A line already violated during its construction/confirmation cannot be a current candidate.
        for (let index = first; index < availableAt; index++) {
            const a = toleranceAt(index);
            const beyond = isSupport ? at(index) - bars[index].close : bars[index].close - at(index);
            const wick = isSupport ? at(index) - bars[index].low : bars[index].high - at(index);
            if (beyond > 0.3 * a || wick > touchAtr * 1.5 * a) return unavailable;
        }
        let breakIndex = null;
        // Only classify closes observed after the second anchor becomes known. Once broken, an old line is not reactivated.
        for (let index = availableAt; index <= confirmedEnd; index++) {
            const beyond = isSupport ? at(index) - bars[index].close : bars[index].close - at(index);
            if (beyond > breakAtr * toleranceAt(index)) { breakIndex = index; break; }
        }
        const lifecycleEnd = breakIndex ?? confirmedEnd;
        const end = breakIndex ?? n, from = Math.max(first, startIndex);
        const mainPivots = pivots[isSupport ? 'low' : 'high'].filter((p) => p && p.index >= first && p.confirmedAt <= lifecycleEnd);
        const nearTouches = mainPivots.filter((p) => finite(atr[p.index]) && atr[p.index] > 0 && Math.abs(p.price - at(p.index)) <= touchAtr * atr[p.index]);
        const touches = [anchorPivots[first], anchorPivots[second]];
        let lastTouchIndex = second;
        for (const p of nearTouches) if (p.index > second && p.index - lastTouchIndex >= Math.max(3, pivotWidth * 2 + 1)) { touches.push(p); lastTouchIndex = p.index; }
        const latestTouch = touches.slice().sort((a, b) => b.confirmedAt - a.confirmedAt)[0];
        const latestConfirmedIndex = Math.max(availableAt, latestTouch?.confirmedAt ?? availableAt);
        const point = (index, offset = 0) => ({ time: bars[index].time, price: round(at(index) * Math.exp(offset)) });
        const points = from < end ? [point(from), point(end)] : [];
        const opposite = pivots[isSupport ? 'high' : 'low'].filter((p) => p && p.index >= first && p.confirmedAt <= lifecycleEnd);
        const offsets = opposite.map((p) => Math.log(p.price / at(p.index)));
        const offset = offsets.length ? (isSupport ? Math.max(...offsets) : Math.min(...offsets)) : null;
        const offsetValid = offset != null && (isSupport ? offset > 0 : offset < 0);
        const channelTouches = offsetValid ? opposite.filter((p) => finite(atr[p.index]) && atr[p.index] > 0
            && Math.abs(p.price - at(p.index) * Math.exp(offset)) <= touchAtr * atr[p.index]) : [];
        const channelValid = points.length === 2 && channelTouches.length >= 2;
        const fitErrorAtr = touches.length ? touches.reduce((sum, p) => sum + Math.abs(p.price - at(p.index)) / toleranceAt(p.index), 0) / touches.length : null;
        const status = breakIndex != null ? 'broken' : touches.length >= 3 ? 'active' : 'forming';
        const lineNow = at(n);
        return { ...line, status, touches: touches.length, points, channel: channelValid ? [point(from, offset), point(end, offset)] : null,
            availableAt: bars[availableAt].time, confirmedThrough: bars[confirmedEnd].time, pendingBar: confirmedEnd < n,
            slopePctPerBar: round((Math.exp(slope) - 1) * 100),
            touchAnchors: touches.map((p) => ({ time: bars[p.index].time, price: round(p.price), confirmedAt: bars[p.confirmedAt].time })), brokenAt: breakIndex != null ? bars[breakIndex].time : null,
            breakLevel: breakIndex != null ? round(at(breakIndex)) : null,
            touchesBeforeBreak: breakIndex != null ? 2 + touches.filter((p) => p.index > second).length : null,
            returnedInside: breakIndex != null && (isSupport ? bars[n].close >= lineNow : bars[n].close <= lineNow),
            displayRole: status === 'broken' ? 'historical' : 'secondary', style: { lineStyle: 'solid', lineWidth: 1 },
            priceNow: round(lineNow), latestTouchAt: latestTouch ? bars[latestTouch.index].time : anchors[1].time,
            latestTouchConfirmedAt: bars[latestConfirmedIndex].time, fitErrorAtr: round(fitErrorAtr), distanceAtr: round(Math.abs(bars[n].close - lineNow) / atr[confirmedEnd]),
            channelMeta: { status: channelValid ? 'confirmed' : opposite.length ? 'insufficient_touches' : 'unavailable', touchCount: channelTouches.length,
                minTouches: 2, toleranceAtr: touchAtr, pivotWidth,
                anchors: channelTouches.map((p) => ({ time: bars[p.index].time, price: round(p.price), confirmedAt: bars[p.confirmedAt].time })) },
            note: 'เส้นทึบผ่านก้นที่สูงขึ้นหรือยอดที่ต่ำลง 2 จุด; จุดแตะอิสระที่ 3 ช่วยยืนยันเส้น ภายใน ±0.5 ATR; ใช้แท่งปิดยืนยันสวิงและการปิดทะลุ 0.5 ATR แล้วเก็บวันที่หลุดไว้',
            _lastConfirmedIndex: latestConfirmedIndex, _anchorSpan: second - first };
    });
    const rank = (a, b) => Number(a.status === 'broken') - Number(b.status === 'broken') || Number(a.status === 'forming') - Number(b.status === 'forming')
        || (a.status === 'broken' && b.status === 'broken' ? indices.get(b.brokenAt) - indices.get(a.brokenAt) : 0)
        || b._lastConfirmedIndex - a._lastConfirmedIndex || b.touches - a.touches || (a.fitErrorAtr ?? Infinity) - (b.fitErrorAtr ?? Infinity)
        || a.distanceAtr - b.distanceAtr || b._anchorSpan - a._anchorSpan;
    if (searchCandidates) {
        // Compare every viable pair before retaining one representative per side. Never force a broken primary.
        rows = ['support', 'resistance'].map((side) => rows.filter((r) => r.side === side && r.status !== 'unavailable' && r.points.length === 2).sort(rank)[0]).filter(Boolean);
    }
    const eligible = rows.filter((line) => ['active', 'forming'].includes(line.status) && line.points.length === 2);
    eligible.sort((a, b) => Number(a.status === 'forming') - Number(b.status === 'forming') || b._lastConfirmedIndex - a._lastConfirmedIndex
        || b.touches - a.touches || (a.fitErrorAtr ?? Infinity) - (b.fitErrorAtr ?? Infinity) || a.distanceAtr - b.distanceAtr
        || b._anchorSpan - a._anchorSpan || a.id.localeCompare(b.id));
    const primary = eligible[0] || null;
    if (primary) { primary.displayRole = 'primary'; primary.style.lineWidth = 2; selection.primaryId = primary.id; }
    selection.secondaryIds = rows.filter((line) => line.id !== selection.primaryId && line.points.length === 2 && line.status !== 'unavailable').map((line) => line.id);
    const tradeLines = rows.map(({ _lastConfirmedIndex, _anchorSpan, ...line }) => line);
    const planSource = searchCandidates ? (confirmedEnd >= 0 ? buildPlans(bars.slice(0, confirmedEnd + 1), atr.slice(0, confirmedEnd + 1), tradeLines.filter((l) => ['active', 'forming'].includes(l.status)).map((l) => ({ ...l, lineNow: l.priceNow })), zones) : []) : layer.plans || [];
    const plans = planSource.filter((plan) => !plan.basisLineId || tradeLines.some((line) => line.id === plan.basisLineId
        && ['active', 'forming'].includes(line.status) && line.points.length === 2));
    const issues = (layer.issues || []).filter((issue) => issue !== 'insufficient_history_trade_lines' || !tradeLines.length);
    return { ...layer, issues, tradeLines, plans, tradeLineDisplay: { ...selection, policyVersion: 'confirmed-pairs-v2', candidateCount: candidates.length, closedThrough: bars[confirmedEnd]?.time || null,
        pendingBar: confirmedEnd < n, statisticsApplyToSelection: false } };
}

module.exports = { assessTradeLineDisplay };
