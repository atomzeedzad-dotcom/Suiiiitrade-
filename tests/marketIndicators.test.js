const test = require('node:test');
const assert = require('node:assert/strict');
const m = require('../services/marketIndicators');

test('CNBC quote parsing strips commas and percent, skips empty rows', () => {
    const q = m.parseCnbcQuotes([
        { symbol: '.SPX', last: '7,580.07', previous_day_closing: '7,720.39', last_time: '2026-10-30' },
        { symbol: 'US2Y', last: '4.592%', previous_day_closing: '4.656%', last_time: '2026-10-30T16:05:00.000-0500' },
        { symbol: 'BAD', last: 'N/A' }
    ]);
    assert.deepEqual(q['.SPX'], { last: 7580.07, prev: 7720.39, day: '2026-10-30' });
    assert.equal(q.US2Y.prev, 4.656);
    assert.equal(q.US2Y.day, '2026-10-30');
    assert.equal(q.BAD, undefined);
});

test('ISM press-release titles parse into periods, values and release days', () => {
    const text = 'Latest Oct 05, 2026, 10:00 ET Services PMI® at 54.9%; September 2026 ISM® Services PMI® Report words Oct 01, 2026, 10:00 ET Manufacturing PMI® at 54.5%; September 2026 ISM® Manufacturing PMI® Report Sep 01, 2026, 10:00 ET Manufacturing PMI at 54.6%; August 2026 ISM report';
    const r = m.parseIsmReleases(text);
    assert.deepEqual(r.Manufacturing.map((x) => [x.period, x.value, x.released]), [['2026-08-01', 54.6, '2026-09-01'], ['2026-09-01', 54.5, '2026-10-01']]);
    assert.deepEqual(r.Services[0], { released: '2026-10-05', period: '2026-09-01', value: 54.9 });
});

test('ISM business-day rule reproduces the real 2026 release dates', () => {
    const mfg = { 2: '2026-02-02', 3: '2026-03-02', 4: '2026-04-01', 5: '2026-05-01', 6: '2026-06-01', 7: '2026-07-01', 8: '2026-08-03', 9: '2026-09-01', 10: '2026-10-01' };
    const svc = { 2: '2026-02-04', 3: '2026-03-04', 4: '2026-04-06', 5: '2026-05-05', 6: '2026-06-03', 7: '2026-07-06', 8: '2026-08-05', 9: '2026-09-03', 10: '2026-10-05' };
    for (const [month, day] of Object.entries(mfg)) assert.equal(m.ismReleaseDay(2026, Number(month), 1), day);
    for (const [month, day] of Object.entries(svc)) assert.equal(m.ismReleaseDay(2026, Number(month), 3), day);
    assert.equal(m.nextIsmDay('2026-11-01', 1), '2026-11-02');
    assert.equal(m.nextIsmDay('2026-12-02', 1), '2027-01-04');
});

test('FOMC calendar parser takes the last meeting day and the projection marker', () => {
    const html = `<div class="panel"><div class="panel-heading"><h4>2026 FOMC Meetings</h4></div>
      <div class="fomc-meeting"><div class="fomc-meeting__month"><strong>October</strong></div><div class="fomc-meeting__date">27-28</div></div>
      <div class="fomc-meeting"><div class="fomc-meeting__month"><strong>December</strong></div><div class="fomc-meeting__date">8-9*</div></div>
      <div class="fomc-meeting"><div class="fomc-meeting__month"><strong>Apr/May</strong></div><div class="fomc-meeting__date">30-1</div></div></div>`;
    const list = m.parseFomcCalendar(html);
    assert.deepEqual(list.map((x) => [x.day, x.sep]), [['2026-05-01', false], ['2026-10-28', false], ['2026-12-09', true]]);
});

test('Eastern release times convert across daylight saving', () => {
    assert.equal(m.etToIso('2026-10-29', '08:30'), '2026-10-29T12:30:00.000Z');
    assert.equal(m.etToIso('2026-11-06', '08:30'), '2026-11-06T13:30:00.000Z');
});

test('pickNext skips a release whose time has passed today', () => {
    const days = ['2026-11-05', '2026-11-12'];
    assert.equal(m.pickNext(days, '08:30', Date.parse('2026-11-05T13:00:00Z')).day, '2026-11-05');
    assert.equal(m.pickNext(days, '08:30', Date.parse('2026-11-05T14:00:00Z')).day, '2026-11-12');
});

