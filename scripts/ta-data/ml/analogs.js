'use strict';

const crypto=require('node:crypto');
const {atr}=require('../../../services/ta/indicators');

const HORIZONS=[5,10,20];
const number=(value)=>value!=null&&Number.isFinite(Number(value))?Number(value):null;
const mean=(values)=>values.length?values.reduce((sum,value)=>sum+value,0)/values.length:null;
function quantile(values,p){if(!values.length)return null;const sorted=values.slice().sort((a,b)=>a-b),position=(sorted.length-1)*p,low=Math.floor(position),fraction=position-low;return sorted[low]*(1-fraction)+sorted[Math.min(low+1,sorted.length-1)]*fraction;}
function seededRandom(seed){let state=Number(seed)>>>0;return()=>{state=(1664525*state+1013904223)>>>0;return state/4294967296;};}

function normalizeReturns(values){
    if(!Array.isArray(values)||values.length<2||values.some((value)=>!Number.isFinite(Number(value))))return null;
    const average=mean(values),variance=mean(values.map((value)=>(Number(value)-average)**2));
    if(!(variance>1e-16))return null;
    const deviation=Math.sqrt(variance);
    return values.map((value)=>(Number(value)-average)/deviation);
}

function makeAnalogWindow(symbol,market,bars,startIndex,endIndex,sessionIndex,{horizons=HORIZONS,includeOutcomes=true}={}){
    if(!Array.isArray(bars)||!Number.isInteger(startIndex)||!Number.isInteger(endIndex)||startIndex<0||endIndex<=startIndex||endIndex>=bars.length)return null;
    const horizonEnd=endIndex+Math.max(...horizons);
    if(includeOutcomes&&horizonEnd>=bars.length)return null;
    const relevant=bars.slice(startIndex,(includeOutcomes?horizonEnd:endIndex)+1),useAdjusted=relevant.every((bar)=>number(bar?.adjClose)>0),priceOf=(bar)=>number(useAdjusted?bar?.adjClose:bar?.close);
    const prices=bars.slice(startIndex,endIndex+1).map(priceOf);
    if(prices.length<3||prices.some((value)=>!(value>0)))return null;
    const returns=[];
    for(let index=1;index<prices.length;index++)returns.push(Math.log(prices[index]/prices[index-1]));
    const normalized=normalizeReturns(returns);
    if(!normalized)return null;
    const normalized2=normalizeReturns(Array.from({length:Math.floor(returns.length/2)},(_,i)=>returns[i*2]+returns[i*2+1])),normalized4=normalizeReturns(Array.from({length:Math.floor(returns.length/4)},(_,i)=>returns.slice(i*4,i*4+4).reduce((sum,value)=>sum+value,0)));
    if(!normalized2||!normalized4)return null;
    const base=priceOf(bars[endIndex]);
    if(!(base>0))return null;
    const localAtr=atr(bars.slice(Math.max(0,endIndex-30),endIndex+1),14).at(-1),atrPercent=localAtr>0?localAtr/base:null;
    const targets={},mfe={},mae={};
    if(includeOutcomes)for(const horizon of horizons){
        const outcome=bars[endIndex+horizon];
        const price=outcome?priceOf(outcome):null;
        if(!(price>0))return null;
        targets[horizon]=Math.log(price/base);
        const future=bars.slice(endIndex+1,endIndex+horizon+1),factor=(bar)=>useAdjusted?priceOf(bar)/Number(bar.close):1;
        mfe[horizon]=Math.max(...future.map((bar)=>(Number(bar.high)*factor(bar))/base-1));
        mae[horizon]=Math.min(...future.map((bar)=>(Number(bar.low)*factor(bar))/base-1));
    }
    const startDate=String(bars[startIndex].date),endDate=String(bars[endIndex].date);
    const labelEndDate=includeOutcomes?String(bars[horizonEnd].date):endDate;
    return {symbol,market,startDate,endDate,startIndex,endIndex,startSessionIndex:sessionIndex.get(startDate),endSessionIndex:sessionIndex.get(endDate),labelEndDate,labelEndSessionIndex:sessionIndex.get(labelEndDate),priceBasis:useAdjusted?'adjusted_close':'close',returns,normalized,features:[...normalized,...normalized2,...normalized4],atrScaled:atrPercent?returns.map((value)=>value/atrPercent):null,volatility:Math.sqrt(mean(returns.map((value)=>value*value))),targets,mfe,mae};
}

