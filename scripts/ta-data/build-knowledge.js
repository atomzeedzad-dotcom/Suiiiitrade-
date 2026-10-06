'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

const SOURCES = {
    fidelityRsi: { title: 'Relative Strength Index (RSI)', publisher: 'Fidelity Learning Center', url: 'https://www.fidelity.com/learning-center/trading-investing/technical-analysis/technical-indicator-guide/RSI', accessed_date: '2026-10-01' },
    fidelityAtr: { title: 'Average True Range (ATR)', publisher: 'Fidelity Learning Center', url: 'https://www.fidelity.com/learning-center/trading-investing/technical-analysis/technical-indicator-guide/atr', accessed_date: '2026-10-01' },
    fidelityDmi: { title: 'Directional Movement Index (DMI)', publisher: 'Fidelity Learning Center', url: 'https://www.fidelity.com/learning-center/trading-investing/technical-analysis/technical-indicator-guide/DMI', accessed_date: '2026-10-01' },
    fidelityMacd: { title: 'MACD', publisher: 'Fidelity Learning Center', url: 'https://www.fidelity.com/learning-center/trading-investing/technical-analysis/technical-indicator-guide/macd', accessed_date: '2026-10-01' },
    fidelityGuide: { title: 'Technical Indicator Guide', publisher: 'Fidelity Learning Center', url: 'https://www.fidelity.com/learning-center/trading-investing/technical-analysis', accessed_date: '2026-10-01' },
    schwabCharts: { title: 'How to Read Stock Charts and Trading Patterns', publisher: 'Charles Schwab', url: 'https://www.schwab.com/learn/story/how-to-read-stock-charts-and-trading-patterns', accessed_date: '2026-10-01' },
    candlesticks: { title: 'Candlesticks and Traditional Chart Analysis', publisher: 'StockCharts ChartSchool', url: 'https://chartschool.stockcharts.com/table-of-contents/chart-analysis/candlestick-charts/candlesticks-and-traditional-chart-analysis', accessed_date: '2026-10-01' },
    indicators: { title: 'Technical Indicators & Overlays', publisher: 'StockCharts ChartSchool', url: 'https://chartschool.stockcharts.com/table-of-contents/technical-indicators-and-overlays', accessed_date: '2026-10-01' },
    overlays: { title: 'Technical Overlays', publisher: 'StockCharts ChartSchool', url: 'https://chartschool.stockcharts.com/table-of-contents/technical-indicators-and-overlays/technical-overlays', accessed_date: '2026-10-01' },
    squeeze: { title: 'Bollinger Band Squeeze', publisher: 'StockCharts ChartSchool', url: 'https://chartschool.stockcharts.com/table-of-contents/trading-strategies-and-models/trading-strategies/bollinger-band-squeeze', accessed_date: '2026-10-01' },
    chartingEasy: { title: "John Murphy's Charting Made Easy eBook", publisher: 'StockCharts ChartSchool', url: 'https://chartschool.stockcharts.com/table-of-contents/overview/john-murphys-charting-made-easy-ebook', accessed_date: '2026-10-01' },
    multicollinearity: { title: 'Multicollinearity', publisher: 'StockCharts ChartSchool', url: 'https://chartschool.stockcharts.com/table-of-contents/overview/multicollinearity', accessed_date: '2026-10-01' },
    parkIrwin: { title: 'What Do We Know About the Profitability of Technical Analysis?', publisher: 'Journal of Economic Surveys', url: 'https://doi.org/10.1111/j.1467-6419.2007.00519.x', accessed_date: '2026-10-01' },
    brock: { title: 'Simple Technical Trading Rules and the Stochastic Properties of Stock Returns', publisher: 'The Journal of Finance', url: 'https://onlinelibrary.wiley.com/doi/10.1111/j.1540-6261.1992.tb04681.x', accessed_date: '2026-10-01' },
    lo: { title: 'Foundations of Technical Analysis: Computational Algorithms, Statistical Inference, and Empirical Implementation', publisher: 'The Journal of Finance', url: 'https://doi.org/10.1111/0022-1082.00265', accessed_date: '2026-10-01' },
    sullivan: { title: 'Data-Snooping, Technical Trading Rule Performance, and the Bootstrap', publisher: 'The Journal of Finance', url: 'https://doi.org/10.1111/0022-1082.00163', accessed_date: '2026-10-01' },
    secTrading: { title: 'Trading Basics', publisher: 'U.S. SEC Investor.gov', url: 'https://www.investor.gov/sites/default/files/trading101basics.pdf', accessed_date: '2026-10-01' },
    setIndexRules: { title: 'SET Index Ground Rules', publisher: 'The Stock Exchange of Thailand', url: 'https://media.set.or.th/set/Documents/2025/Feb/Index_Ground_Rule_EN.pdf', accessed_date: '2026-10-01' },
    setHours: { title: 'Trading Hours', publisher: 'The Stock Exchange of Thailand', url: 'https://www.set.or.th/en/market/information/trading-procedure/trading-hours', accessed_date: '2026-10-01' },
    setBands: { title: 'Price Bands & Tick sizes', publisher: 'The Stock Exchange of Thailand', url: 'https://www.set.or.th/en/market/information/trading-procedure/price-bands-and-tick-sizes', accessed_date: '2026-10-01' },
    setFlow: { title: 'Investor Type Statistics', publisher: 'The Stock Exchange of Thailand', url: 'https://www.set.or.th/en/market/statistics/investor-type', accessed_date: '2026-10-01' },
    setConstituents: { title: 'SET50 / SET50FF Index Constituents, H1 2026', publisher: 'The Stock Exchange of Thailand', url: 'https://media.set.or.th/set/Documents/2025/Dec/SET50_100_H1_2026.pdf', accessed_date: '2026-10-01' },
    yahooAdjClose: { title: 'What is the adjusted close?', publisher: 'Yahoo Help', url: 'https://in.help.yahoo.com/kb/adjusted-close-sln28256.html', accessed_date: '2026-10-01' },
    yahooTerms: { title: 'Yahoo Terms of Service', publisher: 'Yahoo', url: 'https://legal.yahoo.com/us/en/yahoo/terms/otos/index.html', accessed_date: '2026-10-01' },
    setProfile: { title: 'SET50 Index Profile', publisher: 'The Stock Exchange of Thailand', url: 'https://www.set.or.th/en/market/index/set50/profile', accessed_date: '2026-10-01' }
};

const BASE = (spec) => ({
    what_it_measures_th: spec.what_it_measures_th || TH_MEASURES[spec.id],
    interpretation_rules_th: spec.interpretation_rules_th || { bullish: 'เป็นไปตามเงื่อนไขฝั่งบวกที่ระบุ', bearish: 'เป็นไปตามเงื่อนไขฝั่งลบที่ระบุ', neutral: 'ไม่เข้าเงื่อนไขฝั่งใดหรือข้อมูลยังไม่พอ' },
    default_parameters: DEFAULTS[spec.id],
    source_scope: 'อ้างอิงแหล่งข้อมูลตามหัวข้อ Sources; ค่าตัดสินเชิงตัวเลขที่ระบุเป็น convention ของระบบและยังเป็นสมมติฐานจนกว่าจะผ่านการทดสอบ walk-forward',
    confirmations_needed: [],
    common_failure_modes: ['Thresholds are conventions, not guaranteed turning points.', 'Signals can fail after regime changes or under transaction costs.'],
    best_market_regime: ['trend', 'range', 'high-vol'],
    timeframe_notes: 'Parameters are bar-based; daily defaults must not be described as intraday signals.',
    parameters_to_test: [],
    sources: []
});

const TH_MEASURES = {
    'market-data-bars': 'อธิบายข้อมูลแท่งราคา ช่วงเวลาที่ตลาดไม่มีการซื้อขาย และการแยกราคาซื้อขายจริงออกจากราคาปรับปรุงผลตอบแทน',
    'trend-swings': 'จำแนกโครงสร้างแนวโน้มจากจุดสูงและจุดต่ำที่ยืนยันแล้ว โดยไม่นับจุดสวิงก่อนมีแท่งยืนยัน',
    'support-resistance': 'ระบุโซนราคาจากจุดสูงต่ำในอดีตและตรวจการทะลุหรือสลับบทบาทด้วยราคาปิด',
    'volume-basics': 'เปรียบเทียบปริมาณซื้อขายปัจจุบันกับค่าเฉลี่ยย้อนหลังและการเปลี่ยนแปลงราคา',
    'moving-averages': 'ทำให้ราคาเรียบตามช่วงเวลาเพื่ออ่านแนวโน้มและวัดสัญญาณตัดกันที่มีความล่าช้า',
    rsi: 'วัดแรงเปลี่ยนแปลงขึ้นเทียบกับแรงเปลี่ยนแปลงลงด้วยค่าเฉลี่ยแบบ Wilder',
    macd: 'วัดส่วนต่างของ EMA ระยะสั้นและยาว พร้อมเส้นสัญญาณและฮิสโตแกรม',
    atr: 'วัดขนาดช่วงแกว่งที่รวม gap โดยไม่บอกทิศทางราคา',
    'bollinger-bands': 'วัดตำแหน่งราคาและการหดขยายของส่วนเบี่ยงเบนมาตรฐานรอบค่าเฉลี่ย',
    'intermediate-oscillators': 'วัดโมเมนตัมและตำแหน่งราคาปิดในกรอบสูงต่ำของช่วงย้อนหลัง',
    'volume-indicators': 'สะสมปริมาณตามทิศทางราคาปิดและวัดตำแหน่งปิดในช่วงราคาประจำวัน',
    'dmi-adx-sar': 'เปรียบเทียบแรงเคลื่อนไหวขึ้นลง วัดความแรงแนวโน้ม และคำนวณ trailing stop แบบ SAR',
    'channels-squeeze-supertrend': 'คำนวณกรอบราคา ช่อง ATR การหดตัวของ BandWidth และทิศ Supertrend',
    'fibonacci-pivots': 'สร้างระดับอ้างอิงจากสวิงที่กำหนดและข้อมูลแท่งก่อนหน้า',
    'candlestick-patterns': 'จำแนกรูปร่างแท่งเทียนจากสัดส่วน body และไส้เทียนที่กำหนด',
    'classic-chart-patterns': 'ค้นหารูปแบบราคาโดยใช้จุดสวิง เกณฑ์ breakout เป้าหมาย และระดับยกเลิก',
    divergence: 'ตรวจความไม่สอดคล้องระหว่างจุดสวิงของราคาและ indicator ที่จับคู่ด้วยกติกาเดียวกัน',
    'multi-timeframe-relative-strength': 'เปรียบเทียบแนวโน้มสัปดาห์ สัญญาณวัน และผลตอบแทนเทียบ benchmark ที่ระบุ',
    'volatility-market-regimes': 'จัดกลุ่มช่วงตลาดจาก ADX ความผันผวนย้อนหลัง และความชันค่าเฉลี่ยระยะยาว',
    'volume-profile-vwap-market-profile': 'อธิบายการกระจายปริมาณตามราคาและ VWAP ซึ่งต้องใช้ข้อมูล intraday ที่ละเอียดกว่าแท่งวัน',
    'wyckoff-vsa': 'จัด checklist การสะสม แจกจ่าย และความสัมพันธ์ราคา-ปริมาณที่ยังมีส่วนอาศัยดุลยพินิจ',
    ichimoku: 'เปรียบเทียบเส้นสมดุลหลายช่วงและตำแหน่งราคาต่อเมฆที่เลื่อนเวลา',
    'heikin-renko-pnf': 'แปลงข้อมูล OHLC เป็นแท่งกรองสัญญาณหรือกราฟที่เน้นการเปลี่ยนราคา โดยไม่แทนราคาซื้อขายจริง',
    'elliott-harmonic': 'สรุปกรอบคลื่นและอัตราส่วน harmonic ซึ่งมีความกำกวมสูงและไม่เหมาะกับ auto-trade',
    'professional-top-down': 'จัดลำดับการตรวจตลาด กลุ่มอุตสาหกรรม หุ้น setup trigger stop เป้าหมาย และขนาดสถานะ',
    'playbook-trend-pullback': 'ทดสอบการย่อในแนวโน้มที่ยังยืนยันด้วยค่าเฉลี่ยและจุด invalidation',
    'playbook-breakout-base': 'ทดสอบการปิดทะลุฐานราคาด้วยปริมาณและเป้าหมายที่กำหนดล่วงหน้า',
    'playbook-failed-breakout': 'ทดสอบ breakout ที่กลับเข้ากรอบและปิดผ่านระดับ failure',
    'playbook-range-mean-reversion': 'ทดสอบการกลับเข้าจากขอบ Bollinger ในช่วง ADX ต่ำ',
    'playbook-gap': 'แยก gap continuation ออกจาก gap fill ด้วยราคาเปิด ปิด และปริมาณ',
    'playbook-squeeze': 'ทดสอบการ breakout หลัง BandWidth อยู่ใน quantile ต่ำ',
    'playbook-divergence': 'ทดสอบการกลับทิศเมื่อจุดสวิงราคาและโมเมนตัมเคลื่อนไหวสวนกัน',
    'risk-position-sizing': 'คำนวณจำนวนหุ้นจากเงินทุนที่ยอมเสี่ยง ระยะ stop และข้อจำกัดการกระจุกตัว',
    'confluence-scoring': 'รวมหลักฐานจากกลุ่ม trend momentum volume structure และ regime ด้วยน้ำหนักที่ต้อง fit จากข้อมูล',
    'biases-and-validation': 'กำหนดวิธีควบคุม look-ahead, overfit, survivorship และการเลือกผลย้อนหลัง',
    'thai-market-notes': 'บันทึกข้อกำหนดตลาดไทยเรื่องรอบซื้อขาย กรอบราคา tick สมาชิกดัชนี และสถิติ flow'
};

