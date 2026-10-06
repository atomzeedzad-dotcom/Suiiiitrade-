'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { fileNameForSymbol, checksumRaw, forEachGzipCsvRow, hasFullForwardHorizon, purgedCutoffIndex } = require('./lib');
const { simulatePlanOutcome } = require('../../services/ta/tradeLines/engine');
const { generateRuleSignals } = require('../../services/ta/signals');
const indicators = require('../../services/ta/indicators');

const ROOT = path.resolve(__dirname, '../..'), DATA = path.join(ROOT, 'data/ta');
const ROW_FILE = path.join(DATA, 'trade-lines/line-observations.csv.gz');
const FREEZE_FILE = path.join(DATA, 'trade-lines-freeze.json');
const RESULT_FILE = path.join(DATA, 'trade-lines-training-results.json');
const ATTEMPT_FILE = path.join(DATA, 'trade-lines-final-attempt.json');
const GENERATORS = ['trendline_touch', 'channel_edge_mean_reversion', 'zone_break_retest', 'neckline_break', 'horizontal_range_fade'];
const GRID = Object.freeze({ stopAtr: [0.75, 1, 1.5], targetR: [1.5, 2, 3] });
const VARIANTS = GENERATORS.flatMap((generator) => GRID.stopAtr.flatMap((stopAtr) => GRID.targetR.map((targetR) => ({ generator, stopAtr, targetR }))));
const VALIDATION = [
    { start: '2012-01-01', end: '2013-12-31' }, { start: '2014-01-01', end: '2015-12-31' },
    { start: '2016-01-01', end: '2017-12-31' }, { start: '2018-01-01', end: '2019-12-31' },
    { start: '2020-01-01', end: '2021-12-31' }, { start: '2022-01-01', end: '2023-12-31' }
];
const FINAL = { start: '2024-01-01', end: '2026-10-01' };
const HORIZON = 20, PURGE_SESSIONS = 20, RISK_FRACTION = 0.01, MAX_POSITIONS = 20, BOOTSTRAP_REPLICATES = 1000;

function sha256(value) { return crypto.createHash('sha256').update(value).digest('hex'); }
function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
function stableStringify(value) {
    if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
    if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
    return JSON.stringify(value);
}
function parseCsvRow(line) {
    const cells = []; let cell = '', quoted = false;
    for (let i = 0; i < line.length; i++) {
        const char = line[i];
        if (quoted && char === '"' && line[i + 1] === '"') { cell += '"'; i++; }
        else if (char === '"') quoted = !quoted;
        else if (char === ',' && !quoted) { cells.push(cell); cell = ''; }
        else cell += char;
    }
    cells.push(cell); return cells;
}

async function loadRows() {
    const rows = [], baselineByKey = new Map();
    const relevantTypes = new Set(['trendline_support','trendline_resistance','parallel_channel','horizontal_support_zone','horizontal_resistance_zone','pattern_neckline']);
    const header = await forEachGzipCsvRow(ROW_FILE, parseCsvRow, (item) => {
        if (item.market === 'CRYPTO') return;
        const barIndex = Number(item.bar_index), key = `${item.symbol}|${item.date}`;
        if (!baselineByKey.has(key)) {
            const context = JSON.parse(item.context_json);
            baselineByKey.set(key, { symbol:item.symbol, market:item.market, date:item.date, bar_index:barIndex, context_json:{ atr14:context.atr14, trend_regime_sma50_200:context.trend_regime_sma50_200, volatility_bucket:context.volatility_bucket, liquidity_bucket_proxy:context.liquidity_bucket_proxy } });
        }
        if (!relevantTypes.has(item.line_type)) return;
        rows.push({
            symbol:item.symbol, market:item.market, date:item.date, bar_index:barIndex, line_id:item.line_id,
            line_type:item.line_type, side:item.side, zone_break_retest:item.zone_break_retest==='true',
            bar_close:Number(item.bar_close), geometry_json:JSON.parse(item.geometry_json), context_json:JSON.parse(item.context_json)
        });
    });
    if (!header || header[0] !== 'symbol' || header.at(-1) !== 'labels_json') throw new Error('Trade-line CSV header is invalid');
    return { rows, baselineRows:[...baselineByKey.values()] };
}

