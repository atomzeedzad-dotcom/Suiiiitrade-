'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

function plainBars(n, side = 'support') {
    const at = (i) => 100 * Math.exp((side === 'support' ? 1 : -1) * 0.002 * i);
    const bars = Array.from({ length: n }, (_, i) => {
        const time = new Date(Date.UTC(2024, 0, i + 1)).toISOString().slice(0, 10);
        const close = at(i) + (side === 'support' ? 1 : -1);
        return { time, date: time, open: close, close, high: close + 0.5, low: close - 0.5, volume: 100 };
    });
    for (const i of [1, 5]) bars[i][side === 'support' ? 'low' : 'high'] = at(i);
    return { bars, at };
}

function candidate(bars, at, side = 'support', { first = 1, second = 5, touches = 3 } = {}) {
    const n = bars.length - 1;
    return { id: side, side, type: `trendline_${side}`, th: side === 'support' ? 'แนวรับลาดขึ้น' : 'แนวต้านลาดลง', status: 'active', touches,
        anchors: [{ time: bars[first].time, price: at(first) }, { time: bars[second].time, price: at(second) }],
        points: [{ time: bars[first].time, price: at(first) }, { time: bars[n].time, price: at(n) }], channel: null,
        priceNow: at(n), scale: 'log', repaintRisk: true };
}

test('a historical support or resistance break stays broken after price returns inside', () => {
    const { assessTradeLineDisplay } = require('../services/ta/tradeLineDisplay');
    for (const side of ['support', 'resistance']) {
        const { bars, at } = plainBars(35, side);
        const close = at(18) + (side === 'support' ? -3 : 3);
        bars[18] = { ...bars[18], open: close, close, high: close + 0.5, low: close - 0.5 };
        const raw = candidate(bars, at, side);
        const layer = { tradeLines: [raw], plans: [{ id: 'line-plan', basisLineId: side }, { id: 'zone-plan', basisLineId: null }] };
        const result = assessTradeLineDisplay(bars, layer, { pivotWidth: 1 });
        const line = result.tradeLines[0];
        assert.equal(line.status, 'broken', side);
        assert.equal(line.brokenAt, bars[18].time, side);
        assert.equal(line.returnedInside, true, side);
        assert.equal(line.points.at(-1).time, bars[18].time, 'history ends at the first break');
        assert.equal(line.displayRole, 'historical');
        assert.equal(line.touchesBeforeBreak, 2, 'later touches do not increase the historical count');
        assert.equal(result.tradeLineDisplay.primaryId, null, 'a broken line is not forced into the primary slot');
        assert.deepEqual(result.plans.map((p) => p.id), ['zone-plan']);
        assert.equal(raw.status, 'active', 'the research/prototype candidate is not mutated');
    }
});

test('a line cannot become eligible before its second pivot is confirmed', () => {
    const { assessTradeLineDisplay } = require('../services/ta/tradeLineDisplay');
    const { bars, at } = plainBars(15);
    const raw = candidate(bars, at, 'support', { second: 12 });
    const result = assessTradeLineDisplay(bars, { tradeLines: [raw], plans: [] }, { pivotWidth: 5 });
    assert.equal(result.tradeLineDisplay.primaryId, null);
    assert.equal(result.tradeLines[0].status, 'unavailable');
});

test('the primary selection prefers an unbroken line and produces one solid group', () => {
    const { assessTradeLineDisplay } = require('../services/ta/tradeLineDisplay');
    const { bars, at } = plainBars(35);
    const support = candidate(bars, at);
    const resistanceAt = (i) => 150 * Math.exp(-0.001 * i);
    const resistance = candidate(bars, resistanceAt, 'resistance', { touches: 2 });
    const result = assessTradeLineDisplay(bars, { tradeLines: [resistance, support], plans: [] }, { pivotWidth: 1 });
    assert.equal(result.tradeLines.filter((l) => l.displayRole === 'primary').length, 1);
    assert.equal(result.tradeLineDisplay.primaryId, 'support');
    assert.ok(result.tradeLines.every((l) => l.style.lineStyle === 'solid'));
    assert.equal(result.tradeLineDisplay.maxDefaultLines, 2);
});

test('a parallel boundary needs repeated confirmed opposite pivots', () => {
    const { assessTradeLineDisplay } = require('../services/ta/tradeLineDisplay');
    const at = (i) => 100 * Math.exp(0.002 * i);
    const bars = Array.from({ length: 65 }, (_, i) => {
        const time = new Date(Date.UTC(2024, 0, i + 1)).toISOString().slice(0, 10), floor = at(i);
        const low = floor * (1 + (Math.sin(i * Math.PI / 6) + 1) * 0.05), close = low + floor * 0.004;
        return { time, date: time, open: close, close, high: close + floor * 0.004, low, volume: 100 };
    });
    const raw = candidate(bars, at, 'support', { first: 9, second: 21, touches: 4 });
    const repeated = assessTradeLineDisplay(bars, { tradeLines: [raw], plans: [] }, { pivotWidth: 2 });
    assert.ok(repeated.tradeLines[0].channel, 'repeated ceiling pivots produce a parallel boundary');
    assert.ok(repeated.tradeLines[0].channelMeta.touchCount >= 2);
    assert.ok(repeated.tradeLines[0].channelMeta.anchors.every((p) => p.confirmedAt <= bars.at(-1).time));
    const spike = { ...bars[40], high: bars[40].high * 1.5 };
    const isolated = assessTradeLineDisplay(bars.map((bar, i) => i === 40 ? spike : bar), { tradeLines: [raw], plans: [] }, { pivotWidth: 2 });
    assert.equal(isolated.tradeLines[0].channel, null, 'a single extreme wick does not justify a channel');
    assert.equal(isolated.tradeLines[0].channelMeta.touchCount, 1);
});

