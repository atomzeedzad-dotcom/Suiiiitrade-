'use strict';

const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {forEachGzipCsvRow,fileNameForSymbol}=require('../lib');
const {buildAnalogReport}=require('./analogs');
const {benjaminiHochberg,hacMeanTest,stationaryBootstrapCI}=require('../../../services/ta/training');
const {detectTriangles}=require('../../../services/ta/catalog/detectors');
const indicators=require('../../../services/ta/indicators');
const {applyIsotonic,applyPlatt,classificationMetrics,fitIsotonicCalibration,fitLogistic,fitPlattCalibration,fitSmallGbm,labelBreakoutHold,labelLineRespect,predictLogistic,predictSmallGbm}=require('./core');

const ROOT=path.resolve(__dirname,'../../..'),DATA=path.join(ROOT,'data/ta'),ROW_FILE=path.join(DATA,'trade-lines/line-observations.csv.gz');
const CONFIG=JSON.parse(fs.readFileSync(path.join(__dirname,'predeclare.json'),'utf8'));
const CUTOFF=CONFIG.dataCutoff,VALIDATION=CONFIG.validationWindows.map(([first,last])=>({start:`${first}-01-01`,end:`${last}-12-31`}));
const FULL_FEATURES=CONFIG.featureSet,TOUCH_FEATURES=['touch_count'],TOUCH_AGE_FEATURES=['touch_count','age_bars'];
const FEATURE_GROUPS={geometry:['touch_count','age_bars','abs_distance_atr','slope_atr_per_bar','fit_error_log'],volume:['volume_ratio_20'],volatility:['atr_percentile_252'],structure:['nearest_other_zone_atr','side_support','line_trendline','line_channel','line_zone','line_neckline'],patterns:['line_pattern']};
const TARGET_NAMES=['line_respect','zone_strength_rank','breakout_hold'];

const sha256=(value)=>crypto.createHash('sha256').update(value).digest('hex');
const finite=(value)=>value!=null&&Number.isFinite(Number(value));
const number=(value,fallback=0)=>finite(value)?Number(value):fallback;
const clamp=(value,low,high)=>Math.max(low,Math.min(high,value));
const round=(value,digits=6)=>value==null||!Number.isFinite(Number(value))?null:Number(Number(value).toFixed(digits));
function parseCsvLine(line){const cells=[];let cell='',quoted=false;for(let i=0;i<line.length;i++){const ch=line[i];if(quoted&&ch==='"'&&line[i+1]==='"'){cell+='"';i++;}else if(ch==='"')quoted=!quoted;else if(ch===','&&!quoted){cells.push(cell);cell='';}else cell+=ch;}cells.push(cell);return cells;}
function cleanHistory(raw){const out=[],seen=new Set();for(const bar of raw||[]){const date=String(bar?.date||'');if(date>CUTOFF||!/^\d{4}-\d\d-\d\d$/.test(date)||seen.has(date))continue;if(!['open','high','low','close'].every((field)=>finite(bar[field])&&Number(bar[field])>0))continue;if(Number(bar.high)<Number(bar.low)||Number(bar.open)<Number(bar.low)||Number(bar.open)>Number(bar.high)||Number(bar.close)<Number(bar.low)||Number(bar.close)>Number(bar.high))continue;out.push({date,open:Number(bar.open),high:Number(bar.high),low:Number(bar.low),close:Number(bar.close),adjClose:finite(bar.adjClose)?Number(bar.adjClose):null,volume:finite(bar.volume)?Number(bar.volume):null});seen.add(date);}return out.sort((a,b)=>a.date.localeCompare(b.date));}

function featuresFrom(row,geometry,context){
    const lineType=String(row.line_type||'');
    return {
        touch_count:Math.log1p(clamp(number(geometry.touch_count),0,50)),
        age_bars:clamp(number(geometry.age_bars)/252,0,3),
        abs_distance_atr:clamp(Math.abs(number(geometry.price_distance_atr))/5,0,1),
        slope_atr_per_bar:clamp(number(geometry.slope_atr_per_bar),-1,1),
        fit_error_log:clamp(number(geometry.fit_error_log)/0.2,0,1),
        volume_ratio_20:clamp(number(context.volume_ratio_20)/3,0,2),
        atr_percentile_252:clamp(number(context.atr_percentile_252,0.5),0,1),
        nearest_other_zone_atr:clamp(number(context.nearest_other_zone_atr,5)/5,0,1),
        side_support:row.side==='support'?1:0,
        line_trendline:lineType.startsWith('trendline_')?1:0,
        line_channel:lineType==='parallel_channel'?1:0,
        line_zone:lineType.includes('_zone')?1:0,
        line_neckline:lineType==='pattern_neckline'?1:0,
        line_pattern:lineType==='pattern_neckline'||lineType.startsWith('triangle_')?1:0
    };
}

function triangleEdgesAt(allBars,index,atr14){
    if(!Number.isInteger(index)||index<0||index>=allBars.length||!(atr14>0))return[];
    const offset=Math.max(0,index-99),prefix=allBars.slice(offset,index+1),patterns=detectTriangles(prefix,{lookback:100,pivotWidth:2}),output=[];
    for(const pattern of patterns)for(const [side,edge] of [['resistance',pattern.resistance],['support',pattern.support]]){
        const first={...edge.start,index:edge.start.index+offset},last={...edge.end,index:edge.end.index+offset},span=Math.max(1,last.index-first.index),slopeLog=Math.log(last.price/first.price)/span,value=last.price*Math.exp(slopeLog*(index-last.index)),anchors=[first,last];
        output.push({line_type:`triangle_${pattern.type}_${side}`,side,patternId:pattern.id,confirmedAt:pattern.confirmedAt+offset,geometry:{value,slope_atr_per_bar:slopeLog*value/atr14,age_bars:index-first.index,touch_count:4,fit_error_log:null,price_distance_atr:(Number(allBars[index].close)-value)/atr14,strength:4,status:pattern.status,anchors},repaintRisk:true});
    }
    return output;
}

