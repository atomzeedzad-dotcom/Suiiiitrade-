'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const {applyIsotonic,classificationMetrics,fitIsotonicCalibration,fitLogistic,fitSmallGbm,labelBreakoutHold,labelLineRespect,predictLogistic,predictSmallGbm}=require('../scripts/ta-data/ml/core');
const {buildAnalogReport,canUseAnalogCandidate,findHistoricalAnalogs,makeAnalogWindow,normalizeReturns}=require('../scripts/ta-data/ml/analogs');
const {predictFrozenModel}=require('../services/ta/learn/predict');
const {applyComparisonBH,triangleEdgesAt}=require('../scripts/ta-data/ml/train-intelligence');
const {latestFreezeFilename,nextFreezeFilename}=require('../scripts/ta-data/ml/forward');
const {evaluateLevel,sampleMatchedRatios}=require('../scripts/ta-data/ml/test-fibonacci-reactions');
const {injectPattern,makeBackground}=require('../services/ta/catalog/synth');

const bar=(date,close,low=close-0.4,high=close+0.4)=>({date,open:close,high,low,close});
const series=(closes,lows=[])=>closes.map((close,index)=>bar(`2020-01-${String(index+1).padStart(2,'0')}`,close,lows[index]??close-0.4));

test('BH q-values cover the full advanced-model comparison family and preserve primary q-values',()=>{
    assert.equal(typeof applyComparisonBH,'function');
    const primary=['full_logistic_platt','small_gbm_platt','full_logistic_isotonic','small_gbm_isotonic'];
    const models=['full_logistic','small_gbm',...primary];
    const comparisons=models.map((model,index)=>({target:'line_respect',window:{start:'2012-01-01'},model,pValue:[0.001,0.02,0.03,0.04,0.05,0.06][index],meanBrierImprovement:0.01-index*0.001}));
    const study=applyComparisonBH([{window:{start:'2012-01-01'},targets:{line_respect:{comparisons}}}],primary);
    assert.equal(study.bhFamilySize,6);
    assert.equal(study.primaryBHFamilySize,4);
    assert.equal(study.hypothesesTested.length,6);
    assert.ok(comparisons.every((comparison)=>Number.isFinite(comparison.qValue)));
    assert.ok(comparisons.filter((comparison)=>primary.includes(comparison.model)).every((comparison)=>Number.isFinite(comparison.primaryQValue)));
    assert.ok(comparisons.filter((comparison)=>!primary.includes(comparison.model)).every((comparison)=>comparison.primaryQValue===null));
});

test('forward freezes select the newest numeric version and allocate a new immutable version',()=>{
    assert.equal(typeof latestFreezeFilename,'function');
    assert.equal(typeof nextFreezeFilename,'function');
    const names=['freeze.json','freeze-v2.json','freeze-v10.json','frozen-models.json'];
    assert.equal(latestFreezeFilename(names),'freeze-v10.json');
    assert.equal(nextFreezeFilename(names),'freeze-v11.json');
    assert.equal(nextFreezeFilename([]),'freeze.json');
});

test('line-respect label requires an observed touch and records its later label end',()=>{
    const bars=series([100,100,101,101,102,102,102,102,102,102,102,102,102,102], [101,99.8,100.5,100.5,101,101,101,101,101,101,101,101,101,101]);
    const label=labelLineRespect(bars,0,{value:100,slope_atr_per_bar:0,side:'support'},{atr14:1},{touchHorizon:3,afterTouchHorizon:3,touchAtr:0.5,breakAtr:0.5});
    assert.equal(label.target,1);
    assert.equal(label.eventIndex,1);
    assert.equal(label.labelEndIndex,4);
    const changedAfterLabel=bars.concat([bar('2020-01-15',1),bar('2020-01-16',1)]);
    assert.deepEqual(labelLineRespect(changedAfterLabel,0,{value:100,slope_atr_per_bar:0,side:'support'},{atr14:1},{touchHorizon:3,afterTouchHorizon:3,touchAtr:0.5,breakAtr:0.5}),label);
});

test('breakout-hold label distinguishes a persistent break from a failed break',()=>{
    const held=series([100,99,98,98,98,98,98,98]);
    const failed=series([100,99,98,100,101,101,101,101]);
    const geometry={value:100,slope_atr_per_bar:0,side:'support'},context={atr14:1};
    assert.equal(labelBreakoutHold(held,0,geometry,context,{breakoutHorizon:2,holdBars:3,breakAtr:0.5}).target,1);
    assert.equal(labelBreakoutHold(failed,0,geometry,context,{breakoutHorizon:2,holdBars:3,breakAtr:0.5}).target,0);
});