function loadBars() {
    const manifest = readJson(path.join(DATA, 'manifest.json')), bySymbol = new Map(), hashes = [];
    for (const item of manifest.symbols) {
        if (item.status !== 'verified' || !['US','SET','CRYPTO'].includes(item.market)) continue;
        const file = path.join(DATA, 'raw', fileNameForSymbol(item.symbol));
        if (!fs.existsSync(file)) continue;
        const raw = readJson(file), hash = checksumRaw(raw);
        if (hash !== item.checksum) throw new Error(`Raw data checksum mismatch for ${item.symbol}`);
        const bars = (raw.bars || []).filter((bar) => bar && /^\d{4}-\d{2}-\d{2}$/.test(String(bar.date)) && ['open','high','low','close'].every((f) => Number.isFinite(Number(bar[f])) && Number(bar[f]) > 0));
        bySymbol.set(item.symbol, { market: item.market, bars, indexByDate: new Map(bars.map((bar, i) => [bar.date, i])) });
        hashes.push({ symbol: item.symbol, checksum: hash });
    }
    const spy=bySymbol.get('SPY'), usRegimeByDate=new Map();
    if(spy){const closes=spy.bars.map((bar)=>Number(bar.close));for(let i=199;i<spy.bars.length;i++){const avg=closes.slice(i-199,i+1).reduce((a,b)=>a+b,0)/200;usRegimeByDate.set(spy.bars[i].date,closes[i]>=avg?'bull':'bear');}}
    return { bySymbol, usRegimeByDate, sourceHash: sha256(JSON.stringify(hashes.sort((a,b) => a.symbol.localeCompare(b.symbol)))) };
}

function generatorMatches(row, generator) {
    const distance = Number(row.geometry_json.price_distance_atr), type = row.line_type;
    if (generator === 'trendline_touch') return /^trendline_(support|resistance)$/.test(type) && Math.abs(distance) <= 0.5 && row.geometry_json.status === 'active';
    if (generator === 'channel_edge_mean_reversion') return type === 'parallel_channel' && Math.abs(distance) <= 0.5;
    if (generator === 'zone_break_retest') return (type === 'horizontal_support_zone' || type === 'horizontal_resistance_zone') && row.zone_break_retest;
    if (generator === 'neckline_break') return type === 'pattern_neckline';
    if (generator === 'horizontal_range_fade') return (type === 'horizontal_support_zone' || type === 'horizontal_resistance_zone') && Math.abs(distance) <= 0.5 && row.context_json.trend_regime_sma50_200 === 'range_or_mixed';
    return false;
}

function getDirection(row, generator) {
    if (generator === 'channel_edge_mean_reversion') return row.side === 'support' ? 'short' : 'long'; // support-derived parallel edge is upper; resistance-derived edge is lower.
    if (generator === 'neckline_break') return row.line_id.includes('double_bottom') ? 'long' : 'short';
    if (generator === 'zone_break_retest') return row.line_type === 'horizontal_resistance_zone' ? 'long' : 'short';
    return row.side === 'support' ? 'long' : 'short';
}

function buildEvents(rows) {
    const groups = new Map(GENERATORS.map((g) => [g, new Map()]));
    for (const row of rows) {
        if (row.market === 'CRYPTO') continue; // Separate robustness data; do not mix it into equity trial results.
        for (const generator of GENERATORS) {
            if (!generatorMatches(row, generator)) continue;
            const key = `${row.symbol}|${row.date}`, map = groups.get(generator);
            const candidate = { ...row, direction: getDirection(row, generator) };
            const prior = map.get(key);
            if (!prior || Number(candidate.geometry_json.strength) > Number(prior.geometry_json.strength)) map.set(key, candidate);
        }
    }
    return new Map([...groups].map(([generator, map]) => [generator, [...map.values()].sort((a,b) => a.date.localeCompare(b.date) || a.symbol.localeCompare(b.symbol))]));
}

