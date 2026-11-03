const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('successful technical data reaches indicator rendering and the chart', async () => {
    const html = fs.readFileSync(require.resolve('../dashboard.html'), 'utf8');
    const technical = html.slice(html.indexOf('// ===== Technical analysis tab'));
    const source = technical.slice(technical.indexOf('async function load(sym)'), technical.indexOf('// ---------- events ----------'));
    const elements = new Map(); let chartCalls = 0, indicatorCalls = 0;
    const noop = () => {};
    const context = { state: { req: 0, interval: '1d', range: '1y' },
        $: id => { if (!elements.has(id)) elements.set(id, {}); return elements.get(id); },
        loadTimeframes: async () => {}, chartLib: async () => {}, removeChart: noop, syncPurpose: noop,
        showError: noop, setCards: noop, esc: String, intervalLabel: String, dateTh: String,
        fetch: async () => ({ ok: true, status: 200, json: async () => ({ symbol: 'WMT', interval: '1d', range: '1y', bars: [{ close: 100 }] }) }),
        derive: () => ({ rsi: 55 }), renderStrip: noop, renderShortTermForecast: noop,
        renderIndicators: (d, derived) => { assert.equal(derived.rsi, 55); indicatorCalls++; },
        renderLevels: noop, renderPatterns: noop, renderRates: noop, renderPlans: noop, renderWhy: noop,
        renderChart: () => chartCalls++, console
    };
    vm.createContext(context);
    await vm.runInContext(source + '\nload("WMT")', context);
    assert.equal(indicatorCalls, 1);
    assert.equal(chartCalls, 1);
    assert.equal(context.state.data.symbol, 'WMT');
});
