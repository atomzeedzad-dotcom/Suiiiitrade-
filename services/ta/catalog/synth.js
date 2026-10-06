'use strict';

const { detectChartPatterns, detectGaps, detectHarmonicCandidates, detectTriangles, detectZigZag } = require('./detectors');
const { findConfirmedPivots } = require('../patterns');
const { atr } = require('../indicators');

function seededRandom(seed) {
    let state = Number(seed) >>> 0;
    return () => { state = (1664525 * state + 1013904223) >>> 0; return state / 4294967296; };
}

function makeBackground({ seed = 20261002, length = 120, noise = 0.025, startPrice = 100, gapProbability = 0.02, gapScale = 0.03, dateStart = '2020-01-01' } = {}) {
    const random = seededRandom(seed), bars = [];
    let close = startPrice;
    const start = new Date(`${dateStart}T00:00:00Z`);
    for (let i = 0; i < length; i++) {
        const gap = random() < gapProbability ? (random() < 0.5 ? -1 : 1) * gapScale : 0;
        const open = close * (1 + gap);
        close = Math.max(1, open * Math.exp((random() + random() + random() + random() - 2) * noise));
        const high = Math.max(open, close) * (1 + random() * noise * 0.35);
        const low = Math.min(open, close) * (1 - random() * noise * 0.35);
        const date = new Date(start.getTime() + i * 86400000).toISOString().slice(0, 10);
        bars.push({ date, open, high, low, close, volume: Math.round(100000 + random() * 900000) });
    }
    return bars;
}

function replaceBar(bars, index, close, high, low) {
    const previousClose = index ? bars[index - 1].close : close;
    const open = previousClose;
    bars[index] = { ...bars[index], open, high: Math.max(high, open, close), low: Math.min(low, open, close), close };
}

