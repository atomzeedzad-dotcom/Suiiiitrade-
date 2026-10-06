'use strict';

const {applyIsotonic,applyPlatt,predictLogistic,predictSmallGbm}=require('../../../scripts/ta-data/ml/core');

function predictFrozenModel(features,candidate){
    if(!candidate||candidate.status||!candidate.type)return null;
    let value;
    if(candidate.type==='constant')value=Number(candidate.probability);
    else if(candidate.type==='logistic')value=predictLogistic(features,candidate.model);
    else if(candidate.type==='small_gbm')value=predictSmallGbm(features,candidate.model);
    else if(candidate.type==='platt')value=applyPlatt(predictLogistic(features,candidate.model),candidate.calibrator);
    else if(candidate.type==='platt_gbm')value=applyPlatt(predictSmallGbm(features,candidate.model),candidate.calibrator);
    else if(candidate.type==='isotonic')value=applyIsotonic(predictLogistic(features,candidate.model),candidate.calibrator);
    else if(candidate.type==='isotonic_gbm')value=applyIsotonic(predictSmallGbm(features,candidate.model),candidate.calibrator);
    else throw new RangeError(`Unsupported frozen model type: ${candidate.type}`);
    if(value==null||!Number.isFinite(value)||value<0||value>1)throw new RangeError('Frozen model returned a value outside probability bounds');
    return value;
}

function predictForwardModels(features,targetArtifact){
    return Object.fromEntries(Object.entries(targetArtifact?.candidates||{}).map(([name,candidate])=>[name,predictFrozenModel(features,candidate)]));
}

module.exports={predictForwardModels,predictFrozenModel};