test('evaluation reports proper AUC, calibration, Brier score, and decile lift',()=>{
    const metrics=classificationMetrics([0,0,1,1],[0.1,0.3,0.7,0.9]);
    assert.equal(metrics.auc,1);
    assert.ok(metrics.brier<0.1);
    assert.ok(metrics.calibration.length===10);
    assert.ok(metrics.topDecileLift>1);
});

test('offline logistic and small stumps fit deterministic numeric targets',()=>{
    const rows=Array.from({length:200},(_,i)=>({features:{touch:i%2,age:i/200},target:i%2}));
    const logistic=fitLogistic(rows,['touch','age']);
    const gbm=fitSmallGbm(rows,['touch','age'],{rounds:6,minLeaf:20});
    assert.ok(predictLogistic({touch:1,age:0.5},logistic)>predictLogistic({touch:0,age:0.5},logistic));
    assert.ok(predictSmallGbm({touch:1,age:0.5},gbm)>predictSmallGbm({touch:0,age:0.5},gbm));
});

test('isotonic calibration is monotone and maps scores to observed-rate blocks',()=>{
    const probabilities=Array.from({length:40},(_,i)=>(i+1)/41),targets=probabilities.map((_,i)=>i<10?0:i<20?1:i<30?0:1);
    const calibrator=fitIsotonicCalibration(probabilities,targets);
    const calibrated=Array.from({length:101},(_,i)=>applyIsotonic(i/100,calibrator));
    assert.ok(calibrated.every((value,index)=>index===0||value>=calibrated[index-1]));
    assert.ok(calibrated.every((value)=>value>=0&&value<=1));
    assert.equal(calibrator.resolutionBins,1024);
    assert.ok(calibrator.blocks.length<=1025);
});

test('frozen JSON model artifacts load and return bounded probabilities',()=>{
    const rows=Array.from({length:40},(_,i)=>({features:{touch:i%2,age:i/40},target:i%2}));
    const model=fitLogistic(rows,['touch','age']),artifact=JSON.parse(JSON.stringify({type:'logistic',model}));
    const probability=predictFrozenModel({touch:1,age:0.5},artifact);
    assert.ok(probability>0.5&&probability<=1);
    assert.equal(predictFrozenModel({touch:1,age:0.5},{status:'not_supported'}),null);
});

test('analog windows use only prior non-overlapping feature and outcome periods',()=>{
    const bars=Array.from({length:100},(_,i)=>bar(`D${String(i).padStart(3,'0')}`,100+i));
    const sessionIndex=new Map(bars.map((item,index)=>[item.date,index]));
    const candidate=makeAnalogWindow('AAA', 'US', bars, 0, 10, sessionIndex);
    const query=makeAnalogWindow('BBB', 'US', bars, 40, 50, sessionIndex);
    assert.ok(candidate);
    assert.ok(query);
    assert.equal(canUseAnalogCandidate(candidate,query,10),false);
    assert.equal(canUseAnalogCandidate(candidate,query,5),true);
    const sameSymbolQuery={...query,symbol:'AAA'};
    assert.equal(canUseAnalogCandidate(candidate,sameSymbolQuery,5),true);
    assert.equal(canUseAnalogCandidate({...candidate,labelEndSessionIndex:45},sameSymbolQuery,5),false);
});

test('analog feature normalization is stable and rejects flat or malformed returns',()=>{
    const normalized=normalizeReturns([0.01,0.02,0.03]);
    assert.ok(normalized);
    assert.ok(Math.abs(normalized.reduce((sum,value)=>sum+value,0))<1e-12);
    assert.equal(normalizeReturns([0,0,0]),null);
    assert.equal(normalizeReturns([0.01,NaN]),null);
});