function injectPattern(background, type, { start = 24, length = 56, scale = 1, timeWarp = 1 } = {}) {
    const bars = background.map((bar) => ({ ...bar }));
    const end = Math.min(bars.length - 2, start + length);
    if (type === 'ascending_triangle' || type === 'descending_triangle' || type === 'symmetrical_triangle' || type === 'rising_wedge' || type === 'falling_wedge') {
        const count = Math.max(8, end - start), anchor = Math.max(1, bars[start]?.close || 100), amplitude = anchor * 0.09 * scale;
        const baseHigh = anchor + amplitude, baseLow = anchor - amplitude;
        const highSlope = type === 'ascending_triangle' ? 0 : type === 'descending_triangle' || type === 'symmetrical_triangle' || type === 'falling_wedge' ? -amplitude * 0.018 : amplitude * 0.018;
        const lowSlope = type === 'ascending_triangle' || type === 'symmetrical_triangle' || type === 'rising_wedge' ? amplitude * 0.018 : 0;
        const cycleLength = Math.max(6, Math.round(8 * timeWarp));
        for (let j = 0; j < count; j++) {
            const i = start + j, phase = j % cycleLength, cycle = Math.floor(j / cycleLength);
            const top = baseHigh + highSlope * j, floor = baseLow + lowSlope * j;
            if (phase <= 3) {
                const close = floor + (top - floor) * ((phase + 1) / 5);
                const high = phase === 3 ? top : Math.min(top - amplitude * 0.01, close + amplitude * 0.07);
                const low = Math.max(floor + amplitude * 0.01, close - amplitude * 0.07);
                replaceBar(bars, i, close, high, low);
            } else {
                const step = (phase - 3) / 5;
                const close = top - (top - floor) * step;
                const high = Math.max(close + amplitude * 0.07, top - amplitude * 0.01);
                const low = phase === cycleLength - 1 ? floor : Math.max(floor + amplitude * 0.01, close - amplitude * 0.07);
                replaceBar(bars, i, close, high, low);
            }
            void cycle;
        }
    } else if (type === 'double_top') {
        const anchor=bars[start]?.close||100, amplitude=anchor*0.1*scale;
        const points = [[0, anchor], [8, anchor+amplitude], [16, anchor-amplitude*0.1], [25, anchor+amplitude*0.95], [34, anchor-amplitude*0.1], [42, anchor-amplitude*0.65], [48, anchor-amplitude*0.45]];
        for (let p = 0; p < points.length - 1; p++) {
            const [a, pa] = points[p], [b, pb] = points[p + 1];
            for (let j = a; j <= b && start + j < bars.length; j++) {
                const close = pa + (pb - pa) * (j - a) / Math.max(1, b - a);
                const high = close + (j === 8 || j === 25 ? amplitude * 0.05 : amplitude * 0.04), low = close - amplitude * 0.04;
                replaceBar(bars, start + j, close, high, low);
            }
        }
    } else if (type === 'double_bottom') {
        const anchor=bars[start]?.close||100, amplitude=anchor*0.1*scale;
        const points = [[0, anchor], [8, anchor-amplitude], [16, anchor+amplitude*0.1], [25, anchor-amplitude*0.95], [34, anchor+amplitude*0.1], [42, anchor+amplitude*0.65], [48, anchor+amplitude*0.45]];
        for (let p = 0; p < points.length - 1; p++) {
            const [a, pa] = points[p], [b, pb] = points[p + 1];
            for (let j = a; j <= b && start + j < bars.length; j++) {
                const close = pa + (pb - pa) * (j - a) / Math.max(1, b - a);
                replaceBar(bars, start + j, close, close + amplitude * 0.04, close - (j === 8 || j === 25 ? amplitude * 0.05 : amplitude * 0.04));
            }
        }
    } else if (['triple_top','triple_bottom','head_and_shoulders','inverse_head_and_shoulders'].includes(type)) {
        const anchor = Math.max(1, bars[start]?.close || 100), amplitude = anchor * 0.1 * scale;
        const template = type === 'triple_top'
            ? [[0,0],[8,1],[16,-0.1],[24,1.005],[32,-0.1],[40,0.995],[48,-0.65],[56,-0.5]]
            : type === 'triple_bottom'
                ? [[0,0],[8,-1],[16,0.1],[24,-1.005],[32,0.1],[40,-0.995],[48,0.65],[56,0.5]]
                : type === 'head_and_shoulders'
                    ? [[0,0],[8,1],[16,0.2],[24,1.5],[32,0.2],[40,1.02],[48,0.2],[56,-0.6]]
                    : [[0,0],[8,-1],[16,-0.2],[24,-1.5],[32,-0.2],[40,-1.02],[48,-0.2],[56,0.6]];
        for (let pointIndex = 0; pointIndex < template.length - 1; pointIndex++) {
            const [from, fromRatio] = template[pointIndex], [to, toRatio] = template[pointIndex + 1];
            const fromIndex = Math.round(from * timeWarp), toIndex = Math.round(to * timeWarp);
            for (let j = fromIndex; j <= toIndex && start + j < bars.length; j++) {
                const ratio = fromRatio + (toRatio - fromRatio) * (j - fromIndex) / Math.max(1, toIndex - fromIndex);
                const close = anchor + amplitude * ratio;
                const high = close + amplitude * 0.04, low = close - amplitude * 0.04;
                replaceBar(bars, start + j, close, high, low);
            }
        }
    } else if (type === 'gap_up' || type === 'gap_down') {
        const index = start + Math.floor(length / 2), previous = bars[index - 1];
        const lower = type === 'gap_up' ? previous.high * 1.02 : previous.low * 0.94;
        const upper = type === 'gap_up' ? previous.high * 1.08 : previous.low * 0.98;
        const open = type === 'gap_up' ? upper : lower;
        const close = open * (type === 'gap_up' ? 1.005 : 0.995);
        bars[index] = { ...bars[index], open, close, low: type === 'gap_up' ? lower : close * 0.995, high: type === 'gap_up' ? close * 1.005 : upper, volume: bars[index].volume };
    }
    const exactIndex = type === 'gap_up' || type === 'gap_down' ? start + Math.floor(length / 2) : null;
    const multiPivotEnd = ['triple_top','triple_bottom','head_and_shoulders','inverse_head_and_shoulders'].includes(type) ? start + Math.round(56 * timeWarp) : null;
    const truth={id:type,startIndex:exactIndex??start,endIndex:exactIndex??multiPivotEnd??end,injected:['ascending_triangle','descending_triangle','symmetrical_triangle','rising_wedge','falling_wedge','double_top','double_bottom','triple_top','triple_bottom','head_and_shoulders','inverse_head_and_shoulders','gap_up','gap_down'].includes(type)};
    truth.price=Number(bars[Math.round((truth.startIndex+truth.endIndex)/2)]?.close);
    return { bars, truth };
}