function buildPhase1Events(bySymbol) {
    const spy=bySymbol.get('SPY');if(!spy)return[];
    const spyByDate=new Map(spy.bars.map((bar)=>[bar.date,bar]));const events=[];
    for(const [symbol,data] of bySymbol){if(data.market!=='US'||symbol==='SPY'||symbol==='QUBT')continue;
        const aligned=[],indexes=[];for(let i=0;i<data.bars.length;i++){const b=data.bars[i],benchmark=spyByDate.get(b.date);if(benchmark){aligned.push(b);indexes.push(i);}}
        if(aligned.length<300)continue;
        const rules=generateRuleSignals(aligned,{benchmarkBars:aligned.map((bar)=>spyByDate.get(bar.date))});
        const atr=indicators.atr(aligned,14);
        for(let i=1;i<rules.relative_strength_63_cross.signals.length;i++)if(rules.relative_strength_63_cross.signals[i]===true){const originalIndex=indexes[i];events.push({symbol,market:'US',date:data.bars[originalIndex].date,bar_index:originalIndex,line_id:'phase1_relative_strength_63_cross',line_type:'baseline_phase1',side:'support',bar_close:Number(data.bars[originalIndex].close),geometry_json:{value:Number(data.bars[originalIndex].close),strength:1,price_distance_atr:0,status:'active'},context_json:{atr14:Number(atr[i]),trend_regime_sma50_200:'unknown',volatility_bucket:'unknown',liquidity_bucket_proxy:'unknown'},direction:'long',zone_break_retest:false});}
    }
    return events.sort((a,b)=>a.date.localeCompare(b.date)||a.symbol.localeCompare(b.symbol));
}

function costPerSide(market, multiplier) { return (market === 'SET' ? 0.0025 : 0.001) * multiplier; }

function filterRange(events, start, end) { return events.filter((event) => event.date >= start && event.date <= end); }

function purgedEndDateBySymbol(bySymbol, startDate) {
    const result = new Map();
    for (const [symbol, data] of bySymbol) {
        let left = 0, right = data.bars.length;
        while (left < right) { const mid = (left + right) >> 1; if (data.bars[mid].date < startDate) left = mid + 1; else right = mid; }
        const cutoffIndex = purgedCutoffIndex(left, PURGE_SESSIONS);
        result.set(symbol, cutoffIndex >= 0 ? data.bars[cutoffIndex]?.date || null : null);
    }
    return result;
}

function simulateVariant(events, variant, bySymbol, { start = null, end = null, purgeBefore = null, costMultiplier = 1, usRegimeByDate = new Map() } = {}) {
    const cutoff = purgeBefore ? purgedEndDateBySymbol(bySymbol, purgeBefore) : null;
    const filtered = events.filter((event) => {
        if (start != null && event.date < start || end != null && event.date > end) return false;
        if (cutoff && (!cutoff.get(event.symbol) || event.date > cutoff.get(event.symbol))) return false;
        if (end != null) {
            const bars=bySymbol.get(event.symbol)?.bars||[];
            let lo=0,hi=bars.length;while(lo<hi){const mid=(lo+hi)>>1;if(bars[mid].date<=end)lo=mid+1;else hi=mid;}
            const lastInWindow=lo-1;
            if(!hasFullForwardHorizon(event.bar_index,lastInWindow,HORIZON)) return false;
        }
        return true;
    });
    const trades = [], busyUntil = new Map();
    for (const event of filtered) {
        const data = bySymbol.get(event.symbol), index = data?.indexByDate.get(event.date);
        if (!data || !Number.isInteger(index) || index + 1 >= data.bars.length || (busyUntil.get(event.symbol) ?? -1) >= index + 1) continue;
        const entryBar = data.bars[index + 1], entry = Number(entryBar.open), atr = Number(event.context_json.atr14), level = event.line_type === 'baseline_phase1' ? entry : Number(event.geometry_json.value);
        if (![entry, atr, level].every(Number.isFinite) || entry <= 0 || atr <= 0 || level <= 0) continue;
        const long = event.direction === 'long', stop = long ? level - variant.stopAtr * atr : level + variant.stopAtr * atr;
        const risk = long ? entry - stop : stop - entry;
        if (!(risk > 0)) continue;
        const target = long ? entry + variant.targetR * risk : entry - variant.targetR * risk;
        if (target <= 0) continue;
        const outcome = simulatePlanOutcome(data.bars, index, { direction: event.direction, entry, stop, target }, { horizon: HORIZON, costPerSide: costPerSide(data.market, costMultiplier) });
        if (!Number.isFinite(outcome.realizedR) || outcome.outcome === 'censored' || outcome.outcome === 'invalid_plan') continue;
        busyUntil.set(event.symbol, outcome.endIndex);
        trades.push({
            generator: variant.generator, symbol: event.symbol, market: data.market, date: event.date,
            entryDate: entryBar.date, entryIndex: index + 1, endIndex: outcome.endIndex,
            endDate: outcome.endDate, direction: event.direction, outcome: outcome.outcome, r: outcome.realizedR,
            targetHit: outcome.outcome === 'hit_target_first', year: Number(event.date.slice(0,4)),
            trendRegime: event.context_json.trend_regime_sma50_200 || 'unknown',
            bullBearRegime: data.market === 'US' ? (usRegimeByDate.get(event.date) || 'unknown') : 'unknown',
            volRegime: event.context_json.volatility_bucket || 'unknown',
            liquidity: event.context_json.liquidity_bucket_proxy || 'unknown',
            lineType: event.line_type, lineStrength: Number(event.geometry_json.strength) || 0
        });
    }
    return applyPortfolioCap(trades);
}

