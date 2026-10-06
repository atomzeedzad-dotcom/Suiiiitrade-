'use strict';

const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {fileNameForSymbol}=require('../lib');
const {atr}=require('../../../services/ta/indicators');
const {findConfirmedPivots}=require('../../../services/ta/patterns');
const {benjaminiHochberg,hacMeanTest,stationaryBootstrapCI}=require('../../../services/ta/training');

const ROOT=path.resolve(__dirname,'../../..'),DATA=path.join(ROOT,'data/ta'),CONFIG=JSON.parse(fs.readFileSync(path.join(__dirname,'fibonacci-predeclare.json'),'utf8'));
const sha256=(value)=>crypto.createHash('sha256').update(value).digest('hex');

function cleanBars(raw,cutoff){
    const seen=new Set(),rows=[];
    for(const bar of raw||[]){const date=String(bar?.date||'');if(date>cutoff||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(date)||seen.has(date))continue;if(!['open','high','low','close'].every((field)=>Number.isFinite(Number(bar[field]))&&Number(bar[field])>0))continue;if(Number(bar.high)<Number(bar.low)||Number(bar.open)<Number(bar.low)||Number(bar.open)>Number(bar.high)||Number(bar.close)<Number(bar.low)||Number(bar.close)>Number(bar.high))continue;seen.add(date);rows.push({date,open:Number(bar.open),high:Number(bar.high),low:Number(bar.low),close:Number(bar.close)});}
    return rows.sort((a,b)=>a.date.localeCompare(b.date));
}

function seededRandom(seed){let state=Number(seed)>>>0;return()=>{state=(1664525*state+1013904223)>>>0;return state/4294967296;};}
function seedFor(symbol,date,ratio,seed){return crypto.createHash('sha256').update(`${seed}:${symbol}:${date}:${ratio}`).digest().readUInt32BE(0);}
function sampleMatchedRatios(ratio,{count,halfWidth,excludeWithin,ratioRange},random){
    const [minRatio,maxRatio]=ratioRange,output=[];
    for(let attempt=0;output.length<count&&attempt<count*1000;attempt++){
        const candidate=ratio-halfWidth+2*halfWidth*random();
        if(candidate<minRatio||candidate>maxRatio||CONFIG.fibRatios.some((fib)=>Math.abs(candidate-fib)<excludeWithin)||output.some((value)=>Math.abs(candidate-value)<0.0001))continue;
        output.push(candidate);
    }
    if(output.length!==count)throw new Error(`Could not draw ${count} unique matched random ratios for ${ratio}`);
    return output;
}

function evaluateLevel(bars,swing,ratio,level,signalAtr,config=CONFIG){
    const first=swing.confirmedAt+1,lastTouch=swing.confirmedAt+config.touchHorizon,lastResponse=lastTouch+config.responseHorizonAfterTouch;
    if(lastResponse>=bars.length)return null;
    let touchIndex=null;
    for(let index=first;index<=lastTouch;index++){
        const bar=bars[index];if(Number(bar.low)<=level+config.touchToleranceAtr*signalAtr&&Number(bar.high)>=level-config.touchToleranceAtr*signalAtr){touchIndex=index;break;}
    }
    if(touchIndex==null)return {ratio,touched:false,reacted:false,touchIndex:null};
    const bullish=swing.direction==='up',target=level+(bullish?1:-1)*config.responseMoveAtr*signalAtr,stop=level-(bullish?1:-1)*config.responseMoveAtr*signalAtr;
    for(let index=touchIndex+1;index<=touchIndex+config.responseHorizonAfterTouch;index++){
        const bar=bars[index],stopHit=bullish?Number(bar.low)<=stop:Number(bar.high)>=stop,targetHit=bullish?Number(bar.high)>=target:Number(bar.low)<=target;
        if(stopHit)return {ratio,touched:true,reacted:false,touchIndex};
        if(targetHit)return {ratio,touched:true,reacted:true,touchIndex};
    }
    return {ratio,touched:true,reacted:false,touchIndex};
}