function detectionsFor(id, bars, options = {}) {
    if (id.endsWith('triangle') || id.endsWith('wedge')) return detectTriangles(bars, options).filter((item) => item.type === id);
    if (['double_top','double_bottom','triple_top','triple_bottom','head_and_shoulders','inverse_head_and_shoulders'].includes(id)) return detectChartPatterns(bars, options).filter((item) => item.type === id);
    if (id === 'gap_up' || id === 'gap_down') return detectGaps(bars, options).filter((item) => item.type === id);
    return [];
}

function overlaps(detection, truth) {
    const a0 = Number(detection.startIndex ?? detection.index), a1 = Number(detection.endIndex ?? detection.index);
    const overlap = Math.max(0, Math.min(a1, truth.endIndex) - Math.max(a0, truth.startIndex) + 1);
    const union = Math.max(a1, truth.endIndex) - Math.min(a0, truth.startIndex) + 1;
    return union > 0 && overlap / union >= 0.25;
}

function localization(detection, truth, bars) {
    const detectionStart = Number(detection.startIndex ?? detection.index), detectionEnd = Number(detection.endIndex ?? detection.index);
    if (!Number.isFinite(detectionStart) || !Number.isFinite(detectionEnd)) return null;
    const truthCenter = (truth.startIndex + truth.endIndex) / 2, detectionCenter = (detectionStart + detectionEnd) / 2, errorBars = Math.abs(detectionCenter - truthCenter);
    const centerIndex = Math.max(0, Math.min(bars.length - 1, Math.round(truthCenter))), atrValue = atr(bars, 14)[centerIndex];
    const detectorPrices=(detection.points||[]).map((point)=>Number(point.price)).filter(Number.isFinite),fallbackPrice=Number(detection.neckline??detection.value??detection.level),detectedPrice=detectorPrices.length?mean(detectorPrices):Number.isFinite(fallbackPrice)?fallbackPrice:null;
    return { errorBars, priceErrorAtr: detectedPrice!=null&&Number.isFinite(atrValue)&&atrValue>0?Math.abs(detectedPrice-truth.price)/atrValue:null };
}

function mean(values) { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null; }

function repaintRate(id, bars, finalDetections) {
    const observations = [];
    for (let end = 30; end < bars.length; end += 5) {
        const prefix = bars.slice(0, end + 1), current = detectionsFor(id, prefix);
        for (const item of current) observations.push({ id: item.type, startIndex: item.startIndex ?? item.index, anchorIndices: item.points?.map((point) => point.index) || [] });
    }
    if (!observations.length) return { prefixObservations: 0, changed: 0, rate: 0 };
    let changed = 0;
    for (const item of observations) {
        const match = finalDetections.some((final) => final.type === item.id && (final.startIndex ?? final.index) === item.startIndex && JSON.stringify(final.points?.map((point) => point.index) || []) === JSON.stringify(item.anchorIndices));
        if (!match) changed++;
    }
    return { prefixObservations: observations.length, changed, rate: changed / observations.length };
}

function swingAgreement(bars, { pivotWidth = 3, zigzagThreshold = 0.05, toleranceBars = 3 } = {}) {
    const fractals = findConfirmedPivots(bars, pivotWidth), pivots = [
        ...fractals.high.filter(Boolean).map((point) => ({ ...point, type: 'high' })),
        ...fractals.low.filter(Boolean).map((point) => ({ ...point, type: 'low' }))
    ];
    const zigzag = detectZigZag(bars, { mode: 'percent', threshold: zigzagThreshold });
    let matched = 0;
    for (const point of pivots) if (zigzag.some((candidate) => candidate.type === point.type && Math.abs(candidate.index - point.index) <= toleranceBars)) matched++;
    const union = pivots.length + zigzag.length - matched;
    return { fractalPivots: pivots.length, zigzagPivots: zigzag.length, matchedPivots: matched, intersectionOverUnion: union ? matched / union : null, matchToleranceBars: toleranceBars };
}