function canUseAnalogCandidate(candidate,query,purgeSessions=20){
    return Boolean(candidate&&query&&candidate.market===query.market&&Number.isInteger(candidate.labelEndSessionIndex)&&Number.isInteger(query.startSessionIndex)&&candidate.labelEndSessionIndex<query.startSessionIndex-purgeSessions);
}

function rmseDistance(left,right){if(!left||!right||left.length!==right.length)return null;let sum=0;for(let i=0;i<left.length;i++){const delta=left[i]-right[i];sum+=delta*delta;}return Math.sqrt(sum/left.length);}
function distance(left,right){const shape=rmseDistance(left.features,right.features),atrScaled=rmseDistance(left.atrScaled,right.atrScaled);return shape==null?Infinity:Math.sqrt(0.75*shape*shape+0.25*(atrScaled==null?0:atrScaled*atrScaled));}
function reservoir(items,limit,random){if(items.length<=limit)return items;const kept=items.slice(0,limit);for(let i=limit;i<items.length;i++){const j=Math.floor(random()*(i+1));if(j<limit)kept[j]=items[i];}return kept;}

function summarizeForecasts(results){
    const output={};
    for(const horizon of HORIZONS){
        const byMethod={};
        for(const method of ['analogs','random_windows','matched_volatility','all_prior']){
            const rows=results.filter((row)=>row.targets[horizon]!=null&&row.forecasts?.[method]?.[horizon]!=null);
            const errors=rows.map((row)=>row.forecasts[method][horizon]-row.targets[horizon]);
            byMethod[method]={queries:rows.length,mae:mean(errors.map(Math.abs)),rmse:errors.length?Math.sqrt(mean(errors.map((error)=>error*error))):null,directionalAccuracy:mean(rows.map((row)=>Math.sign(row.forecasts[method][horizon])===Math.sign(row.targets[horizon])?1:0)),meanForecast:mean(rows.map((row)=>row.forecasts[method][horizon])),realizedMean:mean(rows.map((row)=>row.targets[horizon]))};
        }
        output[horizon]=byMethod;
    }
    return output;
}

function summarizeNeighborDistribution(rows,horizon){
    const returns=rows.map((row)=>row.targets[horizon]),mfeValues=rows.map((row)=>row.mfe[horizon]),maeValues=rows.map((row)=>row.mae[horizon]);
    const p25=quantile(returns,0.25),p75=quantile(returns,0.75);
    return {n:rows.length,median:quantile(returns,0.5),p25,p75,dispersion:p75-p25,hitRate:mean(returns.map((value)=>value>0?1:0)),mfe:{median:quantile(mfeValues,0.5),p25:quantile(mfeValues,0.25),p75:quantile(mfeValues,0.75)},mae:{median:quantile(maeValues,0.5),p25:quantile(maeValues,0.25),p75:quantile(maeValues,0.75)}};
}