function randomBaseline(rows, bySymbol, usRegimeByDate, { start, end, count, marketCounts=null, costMultiplier=1, seed=31 }={}) {
    const unique=new Map();
    for(const row of rows){if(row.market==='CRYPTO'||row.date<start||row.date>end||!Number.isFinite(row.context_json.atr14))continue;const key=`${row.symbol}|${row.date}`;if(!unique.has(key))unique.set(key,row);}
    const rng=makeRng(seed), targetCounts=marketCounts||{'US':count}, pool=[];
    const eligible=[...unique.values()].filter((row)=>{const bars=bySymbol.get(row.symbol)?.bars||[];const index=bySymbol.get(row.symbol)?.indexByDate.get(row.date);if(!Number.isInteger(index))return false;let lo=0,hi=bars.length;while(lo<hi){const mid=(lo+hi)>>1;if(bars[mid].date<=end)lo=mid+1;else hi=mid;}return hasFullForwardHorizon(index,lo-1,HORIZON);});
    for(const [market,n] of Object.entries(targetCounts)){const candidates=eligible.filter((row)=>row.market===market);for(let i=candidates.length-1;i>0;i--){const j=Math.floor(rng()*(i+1));[candidates[i],candidates[j]]=[candidates[j],candidates[i]];}pool.push(...candidates.slice(0,n));}
    for(let i=pool.length-1;i>0;i--){const j=Math.floor(rng()*(i+1));[pool[i],pool[j]]=[pool[j],pool[i]];}
    const trades=[],busy=new Map();
    for(const row of pool){const data=bySymbol.get(row.symbol),index=data?.indexByDate.get(row.date);if(!data||!Number.isInteger(index)||index+1>=data.bars.length||(busy.get(row.symbol)??-1)>=index+1)continue;
        const entry=Number(data.bars[index+1].open),atr=Number(row.context_json.atr14),direction=rng()<0.5?'long':'short';if(!(entry>0&&atr>0))continue;
        const stop=direction==='long'?entry-atr:entry+atr,target=direction==='long'?entry+2*atr:entry-2*atr;
        const outcome=simulatePlanOutcome(data.bars,index,{direction,entry,stop,target},{horizon:HORIZON,costPerSide:costPerSide(data.market,costMultiplier)});
        if(!Number.isFinite(outcome.realizedR)||outcome.outcome==='censored'||outcome.outcome==='invalid_plan')continue;
        busy.set(row.symbol,outcome.endIndex);trades.push({generator:'random_entry',symbol:row.symbol,market:data.market,date:row.date,entryDate:data.bars[index+1].date,entryIndex:index+1,endIndex:outcome.endIndex,endDate:outcome.endDate,direction,outcome:outcome.outcome,r:outcome.realizedR,targetHit:outcome.outcome==='hit_target_first',year:Number(row.date.slice(0,4)),trendRegime:row.context_json.trend_regime_sma50_200||'unknown',bullBearRegime:data.market==='US'?(usRegimeByDate.get(row.date)||'unknown'):'unknown',volRegime:row.context_json.volatility_bucket||'unknown',liquidity:row.context_json.liquidity_bucket_proxy||'unknown',lineType:'random_entry',lineStrength:0});
    }
    return applyPortfolioCap(trades);
}

function buyHold(bySymbol,start,end){
    const data=bySymbol.get('SPY');if(!data)return{status:'unavailable_no_spy'};
    const bars=data.bars.filter((bar)=>bar.date>=start&&bar.date<=end&&Number.isFinite(Number(bar.adjClose??bar.close)));
    if(bars.length<2)return{status:'unavailable_insufficient_window',bars:bars.length};
    return{status:'measured',symbol:'SPY',start:bars[0].date,end:bars.at(-1).date,bars:bars.length,totalReturn:Number(bars.at(-1).adjClose??bars.at(-1).close)/Number(bars[0].adjClose??bars[0].close)-1};
}

