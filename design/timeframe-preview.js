'use strict';
// Local review: exact production technical markup/IIFE, actual Yahoo history and timeframe service.
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const cheerio = require('cheerio');
const YahooFinance = require('yahoo-finance2').default;
const yf = new YahooFinance({ suppressNotices: ['yahooSurvey', 'ripHistorical'] });
const tf = require('../services/ta/timeframes');
const { buildTechnical } = require('../services/ta/technical');

function html() {
    const source = fs.readFileSync(path.resolve(__dirname, '../dashboard.html'), 'utf8'), $ = cheerio.load(source);
    const markup = $('#tab-technical').removeClass('hidden').attr('style', 'display:block').prop('outerHTML');
    const styles = $('style').toArray().map((el) => $.html(el)).join('\n');
    const script = [...source.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].find((m) => m[1].includes('// ===== Technical analysis tab'))[1];
    return `<!doctype html><html lang="th" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${styles}<style>body{display:block!important;padding:16px}#tab-technical{display:block!important}#preview-audit{white-space:pre-wrap}</style><script src="https://cdn.tailwindcss.com"></script><script src="https://unpkg.com/lightweight-charts@5.2.1/dist/lightweight-charts.standalone.production.js"></script></head><body><p>Local preview · ข้อมูลจริงจาก Yahoo Finance · <button id="preview-theme">สลับธีม</button></p><details><summary>ตรวจมุมมองจริงของกราฟ</summary><pre id="preview-audit"></pre></details><p id="preview-error" role="alert"></p>${markup}<script>
    document.getElementById('preview-theme').onclick=()=>{document.documentElement.dataset.theme=document.documentElement.dataset.theme==='dark'?'light':'dark';};
    addEventListener('error',e=>document.getElementById('preview-error').textContent=e.message);
    addEventListener('unhandledrejection',e=>document.getElementById('preview-error').textContent=String(e.reason));
    const lib=window.LightweightCharts;if(lib)window.LightweightCharts={...lib,createChart:(container,options)=>{const chart=lib.createChart(container,options);chart.timeScale().subscribeVisibleLogicalRangeChange(range=>{document.getElementById('preview-audit').textContent=JSON.stringify({logicalRange:range,span:range?range.to-range.from:null},null,2);});return chart;}};
    </script><script>${script}</script><script>window.openTechnical(new URLSearchParams(location.search).get('symbol')||'AAPL');</script></body></html>`;
}

http.createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
        const url = new URL(req.url, 'http://127.0.0.1');
        if (url.pathname === '/') { res.setHeader('Content-Type', 'text/html;charset=utf-8'); return res.end(html()); }
        res.setHeader('Content-Type', 'application/json');
        if (url.pathname === '/api/technical/timeframes') return res.end(JSON.stringify(tf.catalog()));
        if (url.pathname === '/api/technical/catalog') return res.end(fs.readFileSync(path.resolve(__dirname, '../services/ta/catalogLite.json')));
        if (url.pathname === '/api/technical') {
            const symbol = url.searchParams.get('symbol') || 'AAPL', interval = url.searchParams.get('interval') || '1d', range = url.searchParams.get('range') || '6mo';
            const resolution = tf.resolve(interval, range);
            if (!resolution.ok) { res.statusCode = 400; return res.end(JSON.stringify({ error: resolution.error })); }
            const loaded = await tf.loadBars(yf, symbol, interval, range);
            const result = buildTechnical(loaded.rows, { symbol, interval, range, timezone: loaded.timezone });
            return res.end(JSON.stringify({ ...result, timeframe: loaded.timeframe }));
        }
        res.statusCode = 404; res.end('{}');
    } catch (error) { res.statusCode = 502; res.end(JSON.stringify({ error: error.message })); }
}).listen(3909, '127.0.0.1', () => process.stdout.write('Real-data timeframe preview: http://127.0.0.1:3909\n'));