async function loadCausalSamples(){
    const manifest=JSON.parse(fs.readFileSync(path.join(DATA,'manifest.json'),'utf8')),barsBySymbol=new Map(),sourceChecksums=[];
    for(const item of manifest.symbols.filter((row)=>row.status==='verified'&&['US','SET'].includes(row.market)).sort((a,b)=>a.symbol.localeCompare(b.symbol))){
        const file=path.join(DATA,'raw',fileNameForSymbol(item.symbol));if(!fs.existsSync(file))continue;
        const raw=JSON.parse(fs.readFileSync(file,'utf8')),bars=cleanHistory(raw.bars);
        if(bars.length<80)continue;
        barsBySymbol.set(item.symbol,{market:item.market,bars,indexByDate:new Map(bars.map((bar,index)=>[bar.date,index]))});
        sourceChecksums.push({symbol:item.symbol,checksum:sha256(JSON.stringify(bars)),historyEnd:bars.at(-1).date});
    }
    const sessionDates=[...new Set([...barsBySymbol.values()].flatMap((row)=>row.bars.map((bar)=>bar.date)))].sort(),sessionIndex=new Map(sessionDates.map((date,index)=>[date,index]));
    const samples=Object.fromEntries(TARGET_NAMES.map((name)=>[name,[]]));let csvRows=0,futureFeatureRowsSkipped=0,nonEquityRows=0,missingSymbolRows=0,unlabeledRespect=0,unlabeledBreakout=0;
    const header=await forEachGzipCsvRow(ROW_FILE,parseCsvLine,(row)=>{
        csvRows++;
        if(row.date>CUTOFF){futureFeatureRowsSkipped++;return;}
        if(!['US','SET'].includes(row.market)){nonEquityRows++;return;}
        const source=barsBySymbol.get(row.symbol);if(!source){missingSymbolRows++;return;}
        const index=source.indexByDate.get(row.date);if(index==null)return;
        let geometry,context;try{geometry=JSON.parse(row.geometry_json);context=JSON.parse(row.context_json);}catch{return;}
        const bars=source.bars,base={symbol:row.symbol,market:row.market,date:row.date,labelEndDate:null,target:null,features:featuresFrom(row,geometry,context),line_type:row.line_type,side:row.side,regime:context.trend_regime_sma50_200||'unknown',volatility:context.volatility_bucket||'unknown',liquidity:context.liquidity_bucket_proxy||'unknown',year:row.date.slice(0,4),sessionIndex:sessionIndex.get(row.date),labelEndIndex:null};
        const geometryWithSide={...geometry,side:row.side};
        const respect=labelLineRespect(bars,index,geometryWithSide,context,{touchHorizon:CONFIG.touchHorizon,afterTouchHorizon:CONFIG.respectConfirmationHorizonAfterTouch,touchAtr:CONFIG.touchAtr,breakAtr:CONFIG.breakAtr});
        if(respect&&respect.labelEndDate<=CUTOFF){const value={...base,target:respect.target,labelEndDate:respect.labelEndDate,labelEndIndex:sessionIndex.get(respect.labelEndDate),eventIndex:respect.eventIndex};samples.line_respect.push(value);if(String(row.line_type).includes('_zone'))samples.zone_strength_rank.push(value);}else unlabeledRespect++;
        const breakout=labelBreakoutHold(bars,index,geometryWithSide,context,{breakoutHorizon:CONFIG.breakoutHorizon,holdBars:CONFIG.breakoutHoldBars,breakAtr:CONFIG.breakAtr});
        if(breakout&&breakout.labelEndDate<=CUTOFF)samples.breakout_hold.push({...base,target:breakout.target,labelEndDate:breakout.labelEndDate,labelEndIndex:sessionIndex.get(breakout.labelEndDate),eventIndex:breakout.eventIndex,falseBreak:breakout.falseBreak});else unlabeledBreakout++;
    });
    if(!header||header[0]!=='symbol'||header.at(-1)!=='labels_json')throw new Error('Trade-line feature file header is invalid');
    return {samples,barsBySymbol,sessionDates,sessionIndex,sourceChecksums,counts:{csvRows,futureFeatureRowsSkipped,nonEquityRows,missingSymbolRows,unlabeledRespect,unlabeledBreakout,usable:{line_respect:samples.line_respect.length,zone_strength_rank:samples.zone_strength_rank.length,breakout_hold:samples.breakout_hold.length}},sourceHash:sha256(JSON.stringify(sourceChecksums))};
}