function applyPortfolioCap(trades, maxPositions = MAX_POSITIONS) {
    const accepted = [], active = [];
    const sorted = trades.slice().sort((a,b) => a.entryDate.localeCompare(b.entryDate) || b.lineStrength - a.lineStrength || a.symbol.localeCompare(b.symbol));
    for (const trade of sorted) {
        for (let i = active.length - 1; i >= 0; i--) if (active[i] < trade.entryDate) active.splice(i,1);
        if (active.length >= maxPositions) continue;
        accepted.push(trade); active.push(trade.endDate || trade.entryDate);
    }
    return accepted;
}

function makeRng(seed) {
    let s = seed >>> 0;
    return () => { s += 0x6D2B79F5; let t=s; t=Math.imul(t^t>>>15,t|1); t^=t+Math.imul(t^t>>>7,t|61); return ((t^t>>>14)>>>0)/4294967296; };
}

function bootstrap(values, seed) {
    if (values.length < 2) return { ci95: null, pValue: null };
    const rng = makeRng(seed), n = values.length, block = Math.min(20,n), means = [];
    for (let b = 0; b < BOOTSTRAP_REPLICATES; b++) {
        const sample = [];
        while (sample.length < n) {
            const start = Math.floor(rng() * n);
            for (let j = 0; j < block && sample.length < n; j++) sample.push(values[(start+j)%n]);
        }
        means.push(sample.reduce((a,v)=>a+v,0)/n);
    }
    const sorted = means.slice().sort((a,b)=>a-b), lo=sorted[Math.floor(0.025*sorted.length)], hi=sorted[Math.min(sorted.length-1,Math.floor(0.975*sorted.length))];
    const observed = values.reduce((a,v)=>a+v,0)/n;
    const centered = values.map((v)=>v-observed), nullMeans=[];
    for(let b=0;b<BOOTSTRAP_REPLICATES;b++){
        const sample=[]; while(sample.length<n){const start=Math.floor(rng()*n); for(let j=0;j<block&&sample.length<n;j++) sample.push(centered[(start+j)%n]);}
        nullMeans.push(sample.reduce((a,v)=>a+v,0)/n);
    }
    const p=(1+nullMeans.filter((mean)=>mean>=observed).length)/(1+BOOTSTRAP_REPLICATES);
    return {ci95:[lo,hi],pValue:p,method:`circular_block_bootstrap_${block}_trades_${BOOTSTRAP_REPLICATES}`};
}

function maxDrawdown(trades) {
    let equity=1, peak=1, worst=0;
    for(const trade of trades.slice().sort((a,b)=>a.entryDate.localeCompare(b.entryDate))){equity*=Math.max(0.000001,1+RISK_FRACTION*trade.r);peak=Math.max(peak,equity);worst=Math.min(worst,equity/peak-1);}
    return worst;
}

function summarize(trades, seed=17) {
    const returns=trades.map((trade)=>trade.r), wins=returns.filter((v)=>v>0), losses=returns.filter((v)=>v<0), sample=returns.length;
    const sumWin=wins.reduce((a,b)=>a+b,0), sumLoss=Math.abs(losses.reduce((a,b)=>a+b,0));
    const boot=bootstrap(returns,seed);
    return {
        tradeCount:sample, expectancyAfterCosts:sample?returns.reduce((a,b)=>a+b,0)/sample:null,
        hitTargetFirstRate:sample?trades.filter((trade)=>trade.targetHit).length/sample:null,
        hitRate:sample?returns.filter((v)=>v>0).length/sample:null,
        meanR:sample?returns.reduce((a,b)=>a+b,0)/sample:null,
        profitFactor:sumLoss?sumWin/sumLoss:null,maxDrawdown:maxDrawdown(trades),
        ci95:boot.ci95,pValue:boot.pValue,bootstrapMethod:boot.method||null,
        verdict:sample<20?'descriptive_only':'requires_BH_and_holdout_review'
    };
}

function groupMetrics(trades, groupKey) {
    const groups=new Map(); for(const trade of trades){const key=trade[groupKey]??'unknown';if(!groups.has(key))groups.set(key,[]);groups.get(key).push(trade);}
    return Object.fromEntries([...groups].sort(([a],[b])=>String(a).localeCompare(String(b))).map(([key,items])=>[key,summarize(items,shaToSeed(`${groupKey}:${key}`))]));
}