function findHistoricalAnalogs({symbol,asOfDate,barsBySymbol,sessionIndex,k=20,purgeSessions=20,stride=20,windowLength=20,horizons=HORIZONS}={}){
    if(!symbol||!asOfDate||!(barsBySymbol instanceof Map)||!(sessionIndex instanceof Map))throw new TypeError('symbol, asOfDate, barsBySymbol, and sessionIndex are required');
    const source=barsBySymbol.get(symbol);if(!source)throw new RangeError(`No cached history for ${symbol}`);
    const endIndex=source.bars.findLastIndex((bar)=>String(bar.date)<=asOfDate),startIndex=endIndex-windowLength;
    const query=makeAnalogWindow(symbol,source.market,source.bars,startIndex,endIndex,sessionIndex,{horizons,includeOutcomes:false});
    if(!query)throw new RangeError(`Insufficient valid history for ${symbol} at ${asOfDate}`);
    const candidates=[];
    for(const [candidateSymbol,candidateSource] of [...barsBySymbol.entries()].sort(([a],[b])=>a.localeCompare(b))){
        for(let candidateEnd=windowLength;candidateEnd+Math.max(...horizons)<candidateSource.bars.length;candidateEnd+=stride){
            const candidate=makeAnalogWindow(candidateSymbol,candidateSource.market,candidateSource.bars,candidateEnd-windowLength,candidateEnd,sessionIndex,{horizons});
            if(candidate&&canUseAnalogCandidate(candidate,query,purgeSessions))candidates.push({...candidate,distance:distance(candidate,query)});
        }
    }
    const nearest=candidates.sort((a,b)=>a.distance-b.distance||a.endDate.localeCompare(b.endDate)||a.symbol.localeCompare(b.symbol)).slice(0,k);
    const outcomesByHorizon=Object.fromEntries(horizons.map((horizon)=>[horizon,summarizeNeighborDistribution(nearest,horizon)]));
    return {k:nearest.length,query:{symbol,asOfDate,startDate:query.startDate,endDate:query.endDate,market:query.market},windows:nearest.map((row)=>({symbol:row.symbol,start:row.startDate,end:row.endDate,distance:row.distance,outcome:Object.fromEntries(horizons.map((horizon)=>[horizon,{return:row.targets[horizon],mfe:row.mfe[horizon],mae:row.mae[horizon]}]))})),outcomesByHorizon,caveat:'ผลย้อนหลัง ไม่รับประกันอนาคต; analogs are descriptive, use cached Yahoo-derived data with unresolved entitlement, and exclude candidates whose complete outcome and purge window overlap the query.'};
}