function buildTriangleTrainingSamples(dataset,{stride=5}={}){
    const generated=Object.fromEntries(TARGET_NAMES.map((name)=>[name,[]])),counts={candidateDates:0,detectedPatterns:0,triangleEdges:0,lineRespectLabels:0,breakoutHoldLabels:0,unlabeledRespect:0,unlabeledBreakout:0,stride};
    for(const [symbol,source] of dataset.barsBySymbol){
        const bars=source.bars,atrSeries=indicators.atr(bars,14);
        for(let index=60;index+CONFIG.touchHorizon+CONFIG.respectConfirmationHorizonAfterTouch<bars.length;index+=stride){
            const atr14=atrSeries[index];if(!(atr14>0))continue;
            const edges=triangleEdgesAt(bars,index,atr14);if(!edges.length)continue;
            counts.candidateDates++;counts.detectedPatterns+=edges.length/2;counts.triangleEdges+=edges.length;
            const bar=bars[index],volumeWindow=bars.slice(Math.max(0,index-19),index+1).map((item)=>finite(item.volume)&&Number(item.volume)>0?Number(item.volume):null).filter((value)=>value!=null),avgVolume=volumeWindow.length?volumeWindow.reduce((sum,value)=>sum+value,0)/volumeWindow.length:null,turnoverWindow=bars.slice(Math.max(0,index-19),index+1).map((item)=>finite(item.volume)&&Number(item.volume)>0?Number(item.volume)*item.close:null).filter((value)=>value!=null),turnover=turnoverWindow.length?turnoverWindow.reduce((sum,value)=>sum+value,0)/turnoverWindow.length:null;
            const volatilityWindow=atrSeries.slice(Math.max(0,index-251),index+1).map((value,offset)=>value>0?value/Number(bars[Math.max(0,index-251)+offset].close):null).filter((value)=>value!=null),atrPercent=atr14/bar.close,atrPercentile=volatilityWindow.length>=20?volatilityWindow.filter((value)=>value<=atrPercent).length/volatilityWindow.length:0.5;
            const sma=(period)=>bars.slice(Math.max(0,index-period+1),index+1).reduce((sum,item)=>sum+Number(item.close),0)/Math.min(period,index+1),sma50=sma(50),sma200=sma(200),regime=index<199?'unknown':bar.close>sma50&&sma50>sma200?'trend_up':bar.close<sma50&&sma50<sma200?'trend_down':'range_or_mixed';
            const context={atr14,atr_pct:atrPercent,atr_percentile_252:atrPercentile,volatility_bucket:atrPercentile>=0.8?'high':atrPercentile<=0.2?'low':'middle',trend_regime_sma50_200:regime,volume_ratio_20:finite(bar.volume)&&Number(bar.volume)>0&&avgVolume?Number(bar.volume)/avgVolume:null,average_turnover_20:turnover,liquidity_bucket_proxy:turnover==null?null:turnover>=1e7?'large_turnover':turnover<1e6?'small_turnover':'mid_turnover',nearest_other_zone_atr:null,higher_timeframe_agreement:null};
            for(const edge of edges){
                const geometryWithSide={...edge.geometry,side:edge.side},features=featuresFrom({line_type:edge.line_type,side:edge.side},edge.geometry,context),base={symbol,market:source.market,date:bar.date,labelEndDate:null,target:null,features,line_type:edge.line_type,side:edge.side,regime,volatility:context.volatility_bucket,liquidity:context.liquidity_bucket_proxy||'unknown',year:bar.date.slice(0,4),sessionIndex:dataset.sessionIndex.get(bar.date),labelEndIndex:null,source:'catalog_triangle_edge',patternId:edge.patternId,detectorConfirmedAt:bars[edge.confirmedAt]?.date||bar.date};
                const respect=labelLineRespect(bars,index,geometryWithSide,context,{touchHorizon:CONFIG.touchHorizon,afterTouchHorizon:CONFIG.respectConfirmationHorizonAfterTouch,touchAtr:CONFIG.touchAtr,breakAtr:CONFIG.breakAtr});
                if(respect&&respect.labelEndDate<=CUTOFF){generated.line_respect.push({...base,target:respect.target,labelEndDate:respect.labelEndDate,labelEndIndex:dataset.sessionIndex.get(respect.labelEndDate),eventIndex:respect.eventIndex});counts.lineRespectLabels++;}else counts.unlabeledRespect++;
                const breakout=labelBreakoutHold(bars,index,geometryWithSide,context,{breakoutHorizon:CONFIG.breakoutHorizon,holdBars:CONFIG.breakoutHoldBars,breakAtr:CONFIG.breakAtr});
                if(breakout&&breakout.labelEndDate<=CUTOFF){generated.breakout_hold.push({...base,target:breakout.target,labelEndDate:breakout.labelEndDate,labelEndIndex:dataset.sessionIndex.get(breakout.labelEndDate),eventIndex:breakout.eventIndex,falseBreak:breakout.falseBreak});counts.breakoutHoldLabels++;}else counts.unlabeledBreakout++;
            }
        }
    }
    return {samples:generated,counts};
}