function shaToSeed(value) { return Number.parseInt(sha256(value).slice(0,8),16)>>>0; }

function benjaminiHochberg(items) {
    const valid=items.filter((item)=>Number.isFinite(item.pValue)).sort((a,b)=>a.pValue-b.pValue), m=valid.length;
    let q=1; for(let i=m-1;i>=0;i--){q=Math.min(q,valid[i].pValue*m/(i+1));valid[i].qValue=Math.min(1,q);}
    for(const item of items)if(!Number.isFinite(item.pValue))item.qValue=null;
    return items;
}

function byMarket(trades) { return groupMetrics(trades,'market'); }
function variantKey(v) { return `${v.generator}|stop=${v.stopAtr}|targetR=${v.targetR}`; }

function chooseOnTraining(eventsByGenerator, bySymbol, usRegimeByDate, generator, purgeBefore) {
    const candidates=VARIANTS.filter((v)=>v.generator===generator).map((variant)=>({variant,trades:simulateVariant(eventsByGenerator.get(generator)||[],variant,bySymbol,{purgeBefore,usRegimeByDate})}));
    candidates.sort((a,b)=>{
        const am=summarize(a.trades,11).expectancyAfterCosts, bm=summarize(b.trades,11).expectancyAfterCosts;
        const aN=a.trades.length>=20,bN=b.trades.length>=20;
        if(aN!==bN)return aN?-1:1;
        return (bm??-Infinity)-(am??-Infinity);
    });
    return {selected:candidates[0].variant,training:summarize(candidates[0].trades,13),candidate_count:candidates.length};
}