function benchmarkSynthetic({ seed = 20261002, repetitions = 30, noiseLevels = [0.01, 0.025, 0.05], length = 120, gapProbability = 0.02, gapScale = 0.03, scaleLevels = [0.75, 1, 1.25], timeWarpLevels = [0.75, 1, 1.25] } = {}) {
    if (!Number.isInteger(repetitions) || repetitions < 1) throw new RangeError('repetitions must be a positive integer');
    const patterns = ['ascending_triangle','descending_triangle','symmetrical_triangle','rising_wedge','falling_wedge','double_top','double_bottom','triple_top','triple_bottom','head_and_shoulders','inverse_head_and_shoulders','gap_up','gap_down'];
    const stats = new Map(patterns.map((id) => [id, { id, truePositive: 0, falseNegative: 0, falsePositive: 0, injected: 0, predicted: 0, totalBars: 0, localizationErrorBars: [], localizationErrorAtr: [], noiseSensitivity: [], scaleSensitivity: Object.fromEntries(scaleLevels.map((value) => [value, { injected: 0, detected: 0 }])), timeWarpSensitivity: Object.fromEntries(timeWarpLevels.map((value) => [value, { injected: 0, detected: 0 }])), parameterSensitivity: [], prefixObservations: 0, prefixChanged: 0 }]));
    let totalBars = 0, seedValue = seed;
    const agreement = { fractalPivots: 0, zigzagPivots: 0, matchedPivots: 0, windows: 0, matchToleranceBars: 3 };
    for (let p = 0; p < patterns.length; p++) {
        const id = patterns[p], row = stats.get(id);
        for (const noise of noiseLevels) {
            let hits = 0, trials = 0;
            for (let rep = 0; rep < repetitions; rep++) {
                const localSeed = (seedValue + p * 100003 + Math.round(noise * 1e6) * 17 + rep) >>> 0;
                const scale = scaleLevels[(rep + p) % scaleLevels.length], timeWarp = timeWarpLevels[(rep * 2 + p) % timeWarpLevels.length];
                const background = makeBackground({ seed: localSeed, length, noise, gapProbability, gapScale });
                const injected = injectPattern(background, id, { start: Math.floor(length * 0.2), length: Math.floor(length * 0.55), scale, timeWarp });
                const asOf = injected.bars.slice(0, injected.truth.endIndex + 1);
                const events = detectionsFor(id, asOf);
                const hit = events.some((event) => overlaps(event, injected.truth));
                row.injected++; row.totalBars += injected.bars.length; totalBars += injected.bars.length; trials++;
                if (hit) { hits++; row.truePositive++; const error=localization(events.find((event)=>overlaps(event,injected.truth)),injected.truth,asOf);if(error){row.localizationErrorBars.push(error.errorBars);if(error.priceErrorAtr!=null)row.localizationErrorAtr.push(error.priceErrorAtr);} } else row.falseNegative++;
                row.predicted += events.length;
                row.falsePositive += events.filter((event) => !overlaps(event, injected.truth)).length;
                const repaint = repaintRate(id, asOf, events);
                row.prefixObservations += repaint.prefixObservations; row.prefixChanged += repaint.changed;
                row.scaleSensitivity[scale].injected++; row.scaleSensitivity[scale].detected += Number(hit);
                row.timeWarpSensitivity[timeWarp].injected++; row.timeWarpSensitivity[timeWarp].detected += Number(hit);
                if (id === patterns[0]) {
                    const swing = swingAgreement(asOf);
                    agreement.fractalPivots += swing.fractalPivots; agreement.zigzagPivots += swing.zigzagPivots; agreement.matchedPivots += swing.matchedPivots; agreement.windows++;
                }
                const parameterTests = id.endsWith('triangle') || id.endsWith('wedge')
                    ? [0.25,0.5,0.8].map((toleranceAtr)=>({pivotWidth:2,toleranceAtr}))
                    : id==='double_top'||id==='double_bottom' ? [0.25,0.5,1].map((toleranceAtr)=>({pivotWidth:3,toleranceAtr}))
                        : ['triple_top','triple_bottom','head_and_shoulders','inverse_head_and_shoulders'].includes(id) ? [0.25,0.5,1].map((toleranceAtr)=>({pivotWidth:3,toleranceAtr,headHeightAtr:0.5}))
                        : [{minimumAtr:0},{minimumAtr:0.25},{minimumAtr:0.5}];
                for(const parameters of parameterTests) {
                    const alternative=detectionsFor(id,asOf,parameters), alternativeHit=alternative.some((event)=>overlaps(event,injected.truth));
                    row.parameterSensitivity.push({noise,scale,timeWarp,...parameters,detected:alternativeHit});
                }
            }
            row.noiseSensitivity.push({ noise, injected: trials, detected: hits, recall: trials ? hits / trials : null });
            for (let rep = 0; rep < repetitions; rep++) {
                const randomWalk = makeBackground({ seed: (seedValue + p * 200003 + Math.round(noise * 1e6) * 31 + rep) >>> 0, length, noise, gapProbability, gapScale });
                const falseEvents = detectionsFor(id, randomWalk);
                row.falsePositive += falseEvents.length; row.predicted += falseEvents.length;
                row.totalBars += randomWalk.length; totalBars += randomWalk.length;
                const repaint = repaintRate(id, randomWalk, falseEvents);
                row.prefixObservations += repaint.prefixObservations; row.prefixChanged += repaint.changed;
                if (id === patterns[0]) {
                    const swing = swingAgreement(randomWalk);
                    agreement.fractalPivots += swing.fractalPivots; agreement.zigzagPivots += swing.zigzagPivots; agreement.matchedPivots += swing.matchedPivots; agreement.windows++;
                }
            }
        }
        seedValue = (seedValue + 1) >>> 0;
    }
    return { schemaVersion: 1, method: 'seeded_synthetic_injection', seed, repetitions, noiseLevels, scaleLevels, timeWarpLevels, gapProbability, gapScale, length, totalBars, crossDetectorAgreement: { methods: ['fractal_pivots_width_3', 'percent_zigzag_5pct'], windows: agreement.windows, fractalPivots: agreement.fractalPivots, zigzagPivots: agreement.zigzagPivots, matchedWithinTolerance: agreement.matchedPivots, matchToleranceBars: agreement.matchToleranceBars, jaccard: agreement.fractalPivots + agreement.zigzagPivots - agreement.matchedPivots ? agreement.matchedPivots / (agreement.fractalPivots + agreement.zigzagPivots - agreement.matchedPivots) : null }, caveat: 'These are synthetic geometry-recognition measurements, not market performance or real-market reliability.', detectors: [...stats.values()].map((row) => ({ ...row, localizationError: { observations: row.localizationErrorBars.length, meanBars: mean(row.localizationErrorBars), meanPriceErrorAtr: mean(row.localizationErrorAtr) }, localizationErrorBars: undefined, localizationErrorAtr: undefined, scaleSensitivity: Object.entries(row.scaleSensitivity).map(([scale, counts]) => ({ scale:Number(scale),...counts,recall:counts.injected?counts.detected/counts.injected:null })),timeWarpSensitivity:Object.entries(row.timeWarpSensitivity).map(([timeWarp,counts])=>({timeWarp:Number(timeWarp),...counts,recall:counts.injected?counts.detected/counts.injected:null})), precisionDenominatorZero: row.predicted === 0, recall: row.injected ? row.truePositive / row.injected : null, precision: row.predicted ? row.truePositive / row.predicted : null, falsePositivesPer1000Bars: row.totalBars ? row.falsePositive * 1000 / row.totalBars : null, prefixRepaintRate: row.prefixObservations ? row.prefixChanged / row.prefixObservations : 0 })) };
}