test('historical geometry outside the visible window is not promoted or drawn', () => {
    const { assessTradeLineDisplay } = require('../services/ta/tradeLineDisplay');
    const { bars, at } = plainBars(35);
    const close = at(18) - 3;
    bars[18] = { ...bars[18], close, open: close, high: close + 0.5, low: close - 0.5 };
    const result = assessTradeLineDisplay(bars, { tradeLines: [candidate(bars, at)], plans: [] }, { pivotWidth: 1, startIndex: 20 });
    assert.deepEqual(result.tradeLines[0].points, []);
    assert.deepEqual(result.tradeLineDisplay.secondaryIds, []);
});

function pivotChannel(n) {
    const at = (i) => 100 * Math.exp(0.002 * i);
    const bars = Array.from({ length: n }, (_, i) => { const time = new Date(Date.UTC(2024,0,i+1)).toISOString().slice(0,10), low = at(i)*(1+(Math.sin(i*Math.PI/6)+1)*0.05), close = low+0.4; return { time,date:time,open:close,close,high:close+0.4,low,volume:100 }; });
    return { bars, at };
}
test('two actual pivot anchors stay tentative despite inflated prototype touches', () => {
    const {assessTradeLineDisplay}=require('../services/ta/tradeLineDisplay');
    const {bars,at}=pivotChannel(30);
    const r=assessTradeLineDisplay(bars,{tradeLines:[candidate(bars,at,'support',{first:9,second:21,touches:999})],plans:[]},{pivotWidth:2});
    assert.equal(r.tradeLines[0].touches,2); assert.equal(r.tradeLines[0].status,'forming');
});
test('unfinished last candle cannot invalidate a trendline', () => {
    const {assessTradeLineDisplay}=require('../services/ta/tradeLineDisplay');
    const {bars,at}=pivotChannel(40);const close=at(39)-8;bars[39]={...bars[39],open:close,close,high:close+0.4,low:close-0.4};
    const r=assessTradeLineDisplay(bars,{tradeLines:[candidate(bars,at,'support',{first:9,second:21})],plans:[]},{pivotWidth:2,closedEndIndex:38});
    assert.notEqual(r.tradeLines[0].status,'broken'); assert.equal(r.tradeLines[0].brokenAt,null);
});
test('non-pivot anchors cannot create a primary trendline', () => {
    const {assessTradeLineDisplay}=require('../services/ta/tradeLineDisplay');const {bars,at}=pivotChannel(60);
    const r=assessTradeLineDisplay(bars,{tradeLines:[candidate(bars,at,'support',{first:4,second:20})],plans:[]},{pivotWidth:2});
    assert.equal(r.tradeLineDisplay.primaryId,null);assert.equal(r.tradeLines[0].status,'unavailable');
});
test('construction rejects a close break before the second anchor becomes known',()=>{
    const {assessTradeLineDisplay}=require('../services/ta/tradeLineDisplay');const {bars,at}=pivotChannel(60);
    const close=at(23)-6;bars[23]={...bars[23],open:close,close,high:close+0.4,low:close-0.4};
    const r=assessTradeLineDisplay(bars,{tradeLines:[candidate(bars,at,'support',{first:9,second:21})],plans:[]},{pivotWidth:5});
    assert.equal(r.tradeLineDisplay.primaryId,null);
});

test('construction also checks violations before ATR has warmed up', () => {
    const { assessTradeLineDisplay } = require('../services/ta/tradeLineDisplay');
    const at = i => 100 * Math.exp(0.01 * i);
    const bars = Array.from({ length: 50 }, (_, i) => ({ time: i, open: at(i) + 4, close: at(i) + 4, high: at(i) + 5, low: at(i) + 3 }));
    for (const i of [5, 17, 30, 43]) bars[i].low = at(i);
    bars[10] = { time: 10, open: at(10) - 3.8, close: at(10) - 3.8, high: at(10) - 3.6, low: at(10) - 4 };
    const r = assessTradeLineDisplay(bars, { tradeLines: [candidate(bars, at, 'support', { first: 5, second: 17 })], plans: [] }, { pivotWidth: 2 });
    assert.equal(r.tradeLineDisplay.primaryId, null);
    assert.equal(r.tradeLines[0].status, 'unavailable');
});