function writeJson(file,value) { fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n'); }

async function main() {
    if(fs.existsSync(RESULT_FILE)||fs.existsSync(ATTEMPT_FILE)) throw new Error('Final evaluation already started/completed. Refusing to peek at the final period again.');
    const {rows,baselineRows}=await loadRows(), {bySymbol,usRegimeByDate,sourceHash}=loadBars();
    const dataManifest=readJson(path.join(DATA,'trade-lines-manifest.json'));
    const eventsByGenerator=buildEvents(rows);
    const phase1Events=buildPhase1Events(bySymbol);
    const rowHash=sha256(fs.readFileSync(ROW_FILE));
    const folds=[], candidateOos=new Map(VARIANTS.map((v)=>[variantKey(v),[]]));

    for(const fold of VALIDATION){
        const chosenByGenerator={};
        for(const generator of GENERATORS){
            chosenByGenerator[generator]=chooseOnTraining(eventsByGenerator,bySymbol,usRegimeByDate,generator,fold.start);
        }
        const validationByGenerator={};
        for(const generator of GENERATORS){
            const selected=chosenByGenerator[generator].selected;
            const trades=simulateVariant(eventsByGenerator.get(generator)||[],selected,bySymbol,{start:fold.start,end:fold.end,usRegimeByDate});
            const random=randomBaseline(baselineRows,bySymbol,usRegimeByDate,{start:fold.start,end:fold.end,marketCounts:trades.reduce((o,t)=>(o[t.market]=(o[t.market]||0)+1,o),{}),seed:shaToSeed(`${generator}:${fold.start}:random`)});
            const phase1=simulateVariant(phase1Events,{...selected,generator:'phase1_relative_strength'},bySymbol,{start:fold.start,end:fold.end,usRegimeByDate});
            validationByGenerator[generator]={selected,metrics:summarize(trades,shaToSeed(`${generator}:${fold.start}`)),byMarket:byMarket(trades),byYear:groupMetrics(trades,'year'),byTrendRegime:groupMetrics(trades,'trendRegime'),byBullBear:groupMetrics(trades,'bullBearRegime'),byVolRegime:groupMetrics(trades,'volRegime'),byLiquidity:groupMetrics(trades,'liquidity'),baselines:{matchedRandom:summarize(random,shaToSeed(`${generator}:${fold.start}:random-metrics`)),phase1RelativeStrength63:summarize(phase1,shaToSeed(`${generator}:${fold.start}:phase1`)),buyAndHoldSPY:buyHold(bySymbol,fold.start,fold.end)}};
        }
        for(const variant of VARIANTS){
            const trades=simulateVariant(eventsByGenerator.get(variant.generator)||[],variant,bySymbol,{start:fold.start,end:fold.end,usRegimeByDate});
            candidateOos.get(variantKey(variant)).push(...trades);
        }
        folds.push({validation_window:fold,selection:chosenByGenerator,out_of_sample:validationByGenerator});
    }

    const gridStats=[...candidateOos].map(([key,trades])=>({variant:key,...summarize(trades,shaToSeed(key)),tradeCountByMarket:byMarket(trades)}));
    benjaminiHochberg(gridStats);
    const finalTrainingEnd=purgedEndDateBySymbol(bySymbol,FINAL.start);
    const finalCutoffs=[...finalTrainingEnd.values()].filter(Boolean).sort();
    const finalEndMedian=finalCutoffs[Math.floor(finalCutoffs.length/2)]||'2023-12-01';
    const finalSelection={};
    for(const generator of GENERATORS)finalSelection[generator]=chooseOnTraining(eventsByGenerator,bySymbol,usRegimeByDate,generator,FINAL.start);
    const freezeBody={
        schema_version:1,created_at:new Date().toISOString(),period:{train_end:finalEndMedian,final_test:FINAL},
        source_hash:sourceHash,dataset_sha256:rowHash,code_hash:dataManifest.code_hash,training_code_hash:sha256(fs.readFileSync(__filename)),
        declared_grid:{generators:GENERATORS,stopAtr:GRID.stopAtr,targetR:GRID.targetR,variants_total:VARIANTS.length,cost_sensitivity_multipliers:[1,2]},
        splits:{validation:VALIDATION,purge_sessions:PURGE_SESSIONS,max_label_horizon:HORIZON,method:'expanding_by_calendar_fold_with_per_symbol_20_bar_purge'},
        selections:finalSelection,max_positions:MAX_POSITIONS,risk_fraction_per_trade:RISK_FRACTION,
        earlier_peeks:'The project Phase 2 final window 2024-01-02 through 2026-10-01 was evaluated five earlier implementation/debug runs (sixth known). This study has not read its strategy outcomes before freeze, but the dates overlap previous project-level holdout peeks; the final window is exploratory, not wholly unseen.',
        freeze_hash:null
    };
    freezeBody.freeze_hash=sha256(stableStringify({...freezeBody,freeze_hash:null}));
    writeJson(FREEZE_FILE,freezeBody);
    writeJson(ATTEMPT_FILE,{status:'started',started_at:new Date().toISOString(),freeze_hash:freezeBody.freeze_hash,final_window:FINAL,attempt_count:1});

    const final={};
    for(const generator of GENERATORS){
        const variant=finalSelection[generator].selected, events=eventsByGenerator.get(generator)||[];
        const baseTrades=simulateVariant(events,variant,bySymbol,{start:FINAL.start,end:FINAL.end,costMultiplier:1,usRegimeByDate});
        const doubleTrades=simulateVariant(events,variant,bySymbol,{start:FINAL.start,end:FINAL.end,costMultiplier:2,usRegimeByDate});
        const random=randomBaseline(baselineRows,bySymbol,usRegimeByDate,{start:FINAL.start,end:FINAL.end,marketCounts:baseTrades.reduce((o,t)=>(o[t.market]=(o[t.market]||0)+1,o),{}),seed:shaToSeed(`${generator}:final:random`)});
        const phase1=simulateVariant(phase1Events,{...variant,generator:'phase1_relative_strength'},bySymbol,{start:FINAL.start,end:FINAL.end,usRegimeByDate});
        const validationVariant=gridStats.find((item)=>item.variant===variantKey(variant));
        const finalMetrics=summarize(baseTrades,shaToSeed(`${generator}:final:base`));
        const verdict=baseTrades.length<20||validationVariant?.qValue==null?'descriptive_only':validationVariant.qValue>=0.05||finalMetrics.expectancyAfterCosts<=0?'not_supported':'descriptive_only';
        final[generator]={
            selected:variant,validation:{tradeCount:validationVariant?.tradeCount??0,expectancyAfterCosts:validationVariant?.expectancyAfterCosts??null,ci95:validationVariant?.ci95??null,pValue:validationVariant?.pValue??null,qValue:validationVariant?.qValue??null},base:finalMetrics,double_costs:summarize(doubleTrades,shaToSeed(`${generator}:final:double`)),
            byMarket:byMarket(baseTrades),byYear:groupMetrics(baseTrades,'year'),byTrendRegime:groupMetrics(baseTrades,'trendRegime'),byBullBear:groupMetrics(baseTrades,'bullBearRegime'),byVolRegime:groupMetrics(baseTrades,'volRegime'),byLiquidity:groupMetrics(baseTrades,'liquidity'),
            baselines:{matchedRandom:summarize(random,shaToSeed(`${generator}:final:random-metrics`)),phase1RelativeStrength63:summarize(phase1,shaToSeed(`${generator}:final:phase1`)),buyAndHoldSPY:buyHold(bySymbol,FINAL.start,FINAL.end)},
            verdict,verdict_reason:verdict==='descriptive_only'?'Evidence is sparse or final-period overlap makes the result exploratory; do not call it predictive.':validationVariant?.qValue>=0.05?'No declared-grid variant cleared BH-adjusted validation significance.':'Final after-cost expectancy was non-positive.'
        };
    }
    const phase2=readJson(path.join(DATA,'training-results.json'));
    const results={
        schema_version:1,generated_at:new Date().toISOString(),mode:'walk_forward_research',
        source_data:{path:'data/ta/trade-lines/line-observations.csv.gz',sha256:rowHash,source_hash:sourceHash},
        study:{variants_tested:VARIANTS.length,trial_count:VARIANTS.length,cost_scenarios:[1,2],bootstrap_replicates:BOOTSTRAP_REPLICATES,bootstrap_block_trades:20,bh_family_size:VARIANTS.length,feature_rows_loaded:rows.length,baseline_dates_loaded:baselineRows.length,
            note:'Trial count covers 5 generators × 3 stop buffers × 3 target multiples. Cost doubling is sensitivity analysis, not a tuned parameter. Grid adjusted p/q values use pooled chronological validation-fold trades and are exploratory because variants share dates/symbols.'},
        folds,validation_grid:benjaminiHochberg(gridStats),final_window:{period:FINAL,freeze_hash:freezeBody.freeze_hash,integrity:'single evaluation attempt after freeze in this study; overlaps previously inspected Phase 2 dates and must remain exploratory',results:final},
        baselines:{random_entry:'Matched by market and count; random date/direction on same symbol/evaluation-date pool with 1 ATR stop, 2R target, 20-bar maximum hold.',buy_and_hold:'SPY adjusted-close total return, reported separately from per-trade R.',phase1:{rule:'relative_strength_63_cross',simulation:'same stop/target grid and holding/cost assumptions as the selected line plan'},phase2:{candidate:phase2.selection?.finalEvaluationVariant||phase2.selection?.selectedVariant||'unknown',verdict:phase2.selection?.verdict||'unknown',source:'data/ta/training-results.json and docs/ta-training.md; Phase 2 score is not apples-to-apples with per-trade R.'},baseline_status:'Measured in each validation fold and the frozen final window.'},
        portfolio:{max_positions:MAX_POSITIONS,risk_fraction:RISK_FRACTION,no_overlap_per_symbol:true,position_cap_applied_to_trade_sequence:true},
        limitations:['Daily OHLC cannot resolve intrabar event order; stop-first is used when both stop and target are touched.','SET index and Thai benchmark unavailable; no bull/bear Thai-market regime split.','Large/small groups use average turnover proxy, not point-in-time market capitalization.','ADX and higher-timeframe agreement are null and not model inputs.','Cached Yahoo corpus rights remain unverified; raw data stays local/ignored.'],
        freeze_hash:freezeBody.freeze_hash
    };
    writeJson(RESULT_FILE,results);
    writeJson(ATTEMPT_FILE,{status:'completed',started_at:readJson(ATTEMPT_FILE).started_at,completed_at:new Date().toISOString(),freeze_hash:freezeBody.freeze_hash,final_window:FINAL,attempt_count:1,result_sha256:sha256(fs.readFileSync(RESULT_FILE))});
    process.stdout.write(JSON.stringify({rows:rows.length,variants:VARIANTS.length,folds:folds.length,freeze_hash:freezeBody.freeze_hash,final:Object.fromEntries(Object.entries(final).map(([k,v])=>[k,{trades:v.base.tradeCount,expectancy:v.base.expectancyAfterCosts,verdict:v.verdict}]))},null,2)+'\n');
}

main().catch((error) => {
    process.stderr.write(`${error.stack || error}\n`);
    process.exitCode = 1;
});
