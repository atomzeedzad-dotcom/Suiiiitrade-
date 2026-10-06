'use strict';

const fs=require('node:fs');
const path=require('node:path');
const {labelBreakoutHold,labelLineRespect,classificationMetrics}=require('./ml/core');
const {benjaminiHochberg,hacMeanTest,stationaryBootstrapCI}=require('../../services/ta/training');
const {latestFreezePath,readJson,verifyFreeze}=require('./ml/forward');

const ROOT=path.resolve(__dirname,'../..'),DATA=path.join(ROOT,'data/ta'),FORWARD=path.join(DATA,'forward');
function validBars(raw){const seen=new Set();return(raw||[]).filter((bar)=>{const date=String(bar?.date||'');if(seen.has(date)||!/^\d{4}-\d\d-\d\d$/.test(date)||!['open','high','low','close'].every((key)=>Number.isFinite(Number(bar[key]))&&Number(bar[key])>0)||Number(bar.high)<Number(bar.low)||Number(bar.open)<Number(bar.low)||Number(bar.open)>Number(bar.high)||Number(bar.close)<Number(bar.low)||Number(bar.close)>Number(bar.high))return false;seen.add(date);return true;}).sort((a,b)=>String(a.date).localeCompare(String(b.date)));}
function appendPair(group,row,target,probability,baseline){const key=`${target}|${row.market}|${row.model}`;if(!group.has(key))group.set(key,[]);group.get(key).push({date:row.date,actual:row.actual,probability,baseline});}
function summarizePairs(pairs,seed){
    if(!pairs.length)return {observations:0,brier:null,baselineBrier:null,brierImprovement:null,ci95:[null,null],pValue:null};
    const metrics=classificationMetrics(pairs.map((row)=>row.actual),pairs.map((row)=>row.probability)),base=classificationMetrics(pairs.map((row)=>row.actual),pairs.map((row)=>row.baseline));
    const byDate=new Map();for(const row of pairs){if(!byDate.has(row.date))byDate.set(row.date,[]);byDate.get(row.date).push((row.baseline-row.actual)**2-(row.probability-row.actual)**2);}
    const daily=[...byDate.values()].map((values)=>values.reduce((sum,value)=>sum+value,0)/values.length),ci=daily.length>=3?stationaryBootstrapCI(daily,{resamples:1000,blockLength:20,seed,confidence:0.95}):{mean:null,lower:null,upper:null},test=hacMeanTest(daily,{maxLag:20});
    return {observations:pairs.length,forwardSignalDates:byDate.size,baseRate:metrics.baseRate,brier:metrics.brier,baselineBrier:base.brier,brierImprovement:base.brier-metrics.brier,ci95:[ci.lower,ci.upper],pValue:test.p,standardError:test.standardError,auc:metrics.auc,calibrationError:metrics.calibrationError,topDecileLift:metrics.topDecileLift,calibration:metrics.calibration};
}

