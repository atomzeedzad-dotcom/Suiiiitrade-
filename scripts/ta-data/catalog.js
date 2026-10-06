'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { benchmarkHarmonicRandomWalk, benchmarkRealBackgrounds, benchmarkSynthetic, seededRandom } = require('../../services/ta/catalog/synth');
const { buildCatalog } = require('../../services/ta/catalog/registry');
const detectors = require('../../services/ta/catalog/detectors');
const patterns = require('../../services/ta/patterns');
const indicators = require('../../services/ta/indicators');
const structure = require('../../services/ta/structure');
const { buildLineFeaturesAt } = require('../../services/ta/tradeLines/engine');
const { SAMPLE_ENDPOINTS_PER_SYMBOL, selectionNote } = require('../../services/ta/catalog/gallery-config');
const { isVolatilityContraction, roundNumberCandidate } = require('../../services/ta/catalog/gallery-rules');
const { fileNameForSymbol } = require('./lib');

const ROOT = path.resolve(__dirname, '../..');
const DATA = path.join(ROOT, 'data/ta');
const CATALOG_DIR = path.join(ROOT, 'knowledge-base/technical-analysis/catalog');
const BENCHMARK_FILE = path.join(DATA, 'catalog-benchmark.json');
const GALLERY_FILE = path.join(DATA, 'catalog-gallery.json');
const MANIFEST_FILE = path.join(DATA, 'manifest.json');
const SEED = 20261002;

function shuffle(values, random) {
    const output = [...values];
    for (let i = output.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [output[i], output[j]] = [output[j], output[i]]; }
    return output;
}

function sampleEndpoints(length, symbol, count = SAMPLE_ENDPOINTS_PER_SYMBOL) {
    const first = 60, span = Math.max(0, length - first);
    if (span === 0) return [length - 1];
    const random = seededRandom(parseInt(sha256(`${SEED}:${symbol}`).slice(0, 8), 16) >>> 0), endpoints = new Set();
    for (let bin = 0; bin < count; bin++) {
        const low = first + Math.floor(bin * span / count), high = first + Math.max(0, Math.floor((bin + 1) * span / count) - 1);
        endpoints.add(low + Math.floor(random() * (high - low + 1)));
    }
    return [...endpoints].sort((a, b) => a - b);
}

