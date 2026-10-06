'use strict';

const EPSILON=1e-12;
const sigmoid=(value)=>value<-35?0:value>35?1:1/(1+Math.exp(-value));
const logit=(probability)=>Math.log(Math.max(EPSILON,Math.min(1-EPSILON,probability))/(1-Math.max(EPSILON,Math.min(1-EPSILON,probability))));

function labelLineRespect(bars,index,geometry,context,{touchHorizon=20,afterTouchHorizon=10,touchAtr=0.5,breakAtr=0.5}={}) {
    const atr=Number(context?.atr14),value=Number(geometry?.value),side=geometry?.side;
    if(!Number.isInteger(index)||index<0||index>=bars.length||!(atr>0)||!(value>0)||!['support','resistance'].includes(side))return null;
    const touchEnd=Math.min(bars.length-1,index+touchHorizon);let touchIndex=null;
    for(let i=index+1;i<=touchEnd;i++) {
        const elapsed=i-index,level=value*Math.exp((Number(geometry.slope_atr_per_bar||0)*atr/value)*elapsed),bar=bars[i];
        const touched=side==='support'?Number(bar.low)<=level+touchAtr*atr:Number(bar.high)>=level-touchAtr*atr;
        if(touched){touchIndex=i;break;}
    }
    if(touchIndex==null||touchIndex+afterTouchHorizon>=bars.length)return null;
    let broken=false;
    for(let i=touchIndex;i<=touchIndex+afterTouchHorizon;i++) {
        const elapsed=i-index,level=value*Math.exp((Number(geometry.slope_atr_per_bar||0)*atr/value)*elapsed),close=Number(bars[i].close);
        if(side==='support'?close<level-breakAtr*atr:close>level+breakAtr*atr){broken=true;break;}
    }
    return {target:Number(!broken),eventIndex:touchIndex,labelEndIndex:touchIndex+afterTouchHorizon,labelEndDate:bars[touchIndex+afterTouchHorizon].date,touchIndex,broken};
}

function labelBreakoutHold(bars,index,geometry,context,{breakoutHorizon=20,holdBars=5,breakAtr=0.5}={}) {
    const atr=Number(context?.atr14),value=Number(geometry?.value),side=geometry?.side;
    if(!Number.isInteger(index)||index<0||index>=bars.length||!(atr>0)||!(value>0)||!['support','resistance'].includes(side))return null;
    const end=Math.min(bars.length-1,index+breakoutHorizon);let breakoutIndex=null;
    for(let i=index+1;i<=end;i++) {
        const elapsed=i-index,level=value*Math.exp((Number(geometry.slope_atr_per_bar||0)*atr/value)*elapsed),close=Number(bars[i].close);
        const crossed=side==='support'?close<level-breakAtr*atr:close>level+breakAtr*atr;
        if(crossed){breakoutIndex=i;break;}
    }
    if(breakoutIndex==null||breakoutIndex+holdBars>=bars.length)return null;
    let held=true;
    for(let i=breakoutIndex+1;i<=breakoutIndex+holdBars;i++) {
        const elapsed=i-index,level=value*Math.exp((Number(geometry.slope_atr_per_bar||0)*atr/value)*elapsed),close=Number(bars[i].close);
        if(side==='support'?close>=level:close<=level){held=false;break;}
    }
    return {target:Number(held),eventIndex:breakoutIndex,labelEndIndex:breakoutIndex+holdBars,labelEndDate:bars[breakoutIndex+holdBars].date,breakoutIndex,held,falseBreak:Number(!held)};
}

function auc(targets,probabilities) {
    if(targets.length!==probabilities.length)throw new RangeError('targets and probabilities must align');
    const rows=targets.map((target,index)=>({target:Number(target),score:Number(probabilities[index])})).filter((row)=>Number.isFinite(row.score)&&(row.target===0||row.target===1)).sort((a,b)=>a.score-b.score);
    const positive=rows.filter((row)=>row.target===1).length,negative=rows.length-positive;
    if(!positive||!negative)return null;
    let positiveRankSum=0;
    for(let i=0;i<rows.length;) {let end=i+1;while(end<rows.length&&rows[end].score===rows[i].score)end++;const averageRank=((i+1)+end)/2;for(let j=i;j<end;j++)if(rows[j].target===1)positiveRankSum+=averageRank;i=end;}
    return (positiveRankSum-positive*(positive+1)/2)/(positive*negative);
}