function main(){
    const freeze=readJson(latestFreezePath(FORWARD)),verified=verifyFreeze(ROOT,freeze);if(!verified.ok)throw new Error(`Frozen source verification failed: ${verified.problems.join(', ')}`);
    const predictions=fs.readdirSync(FORWARD).filter((file)=>/^predictions-\d{4}-\d\d\.jsonl$/.test(file)).sort(),barsCache=new Map(),labelGroups=new Map(),dateSets={US:new Set(),SET:new Set()},excluded={missingSymbol:0,missingSignalDate:0,immatureRespect:0,noTouch:0,immatureBreakout:0,noBreakout:0};
    const policy=freeze.policy.labels;
    for(const fileName of predictions){
        const file=path.join(FORWARD,fileName),rows=fs.readFileSync(file,'utf8').split(/\r?\n/).filter(Boolean).map((line)=>JSON.parse(line));
        for(const row of rows){
            if(row.freezeHash!==freeze.freezeHash)throw new Error(`Freeze hash mismatch in ${fileName} for ${row.symbol} ${row.date}`);
            if(!barsCache.has(row.symbol)){
                const record=freeze.universe.find((item)=>item.symbol===row.symbol),raw=record&&path.join(DATA,'raw',require('./lib').fileNameForSymbol(record.symbol));
                barsCache.set(row.symbol,record&&fs.existsSync(raw)?validBars(readJson(raw).bars):null);
            }
            const bars=barsCache.get(row.symbol);if(!bars){excluded.missingSymbol++;continue;}
            const index=bars.findIndex((bar)=>bar.date===row.date);if(index<0){excluded.missingSignalDate++;continue;}
            const maxMaturity=Math.max(policy.line_respect.touchHorizon+policy.line_respect.afterTouchHorizon,policy.breakout_hold.breakoutHorizon+policy.breakout_hold.holdBars);
            if(index+maxMaturity<bars.length)dateSets[row.market].add(row.date);
            for(const drawing of row.drawings||[]){
                const geometry={...drawing.geometry,side:drawing.side};
                const targets={};
                if(drawing.type==='horizontal_support_zone'||drawing.type==='horizontal_resistance_zone'){
                    if(index+policy.line_respect.touchHorizon+policy.line_respect.afterTouchHorizon>=bars.length){excluded.immatureRespect++;}
                    else {const label=labelLineRespect(bars,index,geometry,drawing.context,policy.line_respect);if(label){targets.line_respect=label.target;targets.zone_strength_rank=label.target;}else excluded.noTouch++;}
                }else if(index+policy.line_respect.touchHorizon+policy.line_respect.afterTouchHorizon>=bars.length)excluded.immatureRespect++;
                else {const label=labelLineRespect(bars,index,geometry,drawing.context,policy.line_respect);if(label)targets.line_respect=label.target;else excluded.noTouch++;}
                if(index+policy.breakout_hold.breakoutHorizon+policy.breakout_hold.holdBars>=bars.length)excluded.immatureBreakout++;
                else {const label=labelBreakoutHold(bars,index,geometry,drawing.context,policy.breakout_hold);if(label)targets.breakout_hold=label.target;else excluded.noBreakout++;}
                for(const [target,actual] of Object.entries(targets)){
                    const predictions=drawing.probabilities?.[target]||{},baseline=predictions.always_base_rate;
                    if(baseline==null||!Number.isFinite(Number(baseline)))continue;
                    for(const [model,probability] of Object.entries(predictions))if(model!=='always_base_rate'&&probability!=null&&Number.isFinite(Number(probability)))appendPair(labelGroups,{date:row.date,market:row.market,model,actual},target,Number(probability),Number(baseline));
                    appendPair(labelGroups,{date:row.date,market:row.market,model:'always_base_rate',actual},target,Number(baseline),Number(baseline));
                }
            }
        }
    }
    const results=[];for(const [key,pairs] of labelGroups){const [target,market,model]=key.split('|');results.push({target,market,model,...summarizePairs(pairs,20261002+results.length*101)});}
    const tests=results.filter((row)=>row.model!=='always_base_rate'&&row.pValue!=null).map((row)=>({id:`${row.target}|${row.market}|${row.model}`,p:row.pValue})),adjusted=benjaminiHochberg(tests),qById=new Map(adjusted.map((row)=>[row.id,row.q]));
    for(const row of results)row.qValue=row.model==='always_base_rate'?null:qById.get(`${row.target}|${row.market}|${row.model}`)??null;
    const matureDays={US:dateSets.US.size,SET:dateSets.SET.size},threshold=freeze.policy.minimumMatureSignalDatesPerMarket,gateReached=Object.values(matureDays).every((count)=>count>=threshold),report={schemaVersion:1,generatedAt:new Date().toISOString(),studyId:freeze.studyId,freezeHash:freeze.freezeHash,codeHash:freeze.codeHash,configHash:freeze.configHash,dataHash:freeze.dataHash,status:gateReached?'review_required':'awaiting_forward_observations',status_th:gateReached?'ครบ 60 วันแล้ว; ต้องทบทวนผลเทียบ baseline':'ยังไม่ผ่านการทดสอบล่วงหน้า',minimumMatureSignalDatesPerMarket:threshold,matureSignalDatesByMarket:matureDays,gateReached,metrics:results,primaryHypotheses:adjusted,excluded,limits:{noAutomaticModelPromotion:true,interpretation:'Predictions were frozen before their forward label horizons completed. Historical results do not guarantee future performance.'}};
    const output=path.join(FORWARD,'latest-score.json');fs.writeFileSync(output,`${JSON.stringify(report,null,2)}\n`);
    process.stdout.write(`Wrote ${path.relative(ROOT,output)}\nMature signal dates: US ${matureDays.US}, SET ${matureDays.SET}; gate ${gateReached?'ready for review':'waiting for forward outcomes'}.\n`);
    return report;
}

if(require.main===module)try{main();}catch(error){process.stderr.write(`${error.stack||error}\n`);process.exitCode=1;}
module.exports={main,summarizePairs};