test('historical analog audit is seeded, same-market, and reports random/volatility baselines',()=>{
    const sessionIndex=new Map(),barsBySymbol=new Map();
    for(const symbol of ['AAA','BBB','CCC']){
        const bars=Array.from({length:180},(_,i)=>{
            const date=new Date(Date.UTC(2010,0,1+i)).toISOString().slice(0,10),close=100+Math.sin(i*0.27)*4+i*0.02+(symbol==='BBB'?3:0);
            sessionIndex.set(date,i);return bar(date,close,close-0.6,close+0.6);
        });
        barsBySymbol.set(symbol,{market:'US',bars});
    }
    const options={seed:17,maxQueries:16,maxCandidates:100,k:5,purgeSessions:2,stride:10,minPriorCandidates:1,queryStartYear:2010};
    const first=buildAnalogReport(barsBySymbol,sessionIndex,options),second=buildAnalogReport(barsBySymbol,sessionIndex,options);
    assert.deepEqual(first,second);
    assert.ok(first.selection.queryWindowsScored>0);
    assert.ok(first.metrics[5].random_windows&&first.metrics[5].matched_volatility);
    assert.equal(first.neighborOutcomeDistributions[5].n,first.selection.queryWindowsScored*5);
    assert.equal(first.sampleQueries[0].neighborWindows.length,5);
});

test('historical analog lookup returns only purged prior windows and outcome distributions',()=>{
    const sessionIndex=new Map(),barsBySymbol=new Map(),dates=Array.from({length:180},(_,i)=>new Date(Date.UTC(2010,0,1+i)).toISOString().slice(0,10));
    for(const [symbol,market,offset] of [['AAA','US',0],['BBB','US',3],['SET.BK','SET',6]]){
        const bars=dates.map((date,i)=>{const close=100+Math.sin(i*0.21+offset)*4+i*0.03;return bar(date,close,close-0.8,close+0.8);});
        barsBySymbol.set(symbol,{market,bars});
        bars.forEach((item,index)=>sessionIndex.set(item.date,index));
    }
    const result=findHistoricalAnalogs({symbol:'AAA',asOfDate:dates[120],barsBySymbol,sessionIndex,k:4,purgeSessions:10,stride:5,windowLength:20});
    assert.equal(result.k,4);
    assert.ok(result.windows.every((row)=>row.distance>=0&&!row.symbol.includes('SET')));
    assert.ok(result.windows.every((row)=>sessionIndex.get(row.end)+20<sessionIndex.get(result.query.startDate)-10));
    assert.equal(result.outcomesByHorizon[5].n,4);
    assert.equal(typeof result.outcomesByHorizon[20].hitRate,'number');
    assert.match(result.caveat,/ผลย้อนหลัง ไม่รับประกันอนาคต/);
});

test('catalog triangle training edges are prefix-stable and use only confirmed pivots',()=>{
    const background=makeBackground({seed:2,length:120,noise:0.01,gapProbability:0}),injected=injectPattern(background,'ascending_triangle',{start:24,length:56,scale:1,timeWarp:1}),index=injected.truth.endIndex;
    const edges=triangleEdgesAt(injected.bars,index,1),altered=injected.bars.concat([bar('2025-06-01',500,501,499,500)]);
    assert.deepEqual(triangleEdgesAt(altered,index,1),edges);
    assert.deepEqual(new Set(edges.map((edge)=>edge.side)),new Set(['support','resistance']));
    assert.ok(edges.every((edge)=>edge.confirmedAt<=index&&edge.geometry.value>0&&edge.geometry.anchors.at(-1).index<=index));
});

test('Fibonacci reaction labels require a touch, delay response evaluation, and resolve same-bar ambiguity stop-first',()=>{
    const config={touchHorizon:1,touchToleranceAtr:0.2,responseHorizonAfterTouch:2,responseMoveAtr:0.5};
    const swing={confirmedAt:0,direction:'up'};
    const success=evaluateLevel([bar('2025-01-01',101),bar('2025-01-02',100,99.9,101),bar('2025-01-03',100.1,100,100.2),bar('2025-01-04',100.6,100.4,100.8)],swing,0.5,100,1,config);
    assert.deepEqual({touched:success.touched,reacted:success.reacted},{touched:true,reacted:true});
    const ambiguous=evaluateLevel([bar('2025-01-01',101),bar('2025-01-02',100,99.9,101),bar('2025-01-03',100,99.4,100.6),bar('2025-01-04',100,99.8,100.2)],swing,0.5,100,1,config);
    assert.deepEqual({touched:ambiguous.touched,reacted:ambiguous.reacted},{touched:true,reacted:false});
    let draw=0;const first=sampleMatchedRatios(0.5,{count:5,halfWidth:0.1,excludeWithin:0.025,ratioRange:[0.2,0.8]},()=>((draw++*0.173)%1));
    assert.equal(new Set(first).size,5);
    assert.ok(first.every((ratio)=>Math.abs(ratio-0.382)>=0.025&&Math.abs(ratio-0.5)>=0.025&&Math.abs(ratio-0.618)>=0.025));
});