function chooseFitRows(rows,maxRows=5000){const ordered=rows.slice().sort((a,b)=>a.sessionIndex-b.sessionIndex||a.symbol.localeCompare(b.symbol));if(ordered.length<=maxRows)return ordered;const output=[];for(let i=0;i<maxRows;i++)output.push(ordered[Math.floor(i*(ordered.length-1)/(maxRows-1))]);return output;}
function classRows(rows){return rows.map((row)=>({features:row.features,target:row.target}));}
function predictionRows(rows,probabilities){return rows.map((row,index)=>({...row,probability:probabilities[index]}));}
function simpleModelMetrics(trainRows,calRows,featureNames){
    const rate=trainRows.reduce((sum,row)=>sum+row.target,0)/trainRows.length;
    const model=fitLogistic(classRows(trainRows),featureNames,{l2:1,iterations:60,learningRate:0.12});
    const probabilities=calRows.map((row)=>predictLogistic(row.features,model));
    return {model,metrics:classificationMetrics(calRows.map((row)=>row.target),probabilities),probabilities};
}
function fitCalibrationPair(rows,featureNames,modelKind,calibrationKind){
    const ordered=rows.slice().sort((a,b)=>a.sessionIndex-b.sessionIndex||a.symbol.localeCompare(b.symbol));
    const split=Math.max(20,Math.floor(ordered.length*(1-CONFIG.calibration.calibrationFraction))),core=ordered.slice(0,split),calibration=ordered.slice(split);
    if(core.length<20||calibration.length<20)return null;
    const coreRows=classRows(core),fullRows=classRows(rows);
    const coreModel=modelKind==='gbm'?fitSmallGbm(coreRows,featureNames,{rounds:12,learningRate:0.08,maxThresholds:6,minLeaf:25}):fitLogistic(coreRows,featureNames,{l2:1,iterations:60,learningRate:0.12});
    const predict=modelKind==='gbm'?predictSmallGbm:predictLogistic;
    const calPred=calibration.map((row)=>predict(row.features,coreModel));
    const calibrator=calibrationKind==='isotonic'?fitIsotonicCalibration(calPred,calibration.map((row)=>row.target),{resolutionBins:CONFIG.calibration.isotonicResolutionBins}):fitPlattCalibration(calPred,calibration.map((row)=>row.target));
    const finalModel=modelKind==='gbm'?fitSmallGbm(fullRows,featureNames,{rounds:12,learningRate:0.08,maxThresholds:6,minLeaf:25}):fitLogistic(fullRows,featureNames,{l2:1,iterations:60,learningRate:0.12});
    const apply=calibrationKind==='isotonic'?applyIsotonic:applyPlatt;
    return {model:finalModel,calibrator,calibrationRows:calibration.length,predict:(features)=>apply(predict(features,finalModel),calibrator)};
}
const fitPlattPair=(rows,featureNames,modelKind)=>fitCalibrationPair(rows,featureNames,modelKind,'platt');
const fitIsotonicPair=(rows,featureNames,modelKind)=>fitCalibrationPair(rows,featureNames,modelKind,'isotonic');

function decileReports(rows,probabilities){
    const items=predictionRows(rows,probabilities).sort((a,b)=>b.probability-a.probability),groups=Array.from({length:10},(_,index)=>({decile:10-index,count:0,positive:0,predicted:0}));
    items.forEach((row,index)=>{const bucket=Math.min(9,Math.floor(index/items.length*10)),group=groups[bucket];group.count++;group.positive+=row.target;group.predicted+=row.probability;});
    for(const group of groups){group.observedRate=group.count?group.positive/group.count:null;group.meanPrediction=group.count?group.predicted/group.count:null;delete group.predicted;}
    return groups;
}

function subgroupMetrics(rows,probabilities,key){const groups=new Map();for(let i=0;i<rows.length;i++){const label=rows[i][key]??'unknown';if(!groups.has(label))groups.set(label,{rows:[],probabilities:[]});groups.get(label).rows.push(rows[i]);groups.get(label).probabilities.push(probabilities[i]);}return Object.fromEntries([...groups.entries()].sort(([a],[b])=>String(a).localeCompare(String(b))).map(([label,value])=>[label,classificationMetrics(value.rows.map((row)=>row.target),value.probabilities)]));}

function pairedImprovement(rows,modelProbabilities,baselineProbabilities,seed){
    const byDate=new Map();for(let i=0;i<rows.length;i++){const base=(baselineProbabilities[i]-rows[i].target)**2,model=(modelProbabilities[i]-rows[i].target)**2;if(!byDate.has(rows[i].date))byDate.set(rows[i].date,[]);byDate.get(rows[i].date).push(base-model);}
    const daily=[...byDate.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([,values])=>values.reduce((sum,value)=>sum+value,0)/values.length);
    const ci=daily.length>=3?stationaryBootstrapCI(daily,{resamples:1000,blockLength:20,seed,confidence:0.95}):{mean:null,lower:null,upper:null,resamples:1000,blockLength:20,confidence:0.95};
    const test=hacMeanTest(daily,{maxLag:20});return {dailyBlocks:daily.length,meanBrierImprovement:ci.mean,ci95:[ci.lower,ci.upper],pValue:test.p,standardError:test.standardError,method:'20-session stationary bootstrap CI; HAC mean p-value'};
}

