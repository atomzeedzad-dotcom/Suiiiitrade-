'use strict';

const ta = require('./indicators');
const { detectCandles, detectDoubleTopsAndBottoms } = require('./patterns');
const { aggregateCompletedWeeks, matchPivotDivergence } = require('./structure');

const crossUp = (a, b, i) => i > 0 && a[i - 1] != null && b[i - 1] != null && a[i] != null && b[i] != null && a[i - 1] <= b[i - 1] && a[i] > b[i];
const crossDown = (a, b, i) => i > 0 && a[i - 1] != null && b[i - 1] != null && a[i] != null && b[i] != null && a[i - 1] >= b[i - 1] && a[i] < b[i];

function generateRuleSignals(bars, { benchmarkBars = null } = {}) {
    const n = bars.length, closes = bars.map((bar) => Number(bar.close));
    const empty = (side) => ({ side, signals: new Array(n).fill(false) });
    const rules = {
        ema20_50_bull_cross: empty('long'), ema20_50_bear_cross: empty('short'),
        rsi_oversold_recovery: empty('long'), rsi_overbought_fall: empty('short'),
        macd_bull_cross: empty('long'), macd_bear_cross: empty('short'),
        bollinger_lower_reentry: empty('long'), bollinger_upper_reentry: empty('short'),
        donchian_20_breakout: empty('long'), donchian_20_breakdown: empty('short'),
        volume_confirmed_breakout: empty('long'), stochastic_bull_cross: empty('long'), stochastic_bear_cross: empty('short'),
        supertrend_bull_flip: empty('long'), supertrend_bear_flip: empty('short'),
        bullish_engulfing: empty('long'), bearish_engulfing: empty('short'),
        double_bottom_breakout: empty('long'), double_top_breakdown: empty('short'),
        adx_directional_trend: empty('long'), adx_bearish_directional_trend: empty('short'),
        cci_oversold_recovery: empty('long'), cci_overbought_fall: empty('short'),
        williams_oversold_recovery: empty('long'), williams_overbought_fall: empty('short'),
        mfi_oversold_recovery: empty('long'), mfi_overbought_fall: empty('short'),
        cmf_bull_cross: empty('long'), cmf_bear_cross: empty('short'),
        obv_bull_slope_cross: empty('long'), obv_bear_slope_cross: empty('short'),
        psar_bull_flip: empty('long'), psar_bear_flip: empty('short'),
        keltner_upper_breakout: empty('long'), keltner_lower_breakdown: empty('short'),
        squeeze_up_breakout: empty('long'), squeeze_down_breakout: empty('short'),
        ichimoku_bull_cloud_break: empty('long'), ichimoku_bear_cloud_break: empty('short'),
        hammer_after_decline: empty('long'), shooting_star_after_rally: empty('short'),
        morning_star: empty('long'), evening_star: empty('short'),
        rsi_regular_divergence_bull: empty('long'), rsi_regular_divergence_bear: empty('short'),
        relative_strength_63_cross: benchmarkBars ? empty('long') : { side: 'none', status: 'benchmark_missing', signals: new Array(n).fill(null) },
        weekly_trend_ema20_cross: empty('long'), weekly_trend_ema20_bear_cross: empty('short'),
        // Explicitly non-trading outputs keep subjective/intraday topics out of the backtest.
        vwap_intraday: { side: 'none', status: 'unavailable_daily_ohlcv', signals: new Array(n).fill(null) },
        volume_profile: { side: 'none', status: 'unavailable_daily_ohlcv', signals: new Array(n).fill(null) },
        sector_rotation: { side: 'none', status: 'requires_historical_sector_membership', signals: new Array(n).fill(null) },
        breadth_regime: { side: 'none', status: 'requires_point_in_time_breadth_universe', signals: new Array(n).fill(null) },
        elliott_wave: { side: 'none', status: 'low_objectivity_no_auto_trade', signals: new Array(n).fill(null) },
        wyckoff_vsa: { side: 'none', status: 'subjective_checklist_no_auto_trade', signals: new Array(n).fill(null) }
    };
    const e20 = ta.ema(closes, 20), e50 = ta.ema(closes, 50), rsi = ta.rsi(closes, 14), macd = ta.macd(closes);
    const bands = ta.bollingerBands(closes, 20, 2), donchian = ta.donchian(bars, 20), volumeRatio = ta.volumeRatio(bars, 20);
    const stoch = ta.stochastic(bars), supertrend = ta.supertrend(bars), dmi = ta.dmi(bars, 14), candles = detectCandles(bars);
    const cci = ta.cci(bars, 20), williams = ta.williamsR(bars, 14), mfi = ta.mfi(bars, 14), cmf = ta.cmf(bars, 20), obv = ta.obv(bars);
    const sar = ta.parabolicSar(bars), keltner = ta.keltner(bars), squeeze = ta.squeeze(bands), ichimoku = ta.ichimoku(bars);
    const obvSlope = obv.map((value, i) => i < 20 ? null : value - obv[i - 20]);
    const zeroLine = new Array(n).fill(0);
    const volumeValid = (i, period) => i >= period - 1 && bars.slice(i - period + 1, i + 1).every((bar) => bar.volume != null && Number.isFinite(Number(bar.volume)) && Number(bar.volume) > 0);
    const weeklyBars = aggregateCompletedWeeks(bars), weeklyEma = ta.ema(weeklyBars.map((bar) => bar.close), 20);
    const weeklyUp = new Array(n).fill(null);
    let weekIndex = 0, priorWeeklyState = null;
    for (let i = 0; i < n; i++) {
        while (weekIndex < weeklyBars.length && weeklyBars[weekIndex].date <= bars[i].date) {
            priorWeeklyState = weeklyEma[weekIndex] == null ? null : weeklyBars[weekIndex].close > weeklyEma[weekIndex];
            weekIndex++;
        }
        weeklyUp[i] = priorWeeklyState;
    }
    const rs = benchmarkBars ? ta.relativeStrength(bars, benchmarkBars) : null;
    const rs63 = rs && rs.map((row, i) => i < 63 || row.value == null || rs[i - 63].value == null ? null : row.value / rs[i - 63].value - 1);
    for (let i = 1; i < n; i++) {
        rules.ema20_50_bull_cross.signals[i] = crossUp(e20, e50, i);
        rules.ema20_50_bear_cross.signals[i] = crossDown(e20, e50, i);
        rules.rsi_oversold_recovery.signals[i] = rsi[i - 1] != null && rsi[i - 1] < 30 && rsi[i] != null && rsi[i] >= 30;
        rules.rsi_overbought_fall.signals[i] = rsi[i - 1] != null && rsi[i - 1] > 70 && rsi[i] != null && rsi[i] <= 70;
        rules.macd_bull_cross.signals[i] = crossUp(macd.line, macd.signal, i);
        rules.macd_bear_cross.signals[i] = crossDown(macd.line, macd.signal, i);
        rules.bollinger_lower_reentry.signals[i] = closes[i - 1] < bands.lower[i - 1] && closes[i] >= bands.lower[i];
        rules.bollinger_upper_reentry.signals[i] = closes[i - 1] > bands.upper[i - 1] && closes[i] <= bands.upper[i];
        const priorHigh = i > 20 ? donchian.upper[i - 1] : null, priorLow = i > 20 ? donchian.lower[i - 1] : null;
        rules.donchian_20_breakout.signals[i] = priorHigh != null && closes[i] > priorHigh;
        rules.donchian_20_breakdown.signals[i] = priorLow != null && closes[i] < priorLow;
        const recentVolume = bars.slice(Math.max(0, i - 19), i + 1).map((bar) => bar.volume);
        const volumeUsable = i >= 19 && recentVolume.every((value) => value != null && Number.isFinite(Number(value)) && Number(value) > 0);
        rules.volume_confirmed_breakout.signals[i] = !volumeUsable ? null : rules.donchian_20_breakout.signals[i] && volumeRatio[i] != null && volumeRatio[i] >= 1.5;
        rules.stochastic_bull_cross.signals[i] = crossUp(stoch.k, stoch.d, i) && stoch.k[i] < 20;
        rules.stochastic_bear_cross.signals[i] = crossDown(stoch.k, stoch.d, i) && stoch.k[i] > 80;
        rules.supertrend_bull_flip.signals[i] = supertrend.direction[i - 1] === -1 && supertrend.direction[i] === 1;
        rules.supertrend_bear_flip.signals[i] = supertrend.direction[i - 1] === 1 && supertrend.direction[i] === -1;
        rules.bullish_engulfing.signals[i] = candles.bullishEngulfing[i];
        rules.bearish_engulfing.signals[i] = candles.bearishEngulfing[i];
        rules.adx_directional_trend.signals[i] = dmi.adx[i] != null && dmi.adx[i] >= 25 && crossUp(dmi.plusDi, dmi.minusDi, i);
        rules.adx_bearish_directional_trend.signals[i] = dmi.adx[i] != null && dmi.adx[i] >= 25 && crossUp(dmi.minusDi, dmi.plusDi, i);
        rules.cci_oversold_recovery.signals[i] = cci[i - 1] != null && cci[i - 1] < -100 && cci[i] != null && cci[i] >= -100;
        rules.cci_overbought_fall.signals[i] = cci[i - 1] != null && cci[i - 1] > 100 && cci[i] != null && cci[i] <= 100;
        rules.williams_oversold_recovery.signals[i] = williams[i - 1] != null && williams[i - 1] < -80 && williams[i] != null && williams[i] >= -80;
        rules.williams_overbought_fall.signals[i] = williams[i - 1] != null && williams[i - 1] > -20 && williams[i] != null && williams[i] <= -20;
        rules.mfi_oversold_recovery.signals[i] = !volumeValid(i, 14) ? null : mfi[i - 1] != null && mfi[i - 1] < 20 && mfi[i] != null && mfi[i] >= 20;
        rules.mfi_overbought_fall.signals[i] = !volumeValid(i, 14) ? null : mfi[i - 1] != null && mfi[i - 1] > 80 && mfi[i] != null && mfi[i] <= 80;
        rules.cmf_bull_cross.signals[i] = !volumeValid(i, 20) ? null : crossUp(cmf, zeroLine, i);
        rules.cmf_bear_cross.signals[i] = !volumeValid(i, 20) ? null : crossDown(cmf, zeroLine, i);
        rules.obv_bull_slope_cross.signals[i] = !volumeValid(i, 20) ? null : obvSlope[i - 1] != null && obvSlope[i - 1] <= 0 && obvSlope[i] != null && obvSlope[i] > 0;
        rules.obv_bear_slope_cross.signals[i] = !volumeValid(i, 20) ? null : obvSlope[i - 1] != null && obvSlope[i - 1] >= 0 && obvSlope[i] != null && obvSlope[i] < 0;
        rules.psar_bull_flip.signals[i] = sar[i - 1] != null && sar[i] != null && closes[i - 1] <= sar[i - 1] && closes[i] > sar[i];
        rules.psar_bear_flip.signals[i] = sar[i - 1] != null && sar[i] != null && closes[i - 1] >= sar[i - 1] && closes[i] < sar[i];
        rules.keltner_upper_breakout.signals[i] = keltner.upper[i - 1] != null && closes[i - 1] <= keltner.upper[i - 1] && closes[i] > keltner.upper[i];
        rules.keltner_lower_breakdown.signals[i] = keltner.lower[i - 1] != null && closes[i - 1] >= keltner.lower[i - 1] && closes[i] < keltner.lower[i];
        rules.squeeze_up_breakout.signals[i] = squeeze.on[i - 1] === true && priorHigh != null && closes[i] > priorHigh;
        rules.squeeze_down_breakout.signals[i] = squeeze.on[i - 1] === true && priorLow != null && closes[i] < priorLow;
        const cloudTop = Math.max(ichimoku.cloudAAtCurrent[i] ?? -Infinity, ichimoku.cloudBAtCurrent[i] ?? -Infinity);
        const cloudBottom = Math.min(ichimoku.cloudAAtCurrent[i] ?? Infinity, ichimoku.cloudBAtCurrent[i] ?? Infinity);
        rules.ichimoku_bull_cloud_break.signals[i] = Number.isFinite(cloudTop) && closes[i - 1] <= cloudTop && closes[i] > cloudTop && ichimoku.tenkan[i] > ichimoku.kijun[i];
        rules.ichimoku_bear_cloud_break.signals[i] = Number.isFinite(cloudBottom) && closes[i - 1] >= cloudBottom && closes[i] < cloudBottom && ichimoku.tenkan[i] < ichimoku.kijun[i];
        const priorFive = closes.slice(Math.max(0, i - 5), i);
        const declining = priorFive.length === 5 && closes[i - 5] > closes[i - 1], rising = priorFive.length === 5 && closes[i - 5] < closes[i - 1];
        rules.hammer_after_decline.signals[i] = declining && candles.hammer[i];
        rules.shooting_star_after_rally.signals[i] = rising && candles.shootingStar[i];
        rules.morning_star.signals[i] = candles.morningStar[i];
        rules.evening_star.signals[i] = candles.eveningStar[i];
        rules.weekly_trend_ema20_cross.signals[i] = weeklyUp[i] === true && crossUp(e20, e50, i);
        rules.weekly_trend_ema20_bear_cross.signals[i] = weeklyUp[i] === false && crossDown(e20, e50, i);
        if (rs63) rules.relative_strength_63_cross.signals[i] = rs63[i - 1] != null && rs63[i - 1] <= 0 && rs63[i] != null && rs63[i] > 0;
    }
    for (const event of detectDoubleTopsAndBottoms(bars)) {
        const key = event.type === 'double_top' ? 'double_top_breakdown' : 'double_bottom_breakout';
        const i = event.confirmIndex;
        if (!volumeValid(i, 20)) rules[key].signals[i] = null;
        else rules[key].signals[i] = volumeRatio[i] != null && volumeRatio[i] >= 1.2;
    }
    for (const event of matchPivotDivergence(bars, rsi, { pivotWidth: 3, maxPairDistance: 5 })) {
        if (event.type === 'regular_bullish') rules.rsi_regular_divergence_bull.signals[event.confirmedAt] = true;
        if (event.type === 'regular_bearish') rules.rsi_regular_divergence_bear.signals[event.confirmedAt] = true;
    }
    return rules;
}

module.exports = { generateRuleSignals };