function buildSwingGroups(symbol,market,bars,config=CONFIG){
    const pivots=findConfirmedPivots(bars,config.pivotWidth),atrSeries=atr(bars,config.atrPeriod),confirmed=[];
    for(const type of ['high','low'])for(const pivot of pivots[type])if(pivot)confirmed.push({...pivot,type});
    confirmed.sort((a,b)=>a.confirmedAt-b.confirmedAt||a.index-b.index||a.type.localeCompare(b.type));
    const groups=[];let active=null;
    for(const pivot of confirmed){
        if(!active){active=pivot;continue;}
        if(active.type===pivot.type){const moreExtreme=pivot.type==='high'?pivot.price>active.price:pivot.price<active.price;if(moreExtreme)active=pivot;continue;}
        if(active.index!==pivot.index){
            const up=active.type==='low'&&pivot.type==='high',down=active.type==='high'&&pivot.type==='low',move=Math.abs(pivot.price-active.price),signalAtr=atrSeries[pivot.confirmedAt];
            if((up||down)&&signalAtr>0&&move/signalAtr>=config.minimumSwingAtr){
                const swing={symbol,market,a:active,b:pivot,direction:up?'up':'down',startDate:bars[active.index].date,confirmationDate:bars[pivot.confirmedAt].date,confirmedAt:pivot.confirmedAt,signalAtr,range:move},fib={},controls={};
                for(const ratio of config.fibRatios){
                    const level=up?pivot.price-ratio*move:pivot.price+ratio*move;
                    fib[ratio]=evaluateLevel(bars,swing,ratio,level,signalAtr,config);
                    const random=seededRandom(seedFor(symbol,swing.confirmationDate,ratio,config.matchedRandom.seed));
                    const matched=sampleMatchedRatios(ratio,{count:config.matchedRandom.controlsPerFibRatioPerSwing,halfWidth:config.matchedRandom.ratioHalfWidth,excludeWithin:config.matchedRandom.excludeWithin,ratioRange:config.matchedRandom.ratioRange},random);
                    controls[ratio]=matched.map((controlRatio)=>({ratio:controlRatio,...evaluateLevel(bars,swing,controlRatio,up?pivot.price-controlRatio*move:pivot.price+controlRatio*move,signalAtr,config)}));
                }
                if(config.fibRatios.every((ratio)=>fib[ratio]&&fib[ratio].touched!==undefined&&controls[ratio].every((item)=>item.touched!==undefined)))groups.push({symbol,market,startDate:swing.startDate,confirmationDate:swing.confirmationDate,direction:swing.direction,fib,controls});
            }
        }
        active=pivot;
    }
    return groups;
}

function summarizeRatio(groups,ratio,seed){
    const fibRows=groups.map((group)=>group.fib[ratio]),controlRows=groups.flatMap((group)=>group.controls[ratio]);
    const paired=groups.map((group)=>({symbol:group.symbol,date:group.confirmationDate,difference:Number(group.fib[ratio].reacted)-group.controls[ratio].reduce((sum,row)=>sum+Number(row.reacted),0)/group.controls[ratio].length}));
    const dailyMap=new Map();for(const row of paired){if(!dailyMap.has(row.date))dailyMap.set(row.date,[]);dailyMap.get(row.date).push(row.difference);}
    const daily=[...dailyMap.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([,values])=>values.reduce((sum,value)=>sum+value,0)/values.length);
    const ci=daily.length>=3?stationaryBootstrapCI(daily,{resamples:1000,blockLength:20,seed,confidence:0.95}):{mean:null,lower:null,upper:null,resamples:1000,blockLength:20,confidence:0.95};
    const test=daily.length>=3?hacMeanTest(daily,{maxLag:20}):{p:null,standardError:null};
    const count=(rows,key)=>rows.reduce((sum,row)=>sum+Number(row[key]),0);
    const fibTouched=count(fibRows,'touched'),controlTouched=count(controlRows,'touched'),fibReacted=count(fibRows,'reacted'),controlReacted=count(controlRows,'reacted');
    return {ratio,swingGroups:groups.length,dailyBlocks:daily.length,fibonacci:{levels: fibRows.length,touched:fibTouched,reactions:fibReacted,touchRate:fibRows.length?fibTouched/fibRows.length:null,reactionRate:fibRows.length?fibReacted/fibRows.length:null,conditionalReactionRate:fibTouched?fibReacted/fibTouched:null},matchedRandom:{levels:controlRows.length,touched:controlTouched,reactions:controlReacted,touchRate:controlRows.length?controlTouched/controlRows.length:null,reactionRate:controlRows.length?controlReacted/controlRows.length:null,conditionalReactionRate:controlTouched?controlReacted/controlTouched:null},reactionRateDifference:ci.mean,ci95:[ci.lower,ci.upper],pValue:test.p,standardError:test.standardError,method:'20-session stationary bootstrap CI over daily paired fib-minus-random reaction-rate differences; HAC mean p-value with 20-session lag'};
}