function fitFold(targetRows,targetName,window,sessionDates,sessionIndex,foldIndex){
    const validationStartIndex=sessionIndex.get(window.start)??sessionDates.findIndex((date)=>date>=window.start),validationEndIndex=sessionIndex.get(window.end)??sessionDates.findLastIndex((date)=>date<=window.end);
    if(validationStartIndex<0||validationEndIndex<0)return null;
    const trainCutoff=validationStartIndex-CONFIG.purgeSessions;
    const trainAll=targetRows.filter((row)=>row.sessionIndex<trainCutoff&&row.labelEndIndex<trainCutoff),validation=targetRows.filter((row)=>row.date>=window.start&&row.date<=window.end&&row.labelEndDate<=window.end&&row.labelEndIndex>row.sessionIndex);
    if(trainAll.length<200||validation.length<50)return {target:targetName,window,trainRows:trainAll.length,validationRows:validation.length,status:'insufficient_sample',candidateModels:{},comparisons:[],ablation:[],permutationImportance:[]};
    const train=chooseFitRows(trainAll,5000),simpleCut=Math.max(20,Math.floor(train.length*0.8)),simpleCore=train.slice(0,simpleCut),simpleCal=train.slice(simpleCut);
    const fullFitRows=classRows(train),valTargets=validation.map((row)=>row.target);
    const baseRate=simpleCore.reduce((sum,row)=>sum+row.target,0)/simpleCore.length;
    const simpleTouches=simpleModelMetrics(simpleCore,simpleCal,TOUCH_FEATURES),simpleTouchAge=simpleModelMetrics(simpleCore,simpleCal,TOUCH_AGE_FEATURES);
    const baselineCalMetrics={always_base_rate:classificationMetrics(simpleCal.map((row)=>row.target),simpleCal.map(()=>baseRate)),touch_count:simpleTouches.metrics,touch_count_plus_age:simpleTouchAge.metrics};
    const bestBaseline=Object.entries(baselineCalMetrics).sort((a,b)=>(a[1].brier??Infinity)-(b[1].brier??Infinity))[0]?.[0]||'always_base_rate';
    const touchModel=fitLogistic(fullFitRows,TOUCH_FEATURES,{l2:1,iterations:60,learningRate:0.12});
    const touchAgeModel=fitLogistic(fullFitRows,TOUCH_AGE_FEATURES,{l2:1,iterations:60,learningRate:0.12});
    const baselineModels={
        always_base_rate:validation.map(()=>train.reduce((sum,row)=>sum+row.target,0)/train.length),
        touch_count:validation.map((row)=>predictLogistic(row.features,touchModel)),
        touch_count_plus_age:validation.map((row)=>predictLogistic(row.features,touchAgeModel))
    };
    const fullLogit=fitLogistic(fullFitRows,FULL_FEATURES,{l2:1,iterations:60,learningRate:0.12}),fullRaw=validation.map((row)=>predictLogistic(row.features,fullLogit));
    const gbm=fitSmallGbm(fullFitRows,FULL_FEATURES,{rounds:12,learningRate:0.08,maxThresholds:6,minLeaf:25}),gbmRaw=validation.map((row)=>predictSmallGbm(row.features,gbm));
    const logitPlatt=fitPlattPair(train,FULL_FEATURES,'logit'),gbmPlatt=fitPlattPair(train,FULL_FEATURES,'gbm');
    const fullCal=logitPlatt?validation.map((row)=>logitPlatt.predict(row.features)):fullRaw;
    const gbmCal=gbmPlatt?validation.map((row)=>gbmPlatt.predict(row.features)):gbmRaw;
    const logitIso=fitIsotonicPair(train,FULL_FEATURES,'logit'),gbmIso=fitIsotonicPair(train,FULL_FEATURES,'gbm');
    const fullIso=logitIso?validation.map((row)=>logitIso.predict(row.features)):fullRaw,gbmIsoCal=gbmIso?validation.map((row)=>gbmIso.predict(row.features)):gbmRaw;
    const candidates={always_base_rate:baselineModels.always_base_rate,touch_count_logistic:baselineModels.touch_count,touch_count_plus_age_logistic:baselineModels.touch_count_plus_age,full_logistic:fullRaw,small_gbm:gbmRaw,full_logistic_platt:fullCal,small_gbm_platt:gbmCal,full_logistic_isotonic:fullIso,small_gbm_isotonic:gbmIsoCal};
    const metrics=Object.fromEntries(Object.entries(candidates).map(([name,probabilities])=>[name,classificationMetrics(valTargets,probabilities)]));
    const predictors={
        touch_count_logistic:{featureNames:TOUCH_FEATURES,predict:(row)=>predictLogistic(row.features,touchModel)},
        touch_count_plus_age_logistic:{featureNames:TOUCH_AGE_FEATURES,predict:(row)=>predictLogistic(row.features,touchAgeModel)},
        full_logistic:{featureNames:FULL_FEATURES,predict:(row)=>predictLogistic(row.features,fullLogit)},
        small_gbm:{featureNames:FULL_FEATURES,predict:(row)=>predictSmallGbm(row.features,gbm)},
        full_logistic_platt:{featureNames:FULL_FEATURES,predict:(row)=>logitPlatt?logitPlatt.predict(row.features):predictLogistic(row.features,fullLogit)},
        small_gbm_platt:{featureNames:FULL_FEATURES,predict:(row)=>gbmPlatt?gbmPlatt.predict(row.features):predictSmallGbm(row.features,gbm)},
        full_logistic_isotonic:{featureNames:FULL_FEATURES,predict:(row)=>logitIso?logitIso.predict(row.features):predictLogistic(row.features,fullLogit)},
        small_gbm_isotonic:{featureNames:FULL_FEATURES,predict:(row)=>gbmIso?gbmIso.predict(row.features):predictSmallGbm(row.features,gbm)}
    };
    const chosenBaselineKey={always_base_rate:'always_base_rate',touch_count:'touch_count_logistic',touch_count_plus_age:'touch_count_plus_age_logistic'}[bestBaseline]||'always_base_rate';
    const baselinePredictions=candidates[chosenBaselineKey];
    const advanced=['full_logistic','small_gbm','full_logistic_platt','small_gbm_platt','full_logistic_isotonic','small_gbm_isotonic'];
    const comparisons=advanced.map((name,index)=>({target:targetName,window,model:name,baseline:chosenBaselineKey,...pairedImprovement(validation,candidates[name],baselinePredictions,20261002+foldIndex*101+index)}));
    const ablationByModel=Object.fromEntries(Object.keys(predictors).filter((name)=>!name.startsWith('touch_count')).map((name)=>[name,[]]));
    for(const [group,names] of Object.entries(FEATURE_GROUPS)){
        const retained=FULL_FEATURES.filter((name)=>!names.includes(name));
        if(retained.length<1)continue;
        const logistic=fitLogistic(fullFitRows,retained,{l2:1,iterations:60,learningRate:0.12}),logitPred=validation.map((row)=>predictLogistic(row.features,logistic));
        const smallGbm=fitSmallGbm(fullFitRows,retained,{rounds:12,learningRate:0.08,maxThresholds:6,minLeaf:25}),gbmPred=validation.map((row)=>predictSmallGbm(row.features,smallGbm));
        const ablated={full_logistic:logitPred,full_logistic_platt:logitPred.map((value)=>logitPlatt?applyPlatt(value,logitPlatt.calibrator):value),full_logistic_isotonic:logitPred.map((value)=>logitIso?applyIsotonic(value,logitIso.calibrator):value),small_gbm:gbmPred,small_gbm_platt:gbmPred.map((value)=>gbmPlatt?applyPlatt(value,gbmPlatt.calibrator):value),small_gbm_isotonic:gbmPred.map((value)=>gbmIso?applyIsotonic(value,gbmIso.calibrator):value)};
        for(const [modelName,probabilities] of Object.entries(ablated))ablationByModel[modelName].push({removedGroup:group,removedFeatures:names,retainedFeatures:retained,calibratorHeldFixed:modelName.endsWith('_platt')||modelName.endsWith('_isotonic'),metrics:classificationMetrics(valTargets,probabilities)});
    }
    const permutationImportanceByModel={};
    for(const [modelName,descriptor] of Object.entries(predictors)){
        permutationImportanceByModel[modelName]=descriptor.featureNames.map((feature)=>{
            let rng=crypto.createHash('sha256').update(`${targetName}:${window.start}:${modelName}:${feature}:permutation`).digest().readUInt32BE(0),random=()=>{rng=(1664525*rng+1013904223)>>>0;return rng/4294967296;};
            const values=validation.map((row)=>row.features[feature]),shuffled=values.slice();for(let i=shuffled.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[shuffled[i],shuffled[j]]=[shuffled[j],shuffled[i]];}
            const predictions=validation.map((row,index)=>descriptor.predict({...row,features:{...row.features,[feature]:shuffled[index]}}));
            return {feature,brierIncrease:classificationMetrics(valTargets,predictions).brier-metrics[modelName].brier};
        }).sort((a,b)=>b.brierIncrease-a.brierIncrease);
    }
    const subgroupByModel=Object.fromEntries(Object.entries(candidates).map(([name,probabilities])=>[name,{byMarket:subgroupMetrics(validation,probabilities,'market'),byRegime:subgroupMetrics(validation,probabilities,'regime'),byYear:subgroupMetrics(validation,probabilities,'year'),byLiquidityProxy:subgroupMetrics(validation,probabilities,'liquidity')}]));
    const ablationFitCount=Object.keys(FEATURE_GROUPS).length*2;
    const ablationScoreCount=Object.values(ablationByModel).reduce((sum,rows)=>sum+rows.length,0),permutationCheckCount=Object.values(permutationImportanceByModel).reduce((sum,rows)=>sum+rows.length,0);
    return {target:targetName,window,trainRows:trainAll.length,fitRows:train.length,validationRows:validation.length,baseRate:round(train.reduce((sum,row)=>sum+row.target,0)/train.length),trainingBaselineSelection:{validationSubsampleRows:simpleCal.length,metrics:baselineCalMetrics,bestBaseline:chosenBaselineKey},candidateModels:Object.fromEntries(Object.entries(metrics).map(([name,value])=>[name,{...value,brier:round(value.brier),logLoss:round(value.logLoss),auc:round(value.auc),calibrationError:round(value.calibrationError),topDecileLift:round(value.topDecileLift),deciles:decileReports(validation,candidates[name])}])),calibration:{fullLogisticPlatt:logitPlatt?{...logitPlatt.calibrator,calibrationRows:logitPlatt.calibrationRows}:null,smallGbmPlatt:gbmPlatt?{...gbmPlatt.calibrator,calibrationRows:gbmPlatt.calibrationRows}:null,fullLogisticIsotonic:logitIso?{...logitIso.calibrator,calibrationRows:logitIso.calibrationRows}:null,smallGbmIsotonic:gbmIso?{...gbmIso.calibrator,calibrationRows:gbmIso.calibrationRows}:null,rawFullLogisticTable:metrics.full_logistic.calibration,plattFullLogisticTable:metrics.full_logistic_platt.calibration,isotonicFullLogisticTable:metrics.full_logistic_isotonic.calibration},comparisons,ablationByModel,permutationImportanceByModel,subgroupByModel,trialCounts:{candidateModelScores:Object.keys(candidates).length,ablationFits:ablationFitCount,ablationModelScores:ablationScoreCount,permutationChecks:permutationCheckCount,calibrators:{platt:2,isotonic:2}}};
}

