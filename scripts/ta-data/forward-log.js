'use strict';

const fs=require('node:fs');
const path=require('node:path');
const {buildLineFeaturesAt}=require('../../services/ta/tradeLines/engine');
const {detectCandles,detectDoubleTopsAndBottoms}=require('../../services/ta/patterns');
const {predictForwardModels}=require('../../services/ta/learn/predict');
const detectors=require('../../services/ta/catalog/detectors');
const {featuresFrom}=require('./ml/train-intelligence');
const {latestFreezePath,readJson,sha256,verifyFreeze}=require('./ml/forward');

const ROOT=path.resolve(__dirname,'../..'),DATA=path.join(ROOT,'data/ta'),FORWARD_DIR=path.join(DATA,'forward');
function cleanBars(raw){return(raw||[]).filter((bar)=>bar&&/^\d{4}-\d\d-\d\d$/.test(String(bar.date))&&['open','high','low','close'].every((key)=>Number.isFinite(Number(bar[key]))&&Number(bar[key])>0)&&Number(bar.high)>=Number(bar.low)&&Number(bar.open)>=Number(bar.low)&&Number(bar.open)<=Number(bar.high)&&Number(bar.close)>=Number(bar.low)&&Number(bar.close)<=Number(bar.high)).sort((a,b)=>String(a.date).localeCompare(String(b.date)));}
function currentPatterns(bars){
    const last=bars.length-1,candles=detectCandles(bars),candlePatterns=Object.entries(candles).filter(([,values])=>values[last]).map(([id])=>({id,family:'candlestick',confirmedAt:bars[last].date}));
    const structure=detectors.detectStructure(bars),events=structure.events.filter((event)=>event.confirmedAt===last).map((event)=>({id:event.id,family:'market_structure',confirmedAt:bars[last].date,level:event.level??event.price??null,type:event.type,status:event.status||'confirmed'}));
    const gaps=detectors.detectGaps(bars).filter((event)=>event.index===last).map((event)=>({id:event.type,family:'gap',confirmedAt:bars[last].date,lower:event.lower,upper:event.upper}));
    const doubles=detectDoubleTopsAndBottoms(bars,{pivotWidth:3}).filter((event)=>event.confirmIndex===last).map((event)=>({id:event.type,family:'double_top_bottom',confirmedAt:bars[last].date,neckline:event.neckline,target:event.target,invalidation:event.invalidation}));
    return [...candlePatterns,...events,...gaps,...doubles];
}
function existingKeys(file){if(!fs.existsSync(file))return new Set();const keys=new Set();for(const line of fs.readFileSync(file,'utf8').split(/\r?\n/).filter(Boolean)){const row=JSON.parse(line);keys.add(`${row.symbol}|${row.date}`);}return keys;}
function parseAsOf(args){const value=args.find((item)=>item.startsWith('--as-of='))?.slice('--as-of='.length);if(!value||!/^\d{4}-\d\d-\d\d$/.test(value))throw new Error('Usage: node scripts/ta-data/forward-log.js --as-of=YYYY-MM-DD');return value;}

function main(args=process.argv.slice(2)){
    const asOf=parseAsOf(args),freeze=readJson(latestFreezePath(FORWARD_DIR)),verified=verifyFreeze(ROOT,freeze);
    if(!verified.ok)throw new Error(`Frozen source verification failed: ${verified.problems.join(', ')}`);
    if(asOf<freeze.earliestEligibleSignalDate)throw new Error(`Refusing to backfill pre-freeze bars; earliest eligible date is ${freeze.earliestEligibleSignalDate}`);
    const models=readJson(path.join(DATA,freeze.modelArtifactPath)),manifest=readJson(path.join(DATA,'manifest.json'));
    if(models.dataHash!==freeze.dataHash)throw new Error('Frozen model artifact dataHash does not match the freeze record');
    const targetRows=models.targets||{},counts={US:0,SET:0,skipped:0},entries=[];
    for(const item of freeze.universe){
        const manifestRow=manifest.symbols.find((row)=>row.symbol===item.symbol&&row.market===item.market);
        if(!manifestRow){counts.skipped++;continue;}
        const file=path.join(DATA,'raw',require('./lib').fileNameForSymbol(item.symbol));
        if(!fs.existsSync(file)){counts.skipped++;continue;}
        const raw=readJson(file),bars=cleanBars(raw.bars),later=bars.filter((bar)=>bar.date>asOf);
        if(later.length)throw new Error(`Refusing ${asOf}: ${item.symbol} already contains bars after the requested date (${later.at(-1).date})`);
        if(!bars.length||bars.at(-1).date!==asOf){counts.skipped++;continue;}
        const lineFeatures=buildLineFeaturesAt(item.symbol,bars,bars.length-1),drawings=lineFeatures.map((row)=>{
            const features=featuresFrom({line_type:row.line_type,side:row.side},row.geometry,row.context),probabilities={};
            for(const [target,targetData] of Object.entries(targetRows)){
                probabilities[target]=predictForwardModels(features,targetData);
            }
            return {lineId:row.line_id,type:row.line_type,side:row.side,barClose:row.bar_close,geometry:row.geometry,context:row.context,features,probabilities,modelStatus:'ยังไม่ผ่านการทดสอบล่วงหน้า'};
        });
        entries.push({schemaVersion:1,studyId:freeze.studyId,freezeHash:freeze.freezeHash,date:asOf,symbol:item.symbol,market:item.market,source:'local_cached_daily_ohlcv',patterns:currentPatterns(bars),drawings,status_th:'ยังไม่ผ่านการทดสอบล่วงหน้า'});
        counts[item.market]++;
    }
    if(!entries.length)throw new Error(`No exact-date bars found for ${asOf}; refresh the existing local dataset after the market close before starting the forward log.`);
    const file=path.join(DATA,'forward',`predictions-${asOf.slice(0,7)}.jsonl`),keys=existingKeys(file),duplicates=entries.filter((row)=>keys.has(`${row.symbol}|${row.date}`));
    if(duplicates.length)throw new Error(`Append-only guard: ${duplicates.length} symbol/date prediction(s) already exist in ${path.basename(file)}`);
    const payload=entries.map((row)=>JSON.stringify(row)).join('\n')+'\n';fs.mkdirSync(path.dirname(file),{recursive:true});fs.appendFileSync(file,payload,{encoding:'utf8',flag:'a'});
    process.stdout.write(`Appended ${entries.length} symbol/day rows to ${path.relative(ROOT,file)} for ${asOf} (US ${counts.US}, SET ${counts.SET}, skipped ${counts.skipped}).\nFreeze hash: ${freeze.freezeHash}\n`);
    return {file,entries:entries.length,counts,freezeHash:freeze.freezeHash};
}

if(require.main===module)try{main();}catch(error){process.stderr.write(`${error.stack||error}\n`);process.exitCode=1;}
module.exports={currentPatterns,main};