function benchmarkHarmonicRandomWalk({seed=20261002,repetitions=30,noiseLevels=[0.01,0.03,0.05],length=120,gapProbability=0.02,gapScale=0.03,pivotWidth=3}={}){
    const ids=['harmonic_gartley','harmonic_bat','harmonic_alternate_bat','harmonic_butterfly','harmonic_crab','harmonic_deep_crab'];
    const stats=new Map(ids.map((id)=>[id,{id,windows:0,windowsWithCandidates:0,falsePositiveCandidates:0,totalBars:0}]));
    for(let noiseIndex=0;noiseIndex<noiseLevels.length;noiseIndex++)for(let repetition=0;repetition<repetitions;repetition++){
        const noise=noiseLevels[noiseIndex],bars=makeBackground({seed:(seed+noiseIndex*100003+repetition*101)>>>0,length,noise,gapProbability,gapScale}),events=detectHarmonicCandidates(bars,{pivotWidth}),byId=new Map();
        for(const event of events){if(!byId.has(event.id))byId.set(event.id,0);byId.set(event.id,byId.get(event.id)+1);}
        for(const id of ids){const row=stats.get(id),count=byId.get(id)||0;row.windows++;row.windowsWithCandidates+=Number(count>0);row.falsePositiveCandidates+=count;row.totalBars+=bars.length;}
    }
    const windowsPerDetector=repetitions*noiseLevels.length,totalBarsPerDetector=windowsPerDetector*length;
    return {method:'seeded_random_walk_harmonic_false_positive_audit',seed,repetitions,noiseLevels,length,gapProbability,gapScale,pivotWidth,windowsPerDetector,totalBarsPerDetector,caveat:'No harmonic patterns were injected, so only false-positive candidates on these seeded random walks are measured; recall, precision on injected geometry and real-market reliability remain unknown.',detectors:[...stats.values()].map((row)=>({...row,precision:null,recall:null,falsePositivesPer1000Bars:row.totalBars?row.falsePositiveCandidates*1000/row.totalBars:null,falsePositiveWindowRate:row.windows?row.windowsWithCandidates/row.windows:null}))};
}