const DEFAULTS = {
    'market-data-bars': { timeframe: '1d', gapDefinition: 'low[t] > high[t-1] or high[t] < low[t-1]', executionPrice: 'raw OHLC', returnPrice: 'adjClose when valid' },
    'trend-swings': { pivotWidth: 3, uniqueness: true, useAt: 'pivot index + 3 bars' },
    'support-resistance': { lookbacks: [20, 60], atrPeriod: 14, zoneHalfWidthAtr: 0.5 },
    'volume-basics': { averagePeriod: 20, highVolumeRatio: 1.5, climaxRatio: 2, dryUpRatio: 0.5 },
    'moving-averages': { smaPeriods: [20, 50, 100, 200], emaPeriods: [20, 50, 100, 200] },
    rsi: { period: 14, oversold: 30, overbought: 70, flatAverageConvention: 50 },
    macd: { fast: 12, slow: 26, signal: 9 }, atr: { period: 14, method: 'Wilder smoothing' },
    'bollinger-bands': { period: 20, deviations: 2, standardDeviation: 'population' },
    'intermediate-oscillators': { stochastic: [14, 3, 3], cciPeriod: 20, williamsPeriod: 14, mfiPeriod: 14 },
    'volume-indicators': { obvStart: 0, cmfPeriod: 20, missingOrZeroVolume: 'direction unavailable' },
    'dmi-adx-sar': { dmiPeriod: 14, adxTrendThreshold: 25, sarStep: 0.02, sarMaxStep: 0.2 },
    'channels-squeeze-supertrend': { keltner: [20, 10, 2], donchianPeriod: 20, squeezeLookback: 120, squeezeQuantile: 0.2, percentileMethod: 'nearest-rank ceil(q*n)', supertrend: [10, 3] },
    'fibonacci-pivots': { pivotWidth: 3, retracements: [0.382, 0.5, 0.618], classicPivotSource: 'prior completed bar' },
    'candlestick-patterns': { dojiBodyRangeMax: 0.1, longShadowBodyMin: 2, flatRange: 'unavailable', contextRequired: true },
    'classic-chart-patterns': { pivotWidth: 3, doubleTopToleranceAtr: 0.5, confirmation: 'close beyond neckline' },
    divergence: { pivotWidth: 3, maxPairDistance: 5, oscillator: ['RSI14', 'MACD histogram', 'OBV'], confirmAt: 'later pivot confirmation' },
    'multi-timeframe-relative-strength': { weeklyEma: 20, rsLookback: 63, triggerMissing: 'neutral' },
    'volatility-market-regimes': { atrPercentileLookback: 120, realizedVolPeriod: 20, trendAdx: 25, trendSma: 200 },
    'volume-profile-vwap-market-profile': { intradayRequired: true }, 'wyckoff-vsa': { status: 'subjective-checklist-only' },
    ichimoku: { conversion: 9, base: 26, spanB: 52, displacement: 26 }, 'heikin-renko-pnf': { heikinAshi: true, renkoAtrPeriod: 14, pnfReversalBoxes: 3 },
    'elliott-harmonic': { autoTrade: false, status: 'low-objectivity' }, 'professional-top-down': { sequence: ['market', 'sector', 'stock', 'setup', 'trigger', 'stop', 'targets', 'size'] },
    'playbook-trend-pullback': { ema: [20, 50], atrPeriod: 14, minimumRewardRisk: 1.5 },
    'playbook-breakout-base': { baseLookback: 20, volumeRatio: 1.5, atrPeriod: 14, minimumRewardRisk: 1.5 },
    'playbook-failed-breakout': { breakoutLookback: 20, returnInsideBars: 3, atrPeriod: 14 },
    'playbook-range-mean-reversion': { bollinger: [20, 2], adxMaximum: 20, atrPeriod: 14, minimumRewardRisk: 1.5, entry: 'next bar open' },
    'playbook-gap': { minimumGapPercent: 1, volumeRatio: 1.5, atrPeriod: 14, minimumRewardRisk: 1.5 },
    'playbook-squeeze': { squeezeLookback: 120, squeezeQuantile: 0.2, volumeRatio: 1.5 },
    'playbook-divergence': { pivotWidth: 3, atrStop: 1.5, targetR: 2 },
    'risk-position-sizing': { riskFractionScenarios: [0.005, 0.01, 0.02], defaultRiskFraction: null },
    'confluence-scoring': { weights: null, thresholds: null, fit: 'train/validation only; currently unavailable' },
    'biases-and-validation': { chronologicalSplit: [0.6, 0.2, 0.2], entry: 'next bar open', overlapPerSymbol: false },
    'thai-market-notes': { setTransactionCostPerSideStudyAssumption: 0.0025, indexMemberAsOf: 'H1 2026 official PDF' }
};