test('year-over-year uses the same month a year earlier; payrolls are month differences', () => {
    const yoy = m.yoySeries([['2025-09-01', 100], ['2025-10-01', 101], ['2026-09-01', 103], ['2026-10-01', 104.03]]);
    assert.deepEqual(yoy.map((r) => [r[0], Number(r[1].toFixed(2))]), [['2026-09-01', 3], ['2026-10-01', 3]]);
    assert.deepEqual(m.diffSeries([['a', 100], ['b', 129]]), [['b', 29]]);
});

test('day change is computed from last and previous close, not the feed percent', () => {
    const bars = [['2026-10-29', 4.656], ['2026-10-30', 4.581]];
    const pt = m.marketPoint({ last: 4.592, prev: 4.656, day: '2026-10-30' }, bars, Date.parse('2026-10-30T22:00:00Z'));
    assert.equal(pt.value, 4.592);
    assert.ok(Math.abs(pt.change - -0.064) < 1e-9);
    assert.deepEqual(pt.series[pt.series.length - 1], ['2026-10-30', 4.592]);
});

test('a weekend spot quote reports the last session move, not a flat zero', () => {
    const bars = [['2026-10-29', 3950], ['2026-10-30', 3875]];
    const pt = m.marketPoint({ last: 3875, prev: 3875, day: '2026-11-01' }, bars, Date.parse('2026-11-01T12:00:00Z'));
    assert.equal(pt.change, -75);
    assert.equal(pt.day, '2026-10-30');
});

test('a quote newer than the closes extends the series', () => {
    const pt = m.marketPoint({ last: 105, prev: 100, day: '2026-11-02' }, [['2026-10-29', 90], ['2026-10-30', 100]], Date.parse('2026-11-02T15:00:00Z'));
    assert.deepEqual(pt.series.at(-1), ['2026-11-02', 105]);
    assert.ok(Math.abs(pt.changePct - 5) < 1e-9);
});

test('equity reading follows drawdown and the 200-day average', () => {
    assert.equal(m.equityBand({ fromHigh: -3, ma200: 90 }, 100).tone, 'good');
    assert.equal(m.equityBand({ fromHigh: -3, ma200: 110 }, 100).tone, 'caution');
    assert.equal(m.equityBand({ fromHigh: -12, ma200: 90 }, 100).tone, 'caution');
    assert.equal(m.equityBand({ fromHigh: -27, ma200: 90 }, 100).tone, 'bad');
});

test('threshold bands sit at the documented boundaries', () => {
    assert.equal(m.pickBand(m.VIX_BANDS, 19.42).label, 'ปกติ');
    assert.equal(m.pickBand(m.VIX_BANDS, 30).label, 'ตื่นกลัว');
    assert.equal(m.pickBand(m.FNG_BANDS, 26.2).label, 'กลัว');
    assert.equal(m.pickBand(m.FNG_BANDS, 75).label, 'โลภสุดขีด');
    assert.equal(m.pickBand(m.ISM_BANDS, 50).tone, 'good');
    assert.equal(m.pickBand(m.ISM_BANDS, 49.9).tone, 'caution');
    assert.equal(m.pickBand(m.NFP_BANDS, 29).tone, 'caution');
    assert.equal(m.pickBand(m.CURVE_BANDS, -0.1).tone, 'caution');
    assert.equal(m.pickBand(m.WTI_BANDS, 104).tone, 'bad');
});

test('pillars ignore missing indicators and report how many were left out', () => {
    const item = (id, tone) => ({ id, name: id, value: 1, reading: { tone, label: tone } });
    const pillars = m.buildPillars({ nfp: item('nfp', 'good'), claims: item('claims', 'good'), ism: { id: 'ism', name: 'ism', value: null } });
    const growth = pillars.find((p) => p.id === 'growth');
    assert.equal(growth.tone, 'good');
    assert.equal(growth.missing, 1);
    assert.equal(growth.items.length, 2);
    assert.equal(pillars.find((p) => p.id === 'market').label, 'ไม่มีข้อมูล');
    const thin = m.buildPillars({ wti: { id: 'wti', name: 'wti', value: 1, reading: { tone: 'bad', label: 'bad' } } });
    assert.equal(thin.find((p) => p.id === 'inflation').label, 'ข้อมูลไม่พอสรุป');
});