function sha256(value) { return crypto.createHash('sha256').update(value).digest('hex'); }
function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
function writeJson(file, value) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`); }

function cleanBars(raw) {
    const seen = new Set(), output = [];
    for (const bar of raw || []) {
        if (!bar || !['open','high','low','close'].every((key) => Number.isFinite(Number(bar[key])) && Number(bar[key]) > 0)) continue;
        if (Number(bar.high) < Number(bar.low) || Number(bar.open) < Number(bar.low) || Number(bar.open) > Number(bar.high) || Number(bar.close) < Number(bar.low) || Number(bar.close) > Number(bar.high)) continue;
        const date = String(bar.date);
        if (!/^\d{4}-\d\d-\d\d$/.test(date) || seen.has(date) || output.length && date <= output.at(-1).date) continue;
        seen.add(date);
        output.push({ date, open: Number(bar.open), high: Number(bar.high), low: Number(bar.low), close: Number(bar.close), adjClose: bar.adjClose == null ? null : Number(bar.adjClose), volume: bar.volume == null ? null : Number(bar.volume) });
    }
    return output;
}

function runBenchmark() {
    const synthetic = benchmarkSynthetic({ seed: SEED, repetitions: 30, noiseLevels: [0.01, 0.03, 0.05], length: 120, gapProbability: 0.02, gapScale: 0.03 });
    const harmonicRandomWalk=benchmarkHarmonicRandomWalk({seed:SEED,repetitions:30,noiseLevels:[0.01,0.03,0.05],length:120,gapProbability:0.02,gapScale:0.03});
    const manifest=readJson(MANIFEST_FILE),random=seededRandom(SEED),buckets={US:[],SET:[]};
    for(const item of manifest.symbols.filter((row)=>row.status==='verified'&&row.market in buckets).sort((a,b)=>a.symbol.localeCompare(b.symbol))) {
        const file=path.join(DATA,'raw',fileNameForSymbol(item.symbol));
        if(!fs.existsSync(file)) continue;
        const raw=readJson(file),bars=cleanBars(raw.bars);
        if(bars.length<120) continue;
        const start=Math.floor(random()*(bars.length-120+1));
        buckets[item.market].push({symbol:item.symbol,market:item.market,startDate:bars[start].date,endDate:bars[start+119].date,bars:bars.slice(start,start+120)});
    }
    const realWindows=[];
    for(const market of ['US','SET']) {
        for(const item of shuffle(buckets[market],random).slice(0,30)) realWindows.push(item);
    }
    const realBarBackgrounds=benchmarkRealBackgrounds(realWindows,{seed:SEED});
    const sourceHash=sha256(realWindows.map((window)=>`${window.symbol}:${window.startDate}:${window.endDate}`).sort().join('\n'));
    const result={schemaVersion:1,generatedAt:new Date().toISOString(),configurationHash:sha256(JSON.stringify({seed:SEED,repetitions:30,noiseLevels:[0.01,0.03,0.05],length:120,gapProbability:0.02,gapScale:0.03,realWindowCount:realWindows.length,harmonicRandomWalk:{repetitions:30,noiseLevels:[0.01,0.03,0.05],length:120,pivotWidth:3}})),sourceHash,realBackgroundSelection:{method:'seeded one-window-per-symbol sample, stratified by market',seed:SEED,requestedPerMarket:30,selectedPerMarket:{US:realWindows.filter((row)=>row.market==='US').length,SET:realWindows.filter((row)=>row.market==='SET').length},symbols:realWindows.map(({symbol,market,startDate,endDate})=>({symbol,market,startDate,endDate}))},synthetic,harmonicRandomWalk,realBarBackgrounds};
    writeJson(BENCHMARK_FILE, result);
    process.stdout.write(`Wrote ${path.relative(ROOT, BENCHMARK_FILE)}; ${synthetic.detectors.length} detector rows, ${synthetic.totalBars} synthetic bars, ${realWindows.length} real daily windows.\n`);
    return result;
}

function makeSampler(limit = 5) {
    const random = seededRandom(SEED), entries = new Map(), counts = new Map();
    return {
        add(id, item) {
            const count = (counts.get(id) || 0) + 1; counts.set(id, count);
            if (!entries.has(id)) entries.set(id, []);
            const values = entries.get(id);
            if (values.length < limit) values.push(item);
            else { const slot = Math.floor(random() * count); if (slot < limit) values[slot] = item; }
        },
        result(sourceHash, symbolsScanned, windowsScanned) {
            return { schemaVersion: 1, method: 'full-causal-candle-scan-plus-fixed-seed-stratified-structural-sample', seed: SEED, selectionNote, sourceHash, symbolsScanned, windowsScanned, sampledEndpointsPerSymbol: SAMPLE_ENDPOINTS_PER_SYMBOL, generatedAt: new Date().toISOString(), examples: Object.fromEntries([...entries.entries()].map(([id, items]) => [id, items.map((item, index) => ({ selectionIndex: index + 1, ...item }))])), candidateCounts: Object.fromEntries(counts) };
        }
    };
}

function exampleWindow(symbol, bars, start, end, type, points, extra = {}) {
    const left = Math.max(0, start - 4), right = Math.min(bars.length - 1, end);
    const market = symbol.endsWith('.BK') || symbol === '^SET' || symbol === '^SET50' ? 'SET' : symbol === 'BTC-USD' ? 'CRYPTO' : 'US';
    return { symbol, market, start: bars[left].date, end: bars[right].date, detectorStart: bars[Math.max(0, start)].date, detectorEnd: bars[Math.min(bars.length - 1, end)].date, points: (points || []).map((point) => ({ ...point, date: point.date || bars[Math.max(0, Math.min(bars.length - 1, point.index ?? start))].date })), windowBars: bars.slice(left, right + 1), status: 'real_daily_bars_educational_example', caveat: 'Historical chart example selected with a fixed seed; the window ends on the detector confirmation date and is not an independent benchmark or a forecast.', ...extra };
}

function buildGallery() {
    const manifest = readJson(MANIFEST_FILE), sampler = makeSampler(5);
    const records = manifest.symbols.filter((item) => item.status === 'verified').sort((a, b) => a.symbol.localeCompare(b.symbol));
    let symbolsScanned = 0, windowsScanned = 0;
    for (const item of records) {
        const file = path.join(DATA, 'raw', fileNameForSymbol(item.symbol));
        if (!fs.existsSync(file)) continue;
        const raw = readJson(file);
        if (raw.checksum && item.checksum && raw.checksum !== item.checksum) continue;
        const history = cleanBars(raw.bars);
        if (history.length < 60) continue;
        symbolsScanned++;
        const allCandleFlags = patterns.detectCandles(history);
        for (const [id, flags] of Object.entries(allCandleFlags)) {
            const catalogId = `candle-${id.replace(/[A-Z]/g,(m)=>`-${m.toLowerCase()}`)}`;
            for (let index = 0; index < flags.length; index++) if (flags[index]) {
                sampler.add(catalogId, exampleWindow(item.symbol, history, Math.max(0, index - 4), index, id, [{ index, price: history[index].close }], { definitionNote: 'Causal OHLC flag at this bar; geometry uses only current and prior bars.' }));
            }
        }
        const pivotWindowOffset=Math.max(0,history.length-252),pivotWindow=history.slice(pivotWindowOffset);
        for (const event of detectors.detectMultiPivotReversals(pivotWindow,{pivotWidth:3,minSeparation:5,maxSeparation:60,toleranceAtr:0.5,headHeightAtr:0.5})) {
            const confirmedAt=event.confirmedAt+pivotWindowOffset;
            const points=event.points.map((point)=>({...point,index:point.index+pivotWindowOffset,confirmedAt:point.confirmedAt+pivotWindowOffset}));
            sampler.add(event.id.replace(/_/g,'-'),exampleWindow(item.symbol,history,event.startIndex+pivotWindowOffset,confirmedAt,event.type,points,{neckline:event.neckline,target:event.target,invalidation:event.invalidation,confirmedAt:history[confirmedAt].date}));
        }
        for(const line of buildLineFeaturesAt(item.symbol,history,history.length-1)) {
            const id=line.line_type.startsWith('trendline_')?'trendline-log':line.line_type==='parallel_channel'?'parallel-channel':['horizontal_support_zone','horizontal_resistance_zone'].includes(line.line_type)?'swing-cluster-zones':null;
            if(!id) continue;
            const points=line.geometry.anchors?.length?line.geometry.anchors:[{index:history.length-1,price:line.geometry.value,type:line.line_type}];
            sampler.add(id,exampleWindow(item.symbol,history,points[0].index,history.length-1,line.line_type,points,{value:line.geometry.value,slopeAtrPerBar:line.geometry.slope_atr_per_bar,touches:line.geometry.touch_count,fitErrorLog:line.geometry.fit_error_log,confirmedAt:line.detector.confirmed_at,source:'causal_trade_line_engine'}));
        }
        for (const endpoint of sampleEndpoints(history.length, item.symbol)) {
        const bars = history.slice(0, endpoint + 1);
        windowsScanned++;
        const endpointIndex=bars.length-1;
        const last=endpointIndex;
        const fractals = patterns.findConfirmedPivots(bars, 3);
        for (const type of ['high','low']) for (const point of fractals[type].filter((value)=>value&&value.confirmedAt===endpointIndex)) sampler.add('fractal-pivot-nbar', exampleWindow(item.symbol,bars,point.index,point.confirmedAt,'fractal_pivot',[{...point,type}],{confirmedAt:bars[point.confirmedAt].date}));
        for (const [mode,threshold,id] of [['percent',0.05,'zigzag-percent'],['atr',2,'zigzag-atr']]) for (const point of detectors.detectZigZag(bars,{mode,threshold}).filter((value)=>value.confirmedAt===endpointIndex)) sampler.add(id,exampleWindow(item.symbol,bars,point.index,point.confirmedAt,`zigzag_${mode}`,[point]));
        const structureEvents = detectors.detectStructure(bars).events.filter((event)=>event.confirmedAt===endpointIndex);
        for (const event of structureEvents) {
            const id = ({ higher_high:'higher-high', lower_high:'lower-high', higher_low:'higher-low', lower_low:'lower-low', bos_candidate:'bos', choch_candidate:'choch' })[event.id];
            if (id) sampler.add(id,exampleWindow(item.symbol,bars,event.previousIndex ?? event.index,event.confirmedAt,event.id,[event]));
        }
        for (const gap of detectors.detectGaps(bars).filter((event)=>event.index===endpointIndex)) {
            const example=exampleWindow(item.symbol,bars,gap.index,gap.index,gap.type,gap.points);
            sampler.add(gap.type==='gap_up'?'gap-up':'gap-down',example);
            sampler.add('gap-levels',example);
        }
        for(const event of detectors.detectIslandReversals(bars).filter((value)=>value.confirmedAt===endpointIndex)) sampler.add('island-reversal',exampleWindow(item.symbol,bars,event.startIndex,event.endIndex,event.id,[{index:event.startIndex,price:event.islandLow,type:'island low'},{index:event.endIndex,price:event.islandHigh,type:'island high'}],{direction:event.direction,confirmedAt:bars[event.confirmedAt].date}));
        for(const event of detectors.detectGapPatternCandidates(bars).filter((value)=>value.confirmedAt===endpointIndex)) sampler.add('gap-breakaway-runaway-exhaustion',exampleWindow(item.symbol,bars,event.gapIndex,event.confirmedAt,event.kind,event.points||[],{direction:event.direction,gapSizeAtr:event.gapSizeAtr,filledAt:event.filledAt,confirmedAt:bars[event.confirmedAt].date}));
        for (const event of patterns.detectDoubleTopsAndBottoms(bars,{pivotWidth:3,minSeparation:5,maxSeparation:60}).filter((value)=>value.confirmIndex===endpointIndex)) {
            const id=event.type==='double_top'?'double-top':'double-bottom';
            sampler.add(id,exampleWindow(item.symbol,bars,event.firstPivotIndex,event.confirmIndex,event.type,[{index:event.firstPivotIndex,price:event.peak},{index:event.confirmIndex,price:event.neckline}],{target:event.target,invalidation:event.invalidation,confirmedAt:bars[event.confirmIndex].date}));
        }
        for (const event of detectors.detectTriangles(bars)) {
            const id=event.type.replace(/_/g,'-');
            sampler.add(id,exampleWindow(item.symbol,bars,event.startIndex,event.endIndex,event.type,event.points,{confirmedAt:bars[event.confirmedAt].date}));
        }
        for(const event of detectors.detectRangeBreakouts(bars).filter((value)=>value.confirmedAt===endpointIndex)) sampler.add(event.id.replace(/_/g,'-'),exampleWindow(item.symbol,bars,event.startIndex,event.endIndex,event.type,event.points||event.channel?.center||[],{breakoutLevel:event.breakoutLevel,target:event.target,invalidation:event.invalidation,confirmedAt:bars[event.confirmedAt].date}));
        for (const zone of detectors.clusterHorizontalLevels(bars)) sampler.add(zone.side==='support'?'swing-cluster-zones':'swing-cluster-zones',exampleWindow(item.symbol,bars,zone.anchors[0].index,zone.anchors.at(-1).index,`${zone.side}_zone`,zone.anchors,{value:zone.price,lower:zone.lower,upper:zone.upper,touches:zone.touches,confirmedAt:bars[zone.confirmedAt].date}));
        for(const event of detectors.detectRoleReversals(bars).filter((value)=>value.confirmedAt===endpointIndex)) sampler.add('role-reversal',exampleWindow(item.symbol,bars,event.pivotIndex,event.confirmedAt,event.id,[{index:event.pivotIndex,price:event.price,type:'prior pivot'},{index:event.breakoutIndex,price:event.price,type:'breakout'},{index:event.retestIndex,price:event.price,type:'retest'}],{confirmedAt:bars[event.confirmedAt].date}));
        for(const event of detectors.detectSupplyDemandZones(bars).filter((value)=>value.confirmedAt===endpointIndex)) sampler.add('supply-demand-zones',exampleWindow(item.symbol,bars,event.baseIndex,event.confirmedAt,event.id,[{index:event.baseIndex,price:event.lower,type:'zone lower'},{index:event.baseIndex,price:event.upper,type:'zone upper'}],{status:event.status,invalidationIndex:event.invalidationIndex,caveat:event.caveat}));
        for(const event of detectors.detectOrderBlocks(bars).filter((value)=>value.confirmedAt===endpointIndex)) sampler.add('order-blocks',exampleWindow(item.symbol,bars,event.baseIndex,event.confirmedAt,event.id,[{index:event.baseIndex,price:event.lower,type:'zone lower'},{index:event.baseIndex,price:event.upper,type:'zone upper'}],{status:event.status,invalidationIndex:event.invalidationIndex,caveat:event.caveat}));
        const channel=detectors.regressionChannel(bars,{period:60,scale:'linear'});
        if(channel.status==='available') sampler.add('regression-channel',exampleWindow(item.symbol,bars,bars.length-60,bars.length-1,'regression_channel',[...channel.center,...channel.upper,...channel.lower],{slope:channel.slope,sigma:channel.sigma}));
        const logChannel=detectors.regressionChannel(bars,{period:60,scale:'log'});
        if(logChannel.status==='available') sampler.add('standard-error-bands',exampleWindow(item.symbol,bars,bars.length-60,bars.length-1,'log_regression_channel',[...logChannel.center,...logChannel.upper,...logChannel.lower],{slope:logChannel.slope,sigma:logChannel.sigma}));
        const fib=structure.fibonacciFromConfirmedSwings(bars);
        if(fib.status==='available') {
            const anchors=[{index:fib.anchor.low.index,price:fib.anchor.low.price},{index:fib.anchor.high.index,price:fib.anchor.high.price}];
            sampler.add('fibonacci-retracement',exampleWindow(item.symbol,bars,fib.anchor.low.index,bars.length-1,'fibonacci_retracement',anchors,{levels:fib.retracement,confirmedAt:bars[fib.anchor.usableAt].date}));
            sampler.add('fibonacci-extension',exampleWindow(item.symbol,bars,fib.anchor.low.index,bars.length-1,'fibonacci_extension',anchors,{levels:fib.extension,confirmedAt:bars[fib.anchor.usableAt].date}));
        }
        const abc=detectors.fibonacciAbcProjection(bars);
        if(abc.status==='available') sampler.add('fibonacci-abc-projection',exampleWindow(item.symbol,bars,abc.anchors[0].index,last,'fibonacci_abc_projection',abc.anchors,{retracement:abc.retracement,levels:abc.levels,confirmedAt:bars[abc.confirmedAt].date}));
        const timeZones=detectors.fibonacciTimeZones(bars);
        if(timeZones.status==='available') sampler.add('fibonacci-time-zones',exampleWindow(item.symbol,bars,timeZones.anchors[0].index,last,'fibonacci_time_zones',timeZones.anchors,{projectedZones:timeZones.zones,interval:timeZones.interval,confirmedAt:bars[timeZones.confirmedAt].date}));
        const fibClusters=detectors.fibonacciClusters(bars);
        for(const cluster of fibClusters.slice(0,3)) sampler.add('fibonacci-clusters',exampleWindow(item.symbol,bars,cluster.components[0]?.from.index??last,last,'fibonacci_confluence_cluster',cluster.components.map((component)=>({index:component.to.index,price:component.price,ratio:component.ratio})),{price:cluster.price,lower:cluster.lower,upper:cluster.upper,confluence:cluster.confluence,confirmedAt:bars[cluster.confirmedAt].date}));
        for(const event of detectors.detectHarmonicCandidates(bars).filter((value)=>value.confirmedAt===endpointIndex)) sampler.add(event.id.replace(/_/g,'-'),exampleWindow(item.symbol,bars,event.points[0].index,event.points.at(-1).index,event.id,event.points,{ratios:event.ratios,tolerance:event.tolerance,confirmedAt:bars[event.confirmedAt].date}));
        const prev=detectors.previousLevels(bars);
        for(const level of prev) if(level.status==='available') sampler.add(`prior-high-low-${level.period}`,exampleWindow(item.symbol,bars,bars.length-level.period-1,bars.length-1,`prior_${level.period}_bar_range`,[{index:bars.length-1,price:level.high,type:'high'},{index:bars.length-1,price:level.low,type:'low'}]));
        if(bars.length>1) sampler.add('previous-day-levels',exampleWindow(item.symbol,bars,bars.length-2,bars.length-1,'previous_day_levels',[{index:bars.length-1,price:bars.at(-2).high,type:'high'},{index:bars.length-1,price:bars.at(-2).low,type:'low'}]));
        const completedWeeks=structure.aggregateCompletedWeeks(bars);
        if(completedWeeks.length>3) {
            const weeklyPivots=patterns.findConfirmedPivots(completedWeeks,2);
            for(const type of ['high','low']) for(const point of weeklyPivots[type].filter(Boolean)) sampler.add('weekly-completed-swings',exampleWindow(item.symbol,bars,Math.max(0,bars.length-252),bars.length-1,'weekly_completed_swing',[{weekIndex:point.index,weekDate:completedWeeks[point.index].date,price:point.price,type,confirmedAt:completedWeeks[point.confirmedAt]?.date||null}]));
            const priorWeek=completedWeeks.at(-2);
            if(priorWeek) sampler.add('previous-week-levels',exampleWindow(item.symbol,bars,bars.length-15,bars.length-1,'previous_week_levels',[{index:bars.length-1,price:priorWeek.high,type:'high'},{index:bars.length-1,price:priorWeek.low,type:'low'}],{weekEnd:priorWeek.date}));
        }
        const atrSeries=indicators.atr(bars,14),currentAtr=atrSeries.at(-1),close=bars[last].close;
        if(currentAtr>0) {
            const vwap=detectors.approximateDailyAnchoredVwap(bars,Math.max(0,bars.length-120));
            if(vwap.value!=null) sampler.add('anchored-vwap-daily',exampleWindow(item.symbol,bars,Math.max(0,bars.length-120),last,'daily_anchored_vwap',[{index:last,price:vwap.value}],{approximation:vwap.caveat}));
            sampler.add('atr-channel',exampleWindow(item.symbol,bars,Math.max(0,last-20),last,'atr_channel',[{index:last,price:close,type:'center'},{index:last,price:close+2*currentAtr,type:'upper'},{index:last,price:close-2*currentAtr,type:'lower'}],{atr14:currentAtr,multiplier:2}));
            const zones=detectors.clusterHorizontalLevels(bars,{toleranceAtr:1,minTouches:1});
            for(const zone of zones) sampler.add('atr-width-zones',exampleWindow(item.symbol,bars,zone.anchors[0].index,last,'atr_width_zone',zone.anchors,{value:zone.price,lower:zone.lower,upper:zone.upper,touches:zone.touches}));
            const kde=detectors.kdeLevelPeaks(bars);
            if(kde.status==='available') for(const peak of kde.peaks.slice(0,3)) sampler.add('kde-level-peaks',exampleWindow(item.symbol,bars,peak.anchors[0]?.index??last,last,'kde_level_peak',peak.anchors,{price:peak.price,density:peak.density,bandwidth:peak.bandwidth,touches:peak.touches,side:peak.side,confirmedAt:bars[peak.confirmedAt].date}));
            const volumeZones=detectors.dailyVolumeWeightedZones(bars);
            for(const zone of volumeZones.zones) sampler.add('daily-volume-zones',exampleWindow(item.symbol,bars,Math.max(0,last-59),last,'daily_volume_weighted_zone',[{index:last,price:zone.price,type:'approximate volume bin'}],{lower:zone.lower,upper:zone.upper,weightedVolume:zone.weightedVolume,binWidth:volumeZones.binWidth,caveat:volumeZones.caveat}));
            const roundLevel=roundNumberCandidate(close);
            sampler.add('round-number-levels',exampleWindow(item.symbol,bars,Math.max(0,last-20),last,'round_number_levels',[{index:last,price:roundLevel.price}],{step:roundLevel.step,side:roundLevel.side}));
        }
        for(const period of ['daily','weekly','monthly']) {
            const periodPivots=detectors.periodPivotFamilies(bars,period,{asOfDate:bars.at(-1).date});
            if(periodPivots.status!=='available') continue;
            for(const family of ['classic','woodie','camarilla','fibonacci','demark']) {
                const result=periodPivots.families[family], startDate=result.sourcePeriodStartDate||bars.at(-1).date;
                const startIndex=Math.max(0,bars.findIndex((bar)=>bar.date>=startDate));
                sampler.add(`pivot-${family}-${period}`,exampleWindow(item.symbol,bars,startIndex,last,`${family}_${period}_pivots`,Object.entries(result.levels).map(([name,price])=>({index:last,price,type:name})),{sourcePeriodStartDate:result.sourcePeriodStartDate,sourcePeriodEndDate:result.sourcePeriodEndDate,confirmedAt:result.confirmedAtDate,currentPeriodOpen:periodPivots.currentPeriodOpen,currentPeriodOpenDate:periodPivots.currentPeriodOpenDate}));
            }
        }
        const previousMonth=detectors.previousPeriodLevels(bars,'monthly',{asOfDate:bars.at(-1).date});
        if(previousMonth.status==='available') sampler.add('previous-month-levels',exampleWindow(item.symbol,bars,Math.max(0,bars.findIndex((bar)=>bar.date>=previousMonth.sourcePeriodStartDate)),last,'previous_month_levels',[{index:last,price:previousMonth.high,type:'high'},{index:last,price:previousMonth.low,type:'low'}],{sourcePeriodStartDate:previousMonth.sourcePeriodStartDate,sourcePeriodEndDate:previousMonth.sourcePeriodEndDate,confirmedAt:previousMonth.confirmedAtDate}));
        const closes=bars.map((bar)=>bar.close),boll=indicators.bollingerBands(closes),squeeze=indicators.squeeze(boll);
        if(boll.middle[last]!=null) {
            if(squeeze.on[last]===true) sampler.add('bollinger-squeeze',exampleWindow(item.symbol,bars,Math.max(0,last-120),last,'bollinger_squeeze',[{index:last,width:indicators.bandWidthPercent(boll)[last],threshold:squeeze.threshold[last],on:squeeze.on[last]}]));
        }
        const donchian=indicators.donchian(bars),keltner=indicators.keltner(bars),supertrend=indicators.supertrend(bars),sar=indicators.parabolicSar(bars),rv=indicators.realizedVolatility(closes);
        if(donchian.upper[last]!=null) sampler.add('donchian-channel',exampleWindow(item.symbol,bars,last-20,last,'donchian_channel',[{index:last,price:donchian.upper[last],type:'upper'},{index:last,price:donchian.lower[last],type:'lower'}]));
        if(keltner.middle[last]!=null) sampler.add('keltner-channel',exampleWindow(item.symbol,bars,last-20,last,'keltner_channel',[{index:last,price:keltner.upper[last],type:'upper'},{index:last,price:keltner.middle[last],type:'middle'},{index:last,price:keltner.lower[last],type:'lower'}]));
        if(supertrend.line[last]!=null) sampler.add('supertrend',exampleWindow(item.symbol,bars,last-20,last,'supertrend',[{index:last,price:supertrend.line[last],direction:supertrend.direction[last]}]));
        if(sar[last]!=null) sampler.add('parabolic-sar',exampleWindow(item.symbol,bars,last-20,last,'parabolic_sar',[{index:last,price:sar[last]}]));
        const shortVol=indicators.realizedVolatility(closes,10).at(-1),longVol=rv.at(-1);
        if(isVolatilityContraction(shortVol,longVol)) sampler.add('volatility-contraction',exampleWindow(item.symbol,bars,last-40,last,'volatility_contraction',[{index:last,shortVolatility:shortVol,longVolatility:longVol,ratio:longVol?shortVol/longVol:null}]));
        const wyckoff=detectors.detectWyckoffCandidates(bars);
        for(const event of wyckoff.filter((value)=>value.index===endpointIndex)) sampler.add(event.id==='spring_candidate'?'wyckoff-spring':'wyckoff-upthrust',exampleWindow(item.symbol,bars,Math.max(0,event.index-20),event.index,event.id,[{index:event.index,price:event.boundary,type:event.id}],{closeLocation:event.closeLocation}));
        const strength=detectors.detectStructure(bars).pivots.filter((point)=>point.confirmedAt===endpointIndex);
        for(const point of strength) sampler.add('swing-strength',exampleWindow(item.symbol,bars,point.index,point.confirmedAt,'swing_strength',[{...point,strengthAtr:currentAtr?(point.price-close)/currentAtr:null}]));
        const ha=indicators.heikinAshi(bars).at(-1); sampler.add('heikin-ashi',exampleWindow(item.symbol,bars,bars.length-20,bars.length-1,'heikin_ashi',[{index:bars.length-1,...ha}]));
        const ichi=indicators.ichimoku(bars), ix=bars.length-1;
        if(ichi.tenkan[ix]!=null) sampler.add('ichimoku-cloud',exampleWindow(item.symbol,bars,ix-52,ix,'ichimoku',[{index:ix,tenkan:ichi.tenkan[ix],kijun:ichi.kijun[ix],spanA:ichi.spanA[ix],spanB:ichi.spanB[ix]}]));
        const atr=currentAtr;
        if(atr>0) {
            const pnf=detectors.closeOnlyPointFigure(bars,{boxSize:atr,reversalBoxes:3});
            if(pnf.columns.length) sampler.add('point-and-figure-close-only',exampleWindow(item.symbol,bars,bars.length-60,bars.length-1,'close_only_point_figure',pnf.columns.slice(-4).map((column)=>({direction:column.direction,boxes:column.boxes,startIndex:column.startIndex,endIndex:column.endIndex})),{boxSize:atr,caveat:pnf.caveat}));
        }
        const benchmarkIndex=bars.length-1;
        const lineFeatures=require('../../services/ta/tradeLines/engine').buildLineFeaturesAt(item.symbol,bars,benchmarkIndex);
        for(const feature of lineFeatures) {
            const type=feature.line_type;
            const ids=type==='trendline_support'||type==='trendline_resistance'?['trendline-wick','trendline-log']:type==='parallel_channel'?['parallel-channel']:type==='horizontal_support_zone'||type==='horizontal_resistance_zone'?['swing-cluster-zones']:[];
            for(const id of ids) sampler.add(id,exampleWindow(item.symbol,bars,feature.geometry.anchors?.[0]?.index??benchmarkIndex,benchmarkIndex,type,feature.geometry.anchors||[],{value:feature.geometry.value,strength:feature.geometry.strength,status:feature.geometry.status,confirmedAt:feature.detector.confirmed_at}));
        }
        if(windowsScanned%100===0) process.stderr.write(`Scanned ${windowsScanned} sampled historical windows across ${symbolsScanned}/${records.length} symbols for examples\n`);
        }
    }
    const sourceHash=sha256(records.filter((item)=>item.status==='verified').map((item)=>`${item.symbol}:${item.checksum}`).join('\n'));
    const gallery=sampler.result(sourceHash,symbolsScanned,windowsScanned);
    writeJson(GALLERY_FILE,gallery);
    process.stdout.write(`Wrote ${path.relative(ROOT,GALLERY_FILE)}; ${symbolsScanned} symbols, ${Object.keys(gallery.examples).length} detector IDs with examples.\n`);
    return gallery;
}

function markdown(entry) {
    const status=entry.implementation_status==='implemented'?'Implemented':'Documented only';
    const benchmark=entry.benchmark?.method==='seeded_random_walk_harmonic_false_positive_audit'?`Seeded random-walk audit only: ${entry.benchmark.falsePositiveCandidates} candidate false positives in ${entry.benchmark.windows} windows; false-positive candidates per 1,000 bars ${fmt(entry.benchmark.falsePositivesPer1000Bars)}; recall/precision were not measured.`:entry.benchmark?.method==='predeclared_fibonacci_vs_matched_random_level_reaction_audit'?`Predeclared historical reaction audit through ${entry.benchmark.dataCutoff}; ${entry.benchmark.completedSwingGroups} swing groups. The three ratios and q-values are in the report linked from the catalog index.`:entry.benchmark?`Recall ${fmt(entry.benchmark.recall)}; precision ${entry.benchmark.precision==null?'not estimable (zero detections)':fmt(entry.benchmark.precision)}; false positives/1,000 bars ${fmt(entry.benchmark.falsePositivesPer1000Bars)}; prefix repaint rate ${fmt(entry.benchmark.prefixRepaintRate)}.`:'Not measured for this individual item.';
    const example=entry.worked_example?.status==='available'?`Local gallery: \`${entry.worked_example.path}\` (${entry.worked_example.count} seeded examples).`:`Example status: ${entry.worked_example?.status||'not generated'}.`;
    return `# ${entry.name_en}\n\n**ชื่อภาษาไทย:** ${entry.name_th}\n\n**สถานะ:** ${status}${entry.reliability_flag?` (${entry.reliability_flag})`:''}\n\n**นิยาม:** ${entry.definition}\n\n**คำอธิบาย:** ${entry.definition_th}\n\n**วิธีวาด/คำนวณ:** ${entry.how_drawn_th}\n\n**การอ่านเชิงวิชาชีพ:** ${entry.professional_reading_th}\n\n**กฎจุดยึด:** ${entry.anchor_rules}\n\n**เกณฑ์ใช้ได้:** ${entry.validity_rules}\n\n**การยืนยัน:** ${entry.confirmation_rules}\n\n**การยกเลิก:** ${entry.invalidation_rules}\n\n**พารามิเตอร์:** \`${JSON.stringify(entry.parameters)}\`\n\n**ความเป็นปรนัย:** ${entry.subjectivity}; **ข้อมูล:** ${entry.data_needed}; **repaint:** ${entry.repaint_behavior}\n\n**ข้อผิดพลาดที่พบบ่อย:** ${entry.common_mistakes_th}\n\n**ข้อจำกัด:** ${entry.failure_modes_th}${entry.implementation_reason?`\n\n**เหตุผลที่ยังไม่ implement:** ${entry.implementation_reason}`:''}\n\n**ผล synthetic benchmark:** ${benchmark}\n\n**ตัวอย่าง:** ${example}\n\n**Sources:** ${entry.sources.map((id)=>`\`${id}\``).join(', ')}\n\nตัวเลข benchmark วัดการจำแนก geometry บนข้อมูลสังเคราะห์เท่านั้น ไม่ใช่ความน่าเชื่อถือในตลาด.\n`;
}
function fmt(value) { return value == null || !Number.isFinite(Number(value)) ? 'not available' : `${(Number(value)*100).toFixed(2)}%`; }

function generateDocs() {
    const benchmark=fs.existsSync(BENCHMARK_FILE)?readJson(BENCHMARK_FILE):null;
    const gallery=fs.existsSync(GALLERY_FILE)?readJson(GALLERY_FILE):null;
    const fibonacciReport=fs.existsSync(path.join(DATA,'fibonacci-reaction-report.json'))?readJson(path.join(DATA,'fibonacci-reaction-report.json')):null;
    const realById=Object.fromEntries((benchmark?.realBarBackgrounds?.detectors||[]).map((row)=>[row.id,row]));
    const fibAudit=fibonacciReport?{method:fibonacciReport.method,dataCutoff:fibonacciReport.dataCutoff,completedSwingGroups:fibonacciReport.completedSwingGroups,results:fibonacciReport.results}:null;
    const benchmarkById=Object.fromEntries([...(benchmark?.synthetic?.detectors||[]).map((row)=>[row.id,{...row,realBarBackground:realById[row.id]||null}]),...(benchmark?.harmonicRandomWalk?.detectors||[]).map((row)=>[row.id.replace(/_/g,'-'),{...row,method:benchmark.harmonicRandomWalk.method}]),...(fibAudit? [['matched-random-fibonacci-test',fibAudit]]:[])]);
    const catalog=buildCatalog({benchmark:benchmarkById});
    const sourceLog=readJson(path.join(ROOT,'knowledge-base/technical-analysis/sources.json'));
    const sourceIds=new Set(sourceLog.sources.map((source)=>source.id));
    for(const entry of catalog) {
        const missing=entry.sources.filter((id)=>!sourceIds.has(id));
        if(missing.length) throw new Error(`${entry.id} references unknown sources: ${missing.join(', ')}`);
        const samples=gallery?.examples?.[entry.id]||[];
        entry.worked_example=samples.length?{status:'available',path:'data/ta/catalog-gallery.json',count:samples.length,selection:'fixed-seed reservoir'}:{status:entry.implementation_status==='implemented'?'no_positive_real_examples_found':'not_applicable_documented_only',path:'data/ta/catalog-gallery.json',count:0};
        const destination=path.join(CATALOG_DIR,entry.family,`${entry.id}.json`);
        writeJson(destination,entry);
        fs.writeFileSync(destination.replace(/\.json$/i,'.md'),markdown(entry));
    }
    writeJson(path.join(CATALOG_DIR,'catalog-index.json'),{schemaVersion:1,generatedAt:new Date().toISOString(),sourceLog:'knowledge-base/technical-analysis/sources.json',benchmarkPath:benchmark?'data/ta/catalog-benchmark.json':null,fibonacciReactionPath:fibonacciReport?'data/ta/fibonacci-reaction-report.json':null,galleryPath:gallery?'data/ta/catalog-gallery.json':null,count:catalog.length,coverage:{implemented:catalog.filter((item)=>item.implementation_status==='implemented').length,documentedOnly:catalog.filter((item)=>item.implementation_status==='documented_only').length,lowReliability:catalog.filter((item)=>item.reliability_flag==='low_reliability').length},items:catalog.map((item)=>({id:item.id,name_en:item.name_en,name_th:item.name_th,family:item.family,path:path.relative(CATALOG_DIR,path.join(CATALOG_DIR,item.family,`${item.id}.json`)).replace(/\\/g,'/'),implementation_status:item.implementation_status,implementation_reason:item.implementation_reason||null,reliability_flag:item.reliability_flag||null,subjectivity:item.subjectivity,data_needed:item.data_needed,repaint_behavior:item.repaint_behavior,sourceIds:item.sources,benchmark:item.benchmark||null,worked_example:item.worked_example}))});
    fs.writeFileSync(path.join(CATALOG_DIR,'README.md'),`# Technical analysis detector catalog\n\nGenerated from \`services/ta/catalog/registry.js\` by \`node scripts/ta-data/catalog.js generate\`.\n\n- Total catalog entries: ${catalog.length}\n- Implemented: ${catalog.filter((item)=>item.implementation_status==='implemented').length}\n- Documented only: ${catalog.filter((item)=>item.implementation_status==='documented_only').length}\n- Low-reliability flags: ${catalog.filter((item)=>item.reliability_flag==='low_reliability').length}\n- Benchmark: ${benchmark?'seeded synthetic injection; see catalog-index.json':'not run'}\n- Real example gallery: ${gallery?'fixed-seed sample from existing local daily data; see data/ta/catalog-gallery.json':'not generated'}\n\nEvery benchmark number describes synthetic geometry recognition. It is not a measured market edge. Every historical example is descriptive and carries the caveat stored in the local gallery.\n`);
    process.stdout.write(`Generated ${catalog.length} JSON/Markdown catalog pairs (${catalog.filter((item)=>item.implementation_status==='implemented').length} implemented, ${catalog.filter((item)=>item.implementation_status==='documented_only').length} documented-only).\n`);
}

const command=process.argv[2]||'generate';
if(command==='benchmark') runBenchmark();
else if(command==='gallery') buildGallery();
else if(command==='generate') generateDocs();
else throw new Error('Usage: node scripts/ta-data/catalog.js <benchmark|gallery|generate>');
