'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const {enumerateTradeLineCandidates}=require('../services/ta/tradeLineCandidates');
function bars(n) { return Array.from({length:n},(_,i)=>{const low=100*Math.exp(0.001*i)*(1+(Math.sin(i*Math.PI/6)+1)*0.03), close=low+0.4,time=new Date(Date.UTC(2024,0,i+1)).toISOString().slice(0,10);return {time,date:time,open:close,close,high:close+0.4,low,volume:100};}); }
test('presentation searches alternative confirmed pivot pairs without an old winner',()=>{
 const {assessTradeLineDisplay}=require('../services/ta/tradeLineDisplay'), b=bars(120);
 const r=assessTradeLineDisplay(b,{tradeLines:[],plans:[],issues:[]},{searchCandidates:true,pivotWidth:2});
 assert.ok(r.tradeLineDisplay.primaryId); assert.ok(r.tradeLineDisplay.candidateCount>2);assert.ok(r.tradeLines.every(l=>l.touchAnchors.length===l.touches));
});
test('candidate anchors cannot depend on the unfinished final bar',()=>{
 const b=bars(120), full=enumerateTradeLineCandidates(b,{pivotWidth:2,closedEndIndex:118}), prefix=enumerateTradeLineCandidates(b.slice(0,119),{pivotWidth:2});
 assert.deepEqual(full,prefix);
});
test('in-progress and closed source bars are marked from actual time/session metadata',()=>{
 const {markBarCompletion,describeInterval}=require('../services/ta/timeframes');const meta={currentTradingPeriod:{regular:{end:new Date('2024-01-02T21:00:00Z')}}};
 const r=markBarCompletion([{date:new Date('2024-01-02T15:00:00Z')},{date:new Date('2024-01-02T15:15:00Z')}],describeInterval('15m'),meta,'America/New_York',Date.parse('2024-01-02T15:20:00Z'));
 assert.deepEqual(r.map(x=>x.isClosed),[true,false]);
 assert.equal(markBarCompletion([{date:'2024-01-02'}],describeInterval('1d'),meta,'America/New_York',Date.parse('2024-01-02T20:59:00Z'))[0].isClosed,false);
 assert.equal(markBarCompletion([{date:'2024-01-02'}],describeInterval('1d'),meta,'America/New_York',Date.parse('2024-01-02T21:01:00Z'))[0].isClosed,true);
});
test('a current calendar period or incomplete multi-day bucket cannot confirm a break',()=>{
 const {markBarCompletion,describeInterval}=require('../services/ta/timeframes');const now=Date.parse('2024-02-15T22:00:00Z');
 assert.equal(markBarCompletion([{date:'2024-02-01',lastObservedDate:'2024-02-15'}],describeInterval('1mo'),{},'America/New_York',now)[0].isClosed,false);
 assert.equal(markBarCompletion([{date:'2024-01-01',lastObservedDate:'2024-01-31'}],describeInterval('1mo'),{},'America/New_York',now)[0].isClosed,true);
 assert.equal(markBarCompletion([{date:'2024-02-13',lastObservedDate:'2024-02-14',sourceBarCount:2}],describeInterval('3d'),{},'America/New_York',now)[0].isClosed,false);
});