function applyComparisonBH(folds,primaryModels=CONFIG.primaryComparisons.map((item)=>item.split('_vs_')[0])){
    const family=[],primary=[];
    for(const fold of folds)for(const [targetName,result]of Object.entries(fold.targets||{}))for(const comparison of result?.comparisons||[]){
        const hypothesis={...comparison,id:`${targetName}|${fold.window.start}|${comparison.model}`,target:targetName,primary:primaryModels.includes(comparison.model)};
        family.push(hypothesis);if(hypothesis.primary)primary.push(hypothesis);
    }
    const fullQ=new Map(benjaminiHochberg(family.map((item)=>({id:item.id,p:item.pValue}))).map((item)=>[item.id,item.q]));
    const primaryQ=new Map(benjaminiHochberg(primary.map((item)=>({id:item.id,p:item.pValue}))).map((item)=>[item.id,item.q]));
    for(const fold of folds)for(const [targetName,result]of Object.entries(fold.targets||{}))for(const comparison of result?.comparisons||[]){
        const id=`${targetName}|${fold.window.start}|${comparison.model}`;
        comparison.qValue=fullQ.get(id)??null;
        comparison.primaryQValue=primaryQ.get(id)??null;
    }
    const hypothesesTested=family.map((item)=>({id:item.id,target:item.target,model:item.model,primary:item.primary,pValue:item.pValue,qValue:fullQ.get(item.id)??null,primaryQValue:primaryQ.get(item.id)??null,improvement:item.meanBrierImprovement}));
    return {folds,bhFamilySize:family.length,primaryBHFamilySize:primary.length,multipleTesting:{...CONFIG.multipleTesting,fullFamilySize:family.length,primaryFamilySize:primary.length},hypothesesTested,primaryHypothesesTested:hypothesesTested.filter((item)=>item.primary)};
}

