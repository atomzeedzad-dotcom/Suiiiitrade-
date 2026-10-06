'use strict';

const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');

const CODE_FILES=[
    'scripts/ta-data/ml/analogs.js','scripts/ta-data/ml/core.js','scripts/ta-data/ml/train-intelligence.js',
    'scripts/ta-data/ml/forward-config.json','scripts/ta-data/ml/forward.js','scripts/ta-data/ml/freeze-forward.js',
    'scripts/ta-data/forward-log.js','scripts/ta-data/score-forward.js','scripts/ta-data/lib.js',
    'services/ta/catalog/detectors.js','services/ta/indicators.js','services/ta/learn/predict.js','services/ta/patterns.js',
    'services/ta/structure.js','services/ta/technical.js','services/ta/tradeLines/engine.js','services/ta/tradeLinesPrototype.js'
];
const CONFIG_FILES=['scripts/ta-data/ml/predeclare.json','scripts/ta-data/ml/forward-config.json'];
const sha256=(value)=>crypto.createHash('sha256').update(value).digest('hex');
const stable=(value)=>Array.isArray(value)?`[${value.map(stable).join(',')}]`:value&&typeof value==='object'?`{${Object.keys(value).sort().map((key)=>`${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`:JSON.stringify(value);
const readJson=(file)=>JSON.parse(fs.readFileSync(file,'utf8'));
const hashFiles=(root,files)=>files.map((relative)=>({path:relative,sha256:sha256(fs.readFileSync(path.join(root,relative)))}));
function freezeVersion(filename){if(filename==='freeze.json')return 1;const match=/^freeze-v(\d+)\.json$/.exec(filename);return match?Number(match[1]):null;}
function latestFreezeFilename(filenames){return filenames.map((filename)=>({filename,version:freezeVersion(filename)})).filter((row)=>row.version!=null).sort((a,b)=>b.version-a.version||(a.filename==='freeze.json'?-1:b.filename==='freeze.json'?1:a.filename.localeCompare(b.filename)))[0]?.filename||'freeze.json';}
function nextFreezeFilename(filenames){const versions=filenames.map(freezeVersion).filter((version)=>version!=null);return versions.length?`freeze-v${Math.max(...versions)+1}.json`:'freeze.json';}
function latestFreezePath(directory){const filenames=fs.existsSync(directory)?fs.readdirSync(directory):[];return path.join(directory,latestFreezeFilename(filenames));}
const canonicalUniverse=(manifest)=>manifest.symbols.filter((row)=>row.status==='verified'&&['US','SET'].includes(row.market)).map(({symbol,market})=>({symbol,market})).sort((a,b)=>a.market.localeCompare(b.market)||a.symbol.localeCompare(b.symbol));
const universeHash=(symbols)=>sha256(stable(symbols));

function currentHashes(root){
    const code=hashFiles(root,CODE_FILES),config=hashFiles(root,CONFIG_FILES);
    return {codeFiles:code,codeHash:sha256(stable(code)),configFiles:config,configHash:sha256(stable(config))};
}

function makeFreezeRecord(root,{createdAt=new Date().toISOString()}={}){
    const dataDir=path.join(root,'data/ta'),modelPath=path.join(dataDir,'forward/frozen-models.json');
    if(!fs.existsSync(modelPath))throw new Error('Missing frozen model candidate artifact; run node scripts/ta-data/ml/train-intelligence.js first');
    const models=readJson(modelPath),manifest=readJson(path.join(dataDir,'manifest.json')),symbols=canonicalUniverse(manifest),hashes=currentHashes(root);
    if(!models.dataHash||!models.dataCutoff)throw new Error('Frozen model artifact is missing its dataHash or dataCutoff');
    const record={schemaVersion:1,studyId:models.studyId,createdAt,freezeDate:createdAt.slice(0,10),earliestEligibleSignalDate:createdAt.slice(0,10),dataCutoff:models.dataCutoff,dataHash:models.dataHash,modelArtifactPath:'data/ta/forward/frozen-models.json',modelHash:sha256(fs.readFileSync(modelPath)),universe:symbols,universeHash:universeHash(symbols),...hashes,policy:readJson(path.join(root,'scripts/ta-data/ml/forward-config.json')),status_th:'ยังไม่ผ่านการทดสอบล่วงหน้า'};
    record.freezeHash=sha256(stable(record));
    return record;
}

function verifyFreeze(root,record,{verifyUniverse=true}={}){
    const problems=[],dataDir=path.join(root,'data/ta'),modelPath=path.join(root,record.modelArtifactPath);
    if(!record||record.schemaVersion!==1)throw new Error('Forward freeze record is missing or has an unsupported schema');
    const current=currentHashes(root);
    if(current.codeHash!==record.codeHash)problems.push('codeHash');
    if(current.configHash!==record.configHash)problems.push('configHash');
    if(!fs.existsSync(modelPath)||sha256(fs.readFileSync(modelPath))!==record.modelHash)problems.push('modelHash');
    const manifest=readJson(path.join(dataDir,'manifest.json'));
    if(verifyUniverse&&universeHash(canonicalUniverse(manifest))!==record.universeHash)problems.push('universeHash');
    const copy={...record};delete copy.freezeHash;
    if(sha256(stable(copy))!==record.freezeHash)problems.push('freezeHash');
    return {ok:problems.length===0,problems};
}

module.exports={CODE_FILES,CONFIG_FILES,canonicalUniverse,currentHashes,freezeVersion,latestFreezeFilename,latestFreezePath,makeFreezeRecord,nextFreezeFilename,readJson,sha256,stable,universeHash,verifyFreeze};