const TOPICS = [
    {
        id: 'market-data-bars', tier: 1, name_en: 'Candles, OHLC, gaps, timeframes, and adjusted prices', name_th: 'แท่งราคา OHLC ช่องว่างเวลา กรอบเวลา และราคาปรับปรุง',
        what_it_measures: 'Defines the price observations consumed by every rule and the distinction between traded prices and dividend-adjusted return series.',
        formula: 'body = close - open; upper_shadow = high - max(open, close); lower_shadow = min(open, close) - low; gap_up = current_low > previous_high; gap_down = current_high < previous_low. Validate low <= min(open,close) <= max(open,close) <= high. Time aggregation uses open=first, high=max, low=min, close=last, volume=sum. Adjusted close is provider-adjusted close; never substitute it for executable OHLC.',
        inputs: ['date', 'open', 'high', 'low', 'close', 'adjClose', 'volume', 'corporate actions'],
        interpretation_rules: { bullish: ['gap_up == true'], bearish: ['gap_down == true'], neutral: ['no gap or invalid/missing OHLC'] },
        interpretation_rules_th: { bullish: 'ราคาต่ำสุดวันนี้สูงกว่าราคาสูงสุดวันก่อน', bearish: 'ราคาสูงสุดวันนี้ต่ำกว่าราคาต่ำสุดวันก่อน', neutral: 'ไม่มีช่องว่างหรือแท่งข้อมูลไม่ผ่านการตรวจสอบ' },
        confirmations_needed: ['Confirm split/dividend event before interpreting discontinuities.', 'Use raw OHLC for trade fills and adjusted close only for return comparisons.'],
        common_failure_modes: ['Mixing adjusted close with unadjusted open/high/low.', 'Treating daily bars as if they reveal intraday path or event ordering.', 'Ignoring exchange holidays when counting gaps.'],
        best_market_regime: ['trend', 'range', 'high-vol'], timeframe_notes: 'A daily candle loses within-day sequencing; weekly bars must be aggregated from daily rows.',
        parameters_to_test: ['timeframe: 1d, 1w', 'price field: close versus adjClose for return-only analysis'], sources: [SOURCES.yahooAdjClose, SOURCES.yahooTerms]
    },
    {
        id: 'trend-swings', tier: 1, name_en: 'Trend, swing points, trendlines, and channels', name_th: 'แนวโน้ม จุดสวิง เส้นแนวโน้ม และกรอบราคา',
        what_it_measures: 'Describes directional structure using confirmed local extrema and fitted price boundaries.',
        formula: 'With pivot width k=3, pivot_high[i] iff high[i] is the unique maximum in [i-k,i+k]; pivot_low is analogously the unique minimum. A pivot is usable only at i+k (confirmation time). Uptrend = last two confirmed highs strictly rise AND last two confirmed lows strictly rise; downtrend = both strictly fall. Trendline is a line through two confirmed pivots; channel uses parallel line through opposite-side pivot.',
        inputs: ['high[]', 'low[]', 'close[]', 'pivot width k'],
        interpretation_rules: { bullish: ['HH2 > HH1 AND HL2 > HL1'], bearish: ['LH2 < LH1 AND LL2 < LL1'], neutral: ['mixed highs/lows or fewer than two confirmed pivots of each side'] },
        interpretation_rules_th: { bullish: 'จุดสูงและจุดต่ำที่ยืนยันแล้วสองชุดล่าสุดสูงขึ้นทั้งคู่', bearish: 'จุดสูงและจุดต่ำที่ยืนยันแล้วสองชุดล่าสุดต่ำลงทั้งคู่', neutral: 'จุดสูงกับจุดต่ำให้ทิศไม่ตรงกันหรือมีข้อมูลไม่พอ' },
        confirmations_needed: ['Wait k bars to confirm each pivot; do not backdate a signal to the pivot bar.'],
        common_failure_modes: ['Centered pivots leak future bars if timestamped at the center.', 'Trendlines depend on pivot and tolerance choices.'],
        best_market_regime: ['trend'], timeframe_notes: 'The k=3 default is bar-based; weekly and daily swings are distinct.', parameters_to_test: ['pivot width: 2, 3, 5', 'minimum pivot separation in ATR units'], sources: [SOURCES.schwabCharts, SOURCES.lo]
    },
    {
        id: 'support-resistance', tier: 1, name_en: 'Support and resistance zones', name_th: 'แนวรับและแนวต้านแบบโซน',
        what_it_measures: 'Marks prior traded-price areas where a defined lookback found repeated extrema.',
        formula: 'Candidate levels are confirmed swing highs/lows and prior 20/60-bar extrema. Zone around level L is [L - 0.5*ATR14, L + 0.5*ATR14]. A role reversal is recorded only after a close beyond the zone followed by a later retest close back on the breakout side.',
        inputs: ['high[]', 'low[]', 'close[]', 'ATR14', 'confirmed pivots'],
        interpretation_rules: { bullish: ['close > resistance_zone_high'], bearish: ['close < support_zone_low'], neutral: ['close inside either zone'] },
        interpretation_rules_th: { bullish: 'ราคาปิดเหนือขอบบนของโซนแนวต้าน', bearish: 'ราคาปิดต่ำกว่าขอบล่างของโซนแนวรับ', neutral: 'ราคายังอยู่ในโซนหรือไม่ผ่านระดับสำคัญ' },
        confirmations_needed: ['Use a later close or volume expansion to confirm a breakout; confirmation is not guaranteed.'],
        common_failure_modes: ['Selecting levels after viewing future price.', 'Round-number levels vary by price scale and market convention.'],
        best_market_regime: ['range', 'trend'], timeframe_notes: 'Prior highs/lows are computed using data available at that timestamp only.', parameters_to_test: ['lookback: 20, 60, 120', 'zone half-width: 0.25, 0.5, 1.0 ATR'], sources: [SOURCES.schwabCharts, SOURCES.chartingEasy, SOURCES.fidelityAtr]
    },
    {
        id: 'volume-basics', tier: 1, name_en: 'Volume, relative volume, climax, and dry-up', name_th: 'ปริมาณซื้อขาย ปริมาณเทียบค่าเฉลี่ย และภาวะเร่ง/แห้ง',
        what_it_measures: 'Compares traded volume with its trailing baseline and price direction.',
        formula: 'volume_ratio20 = volume[t] / SMA(volume,20)[t]; climax_candidate = ratio >= 2.0; dry_up_candidate = ratio <= 0.5. These thresholds are research parameters, not universal definitions.',
        inputs: ['volume[]', 'close[]'], interpretation_rules: { bullish: ['close[t] > close[t-1] AND volume_ratio20 >= 1.5'], bearish: ['close[t] < close[t-1] AND volume_ratio20 >= 1.5'], neutral: ['volume missing or ratio in [0.5,1.5)'] },
        interpretation_rules_th: { bullish: 'ราคาขึ้นพร้อมปริมาณอย่างน้อย 1.5 เท่าของค่าเฉลี่ย 20 วัน', bearish: 'ราคาลงพร้อมปริมาณอย่างน้อย 1.5 เท่าของค่าเฉลี่ย 20 วัน', neutral: 'ปริมาณขาดหายหรืออยู่ในช่วงปกติ' },
        confirmations_needed: ['Compare volume with the same security and calendar frequency.'], common_failure_modes: ['ETF units, corporate actions, and market holidays can alter volume comparability.', 'High volume alone has no direction.'], best_market_regime: ['trend', 'range'], timeframe_notes: 'Daily volume cannot provide intraday volume profile.', parameters_to_test: ['average period: 20, 50', 'climax: 1.5x, 2x, 3x', 'dry-up: 0.25x, 0.5x'], sources: [SOURCES.chartingEasy, SOURCES.indicators]
    },
    {
        id: 'moving-averages', tier: 1, name_en: 'SMA, EMA, and moving-average crossovers', name_th: 'ค่าเฉลี่ย SMA, EMA และจุดตัดค่าเฉลี่ย',
        what_it_measures: 'Smooths price over fixed windows; crossovers describe lagging trend changes.',
        formula: 'SMA_n[t] = sum(x[t-n+1..t])/n. EMA seed = SMA_n at t=n-1; alpha=2/(n+1); EMA[t]=alpha*x[t]+(1-alpha)*EMA[t-1]. Defaults: 20/50/100/200. Golden cross = SMA50 crosses above SMA200; death cross is inverse.',
        inputs: ['close[]'], interpretation_rules: { bullish: ['close > EMA20 > EMA50 > EMA100 > EMA200'], bearish: ['close < EMA20 < EMA50 < EMA100 < EMA200'], neutral: ['averages are mixed or not initialized'] },
        interpretation_rules_th: { bullish: 'ราคาปิดและเส้นเฉลี่ยเรียงจากสั้นไปยาวในทิศขึ้น', bearish: 'ราคาปิดและเส้นเฉลี่ยเรียงจากสั้นไปยาวในทิศลง', neutral: 'เส้นเฉลี่ยเรียงตัวสลับหรือข้อมูลยังไม่ครบ' },
        confirmations_needed: ['Check slope and market regime; crossover is delayed by construction.'], common_failure_modes: ['Whipsaws in range markets.', 'EMA seeds differ across packages if initialization conventions differ.'], best_market_regime: ['trend'], timeframe_notes: '20/50/100/200 denote bars, so weekly versions are not daily equivalents.', parameters_to_test: ['fast/slow pairs: 20/50, 50/200', 'SMA versus EMA'], sources: [SOURCES.indicators, SOURCES.chartingEasy]
    },
    {
        id: 'rsi', tier: 1, name_en: 'Wilder RSI', name_th: 'ดัชนี RSI แบบ Wilder', what_it_measures: 'Measures smoothed upward change relative to smoothed downward change.',
        formula: 'delta=close[t]-close[t-1]; gain=max(delta,0); loss=max(-delta,0). Seed average gains/losses over 14 deltas; thereafter Wilder average=(previous*13+current)/14. Check avgGain==0 AND avgLoss==0 first => RSI=50; else avgLoss==0 => 100; else avgGain==0 => 0; otherwise RSI=100-100/(1+avgGain/avgLoss). Warm-up returns null.',
        inputs: ['close[]'], interpretation_rules: { bullish: ['RSI crosses upward through 30 OR RSI > 50 and rising'], bearish: ['RSI crosses downward through 70 OR RSI < 50 and falling'], neutral: ['otherwise'] },
        interpretation_rules_th: { bullish: 'RSI ตัดขึ้นเหนือ 30 หรืออยู่เหนือ 50 และกำลังเพิ่มขึ้น', bearish: 'RSI ตัดลงต่ำกว่า 70 หรืออยู่ต่ำกว่า 50 และกำลังลดลง', neutral: 'ไม่เข้าเงื่อนไขฝั่งบวกหรือลบ' },
        confirmations_needed: ['Use trend context; RSI can remain overbought/oversold in a strong trend.'], common_failure_modes: ['Treating 70/30 as automatic reversal points.', 'Warm-up and flat-series conventions differ.'], best_market_regime: ['range', 'trend'], timeframe_notes: 'Default period 14 bars.', parameters_to_test: ['period: 7, 14, 21', 'threshold pairs: 20/80, 30/70, 40/60'], sources: [SOURCES.fidelityRsi]
    },
    {
        id: 'macd', tier: 1, name_en: 'MACD line, signal, and histogram', name_th: 'เส้น MACD เส้นสัญญาณ และฮิสโตแกรม', what_it_measures: 'Shows the spread between fast and slow exponential averages and its smoothed change.',
        formula: 'MACD=EMA12(close)-EMA26(close); signal=EMA9(MACD); histogram=MACD-signal. Use the same EMA seed convention as services/swingTrade.js.',
        inputs: ['close[]'], interpretation_rules: { bullish: ['MACD crosses above signal OR MACD > 0 and histogram rises'], bearish: ['MACD crosses below signal OR MACD < 0 and histogram falls'], neutral: ['no crossing or lines overlap within numeric tolerance'] },
        interpretation_rules_th: { bullish: 'เส้น MACD ตัดขึ้นเหนือเส้นสัญญาณ หรืออยู่เหนือศูนย์พร้อมฮิสโตแกรมเพิ่มขึ้น', bearish: 'เส้น MACD ตัดลงใต้เส้นสัญญาณ หรืออยู่ใต้ศูนย์พร้อมฮิสโตแกรมลดลง', neutral: 'ยังไม่มีจุดตัดหรือเส้นอยู่ใกล้กัน' },
        confirmations_needed: ['Confirm with price structure; zero-line/crossover signals lag.'], common_failure_modes: ['Whipsaws in ranges.', 'MACD values are price-scale dependent across securities.'], best_market_regime: ['trend'], timeframe_notes: 'Default 12/26/9 bars.', parameters_to_test: ['fast/slow/signal: 8/21/5, 12/26/9, 19/39/9'], sources: [SOURCES.fidelityMacd]
    },
    {
        id: 'atr', tier: 1, name_en: 'True range and Average True Range', name_th: 'ช่วงราคาแท้จริงและ ATR', what_it_measures: 'Measures price range volatility including previous-close gaps, without indicating direction.',
        formula: 'TR[t]=max(high-low, abs(high-prevClose), abs(low-prevClose)); ATR14 first seed = mean of 14 valid TR values after a prior close; Wilder update=(previousATR*13+TR[t])/14. ATR%=ATR/close*100.',
        inputs: ['high[]', 'low[]', 'close[]'], interpretation_rules: { bullish: ['ATR% falls while close rises: lower realized range, not directional confirmation'], bearish: ['ATR% rises while close falls: higher realized range, not directional confirmation'], neutral: ['ATR alone has no directional sign'] },
        interpretation_rules_th: { bullish: 'ATR ไม่ได้บอกทิศทาง; ใช้ประกอบความผันผวนเมื่อราคาขึ้น', bearish: 'ATR ไม่ได้บอกทิศทาง; ใช้ประกอบความผันผวนเมื่อราคาลง', neutral: 'อ่าน ATR เป็นความผันผวนเท่านั้น' },
        confirmations_needed: ['Pair with a separate directional rule.'], common_failure_modes: ['Comparing raw ATR across stocks with very different price scales.', 'Adjusted and raw close fields may disagree around distributions.'], best_market_regime: ['trend', 'range', 'high-vol'], timeframe_notes: 'Default 14 bars.', parameters_to_test: ['period: 7, 14, 21', 'ATR% versus raw ATR'], sources: [SOURCES.fidelityAtr]
    },
    {
        id: 'bollinger-bands', tier: 1, name_en: 'Bollinger Bands', name_th: 'Bollinger Bands', what_it_measures: 'Places standard-deviation bands around a moving average to describe relative dispersion.',
        formula: 'middle=SMA20(close); sigma=population standard deviation of the same 20 closes; upper=middle+2*sigma; lower=middle-2*sigma; %B=(close-lower)/(upper-lower); BandWidth%=100*(upper-lower)/middle.',
        inputs: ['close[]'], interpretation_rules: { bullish: ['close crosses above upper band with structure confirmation'], bearish: ['close crosses below lower band with structure confirmation'], neutral: ['price inside bands; band touch alone is not a reversal'] },
        interpretation_rules_th: { bullish: 'ราคาปิดทะลุแถบบนและมีโครงสร้างราคายืนยัน', bearish: 'ราคาปิดหลุดแถบล่างและมีโครงสร้างราคายืนยัน', neutral: 'ราคายังอยู่ในแถบหรือแตะแถบโดยไม่มีสัญญาณยืนยัน' },
        confirmations_needed: ['Squeeze break needs independent direction confirmation because contraction is nondirectional.'], common_failure_modes: ['Band touches can persist during trends.', 'Population versus sample standard deviation changes results.'], best_market_regime: ['range', 'high-vol'], timeframe_notes: 'Default 20 bars and 2 standard deviations.', parameters_to_test: ['period: 20, 30', 'multiplier: 1.5, 2, 2.5'], sources: [SOURCES.indicators, SOURCES.squeeze]
    },
    {
        id: 'intermediate-oscillators', tier: 2, name_en: 'Stochastic, CCI, Williams %R, and MFI', name_th: 'Stochastic, CCI, Williams %R และ MFI',
        what_it_measures: 'Compares close/typical-price position and volume-weighted money flow with trailing windows.',
        formula: 'Stoch rawK=100*(C-LL14)/(HH14-LL14), slowK=SMA3(rawK), D=SMA3(K); CCI20=(TP-SMA20(TP))/(0.015*meanDeviation20), TP=(H+L+C)/3; set CCI=0 when meanDeviation=0. WilliamsR14=-100*(HH14-C)/(HH14-LL14). MFI14=100-100/(1+sumPositiveFlow14/sumNegativeFlow14), flow=TP*V classified by TP change. Warm-up=null; flat HH==LL makes Stoch/WilliamsR=null; MFI when both sums are zero=50, positive-only=100, negative-only=0; missing volume=null.',
        inputs: ['high[]', 'low[]', 'close[]', 'volume[]'], interpretation_rules: { bullish: ['Stoch crosses up below 20 OR CCI crosses above -100 OR WilliamsR crosses above -80 OR MFI crosses above 20'], bearish: ['Stoch crosses down above 80 OR CCI crosses below 100 OR WilliamsR crosses below -20 OR MFI crosses below 80'], neutral: ['no tested threshold/crossover'] },
        interpretation_rules_th: { bullish: 'ออสซิลเลเตอร์ตัดกลับขึ้นจากเขตต่ำตามเงื่อนไขที่แยกไว้', bearish: 'ออสซิลเลเตอร์ตัดกลับลงจากเขตสูงตามเงื่อนไขที่แยกไว้', neutral: 'ยังไม่เข้าเงื่อนไขตัดผ่านระดับ' },
        confirmations_needed: ['Keep each indicator as an independent rule; do not count correlated oscillators as separate evidence.'], common_failure_modes: ['Oscillators can remain extreme in persistent trends.', 'MFI is unavailable or misleading when volume is absent/zero.'], best_market_regime: ['range'], timeframe_notes: 'Defaults are Stoch(14,3,3), CCI20, Williams %R14, MFI14.', parameters_to_test: ['lookbacks: 9, 14, 20', 'thresholds: 20/80, 30/70; CCI ±100'], sources: [SOURCES.fidelityGuide, SOURCES.indicators, SOURCES.multicollinearity]
    },
    {
        id: 'volume-indicators', tier: 2, name_en: 'OBV and Chaikin Money Flow', name_th: 'OBV และ Chaikin Money Flow',
        what_it_measures: 'Accumulates signed volume (OBV) and weights volume by close location in the daily range (CMF).',
        formula: 'OBV[0]=0; OBV[t]=OBV[t-1]+V[t] if C[t]>C[t-1], minus V[t] if lower, unchanged if equal. CMF20=sum(MFM*V)/sum(V), MFM=((C-L)-(H-C))/(H-L), and MFM=0 when H=L.',
        inputs: ['high[]', 'low[]', 'close[]', 'volume[]'], interpretation_rules: { bullish: ['bullish_event = CMF[t-1] <= 0 AND CMF[t] > 0; independently report OBV20 slope > 0 as state'], bearish: ['bearish_event = CMF[t-1] >= 0 AND CMF[t] < 0; independently report OBV20 slope < 0 as state'], neutral: ['neither CMF crossing; or required volume is missing/zero'] },
        interpretation_rules_th: { bullish: 'CMF ตัดขึ้นเหนือศูนย์; รายงานความชัน OBV เป็นสถานะแยก', bearish: 'CMF ตัดลงใต้ศูนย์; รายงานความชัน OBV เป็นสถานะแยก', neutral: 'ไม่มีเหตุการณ์ตัดศูนย์หรือข้อมูลปริมาณใช้ไม่ได้' },
        confirmations_needed: ['Check price structure and use only real volume.'], common_failure_modes: ['Cumulative OBV level depends on initialization; compare slopes, not absolute levels.', 'Daily OHLCV cannot reveal volume at price.'], best_market_regime: ['trend', 'range'], timeframe_notes: 'CMF20 uses daily bars; intraday money flow is unavailable.', parameters_to_test: ['CMF: 20, 21', 'OBV slope lookback: 10, 20, 50'], sources: [SOURCES.indicators, SOURCES.chartingEasy]
    },
    {
        id: 'dmi-adx-sar', tier: 2, name_en: 'DMI, ADX, and Parabolic SAR', name_th: 'DMI, ADX และ Parabolic SAR',
        what_it_measures: 'Separates directional movement from trend strength and provides a volatility-sensitive trailing level.',
        formula: 'UpMove=H[t]-H[t-1]; DownMove=L[t-1]-L[t]; +DM=UpMove if UpMove>DownMove and >0 else 0; -DM analogous. Smooth TR/+DM/-DM with Wilder n=14; +DI=100*smoothed(+DM)/smoothed(TR), -DI analogous; DX=100*abs(+DI--DI)/(+DI+-DI); ADX=WilderMean14(DX). Parabolic SAR defaults step .02, max .20; update toward extreme point, clamp to previous two lows/highs, reverse when price crosses SAR.',
        inputs: ['high[]', 'low[]', 'close[]'], interpretation_rules: { bullish: ['+DI crosses above -DI AND ADX >= 25'], bearish: ['-DI crosses above +DI AND ADX >= 25'], neutral: ['ADX < 20 or directional lines do not cross'] },
        interpretation_rules_th: { bullish: '+DI ตัดขึ้นเหนือ -DI และ ADX ตั้งแต่ 25', bearish: '-DI ตัดขึ้นเหนือ +DI และ ADX ตั้งแต่ 25', neutral: 'ADX ต่ำกว่า 20 หรือเส้นทิศทางยังไม่ตัดกัน' },
        confirmations_needed: ['ADX itself has no direction; pair with +DI/-DI or price trend.'], common_failure_modes: ['ADX thresholds are heuristics and smoothing requires long warm-up.', 'PSAR whipsaws in sideways markets.'], best_market_regime: ['trend'], timeframe_notes: 'Defaults use 14-bar Wilder smoothing; PSAR is daily unless otherwise labeled.', parameters_to_test: ['ADX threshold: 20, 25, 30', 'PSAR step: .01, .02, .03; max .1, .2, .3'], sources: [SOURCES.fidelityDmi, SOURCES.indicators]
    },
    {
        id: 'channels-squeeze-supertrend', tier: 2, name_en: 'Keltner, Donchian, squeeze, and Supertrend', name_th: 'Keltner, Donchian, Squeeze และ Supertrend',
        what_it_measures: 'Describes range boundaries, ATR envelopes, volatility contraction/expansion, and a trailing trend state.',
        formula: 'Keltner default: EMA20(close) ± 2*ATR10. Donchian20: rolling highest high and lowest low over 20 bars. BandWidth%=100*(BBupper-BBlower)/BBmiddle; squeeze if BandWidth is at/below its trailing 20th percentile over 120 prior values; %B=(C-BBlower)/(BBupper-BBlower). Supertrend default ATR10*3 around (H+L)/2 with prior final-band carry and close-based direction flips.',
        inputs: ['high[]', 'low[]', 'close[]', 'volume[]'], interpretation_rules: { bullish: ['close > prior Donchian upper OR close crosses above Supertrend line after squeeze'], bearish: ['close < prior Donchian lower OR close crosses below Supertrend line after squeeze'], neutral: ['squeeze is on without breakout direction'] },
        interpretation_rules_th: { bullish: 'ราคาปิดทะลุกรอบก่อนหน้าหรือกลับขึ้นเหนือเส้น Supertrend', bearish: 'ราคาปิดหลุดกรอบก่อนหน้าหรือกลับลงใต้เส้น Supertrend', neutral: 'ความผันผวนหดตัวแต่ยังไม่มีทิศเบรกเอาต์' },
        confirmations_needed: ['Require a close beyond the prior channel boundary; volume is optional secondary evidence.'], common_failure_modes: ['Current-bar channel includes the breakout high and leaks it; use prior channel for signals.', 'Squeeze does not predict direction.'], best_market_regime: ['trend', 'high-vol'], timeframe_notes: 'Use completed bars only; intraday Supertrend parameters are separate.', parameters_to_test: ['Keltner: EMA20/ATR10/2, EMA20/ATR20/1.5', 'Donchian: 20, 55', 'squeeze percentile: 10%, 20%, 30%'], sources: [SOURCES.overlays, SOURCES.squeeze, SOURCES.indicators]
    },
    {
        id: 'fibonacci-pivots', tier: 2, name_en: 'Fibonacci retracement/extension and pivot points', name_th: 'Fibonacci Retracement/Extension และ Pivot Points',
        what_it_measures: 'Maps arithmetic ratios onto objectively confirmed swing ranges and prior-session prices.',
        formula: 'For confirmed low L then high H, retracement levels for an up-leg are H-r*(H-L), r in {0.236,0.382,0.5,0.618,0.786}; extension above H is H+e*(H-L), e in {0.618,1,1.618}. Classic pivot P=(Hprev+Lprev+Cprev)/3; R1=2P-Lprev; S1=2P-Hprev. Woodie P=(Hprev+Lprev+2*Cprev)/4. Camarilla levels use prior range*1.1 divided by {2,4,6,12} around close.',
        inputs: ['confirmed swing highs/lows', 'prior-session high/low/close'], interpretation_rules: { bullish: ['close holds above a selected retracement zone after confirmed up-leg'], bearish: ['close rejects below selected retracement zone or breaks the prior swing low'], neutral: ['swing anchors are not confirmed or price remains inside zone'] },
        interpretation_rules_th: { bullish: 'ราคายืนเหนือโซนย่อของรอบขาขึ้นที่ยืนยันแล้ว', bearish: 'ราคาไม่ผ่านโซนหรือหลุดจุดต่ำของรอบ', neutral: 'จุดสวิงยังไม่ยืนยันหรือราคาแกว่งในโซน' },
        confirmations_needed: ['Swing anchors must be known at signal time; pivots use only the prior completed session.'], common_failure_modes: ['Choosing anchors after the move.', 'Ratio levels are reference grids, not causal support.'], best_market_regime: ['trend', 'range'], timeframe_notes: 'Classic/Camarilla/Woodie daily pivots require the previous completed daily bar.', parameters_to_test: ['swing confirmation width: 2, 3, 5', 'ratio subsets: .382/.618 versus all listed'], sources: [SOURCES.schwabCharts, SOURCES.chartingEasy]
    },
    {
        id: 'candlestick-patterns', tier: 2, name_en: 'Objective candlestick pattern definitions', name_th: 'นิยามรูปแบบแท่งเทียนที่ทดสอบได้',
        what_it_measures: 'Encodes named candle shapes with fixed body/range ratios; labels do not imply guaranteed direction.',
        formula: 'Let range=H-L, body=abs(C-O), upper=H-max(O,C), lower=min(O,C)-L. Doji: body/range<=0.1. Hammer: lower>=2*body AND upper<=body AND body/range<=0.35; shooting-star inverse. Bullish engulfing: previous down body, current up body, current open<=previous close AND current close>=previous open. Inside bar: H[t]<H[t-1] AND L[t]>L[t-1]; outside bar uses > and <. Morning/evening star: three bars, middle body/range<=0.35, third closes past midpoint of first body; gap requirement is disabled for markets where daily gaps are uncommon. Hanging man reuses hammer geometry after a prior uptrend.',
        inputs: ['open[]', 'high[]', 'low[]', 'close[]', 'prior trend'], interpretation_rules: { bullish: ['hammer OR bullish_engulfing OR morning_star'], bearish: ['shooting_star OR hanging_man OR bearish_engulfing OR evening_star'], neutral: ['doji OR inside/outside bar without confirmed directional break'] },
        interpretation_rules_th: { bullish: 'รูปทรงแท่งเข้าเงื่อนไข Hammer, Bullish Engulfing หรือ Morning Star', bearish: 'รูปทรงแท่งเข้าเงื่อนไข Shooting Star, Hanging Man, Bearish Engulfing หรือ Evening Star', neutral: 'Doji หรือแท่งด้านใน/นอกที่ยังไม่มีการเบรกยืนยัน' },
        confirmations_needed: ['Require location at a predefined level and a later close in the proposed direction.'], common_failure_modes: ['Pattern definitions vary; these ratios are this engine’s convention.', 'Single candles are noisy and do not provide a target.'], best_market_regime: ['range', 'trend'], timeframe_notes: 'Daily OHLC cannot verify intraday sequence or exact auction gaps.', parameters_to_test: ['body/range limits: .05, .10, .20', 'wick/body ratios: 1.5, 2, 3'], sources: [SOURCES.candlesticks, SOURCES.schwabCharts]
    },
    {
        id: 'classic-chart-patterns', tier: 2, name_en: 'Measurable classic chart patterns', name_th: 'รูปแบบกราฟคลาสสิกแบบวัดเกณฑ์ได้',
        what_it_measures: 'Detects candidate bases and reversals from confirmed pivots using fixed tolerance and breakout definitions.',
        formula: 'All patterns use confirmed pivots with k=3 and ATR14 tolerance. Double top/bottom: two same-side pivots separated by >=10 bars and <=0.5 ATR in price; neckline is intervening opposite pivot; breakout is close beyond neckline. Head-and-shoulders: three highs with middle >= both shoulders by >=0.5 ATR, shoulders within 0.5 ATR, neckline from intervening lows. Triangles: >=2 highs and >=2 lows; ascending top slope abs<=0.1 ATR/bar with rising lows, descending inverse, symmetric slopes converge. Rectangle: two highs and lows within 0.5 ATR. Flag/pennant/wedge/cup-handle are candidates only under fixed measured windows in services/ta/patterns.js; breakout close beyond boundary; target = boundary +/- pattern height; invalidation = opposite boundary.',
        inputs: ['confirmed pivots', 'ATR14', 'volume', 'close[]'], interpretation_rules: { bullish: ['upside breakout close > pattern boundary AND volume_ratio20 >= 1.2'], bearish: ['downside breakout close < pattern boundary AND volume_ratio20 >= 1.2'], neutral: ['candidate pattern before a boundary close'] },
        interpretation_rules_th: { bullish: 'ปิดเหนือขอบบนที่กำหนดและปริมาณอย่างน้อย 1.2 เท่าของค่าเฉลี่ย', bearish: 'ปิดต่ำกว่าขอบล่างที่กำหนดและปริมาณอย่างน้อย 1.2 เท่าของค่าเฉลี่ย', neutral: 'ยังเป็นเพียงรูปแบบที่กำลังก่อตัว' },
        confirmations_needed: ['Report candidate start, confirmation date, boundary, target, and invalidation separately.', 'Breakout volume is a confirmation filter, not a guarantee.'], common_failure_modes: ['Retrospective pattern drawing.', 'Small changes in pivot width/tolerance change labels.', 'Measured move is a geometric target, not a forecast.'], best_market_regime: ['range', 'trend'], timeframe_notes: 'Only confirmed patterns are eligible as signals; daily bars cannot establish intraday breakout order.', parameters_to_test: ['pivot width: 2,3,5', 'tolerance: .25,.5,1.0 ATR', 'minimum pattern length: 10,20,30 bars'], sources: [SOURCES.chartingEasy, SOURCES.lo, SOURCES.parkIrwin]
    },
    {
        id: 'divergence', tier: 3, name_en: 'Regular and hidden divergence', name_th: 'Divergence ปกติและแฝง',
        what_it_measures: 'Compares price swing direction with RSI, MACD, or OBV values at matched confirmed swing points.',
        formula: 'Confirm price/indicator pivots using k=3; pair each price pivot with nearest same-side indicator pivot within ±3 bars; require two pairs separated by >=5 bars. Regular bullish: price LL and indicator HL; regular bearish: price HH and indicator LH. Hidden bullish: price HL and indicator LL; hidden bearish: price LH and indicator HH. Signal timestamp is the later confirmation bar, never the pivot center.',
        inputs: ['price pivots', 'RSI14/MACD histogram/OBV', 'pivot width', 'match tolerance'], interpretation_rules: { bullish: ['regular_bullish OR hidden_bullish'], bearish: ['regular_bearish OR hidden_bearish'], neutral: ['no matched confirmed pair'] },
        interpretation_rules_th: { bullish: 'ราคาทำ Low ต่ำลงแต่อินดิเคเตอร์ทำ Low สูงขึ้น หรือเกิด Hidden Bullish ตามนิยาม', bearish: 'ราคาทำ High สูงขึ้นแต่อินดิเคเตอร์ทำ High ต่ำลง หรือเกิด Hidden Bearish ตามนิยาม', neutral: 'ไม่มีคู่จุดสวิงที่ยืนยันและจับคู่ได้' },
        confirmations_needed: ['Require price trigger or level break after confirmation.', 'Test each indicator separately.'], common_failure_modes: ['Matching pivots with future information.', 'Many possible pairs create multiple-testing risk.', 'Divergence can persist while trend continues.'], best_market_regime: ['range', 'trend'], timeframe_notes: 'Confirmation delay is at least pivot width bars.', parameters_to_test: ['pivot width: 2,3,5', 'match tolerance: 1,3,5 bars'], sources: [SOURCES.fidelityRsi, SOURCES.lo, SOURCES.parkIrwin]
    },
    {
        id: 'multi-timeframe-relative-strength', tier: 3, name_en: 'Multi-timeframe trend, relative strength, and rotation', name_th: 'วิเคราะห์หลายกรอบเวลา Relative Strength และ Sector Rotation',
        what_it_measures: 'Compares weekly context, daily triggers, and total-return-like relative price ratios against explicit benchmarks.',
        formula: 'Weekly trend is calculated only from completed weekly aggregates. RelativeStrength[t]=asset_adjClose[t]/benchmark_adjClose[t], aligned on date; normalize first common valid value to 100. Sector rotation rank = trailing 63-bar relative-strength return minus its cross-sectional median, with universe membership timestamp recorded.',
        inputs: ['daily OHLCV/adjClose', 'SPY/QQQ or ^SET/^SET50 bars', 'sector symbol mapping'], interpretation_rules: { bullish: ['weekly_close > weekly_EMA20 AND daily trigger==true AND RS63>0'], bearish: ['weekly_close < weekly_EMA20 AND daily trigger==true AND RS63<0'], neutral: ['daily trigger missing/false OR weekly context and daily trigger disagree OR benchmark missing'] },
        interpretation_rules_th: { bullish: 'แนวโน้มรายสัปดาห์ขึ้น มี trigger รายวัน และผลตอบแทนเทียบ benchmark เป็นบวก', bearish: 'แนวโน้มรายสัปดาห์ลง มี trigger รายวัน และผลตอบแทนเทียบ benchmark เป็นลบ', neutral: 'ไม่มี trigger รายวัน กรอบเวลาขัดแย้ง หรือ benchmark ขาดข้อมูล' },
        confirmations_needed: ['Use only completed weekly bars.', 'Map each symbol to an explicit benchmark/sector before ranking.'], common_failure_modes: ['Survivorship and index-membership changes.', 'Adjusted-close vendor changes alter ratios.', 'Sector rotations overlap with broad-market beta.'], best_market_regime: ['trend'], timeframe_notes: 'Weekly state is carried forward only after week close.', parameters_to_test: ['RS lookback: 21,63,126 bars', 'weekly average: 10,20,40'], sources: [SOURCES.setProfile, SOURCES.setIndexRules, SOURCES.indicators]
    },
    {
        id: 'volatility-market-regimes', tier: 3, name_en: 'Volatility and market regime filters', name_th: 'ตัวกรองความผันผวนและภาวะตลาด',
        what_it_measures: 'Classifies volatility and trend context from trailing ATR, realized returns, ADX, 200-day slope, and constituent breadth.',
        formula: 'ATR percentile[t]=rank(ATR14[t] within trailing 252 valid ATR values)/count. Realized volatility20=sqrt(252)*populationStdDev(log returns over 20 bars). Trend regime: ADX14>=25; range: ADX14<20; middle band unknown. Bull/bear: SMA200 slope over 20 bars positive/negative. Breadth=advancing eligible symbols / symbols with valid bars on date.',
        inputs: ['OHLCV', 'universe membership by date', 'ADX14', 'SMA200'], interpretation_rules: { bullish: ['ADX>=25 AND SMA200 slope20>0 AND breadth>0.5'], bearish: ['ADX>=25 AND SMA200 slope20<0 AND breadth<0.5'], neutral: ['otherwise or insufficient breadth coverage'] },
        interpretation_rules_th: { bullish: 'ตลาดมีแนวโน้ม ADX สูง เส้น SMA200 ชันขึ้น และหุ้นที่มีข้อมูลส่วนใหญ่ขึ้น', bearish: 'ตลาดมีแนวโน้ม ADX สูง เส้น SMA200 ชันลง และหุ้นที่มีข้อมูลส่วนใหญ่ลง', neutral: 'สัญญาณไม่ครบหรือค่าตลาดอยู่ช่วงก้ำกึ่ง' },
        confirmations_needed: ['Declare threshold and membership date; unknown regime is not forced into a class.'], common_failure_modes: ['Current constituent universe creates survivorship bias.', 'Implied volatility is unavailable from this daily OHLCV dataset.', 'ADX levels are heuristics.'], best_market_regime: ['trend', 'range', 'high-vol'], timeframe_notes: 'Daily only; implied volatility is marked unavailable unless licensed options data is supplied.', parameters_to_test: ['ADX: 20,25,30', 'ATR percentile cut: 50%,75%,90%', 'SMA slope span: 20,40'], sources: [SOURCES.fidelityDmi, SOURCES.parkIrwin]
    },
    {
        id: 'volume-profile-vwap-market-profile', tier: 3, name_en: 'Volume Profile, Value Area, POC, VWAP, and Market Profile', name_th: 'Volume Profile, Value Area, POC, VWAP และ Market Profile',
        what_it_measures: 'Describes traded volume by price and price-weighted session averages; some calculations require intraday/tick data absent from this dataset.',
        formula: 'Intraday VWAP=sum(price_i*volume_i)/sum(volume_i), reset each session. Anchored VWAP starts at explicit anchor bar and accumulates typicalPrice=(H+L+C)/3 times daily volume; this is a daily-bar proxy only. POC=price bin with greatest volume; Value Area=contiguous bins around POC containing target fraction (commonly 70%) of volume. Daily OHLCV cannot identify volume allocation among prices within each bar.',
        inputs: ['intraday trade/volume-at-price required for exact profile', 'daily OHLCV only for proxy'], interpretation_rules: { bullish: ['close above anchored VWAP after defined anchor'], bearish: ['close below anchored VWAP after defined anchor'], neutral: ['POC/value area and intraday VWAP are unavailable from daily OHLCV'] },
        interpretation_rules_th: { bullish: 'ราคาปิดเหนือ Anchored VWAP ที่มีวันเริ่มต้นระบุชัด', bearish: 'ราคาปิดต่ำกว่า Anchored VWAP ที่มีวันเริ่มต้นระบุชัด', neutral: 'POC, Value Area และ VWAP รายวันจริงยังคำนวณไม่ได้จากข้อมูล OHLCV รายวัน' },
        confirmations_needed: ['Record exact anchor time and bin width.', 'Mark daily proxies as approximations.'], common_failure_modes: ['Assigning all daily volume to a synthetic price.', 'Using a daily proxy as intraday Market Profile.'], best_market_regime: ['range', 'trend'], timeframe_notes: 'Session VWAP, Market Profile time brackets, and true Volume Profile require intraday data; unavailable here.', parameters_to_test: ['anchor: confirmed swing or event date', 'price bin width and value-area fraction'], sources: [SOURCES.indicators, SOURCES.overlays]
    },
    {
        id: 'wyckoff-vsa', tier: 3, name_en: 'Wyckoff phases and Volume Spread Analysis checklist', name_th: 'Wyckoff และ VSA แบบ checklist',
        what_it_measures: 'Provides descriptive accumulation/distribution hypotheses from price spread, volume, and sequence context.',
        formula: 'Checklist fields: range duration; relative spread=(high-low)/ATR14; volume_ratio20; close_location=(2*close-high-low)/(high-low); spring candidate=low breaks prior range low then closes back above it; upthrust candidate=high breaks prior range high then closes below it. SOS/SOW labels require a user-defined breakout level and follow-through. Overall phase remains subjective.',
        inputs: ['OHLCV', 'predefined range bounds', 'ATR14'], interpretation_rules: { bullish: ['spring_candidate AND later close above range midpoint'], bearish: ['upthrust_candidate AND later close below range midpoint'], neutral: ['checklist incomplete or price remains in range'] },
        interpretation_rules_th: { bullish: 'เกิด Spring ตามเกณฑ์และราคาปิดภายหลังกลับเหนือกึ่งกลางกรอบ', bearish: 'เกิด Upthrust ตามเกณฑ์และราคาปิดภายหลังต่ำกว่ากึ่งกลางกรอบ', neutral: 'checklist ยังไม่ครบหรือราคายังอยู่ในกรอบ' },
        confirmations_needed: ['Show raw checklist observations and separate them from analyst interpretation.'], common_failure_modes: ['Wyckoff phase labels require contextual judgement.', 'Daily bars conceal intraday test/supply behavior.'], best_market_regime: ['range', 'trend'], timeframe_notes: 'VSA concepts requiring intraday spread/tick sequencing are unavailable from daily OHLCV.', parameters_to_test: ['range lookback: 20,40,60', 'spring penetration: 0,0.25,0.5 ATR'], sources: [SOURCES.chartingEasy, SOURCES.schwabCharts]
    },
    {
        id: 'ichimoku', tier: 3, name_en: 'Ichimoku five lines and cloud', name_th: 'Ichimoku ห้าเส้นและเมฆ',
        what_it_measures: 'Combines range midpoints over different windows, displaced spans, and lagging close.',
        formula: 'Tenkan=(HH9+LL9)/2; Kijun=(HH26+LL26)/2; SenkouA=(Tenkan+Kijun)/2 displaced +26 bars; SenkouB=(HH52+LL52)/2 displaced +26 bars; Chikou=close displaced -26 bars. Raw calculations are aligned at calculation index; chart displacement must not leak forward values into signal time.',
        inputs: ['high[]', 'low[]', 'close[]'], interpretation_rules: { bullish: ['close > current cloud top AND Tenkan > Kijun'], bearish: ['close < current cloud bottom AND Tenkan < Kijun'], neutral: ['close inside cloud or lines mixed'] },
        interpretation_rules_th: { bullish: 'ราคาปิดเหนือเมฆและ Tenkan อยู่เหนือ Kijun', bearish: 'ราคาปิดใต้เมฆและ Tenkan อยู่ใต้ Kijun', neutral: 'ราคาอยู่ในเมฆหรือเส้นให้ทิศไม่ตรงกัน' },
        confirmations_needed: ['Account for 26-bar forward plotting when aligning chart visuals and signal dates.'], common_failure_modes: ['Cloud displacement can cause look-ahead if indexes are shifted incorrectly.', 'Short histories leave span B unavailable.'], best_market_regime: ['trend'], timeframe_notes: 'Defaults 9/26/52; daily bars only.', parameters_to_test: ['9/26/52 versus 7/22/44'], sources: [SOURCES.overlays]
    },
    {
        id: 'heikin-renko-pnf', tier: 3, name_en: 'Heikin-Ashi, Renko, and Point & Figure limitations', name_th: 'Heikin-Ashi, Renko และข้อจำกัด Point & Figure',
        what_it_measures: 'Transforms standard bars to suppress some noise or encode price movement in fixed boxes.',
        formula: 'HA_close=(O+H+L+C)/4; HA_open=(priorHA_open+priorHA_close)/2 (seed=(O0+C0)/2); HA_high=max(H,HA_open,HA_close); HA_low=min(L,HA_open,HA_close). Renko/P&F box size must be explicit; daily OHLC cannot resolve the order of high/low crossings within a bar, so multiple valid brick paths may exist.',
        inputs: ['OHLC', 'explicit box size for Renko/P&F'], interpretation_rules: { bullish: ['HA_close > HA_open for 3 consecutive bars'], bearish: ['HA_close < HA_open for 3 consecutive bars'], neutral: ['otherwise; Renko/P&F path is ambiguous when both thresholds occur in one bar'] },
        interpretation_rules_th: { bullish: 'แท่ง Heikin-Ashi ปิดสูงกว่าเปิดติดต่อกันสามแท่ง', bearish: 'แท่ง Heikin-Ashi ปิดต่ำกว่าเปิดติดต่อกันสามแท่ง', neutral: 'ไม่เข้าเงื่อนไขหรือเส้นทาง Renko/P&F ภายในแท่งกำกวม' },
        confirmations_needed: ['Trade fills and returns always use original OHLC, not synthetic transformed prices.'], common_failure_modes: ['Synthetic bars smooth away gaps and cannot be traded as observed prices.', 'Renko/P&F intrabar ordering is unknowable from daily bars.'], best_market_regime: ['trend'], timeframe_notes: 'Heikin-Ashi is derivable daily; Renko/P&F labels are approximate without intraday sequence.', parameters_to_test: ['HA streak: 2,3,4 bars', 'box size: 1,2 ATR'], sources: [SOURCES.overlays, SOURCES.chartingEasy]
    },
    {
        id: 'elliott-harmonic', tier: 3, name_en: 'Elliott Wave and harmonic patterns', name_th: 'Elliott Wave และ Harmonic Patterns',
        what_it_measures: 'Documents discretionary wave and ratio-pattern frameworks while preventing them from being treated as validated automatic signals.',
        formula: 'No single objective label is imposed. Any experimental harmonic candidate must specify pivot width, ratio bands, pattern identity, invalidation, and confirmation time before testing. Elliott counts must record alternate counts and cannot be silently chosen by later price outcome.',
        inputs: ['confirmed pivots', 'predeclared ratio bands', 'invalidation level'], interpretation_rules: { bullish: ['manual or research candidate only; no automatic bullish signal'], bearish: ['manual or research candidate only; no automatic bearish signal'], neutral: ['default state: low-objectivity / not auto-tradable'] },
        interpretation_rules_th: { bullish: 'แสดงเป็นสมมติฐานเพื่อการเรียนรู้เท่านั้น ไม่สร้างสัญญาณซื้ออัตโนมัติ', bearish: 'แสดงเป็นสมมติฐานเพื่อการเรียนรู้เท่านั้น ไม่สร้างสัญญาณขายอัตโนมัติ', neutral: 'สถานะเริ่มต้นคือความเป็นปรนัยต่ำและห้ามใช้เทรดอัตโนมัติ' },
        confirmations_needed: ['Independent analyst review and fully timestamped labels before any empirical study.'], common_failure_modes: ['Retrospective relabeling, alternate counts, and flexible ratios create high researcher degrees of freedom.'], best_market_regime: ['trend', 'range'], timeframe_notes: 'Not automatically tested by this daily OHLCV engine.', parameters_to_test: ['none until objective labels and a frozen rulebook exist'], sources: [SOURCES.parkIrwin, SOURCES.lo]
    },
    {
        id: 'professional-top-down', tier: 4, name_en: 'Top-down professional chart-reading workflow', name_th: 'ลำดับวิเคราะห์กราฟจากภาพใหญ่สู่จุดเข้า',
        what_it_measures: 'Orders analysis from market context to instrument-specific trigger and bounded risk.',
        formula: 'Sequence: market regime -> sector/benchmark relative strength -> stock trend/structure -> setup -> close-confirmed trigger -> stop -> target(s) -> quantity=floor(riskBudget/(entry-stop)). Every stage must include timestamp, input source, and pass/fail/unknown status.',
        inputs: ['benchmark bars', 'sector mapping', 'stock OHLCV', 'setup rules', 'portfolio risk budget'], interpretation_rules: { bullish: ['all mandatory upstream gates pass and trigger is confirmed'], bearish: ['invalidation breached or market gate fails'], neutral: ['any required field is unknown'] },
        interpretation_rules_th: { bullish: 'ผ่านทุกด่านที่กำหนดและมีราคาปิดยืนยัน trigger', bearish: 'ผิดเงื่อนไข invalidation หรือด่านตลาดไม่ผ่าน', neutral: 'มีข้อมูลสำคัญช่องใดไม่ทราบ' },
        confirmations_needed: ['Show source/as-of for every gate.'], common_failure_modes: ['Top-down filters can overfit if thresholds are tuned on the test period.', 'Benchmark mapping can change through time.'], best_market_regime: ['trend', 'range'], timeframe_notes: 'Weekly context must use completed weeks; daily trigger uses completed daily bars.', parameters_to_test: ['market gates and sector lookbacks selected on train/validation only'], sources: [SOURCES.parkIrwin, SOURCES.setIndexRules]
    },
    {
        id: 'playbook-trend-pullback', tier: 4, name_en: 'Setup playbook: trend pullback to EMA', name_th: 'แผนเทรด: ย่อในแนวโน้มเข้าหา EMA',
        what_it_measures: 'Tests a confirmed uptrend pullback with a defined close-based trigger and structure/ATR stop.',
        formula: 'Trend: EMA20>EMA50>EMA100 and EMA50 slope20>0. Setup: prior low <= EMA20+0.5*ATR14 while close>=EMA50. Trigger: close crosses above EMA20. Stop=min(recent confirmed swing low, EMA50)-0.5*ATR14; target1=entry+1.5R; target2=entry+3R; minimum planned R:R=1.5. Invalidate on close below stop.',
        inputs: ['OHLCV', 'EMA20/50/100', 'ATR14', 'confirmed swing low'], interpretation_rules: { bullish: ['trend and pullback predicates pass AND close crosses above EMA20'], bearish: ['close < stop'], neutral: ['no trigger or planned R:R < 1.5'] },
        interpretation_rules_th: { bullish: 'แนวโน้มขึ้น ย่อลงใกล้ EMA20 และปิดกลับขึ้นเหนือ EMA20', bearish: 'ราคาปิดต่ำกว่าจุดตัดขาดทุนที่วางไว้', neutral: 'ยังไม่มี trigger หรือผลตอบแทนต่อความเสี่ยงต่ำกว่า 1.5' },
        confirmations_needed: ['Do not enter before the close-confirmed trigger.'], common_failure_modes: ['EMA touch occurs after trend has already broken.', 'ATR stop ignores gaps and liquidity.'], best_market_regime: ['trend'], timeframe_notes: 'Daily bars; next-bar open is the conservative backtest fill.', parameters_to_test: ['pullback tolerance: .25,.5,1 ATR', 'minimum R:R: 1.5,2'], sources: [SOURCES.fidelityAtr, SOURCES.secTrading]
    },
    {
        id: 'playbook-breakout-base', tier: 4, name_en: 'Setup playbook: base breakout with volume', name_th: 'แผนเทรด: เบรกเอาต์จากฐานพร้อมปริมาณ',
        what_it_measures: 'Tests close break from a prior range with a trailing-volume confirmation.', formula: 'BaseHigh=max(high[t-20..t-1]); trigger if close[t]>BaseHigh AND volume[t]/SMA20(volume)[t]>=1.5. Entry=next open; stop=BaseHigh-ATR14; target=entry+2*(entry-stop); minimum planned R:R=1.5. Invalidate on close back below BaseHigh or stop, whichever comes first.',
        inputs: ['OHLCV', 'ATR14', 'SMA20(volume)'], interpretation_rules: { bullish: ['close > prior20High AND volume_ratio20 >= 1.5'], bearish: ['failed breakout closes below prior20High'], neutral: ['breakout lacks volume or no breakout'] },
        interpretation_rules_th: { bullish: 'ปิดเหนือ High 20 วันก่อนหน้าและปริมาณอย่างน้อย 1.5 เท่า', bearish: 'เบรกเอาต์ล้มเหลวเมื่อปิดกลับต่ำกว่าขอบฐาน', neutral: 'ไม่มีการเบรกหรือปริมาณยืนยันไม่พอ' },
        confirmations_needed: ['Use prior highs only; exclude current bar from base.'], common_failure_modes: ['Survivorship and volatility clustering.', 'Volume ratio is not comparable across different trading venues.'], best_market_regime: ['trend'], timeframe_notes: 'Entry at next bar open avoids same-close look-ahead.', parameters_to_test: ['base length: 20,40,60', 'volume ratio: 1.2,1.5,2'], sources: [SOURCES.chartingEasy, SOURCES.squeeze]
    },
    {
        id: 'playbook-failed-breakout', tier: 4, name_en: 'Setup playbook: failed breakout reversal', name_th: 'แผนเทรด: เบรกเอาต์ล้มเหลวและกลับทิศ',
        what_it_measures: 'Identifies a boundary break that quickly closes back into its predeclared range.', formula: 'Upside failure: prior close<=R, current high>R, current close<R; downside failure is inverse. Entry next open after reversal candle. Stop beyond failure extreme by 0.5*ATR14; target=range midpoint then opposite boundary; minimum R:R=1.5. Invalidate if close retakes breakout extreme.',
        inputs: ['OHLCV', 'predeclared range R/S', 'ATR14'], interpretation_rules: { bullish: ['downside_failure == true'], bearish: ['upside_failure == true'], neutral: ['no failed boundary break'] },
        interpretation_rules_th: { bullish: 'ราคาหลุดแนวรับระหว่างวันแต่ปิดกลับเหนือแนวรับ', bearish: 'ราคาทะลุแนวต้านระหว่างวันแต่ปิดกลับใต้แนวต้าน', neutral: 'ไม่เกิดการเบรกที่ปิดกลับเข้ากรอบ' },
        confirmations_needed: ['Range boundary must exist before the failure candle.'], common_failure_modes: ['Daily OHLC cannot order the intraday high/low path.', 'A close back in range may precede another breakout.'], best_market_regime: ['range'], timeframe_notes: 'Daily OHLC permits candidate marking but not exact intraday sequence.', parameters_to_test: ['range lookback: 20,40', 'stop buffer: .25,.5,1 ATR'], sources: [SOURCES.schwabCharts, SOURCES.secTrading]
    },
    {
        id: 'playbook-range-mean-reversion', tier: 4, name_en: 'Setup playbook: range mean reversion', name_th: 'แผนเทรด: กลับเข้าสู่ค่าเฉลี่ยในกรอบ',
        what_it_measures: 'Tests long and short re-entry from an outer volatility band in a low-trend-strength regime.', formula: 'Regime ADX14<20. Long: prior close<prior lowerBB(20,2) AND close crosses above lower band; entry=next open, stop=signal low-1*ATR14, target=BB middle. Short: prior close>prior upper band AND close crosses below upper band; entry=next open, stop=signal high+1*ATR14, target=BB middle. Reject if target is not in profitable direction or reward/risk<1.5. Invalidate at stop. If daily bar hits stop and target together, assume stop first.',
        inputs: ['OHLCV', 'BB20,2', 'ADX14', 'ATR14'], interpretation_rules: { bullish: ['ADX14 < 20 AND prior close < prior lowerBB AND current close >= current lowerBB'], bearish: ['ADX14 < 20 AND prior close > prior upperBB AND current close <= current upperBB'], neutral: ['ADX14 >= 20 OR no complete re-entry OR missing band data'] },
        interpretation_rules_th: { bullish: 'ADX ต่ำกว่า 20 และราคาปิดกลับขึ้นเหนือแถบล่าง', bearish: 'ADX ต่ำกว่า 20 และราคาปิดกลับลงใต้แถบบน', neutral: 'ตลาดมีแนวโน้มแรงหรือยังไม่กลับเข้าแถบ' },
        confirmations_needed: ['Cost is the user-prompt study assumption of 0.25% per SET side, not an official SET fee schedule.', 'Reject any entry whose planned reward/risk after costs is below 1.5.'], common_failure_modes: ['Band walks during a strong trend.', 'The ADX regime threshold is heuristic.'], best_market_regime: ['range'], timeframe_notes: 'Daily close; next-bar open for backtest entry.', parameters_to_test: ['ADX cutoff: 15,20,25', 'band width: 1.5,2,2.5'], sources: [SOURCES.squeeze, SOURCES.fidelityDmi]
    },
    {
        id: 'playbook-gap', tier: 4, name_en: 'Setup playbook: gap fill and gap-and-go', name_th: 'แผนเทรด: Gap Fill และ Gap-and-Go',
        what_it_measures: 'Separates overnight gaps that revert into prior range from gaps that continue in the gap direction.', formula: 'GapPct=(open[t]-close[t-1])/close[t-1]. Gap-fill candidate if abs(gapPct)>=1% and close returns through previous close; gap-and-go if abs(gapPct)>=1%, close remains beyond prior high/low, and volume_ratio20>=1.5. Stop=gap extreme ±0.5*ATR14; target=prior close for fill or entry+2R for go; minimum R:R=1.5.',
        inputs: ['previous close', 'current open/high/low/close', 'volume', 'ATR14'], interpretation_rules: { bullish: ['gap_up AND gap_and_go confirmation'], bearish: ['gap_down AND gap_and_go confirmation'], neutral: ['gap fill or gap magnitude below 1%'] },
        interpretation_rules_th: { bullish: 'เปิดกระโดดขึ้นและปิดยืนเหนือกรอบก่อนหน้าพร้อมปริมาณยืนยัน', bearish: 'เปิดกระโดดลงและปิดยืนใต้กรอบก่อนหน้าพร้อมปริมาณยืนยัน', neutral: 'ราคาเติมช่องว่างหรือขนาดช่องว่างต่ำกว่าเกณฑ์' },
        confirmations_needed: ['Use opening/close prices and distinguish overnight from intraday gaps.'], common_failure_modes: ['Corporate actions cause false gaps if unadjusted.', 'Daily bars cannot show the exact intraday fill sequence.'], best_market_regime: ['high-vol', 'trend'], timeframe_notes: 'Gaps require session-based traded OHLC; do not use adjusted close for fills.', parameters_to_test: ['gap threshold: .5%,1%,2%', 'volume: 1.2,1.5,2'], sources: [SOURCES.yahooAdjClose, SOURCES.chartingEasy]
    },
    {
        id: 'playbook-squeeze', tier: 4, name_en: 'Setup playbook: squeeze breakout', name_th: 'แผนเทรด: เบรกเอาต์หลัง Squeeze',
        what_it_measures: 'Tests directional price breakout after volatility contraction without assuming squeeze predicts direction.', formula: 'Squeeze=BandWidth20,2 at/below its trailing 20th percentile over 120 bars; trigger=close above prior20High or below prior20Low; entry next open; stop opposite channel boundary ±0.5*ATR14; target=2R; minimum R:R=1.5.',
        inputs: ['OHLCV', 'Bollinger BandWidth', 'Donchian20', 'ATR14'], interpretation_rules: { bullish: ['squeeze was on at t-1 AND close > prior20High'], bearish: ['squeeze was on at t-1 AND close < prior20Low'], neutral: ['squeeze without boundary break'] },
        interpretation_rules_th: { bullish: 'เกิด Squeeze ก่อนหน้าและราคาปิดทะลุกรอบบนก่อนหน้า', bearish: 'เกิด Squeeze ก่อนหน้าและราคาปิดหลุดกรอบล่างก่อนหน้า', neutral: 'เกิด Squeeze แต่ยังไม่มีทิศทางเบรก' },
        confirmations_needed: ['Breakout direction comes from price, not the squeeze condition.'], common_failure_modes: ['Lookback percentile changes with sample length.', 'False breakouts and transaction costs.'], best_market_regime: ['trend', 'high-vol'], timeframe_notes: 'Daily, fully completed bars only.', parameters_to_test: ['squeeze percentile: 10%,20%,30%', 'channel: 20,40 bars'], sources: [SOURCES.squeeze, SOURCES.parkIrwin]
    },
    {
        id: 'playbook-divergence', tier: 4, name_en: 'Setup playbook: divergence reversal', name_th: 'แผนเทรด: กลับตัวจาก Divergence',
        what_it_measures: 'Combines confirmed regular divergence with a separate price trigger, bounded stop, and measured target.', formula: 'Use regular bullish/bearish divergence matching algorithm from Tier 3; trigger only on close through the intervening swing level. Stop beyond latest price pivot by 0.5*ATR14; target=next predefined support/resistance or 2R; minimum planned R:R=1.5. Invalidate at stop or if trigger is not reached within 10 bars.',
        inputs: ['confirmed price/indicator pivots', 'intervening swing level', 'ATR14', 'predefined levels'], interpretation_rules: { bullish: ['regular_bullish_divergence AND close > intervening swing high'], bearish: ['regular_bearish_divergence AND close < intervening swing low'], neutral: ['divergence without price trigger'] },
        interpretation_rules_th: { bullish: 'เกิด Regular Bullish Divergence และราคาปิดทะลุ swing high ระหว่างกลาง', bearish: 'เกิด Regular Bearish Divergence และราคาปิดหลุด swing low ระหว่างกลาง', neutral: 'มี divergence แต่ราคายังไม่ผ่าน trigger' },
        confirmations_needed: ['Signal timestamp equals the later pivot/trigger confirmation, never the earlier pivot.'], common_failure_modes: ['Divergence is common in continuing trends.', 'Pivot matching may create duplicate candidates.'], best_market_regime: ['range'], timeframe_notes: 'Daily data only; wait for confirmed pivots and later close.', parameters_to_test: ['pivot width: 2,3,5', 'trigger expiry: 5,10,15 bars'], sources: [SOURCES.fidelityRsi, SOURCES.lo, SOURCES.parkIrwin]
    },
    {
        id: 'risk-position-sizing', tier: 4, name_en: 'R-multiples, risk budget, ATR sizing, correlation, and concentration', name_th: 'R-multiple การกำหนดขนาดสถานะ สหสัมพันธ์ และความกระจุกตัว',
        what_it_measures: 'Converts a predeclared stop distance and capital risk budget to a maximum position size.',
        formula: 'R per share=entry-stop for long. Quantity=floor(account_equity*risk_fraction/(entry-stop)); risk_fraction values 0.5%-2% are sensitivity scenarios, not a guarantee or universal prescription. Net R=net PnL/initial per-share risk. Portfolio correlation is Pearson correlation of aligned daily returns over 60 bars; aggregate sector/country/currency exposure separately.',
        inputs: ['account_equity', 'entry', 'stop', 'risk_fraction', 'returns matrix', 'position exposures'], interpretation_rules: { bullish: ['not a direction signal; position is allowed only when stop < entry and quantity > 0'], bearish: ['risk invalid when stop >= entry or portfolio constraints breach'], neutral: ['required capital/exposure inputs unavailable'] },
        interpretation_rules_th: { bullish: 'เป็นการคำนวณขนาดสถานะ ไม่ใช่สัญญาณซื้อ; ต้องมี Stop ต่ำกว่า Entry', bearish: 'หยุดคำนวณเมื่อ Stop ไม่ต่ำกว่า Entry หรือชนข้อจำกัดพอร์ต', neutral: 'ข้อมูลทุนหรือความเสี่ยงในพอร์ตยังไม่ครบ' },
        confirmations_needed: ['Include fees, slippage, gap risk, lot size, and currency conversion where applicable.'], common_failure_modes: ['Stops can fill worse than the stop price or fail to execute.', 'Correlation changes over time.', 'Risk fractions are scenarios, not advice.'], best_market_regime: ['trend', 'range', 'high-vol'], timeframe_notes: 'Position sizing uses executable raw prices; adjusted close is for return calculation only.', parameters_to_test: ['risk_fraction: .5%,1%,2%', 'stop: 1,1.5,2 ATR', 'correlation lookback: 60,120 bars'], sources: [SOURCES.secTrading, SOURCES.parkIrwin]
    },
    {
        id: 'confluence-scoring', tier: 4, name_en: 'Transparent confluence score', name_th: 'คะแนน Confluence ที่ตรวจสอบได้',
        what_it_measures: 'Combines distinct evidence categories without double-counting correlated indicators.',
        formula: 'Score[t]=sum_c(w_c*evidence_c[t]); evidence categories are trend, momentum, volume, structure, and regime, each normalized to {-1,0,1}. Weights w_c are unknown before a locked walk-forward study; estimate only on training/validation data using nested chronological selection, then freeze for the final 20% test. Never choose weights from final-test results.',
        inputs: ['trend evidence', 'momentum evidence', 'volume evidence', 'structure evidence', 'regime evidence', 'train/validation labels'], interpretation_rules: { bullish: ['score >= frozen upper threshold'], bearish: ['score <= frozen lower threshold'], neutral: ['otherwise or weights not yet fitted'] },
        interpretation_rules_th: { bullish: 'คะแนนผ่านเกณฑ์บวกที่ตรึงไว้ก่อนเปิดชุดทดสอบ', bearish: 'คะแนนต่ำกว่าเกณฑ์ลบที่ตรึงไว้ก่อนเปิดชุดทดสอบ', neutral: 'คะแนนอยู่กลางหรือยังไม่ได้ fit น้ำหนัก' },
        confirmations_needed: ['Publish fitted weights, training dates, validation method, and independent categories.'], common_failure_modes: ['RSI/Stochastic/CCI redundancy; data snooping; out-of-sample edge decay.'], best_market_regime: ['trend', 'range'], timeframe_notes: 'No default numeric weights are asserted until measured.', parameters_to_test: ['category weights and thresholds selected on train/validation only'], sources: [SOURCES.multicollinearity, SOURCES.sullivan, SOURCES.parkIrwin]
    },
    {
        id: 'biases-and-validation', tier: 4, name_en: 'Backtest errors, biases, and rule redundancy', name_th: 'อคติและข้อผิดพลาดในการทดสอบย้อนหลัง',
        what_it_measures: 'Defines controls for look-ahead, overfitting, survivorship, transaction costs, and correlated features.',
        formula: 'Chronological split: first 60% train, next 20% validation, final 20% test exactly once. Signal at t may use inputs <=t; entry at t+1 open. Include both-side costs and no overlap. Label a rule edge-disappeared when validation/train expectancy >0 and final-test expectancy <=0 (report magnitudes, no binary claim beyond this definition).',
        inputs: ['timestamped bars', 'frozen rules', 'cost model', 'membership history if available'], interpretation_rules: { bullish: ['not applicable; this item is a research control'], bearish: ['any rule uses future data or parameters fitted on final test'], neutral: ['membership/coverage limitations are disclosed'] },
        interpretation_rules_th: { bullish: 'ไม่มีสัญญาณซื้อขายจากหัวข้อนี้', bearish: 'ถือว่าผลใช้ไม่ได้เมื่อกฎเห็นข้อมูลอนาคตหรือปรับด้วยชุดทดสอบ', neutral: 'ระบุข้อจำกัดด้านสมาชิกดัชนีและช่วงข้อมูลให้ชัด' },
        confirmations_needed: ['Run a no-look-ahead test and compare with buy-and-hold and seeded random entries.'], common_failure_modes: ['Survivorship bias from current constituents.', 'Data snooping across many thresholds.', 'Indicator multicollinearity.'], best_market_regime: ['trend', 'range', 'high-vol'], timeframe_notes: 'All splits are ordered by date and stored before parameter tuning.', parameters_to_test: ['fixed 60/20/20 split; alternate periods are sensitivity checks, never replacements after seeing test'], sources: [SOURCES.parkIrwin, SOURCES.sullivan, SOURCES.brock, SOURCES.lo]
    },
    {
        id: 'thai-market-notes', tier: 4, name_en: 'Thai market mechanics and data caveats', name_th: 'ข้อควรรู้เรื่องกลไกตลาดไทยและข้อมูล',
        what_it_measures: 'Records SET session timing, price bands, tick sizes, index membership rules, foreign investor statistics, and .BK symbol conventions.',
        formula: 'SET common-stock static ceiling/floor is generally up to ±30% of prior close, with exceptions; dynamic price band for covered securities >=THB1 is 10% of reference price intraday. Tick size by price (THB): <2:.01; 2–<5:.02; 5–<10:.05; 10–<25:.10; 25–<100:.25; 100–<200:.50; 200–<400:1; >=400:2. ETFs generally use .01 tick. SET50 eligibility and weights follow current index ground rules; foreign investor net trading-value is classified flow, not beneficial ownership or causality.',
        inputs: ['SET symbol ending .BK on Yahoo', 'exchange session calendar', 'daily OHLCV', 'SET index factsheets'], interpretation_rules: { bullish: ['not a direction signal; verify market-specific limit/tick/session before interpreting gaps'], bearish: ['not a direction signal; flag prices possibly constrained by daily bands'], neutral: ['foreign flow is contextual only; no automatic direction claim'] },
        interpretation_rules_th: { bullish: 'ไม่ใช่สัญญาณทิศทาง ต้องตรวจ tick, session และ ceiling/floor ก่อนอ่าน Gap', bearish: 'ไม่ใช่สัญญาณทิศทาง ต้องระบุเมื่อราคาอาจชนกรอบรายวัน', neutral: 'ข้อมูล foreign net trading value ใช้เป็นบริบท ไม่ใช่หลักฐานเจตนาหรือทิศทางราคา' },
        confirmations_needed: ['Use official SET schedule and price-band pages; record index constituent period.', 'Label foreign values as exchange-classified trading statistics.'], common_failure_modes: ['Calling the dynamic band the daily ceiling/floor.', 'Using H1 2026 constituents as current H2 list.', 'Treating foreign net flow as ultimate beneficial ownership.'], best_market_regime: ['trend', 'range', 'high-vol'], timeframe_notes: 'SET sessions include morning and afternoon sessions with auctions; daily Yahoo bars hide lunch/inter-session detail.', parameters_to_test: ['Prompt-specified study assumption: 0.25% per side; not an official SET fee quote', 'tick rounding and daily limit-aware fills'], sources: [SOURCES.setBands, SOURCES.setHours, SOURCES.setIndexRules, SOURCES.setConstituents, SOURCES.setFlow]
    }
];