function runFoldStudies(dataset){
    const folds=[];let foldIndex=0;for(const window of VALIDATION){process.stderr.write(`Evaluating purged validation fold ${window.start.slice(0,4)}-${window.end.slice(0,4)}...\n`);const result={window,targets:{}};for(const targetName of TARGET_NAMES)result.targets[targetName]=fitFold(dataset.samples[targetName],targetName,window,dataset.sessionDates,dataset.sessionIndex,foldIndex);folds.push(result);foldIndex++;}
    return applyComparisonBH(folds);
}

function aggregateVerdicts(study){
    const targets={};for(const name of TARGET_NAMES){const folds=study.folds.map((fold)=>fold.targets[name]).filter((row)=>row&&row.status!=='insufficient_sample');const comparisons=folds.flatMap((fold)=>fold.comparisons||[]);const full=comparisons.filter((row)=>row.model==='full_logistic_platt'),gbm=comparisons.filter((row)=>row.model==='small_gbm_platt'),fullIso=comparisons.filter((row)=>row.model==='full_logistic_isotonic'),gbmIso=comparisons.filter((row)=>row.model==='small_gbm_isotonic');const supported=(rows)=>rows.filter((row)=>row.qValue!=null&&row.qValue<=0.05&&row.meanBrierImprovement>0).length>=3;targets[name]={validationFolds:folds.length,fullLogisticPlattSupported:supported(full),smallGbmPlattSupported:supported(gbm),fullLogisticIsotonicSupported:supported(fullIso),smallGbmIsotonicSupported:supported(gbmIso),verdict:supported(full)||supported(gbm)||supported(fullIso)||supported(gbmIso)?'candidate_for_forward_test_only':'not_supported_or_descriptive_only',status_th:'ยังไม่ผ่านการทดสอบล่วงหน้า'};}
    return targets;
}

function actualTrialCounts(study){
    const totals={candidateModelScoreFits:0,ablationFits:0,ablationModelScores:0,permutationImportanceChecks:0,plattCalibratorFits:0,isotonicCalibratorFits:0,scoredFoldTargetPairs:0};
    for(const fold of study.folds)for(const target of Object.values(fold.targets)){if(!target||target.status==='insufficient_sample')continue;totals.scoredFoldTargetPairs++;totals.candidateModelScoreFits+=target.trialCounts?.candidateModelScores||0;totals.ablationFits+=target.trialCounts?.ablationFits||0;totals.ablationModelScores+=target.trialCounts?.ablationModelScores||0;totals.permutationImportanceChecks+=target.trialCounts?.permutationChecks||0;totals.plattCalibratorFits+=target.trialCounts?.calibrators?.platt||0;totals.isotonicCalibratorFits+=target.trialCounts?.calibrators?.isotonic||0;}
    totals.modelComparisons=study.bhFamilySize;totals.fullFamilyBHFamilySize=study.bhFamilySize;totals.primaryComparisons=study.primaryBHFamilySize;totals.primaryBHFamilySize=study.primaryBHFamilySize;return totals;
}

function buildFrozenModelArtifact(dataset,verdicts){
    const targets={};
    for(const name of TARGET_NAMES){
        const rows=dataset.samples[name].slice().sort((a,b)=>a.sessionIndex-b.sessionIndex||a.symbol.localeCompare(b.symbol));
        if(rows.length<20){targets[name]={status:'unavailable_insufficient_rows',rows:rows.length,candidates:{}};continue;}
        const labels=classRows(rows),baseRate=rows.reduce((sum,row)=>sum+row.target,0)/rows.length,candidates={always_base_rate:{type:'constant',probability:baseRate}};
        const supported=[];
        if(verdicts[name]?.fullLogisticPlattSupported)supported.push('full_logistic_platt');
        if(verdicts[name]?.smallGbmPlattSupported)supported.push('small_gbm_platt');
        if(verdicts[name]?.fullLogisticIsotonicSupported)supported.push('full_logistic_isotonic');
        if(verdicts[name]?.smallGbmIsotonicSupported)supported.push('small_gbm_isotonic');
        let fitFailure=null;
        for(const modelName of supported){
            try{
                const modelKind=modelName.startsWith('full_logistic')?'logit':'gbm',isotonic=modelName.endsWith('_isotonic'),pair=isotonic?fitIsotonicPair(rows,FULL_FEATURES,modelKind):fitPlattPair(rows,FULL_FEATURES,modelKind);
                if(pair)candidates[modelName]={type:isotonic?(modelKind==='logit'?'isotonic':'isotonic_gbm'):(modelKind==='logit'?'platt':'platt_gbm'),model:pair.model,calibrator:pair.calibrator,calibrationRows:pair.calibrationRows};
            }catch(error){fitFailure=String(error.message||error);break;}
        }
        targets[name]={status:fitFailure?'candidate_fit_failed':Object.keys(candidates).some((key)=>key!=='always_base_rate')?'candidate_for_forward_evaluation_only':'baseline_only_no_model_supported',rows:rows.length,baseRate,features:FULL_FEATURES,candidates,retrospectiveGate:verdicts[name],...(fitFailure?{reason:fitFailure}:{})};
    }
    return {schemaVersion:1,studyId:CONFIG.studyId,dataCutoff:CUTOFF,dataHash:dataset.sourceHash,featureDefinition:FULL_FEATURES,caveat:'Only calibrated models meeting the predeclared retrospective support gate are included alongside the frozen base-rate baseline. All weights use pre-2024 rows; these candidates remain research-only until forward evidence and manual review.',status_th:'ยังไม่ผ่านการทดสอบล่วงหน้า',targets};
}