function buildAnalogReport(barsBySymbol,sessionIndex,{seed=20261002,maxQueries=240,maxCandidates=16000,k=20,purgeSessions=20,stride=20,minPriorCandidates=100,queryStartYear=2012}={}){
    const candidates=[],queries=[];
    for(const [symbol,source] of [...barsBySymbol.entries()].sort(([a],[b])=>a.localeCompare(b))){
        const bars=source.bars,market=source.market;
        for(let endIndex=20;endIndex+Math.max(...HORIZONS)<bars.length;endIndex+=stride){
            const startIndex=endIndex-20,window=makeAnalogWindow(symbol,market,bars,startIndex,endIndex,sessionIndex);
            if(!window)continue;
            candidates.push(window);
            if(Number(window.startDate.slice(0,4))>=queryStartYear)queries.push(window);
        }
    }
    candidates.sort((a,b)=>a.endDate.localeCompare(b.endDate)||a.symbol.localeCompare(b.symbol));
    queries.sort((a,b)=>a.endDate.localeCompare(b.endDate)||a.symbol.localeCompare(b.symbol));
    const sourceHash=crypto.createHash('sha256').update(candidates.map((row)=>`${row.symbol}:${row.startDate}:${row.endDate}`).join('\n')).digest('hex');
    const random=seededRandom(seed),querySample=reservoir(queries,maxQueries,random).sort((a,b)=>a.endDate.localeCompare(b.endDate)||a.symbol.localeCompare(b.symbol));
    const candidateSample=reservoir(candidates,maxCandidates,random);
    const results=[],pooledNeighbors=Object.fromEntries(HORIZONS.map((horizon)=>[horizon,[]]));
    for(const query of querySample){
        const eligible=candidateSample.filter((candidate)=>canUseAnalogCandidate(candidate,query,purgeSessions));
        if(eligible.length<minPriorCandidates)continue;
        const nearest=eligible.map((candidate)=>({...candidate,distance:distance(candidate,query)})).sort((a,b)=>a.distance-b.distance||a.endDate.localeCompare(b.endDate)).slice(0,k);
        const randomNeighbors=eligible.slice();for(let i=0;i<Math.min(k,randomNeighbors.length);i++){const j=i+Math.floor(random()*(randomNeighbors.length-i));[randomNeighbors[i],randomNeighbors[j]]=[randomNeighbors[j],randomNeighbors[i]];}randomNeighbors.length=Math.min(k,randomNeighbors.length);
        const matched=eligible.slice().sort((a,b)=>Math.abs(Math.log(Math.max(1e-12,a.volatility)/Math.max(1e-12,query.volatility)))-Math.abs(Math.log(Math.max(1e-12,b.volatility)/Math.max(1e-12,query.volatility)))).slice(0,k);
        const forecasts={analogs:{},random_windows:{},all_prior:{},matched_volatility:{}},neighborDistributions={};
        for(const horizon of HORIZONS){
            forecasts.analogs[horizon]=mean(nearest.map((row)=>row.targets[horizon]));
            forecasts.random_windows[horizon]=mean(randomNeighbors.map((row)=>row.targets[horizon]));
            forecasts.all_prior[horizon]=mean(eligible.map((row)=>row.targets[horizon]));
            forecasts.matched_volatility[horizon]=mean(matched.map((row)=>row.targets[horizon]));
            neighborDistributions[horizon]=summarizeNeighborDistribution(nearest,horizon);
            pooledNeighbors[horizon].push(...nearest);
        }
        results.push({symbol:query.symbol,market:query.market,startDate:query.startDate,endDate:query.endDate,targets:query.targets,forecasts,neighborDistributions,neighbors:nearest.length,neighborWindows:nearest.map((row)=>({symbol:row.symbol,start:row.startDate,end:row.endDate,distance:row.distance,return:row.targets,mfe:row.mfe,mae:row.mae})),meanNeighborDistance:mean(nearest.map((row)=>row.distance)),meanNeighborVolatilityRatio:mean(nearest.map((row)=>row.volatility/query.volatility))});
    }
    return {status:'descriptive_historical_analog_audit',historicalCaveat:'ผลย้อนหลัง ไม่รับประกันอนาคต; 2024–2026 is excluded because this project previously inspected it. The pre-2024 query windows were also previously explored and are not a clean holdout.',featureDefinition:'20 daily log returns z-scored at 1, 2 and 4-bar scales, concatenated; 1-bar log returns are also scaled by signal-time ATR/close. Composite distance is 75% multiscale shape RMSE and 25% ATR-scaled return RMSE; same-market prior candidates only, with the full outcome and purge gap before the query. Adjusted close/high/low are used only when complete for the window and outcome horizon.',selection:{seed,queryLimit:maxQueries,candidateLimit:maxCandidates,queryStartYear,queryWindowsAvailable:queries.length,queryWindowsScored:results.length,candidateWindowsAvailable:candidates.length,candidateWindowsSampled:candidateSample.length,k,purgeSessions,stride,minPriorCandidates,forwardHorizons:HORIZONS},sourceHash,metrics:summarizeForecasts(results),neighborOutcomeDistributions:Object.fromEntries(HORIZONS.map((horizon)=>[horizon,summarizeNeighborDistribution(pooledNeighbors[horizon].map((row)=>({targets:{[horizon]:row.targets[horizon]},mfe:{[horizon]:row.mfe[horizon]},mae:{[horizon]:row.mae[horizon]}})),horizon)])),diagnostics:{meanNeighbors:mean(results.map((row)=>row.neighbors)),meanNeighborDistance:mean(results.map((row)=>row.meanNeighborDistance)),meanNeighborVolatilityRatio:mean(results.map((row)=>row.meanNeighborVolatilityRatio)),byMarket:Object.fromEntries(['US','SET'].map((market)=>{const subset=results.filter((row)=>row.market===market);return[market,{queryWindows:subset.length,metrics:summarizeForecasts(subset)}];})),byQueryYear:Object.fromEntries([...new Set(results.map((row)=>row.startDate.slice(0,4)))].sort().map((year)=>[year,{queryWindows:results.filter((row)=>row.startDate.startsWith(year)).length,metrics:summarizeForecasts(results.filter((row)=>row.startDate.startsWith(year)))}]))},sampleQueries:results.slice(0,20).map(({symbol,market,startDate,endDate,neighbors,meanNeighborDistance,neighborDistributions,neighborWindows})=>({symbol,market,startDate,endDate,neighbors,meanNeighborDistance,neighborDistributions,neighborWindows}))};
}

module.exports={HORIZONS,buildAnalogReport,canUseAnalogCandidate,findHistoricalAnalogs,makeAnalogWindow,normalizeReturns};