function calibrationTable(targets,probabilities,bins=10) {
    const groups=Array.from({length:bins},(_,index)=>({bin:index,count:0,positive:0,predicted:0}));
    for(let i=0;i<targets.length;i++){const p=Math.max(0,Math.min(1,Number(probabilities[i]))),bin=Math.min(bins-1,Math.floor(p*bins)),g=groups[bin];g.count++;g.positive+=Number(targets[i]);g.predicted+=p;}
    for(const group of groups){group.meanPredicted=group.count?group.predicted/group.count:null;group.observedRate=group.count?group.positive/group.count:null;delete group.predicted;}
    return groups;
}

function classificationMetrics(targets,probabilities) {
    if(targets.length!==probabilities.length)throw new RangeError('targets and probabilities must align');
    const valid=targets.map((target,index)=>({target:Number(target),p:Math.max(EPSILON,Math.min(1-EPSILON,Number(probabilities[index])))})).filter((row)=>(row.target===0||row.target===1)&&Number.isFinite(row.p));
    if(!valid.length)return {observations:0,positives:0,baseRate:null,brier:null,logLoss:null,auc:null,calibrationError:null,topDecileLift:null,calibration:[]};
    const labels=valid.map((row)=>row.target),predictions=valid.map((row)=>row.p),baseRate=labels.reduce((sum,value)=>sum+value,0)/labels.length;
    const brier=valid.reduce((sum,row)=>sum+(row.p-row.target)**2,0)/valid.length;
    const logLoss=valid.reduce((sum,row)=>sum-(row.target*Math.log(row.p)+(1-row.target)*Math.log(1-row.p)),0)/valid.length;
    const calibration=calibrationTable(labels,predictions),calibrationError=calibration.reduce((sum,row)=>sum+(row.count/valid.length)*Math.abs((row.observedRate??0)-(row.meanPredicted??0)),0);
    const ranked=valid.slice().sort((a,b)=>b.p-a.p),top=ranked.slice(0,Math.max(1,Math.ceil(ranked.length/10))),topRate=top.reduce((sum,row)=>sum+row.target,0)/top.length;
    return {observations:valid.length,positives:labels.reduce((sum,value)=>sum+value,0),baseRate,brier,logLoss,auc:auc(labels,predictions),calibrationError,topDecileHitRate:topRate,topDecileLift:baseRate?topRate/baseRate:null,calibration};
}

function fitLogistic(rows,featureNames,{l2=1,iterations=100,learningRate=0.1}={}) {
    const clean=rows.filter((row)=>featureNames.every((name)=>Number.isFinite(Number(row.features[name])))&&(row.target===0||row.target===1));
    if(clean.length<20)throw new RangeError(`At least 20 complete rows are required; received ${clean.length}`);
    let intercept=0,weights=Object.fromEntries(featureNames.map((name)=>[name,0]));
    for(let step=0;step<iterations;step++){
        let grad0=0;const grad=Object.fromEntries(featureNames.map((name)=>[name,0]));
        for(const row of clean){const prediction=sigmoid(intercept+featureNames.reduce((sum,name)=>sum+weights[name]*Number(row.features[name]),0)),error=prediction-row.target;grad0+=error;for(const name of featureNames)grad[name]+=error*Number(row.features[name]);}
        const rate=learningRate/Math.sqrt(1+step/20),scale=1/clean.length;intercept-=rate*grad0*scale;
        for(const name of featureNames)weights[name]-=rate*(grad[name]*scale+l2*weights[name]/clean.length);
    }
    return {type:'logistic',intercept,weights,featureNames,observations:clean.length,l2,iterations};
}

function predictLogistic(features,model) {return sigmoid(model.intercept+model.featureNames.reduce((sum,name)=>sum+model.weights[name]*Number(features[name]),0));}

