'use strict';

const SHORT_TERM_TARGET = Object.freeze({
    id: 'us-equity-5m-15m-v1',
    interval: '5m',
    horizonBars: 3,
    horizonMinutes: 15,
    entryPolicy: 'next_bar_open_after_signal_close',
    outcomePolicy: 'close_after_three_complete_bars'
});

const REASONS_TH = Object.freeze({
    unsupported_market: 'Forecast นี้รองรับเฉพาะหุ้นสามัญที่จดทะเบียนในตลาดสหรัฐฯ',
    unsupported_interval: 'Forecast ระยะสั้นรุ่นแรกใช้กรอบ 5 นาที',
    insufficient_history: 'แท่งที่ปิดแล้วมีไม่พอสำหรับคำนวณข้อมูลทางเทคนิค',
    training_data_unavailable: 'ยังไม่มีชุดข้อมูล 5 นาทีที่ยืนยันสิทธิ์ฝึกโมเดลและแสดงผลในเว็บ',
    model_not_supported: 'ยังไม่มีโมเดลที่ผ่านการทดสอบล่วงหน้าและพร้อมแสดงผล',
    artifact_not_validated: 'ข้อมูลกำกับโมเดลยังไม่ผ่านการตรวจสอบครบทุกขั้น',
    stale_data: 'ข้อมูลแท่งล่าสุดเก่าเกินไปสำหรับการประเมินระยะสั้น',
    invalid_model_output: 'ผลโมเดลไม่ผ่านการตรวจสอบ จึงไม่แสดงความน่าจะเป็น'
});

function unavailable(context, reasonCode) {
    return {
        status: 'unavailable', supported: false, reasonCode,
        reasonTh: REASONS_TH[reasonCode] || REASONS_TH.model_not_supported,
        symbol: String(context.symbol || '').toUpperCase(), interval: SHORT_TERM_TARGET.interval,
        horizonBars: SHORT_TERM_TARGET.horizonBars, horizonMinutes: SHORT_TERM_TARGET.horizonMinutes,
        asOf: context.asOf || null, targetId: SHORT_TERM_TARGET.id,
        direction: null, probabilities: null, technicalContext: null, modelVersion: null, dataVersion: null
    };
}

function isUsCommonStockSymbol(symbol) {
    const value = String(symbol || '').toUpperCase();
    return /^[A-Z][A-Z0-9.-]{0,14}$/.test(value) && !value.endsWith('.BK') && !/[\^=]/.test(value);
}

function validProbabilities(probabilities) {
    if (!probabilities || typeof probabilities !== 'object') return false;
    const values = ['down', 'sideways', 'up'].map((key) => probabilities[key]);
    return values.every((value) => Number.isFinite(value) && value >= 0 && value <= 1)
        && Math.abs(values.reduce((sum, value) => sum + value, 0) - 1) <= 1e-6;
}

function artifactIsValidated(result) {
    // The project does not yet have a server-owned artifact loader that verifies files,
    // rights snapshots, hashes, scope, calibration, and shadow evidence. Declarative flags
    // supplied with a result are not proof, so no result can enable probabilities yet.
    return false;
}

function buildShortTermForecastStatus(context = {}) {
    if (context.market !== 'US' || !isUsCommonStockSymbol(context.symbol)) return unavailable(context, 'unsupported_market');
    if (context.interval !== SHORT_TERM_TARGET.interval) return unavailable(context, 'unsupported_interval');
    if (context.instrumentType !== 'COMMON_STOCK') return unavailable(context, 'unsupported_market');
    if (context.sourceApproved !== true) return unavailable(context, 'training_data_unavailable');
    if (!Number.isInteger(context.closedBarCount) || context.closedBarCount < 200) return unavailable(context, 'insufficient_history');

    const result = context.forecastResult;
    if (!result || result.status !== 'supported' || result.targetId !== SHORT_TERM_TARGET.id) return unavailable(context, 'model_not_supported');
    if (!artifactIsValidated(result)) return unavailable(context, 'artifact_not_validated');
    const asOfMs = Date.parse(context.asOf || '');
    if (!Number.isFinite(asOfMs) || !Number.isFinite(context.nowMs ?? Date.now())
        || (context.nowMs ?? Date.now()) - asOfMs > 30 * 60000 || asOfMs > (context.nowMs ?? Date.now())) return unavailable(context, 'stale_data');
    if (!validProbabilities(result.probabilities)) return unavailable(context, 'invalid_model_output');
    const direction = ['down', 'sideways', 'up'].reduce((best, key) => result.probabilities[key] > result.probabilities[best] ? key : best, 'down');
    return {
        status: 'supported', supported: true, reasonCode: null, reasonTh: null,
        symbol: String(context.symbol).toUpperCase(), interval: SHORT_TERM_TARGET.interval,
        horizonBars: SHORT_TERM_TARGET.horizonBars, horizonMinutes: SHORT_TERM_TARGET.horizonMinutes,
        asOf: context.asOf || null, targetId: SHORT_TERM_TARGET.id,
        direction, probabilities: { down: result.probabilities.down, sideways: result.probabilities.sideways, up: result.probabilities.up },
        technicalContext: result.technicalContext && typeof result.technicalContext === 'object' ? result.technicalContext : null,
        modelVersion: typeof result.modelVersion === 'string' ? result.modelVersion : null,
        dataVersion: typeof result.dataVersion === 'string' ? result.dataVersion : null
    };
}

module.exports = { REASONS_TH, SHORT_TERM_TARGET, artifactIsValidated, buildShortTermForecastStatus, validProbabilities };