async function main(){
    if(!fs.existsSync(ROW_FILE))throw new Error(`Missing local dataset: ${ROW_FILE}`);
    process.stderr.write('Loading daily history through the predeclared 2023-12-31 cutoff...\n');
    const dataset=await loadCausalSamples();
    const tradeLineUsable={...dataset.counts.usable};
    process.stderr.write('Building catalog triangle-edge observations from causal five-session prefixes...\n');
    const catalogSamples=buildTriangleTrainingSamples(dataset,{stride:CONFIG.catalogDetectorStrideSessions});
    for(const targetName of TARGET_NAMES){dataset.samples[targetName].push(...catalogSamples.samples[targetName]);dataset.counts.usable[targetName]+=catalogSamples.samples[targetName].length;}
    dataset.counts.tradeLineRowsUsable=tradeLineUsable;dataset.counts.catalogDetectorRows=catalogSamples.counts;
    process.stderr.write(`Built labels from ${dataset.counts.csvRows.toLocaleString()} source rows; trade-line rows ${JSON.stringify(tradeLineUsable)}; catalog triangle rows ${JSON.stringify(catalogSamples.counts)}\n`);
    const study=runFoldStudies(dataset);
    process.stderr.write('Running causal historical analog audit with same-market, purged prior windows...\n');
    const analogConfig=CONFIG.analogs,analogs=buildAnalogReport(dataset.barsBySymbol,dataset.sessionIndex,{seed:analogConfig.seed,maxQueries:analogConfig.maxQueryWindows,maxCandidates:analogConfig.maxCandidateWindows,k:analogConfig.nearestNeighbors,purgeSessions:analogConfig.purgeSessions,stride:analogConfig.candidateStrideSessions,minPriorCandidates:analogConfig.minimumPriorCandidates,queryStartYear:analogConfig.queryStartYear});
    const verdicts=aggregateVerdicts(study);
    const trials=actualTrialCounts(study);
    process.stderr.write('Fitting only historically supported frozen research candidates...\n');
    const frozenModels=buildFrozenModelArtifact(dataset,verdicts);
    const modelPath=path.join(DATA,'forward','frozen-models.json');fs.mkdirSync(path.dirname(modelPath),{recursive:true});const modelJson=`${JSON.stringify(frozenModels)}\n`,artifactBytes=Buffer.byteLength(modelJson,'utf8');if(artifactBytes>=1_000_000)throw new Error(`Frozen model artifact must remain below 1 MB; received ${artifactBytes} bytes`);fs.writeFileSync(modelPath,modelJson);
    const out={schemaVersion:1,generatedAt:new Date().toISOString(),studyId:CONFIG.studyId,method:'offline_nonprofit_prediction_audit',status_th:'ยังไม่ผ่านการทดสอบล่วงหน้า',historicalCaveat:'ผลย้อนหลัง ไม่รับประกันอนาคต',dataCutoff:CUTOFF,sourceHash:dataset.sourceHash,sourceDataset:'data/ta/trade-lines/line-observations.csv.gz plus objective catalog triangle-edge observations generated from cached daily OHLCV clipped at cutoff',marketCoverage:{US:dataset.sourceChecksums.filter((row)=>!row.symbol.endsWith('.BK')).length,SET:dataset.sourceChecksums.filter((row)=>row.symbol.endsWith('.BK')).length},universeChecksums:dataset.sourceChecksums,limits:{noFinalPeriodOutcomesUsed:true,final2024To2026:'rows with dates after cutoff were excluded before labeling; this period is already burned by prior project peeks',survivorship:'current verified symbols only; no point-in-time constituents',setIndex:'unavailable',intraday:'unavailable',providerLicense:'cached Yahoo-derived data use has unresolved entitlement; no new collection'},predeclared:CONFIG,sourceCounts:dataset.counts,trialCounts:trials,study:{...study,verdicts},patternQuality:{status:'descriptive_only',source:'seeded synthetic detector benchmark',metrics:'See data/ta/catalog-benchmark.json',learnedOutputStatus:'ยังไม่ผ่านการทดสอบล่วงหน้า',reason:'No separately calibrated human-rated geometry labels exist.'},analogs,regimeDescriptor:{status:'rule_based_descriptive',labels:['trend_up','trend_down','range_or_mixed'],volatility:'existing ATR percentile bucket',breadth:'not computed; current symbol universe has survivor bias and no SET index.'},artifacts:{candidatePath:'data/ta/forward/frozen-models.json',sizeBytes:artifactBytes,limitBytes:1_000_000,supportedTargets:Object.fromEntries(Object.entries(frozenModels.targets).map(([name,row])=>[name,row.status])),shipped:false,loadedAtRuntime:false,reason:'Only calibrated candidates passing the predeclared retrospective gate can be frozen; all remain research-only pending 60 forward trading days and manual review.'}};
    const output=path.join(DATA,'ta-intelligence-model-report.json');fs.writeFileSync(output,`${JSON.stringify(out,null,2)}\n`);
    process.stdout.write(`Wrote ${path.relative(ROOT,output)}\n`);
    for(const [name,result] of Object.entries(out.study.verdicts))process.stdout.write(`${name}: ${result.verdict}; ${result.validationFolds} folds\n`);
}

if(require.main===module)main().catch((error)=>{process.stderr.write(`${error.stack||error}\n`);process.exitCode=1;});
module.exports={applyComparisonBH,buildTriangleTrainingSamples,featuresFrom,labelBreakoutHold,labelLineRespect,runFoldStudies,triangleEdgesAt};