function fitSmallGbm(rows,featureNames,{rounds=24,learningRate=0.08,maxThresholds=12,minLeaf=30}={}) {
    const clean=rows.filter((row)=>featureNames.every((name)=>Number.isFinite(Number(row.features[name])))&&(row.target===0||row.target===1));
    if(clean.length<2*minLeaf)throw new RangeError(`At least ${2*minLeaf} rows are required for small GBM; received ${clean.length}`);
    const baseRate=clean.reduce((sum,row)=>sum+row.target,0)/clean.length,base=Math.max(EPSILON,Math.min(1-EPSILON,baseRate)),initial=logit(base),scores=new Array(clean.length).fill(initial),trees=[];
    for(let round=0;round<rounds;round++){
        const residuals=clean.map((row,index)=>row.target-sigmoid(scores[index]));let best=null;
        for(const feature of featureNames){
            const ordered=clean.map((row,index)=>({value:Number(row.features[feature]),residual:residuals[index]})).sort((a,b)=>a.value-b.value);
            const candidates=new Set();for(let q=1;q<=maxThresholds;q++){const i=Math.floor(q*ordered.length/(maxThresholds+1));if(i>0&&i<ordered.length)candidates.add((ordered[i-1].value+ordered[i].value)/2);}
            for(const threshold of candidates){let leftN=0,leftSum=0,rightN=0,rightSum=0;for(const row of ordered)if(row.value<=threshold){leftN++;leftSum+=row.residual;}else{rightN++;rightSum+=row.residual;}if(leftN<minLeaf||rightN<minLeaf)continue;const left=leftSum/leftN,right=rightSum/rightN,loss=ordered.reduce((sum,row)=>sum+(row.residual-(row.value<=threshold?left:right))**2,0);if(!best||loss<best.loss)best={feature,threshold,left,right,loss};}
        }
        if(!best)break;
        trees.push(best);for(let i=0;i<clean.length;i++)scores[i]+=learningRate*(Number(clean[i].features[best.feature])<=best.threshold?best.left:best.right);
    }
    return {type:'small_gbm_stumps',intercept:initial,trees,featureNames,observations:clean.length,rounds:trees.length,learningRate,maxThresholds,minLeaf};
}

function predictSmallGbm(features,model) {let score=model.intercept;for(const tree of model.trees)score+=model.learningRate*(Number(features[tree.feature])<=tree.threshold?tree.left:tree.right);return sigmoid(score);}

function fitPlattCalibration(probabilities,targets,{iterations=100,learningRate=0.08,l2=0.1}={}) {
    if(probabilities.length!==targets.length||probabilities.length<20)throw new RangeError('At least 20 aligned calibration observations are required');
    const x=probabilities.map(logit);let intercept=0,slope=1;
    for(let step=0;step<iterations;step++){let g0=0,g1=0;for(let i=0;i<x.length;i++){const error=sigmoid(intercept+slope*x[i])-Number(targets[i]);g0+=error;g1+=error*x[i];}const rate=learningRate/Math.sqrt(1+step/20);intercept-=rate*g0/x.length;slope-=rate*(g1/x.length+l2*(slope-1)/x.length);}
    return {intercept,slope,observations:x.length};
}
function applyPlatt(probability,calibrator){return sigmoid(calibrator.intercept+calibrator.slope*logit(probability));}

function fitIsotonicCalibration(probabilities,targets,{resolutionBins=1024}={}){
    if(probabilities.length!==targets.length||probabilities.length<20)throw new RangeError('At least 20 aligned calibration observations are required');
    if(!Number.isInteger(resolutionBins)||resolutionBins<2||resolutionBins>10000)throw new RangeError('Isotonic resolutionBins must be an integer between 2 and 10000');
    const rows=probabilities.map((probability,index)=>({x:Math.round(Math.max(0,Math.min(1,Number(probability)))*resolutionBins)/resolutionBins,y:Number(targets[index])})).filter((row)=>Number.isFinite(row.x)&&(row.y===0||row.y===1)).sort((a,b)=>a.x-b.x);
    if(rows.length<20)throw new RangeError(`At least 20 valid calibration observations are required; received ${rows.length}`);
    const blocks=[];
    for(const row of rows){
        const previous=blocks.at(-1);
        if(previous&&previous.upper===row.x){previous.count++;previous.positive+=row.y;previous.rate=previous.positive/previous.count;}
        else blocks.push({upper:row.x,count:1,positive:row.y,rate:row.y});
        while(blocks.length>1&&blocks.at(-2).rate>blocks.at(-1).rate){
            const right=blocks.pop(),left=blocks.pop(),count=left.count+right.count,positive=left.positive+right.positive;
            blocks.push({upper:right.upper,count,positive,rate:positive/count});
        }
    }
    return {type:'isotonic',blocks,observations:rows.length,resolutionBins};
}

function applyIsotonic(probability,calibrator){
    const score=Math.max(0,Math.min(1,Number(probability))),block=calibrator.blocks.find((item)=>score<=item.upper)||calibrator.blocks.at(-1);
    return block?block.rate:null;
}

module.exports={applyIsotonic,applyPlatt,auc,calibrationTable,classificationMetrics,fitIsotonicCalibration,fitLogistic,fitPlattCalibration,fitSmallGbm,labelBreakoutHold,labelLineRespect,predictLogistic,predictSmallGbm,sigmoid};