function validateItem(item) {
    const required = ['id', 'tier', 'name_en', 'name_th', 'what_it_measures', 'what_it_measures_th', 'formula', 'default_parameters', 'source_scope', 'inputs', 'interpretation_rules', 'confirmations_needed', 'common_failure_modes', 'best_market_regime', 'timeframe_notes', 'parameters_to_test', 'sources'];
    const missing = required.filter((key) => item[key] == null);
    if (missing.length) throw new Error(`${item.id} missing ${missing.join(', ')}`);
    if (!item.sources.length || item.sources.some((source) => !source.title || !source.url || !source.publisher || !source.accessed_date)) throw new Error(`${item.id} has incomplete source metadata`);
    if (!item.what_it_measures_th || !item.default_parameters || !item.source_scope) throw new Error(`${item.id} missing Thai summary, machine-readable defaults, or source scope`);
}

function toMarkdown(item) {
    const bullets = (items) => items.length ? items.map((entry) => `- ${entry}`).join('\n') : '- Unknown / not specified';
    const rules = ['bullish', 'bearish', 'neutral'].map((side) => `### ${side[0].toUpperCase()}${side.slice(1)}\n\n${bullets(item.interpretation_rules[side])}`).join('\n\n');
    return `# ${item.name_en}\n\n**Thai name:** ${item.name_th}\n\n**Tier:** ${item.tier}\n\n## What it measures\n\n${item.what_it_measures}\n\n**ภาษาไทย:** ${item.what_it_measures_th}\n\n## Formula and defaults\n\n\`${item.formula}\`\n\n\`default_parameters\`: \`${JSON.stringify(item.default_parameters)}\`\n\n## Inputs\n\n${bullets(item.inputs)}\n\n## Testable interpretation\n\n${rules}\n\n## Thai explanations\n\n- Bullish: ${item.interpretation_rules_th.bullish}\n- Bearish: ${item.interpretation_rules_th.bearish}\n- Neutral: ${item.interpretation_rules_th.neutral}\n\n## Confirmations needed\n\n${bullets(item.confirmations_needed)}\n\n## Common failure modes\n\n${bullets(item.common_failure_modes)}\n\n## Market regimes and timeframes\n\n- Best regimes: ${item.best_market_regime.join(', ')}\n- ${item.timeframe_notes}\n\n## Parameters to test\n\n${bullets(item.parameters_to_test)}\n\n## Source scope\n\n${item.source_scope}\n\n## Sources\n\n${item.sources.map((source) => `- [${source.title}](${source.url}) — ${source.publisher}; accessed ${source.accessed_date}.`).join('\n')}\n`;
}