async function run(){
    const manifest=JSON.parse(fs.readFileSync(path.join(DATA,'manifest.json'),'utf8')),groups=[],sourceChecksums=[],marketSymbols={US:0,SET:0};
    for(const item of manifest.symbols.filter((row)=>row.status==='verified'&&['US','SET'].includes(row.market)).sort((a,b)=>a.symbol.localeCompare(b.symbol))){
        const file=path.join(DATA,'raw',fileNameForSymbol(item.symbol));if(!fs.existsSync(file))continue;
        const raw=JSON.parse(fs.readFileSync(file,'utf8'));if(raw.checksum&&item.checksum&&raw.checksum!==item.checksum)throw new Error(`Source checksum mismatch for ${item.symbol}`);
        const bars=cleanBars(raw.bars,CONFIG.dataCutoff);if(bars.length<80)continue;
        marketSymbols[item.market]++;sourceChecksums.push({symbol:item.symbol,hash:sha256(JSON.stringify(bars))});groups.push(...buildSwingGroups(item.symbol,item.market,bars));
    }
    const summaries=CONFIG.fibRatios.map((ratio,index)=>summarizeRatio(groups,ratio,CONFIG.matchedRandom.seed+index));
    const adjusted=benjaminiHochberg(summaries.map((row)=>({id:String(row.ratio),p:row.pValue??1})));
    for(let index=0;index<summaries.length;index++)summaries[index].qValue=adjusted[index].q;
    const report={schemaVersion:1,generatedAt:new Date().toISOString(),studyId:CONFIG.studyId,method:'predeclared_fibonacci_vs_matched_random_level_reaction_audit',status:'exploratory_retrospective',historicalCaveat:CONFIG.caveat,dataCutoff:CONFIG.dataCutoff,predeclared:CONFIG,universe:{US:marketSymbols.US,SET:marketSymbols.SET,total:sourceChecksums.length,sourceHash:sha256(sourceChecksums.map((row)=>`${row.symbol}:${row.hash}`).join('\n'))},completedSwingGroups:groups.length,multipleTesting:{familySize:summaries.length,method:'Benjamini-Hochberg',hypotheses:summaries.map((row)=>({ratio:row.ratio,pValue:row.pValue,qValue:row.qValue}))},results:summaries};
    const output=path.join(DATA,'fibonacci-reaction-report.json');fs.writeFileSync(output,`${JSON.stringify(report,null,2)}\n`);process.stdout.write(`Wrote ${path.relative(ROOT,output)}; ${groups.length} completed swing groups, cutoff ${CONFIG.dataCutoff}.\n`);return report;
}

if(require.main===module)run().catch((error)=>{process.stderr.write(`${error.stack||error}\n`);process.exitCode=1;});
module.exports={buildSwingGroups,cleanBars,evaluateLevel,run,sampleMatchedRatios,summarizeRatio};