function benchmarkRealBackgrounds(windows, { seed = 20261002 } = {}) {
    const patterns = ['ascending_triangle','descending_triangle','symmetrical_triangle','rising_wedge','falling_wedge','double_top','double_bottom','triple_top','triple_bottom','head_and_shoulders','inverse_head_and_shoulders','gap_up','gap_down'];
    const usable = windows.filter((window) => Array.isArray(window.bars) && window.bars.length >= 100 && window.bars.length <= 252);
    const reports = [];
    for (const id of patterns) {
        const stats = { id, truePositive: 0, falseNegative: 0, falsePositive: null, predicted: 0, injected: 0, totalBars: 0, unlabeledBackgroundCandidates: 0, unlabeledInjectedCandidates: 0, localizationErrorBars: [], localizationErrorAtr: [], prefixObservations: 0, prefixChanged: 0, parameterSensitivity: [] };
        for (let i = 0; i < usable.length; i++) {
            const base = usable[i].bars.map((bar) => ({ ...bar }));
            const baseDetections = detectionsFor(id, base);
            stats.unlabeledBackgroundCandidates += baseDetections.length; stats.predicted += baseDetections.length; stats.totalBars += base.length;
            const scale = [0.75,1,1.25][(i + seed) % 3], timeWarp = [0.75,1,1.25][(i * 2 + seed) % 3];
            const injected = injectPattern(base, id, { start: 24, length: 56, scale, timeWarp });
            const asOf = injected.bars.slice(0, injected.truth.endIndex + 1), events = detectionsFor(id, asOf);
            const hit = events.some((event) => overlaps(event, injected.truth));
            stats.injected++; stats.totalBars += injected.bars.length; stats.predicted += events.length;
            if (hit) { stats.truePositive++; const error=localization(events.find((event)=>overlaps(event,injected.truth)),injected.truth,asOf);if(error){stats.localizationErrorBars.push(error.errorBars);if(error.priceErrorAtr!=null)stats.localizationErrorAtr.push(error.priceErrorAtr);} } else stats.falseNegative++;
            stats.unlabeledInjectedCandidates += events.filter((event) => !overlaps(event, injected.truth)).length;
            const repaint = repaintRate(id, asOf, events);
            stats.prefixObservations += repaint.prefixObservations; stats.prefixChanged += repaint.changed;
            stats.parameterSensitivity.push({ symbol: usable[i].symbol || null, scale, timeWarp, detected: hit });
        }
        const unlabeledCandidates = stats.unlabeledBackgroundCandidates + stats.unlabeledInjectedCandidates;
        reports.push({ ...stats, localizationError: { observations: stats.localizationErrorBars.length, meanBars: mean(stats.localizationErrorBars), meanPriceErrorAtr: mean(stats.localizationErrorAtr) }, localizationErrorBars: undefined, localizationErrorAtr: undefined, recall: stats.injected ? stats.truePositive / stats.injected : null, precision: null, precisionDenominatorZero: false, unlabeledCandidates, unlabeledCandidatesPer1000Bars: stats.totalBars ? unlabeledCandidates * 1000 / stats.totalBars : null, falsePositivesPer1000Bars: null, prefixRepaintRate: stats.prefixObservations ? stats.prefixChanged / stats.prefixObservations : 0 });
    }
    return { method: 'real-bar-background_injection', seed, windows: usable.length, totalBarsPerDetector: usable.reduce((sum, item) => sum + item.bars.length, 0), caveat: 'Cached Yahoo-derived daily bars are unlabelled backgrounds: candidate count and injected-geometry recall are descriptive, but precision and false-positive metrics cannot be estimated. 2024–2026 are burned historical data; this is not a clean holdout or a market-performance test.', detectors: reports };
}

module.exports = { benchmarkHarmonicRandomWalk, benchmarkRealBackgrounds, benchmarkSynthetic, detectionsFor, injectPattern, localization, makeBackground, seededRandom, swingAgreement };