function buildItem(topic) {
    return { ...BASE(topic), ...topic };
}

async function buildKnowledge({ root = path.resolve(__dirname, '../../knowledge-base/technical-analysis') } = {}) {
    const definitionsDir = path.join(root, 'topics');
    await fs.mkdir(definitionsDir, { recursive: true });
    for (const topic of TOPICS) {
        const item = buildItem(topic);
        validateItem(item);
        await fs.writeFile(path.join(definitionsDir, `${item.id}.json`), `${JSON.stringify(item, null, 2)}\n`, 'utf8');
        await fs.writeFile(path.join(definitionsDir, `${item.id}.md`), toMarkdown(item), 'utf8');
    }
    await fs.writeFile(path.join(root, 'README.md'), `# Technical Analysis Knowledge Base\n\nThis directory stores source-cited, implementable technical-analysis rules. Each topic has a JSON record and a human-readable Markdown rendering under \`topics/\`. The files paraphrase the cited sources; formulas and threshold rules are explicit engine conventions and remain hypotheses until backtested.\n\nThe SET50 universe currently uses the official H1 2026 constituents PDF because the H2 2026 member download is gated behind SET member login. This is stated in \`universe.json\` and the dataset report; it is not presented as the current H2 list.\n\nYahoo Finance bars are retained in ignored local data files for personal/analytical work only, subject to Yahoo and upstream provider terms. They are not redistributed. Daily OHLCV cannot establish intraday volume-at-price, exact VWAP/Market Profile, or within-bar sequencing.\n\n## Topics\n\n${TOPICS.map((topic) => `- [${topic.name_en}](topics/${topic.id}.md) — Tier ${topic.tier}.`).join('\n')}\n`);
    return TOPICS.length;
}

if (require.main === module) buildKnowledge().then((count) => process.stdout.write(`Wrote ${count} topic JSON/Markdown pairs.\n`)).catch((error) => { process.stderr.write(`${error.name}: ${error.message}\n`); process.exitCode = 1; });

module.exports = { SOURCES, TOPICS, buildItem, buildKnowledge, toMarkdown, validateItem };
