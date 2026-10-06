'use strict';

// Local review only: renders the production technical-tab markup against existing provider cache. No live data requests.
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const cheerio = require('cheerio');
const { buildTechnical } = require('../services/ta/technical');
const { fileNameForSymbol } = require('../scripts/ta-data/lib');
const root = path.resolve(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'data/ta/manifest.json'), 'utf8'));
const symbols = new Set(manifest.symbols.filter((r) => r.status === 'verified').map((r) => r.symbol));
const payloads = new Map();

function payload(symbol, interval = '1d', range = '6mo') {
    if (!symbols.has(symbol)) throw new Error('No verified cached history for this symbol');
    if (!['1d', '1wk'].includes(interval)) throw new Error('This local preview has daily and weekly cached data only');
    const key = [symbol, interval, range].join(':');
    if (payloads.has(key)) return payloads.get(key);
    const raw = JSON.parse(fs.readFileSync(path.join(root, 'data/ta/raw', fileNameForSymbol(symbol)), 'utf8'));
    const result = buildTechnical(raw.bars, { symbol, interval, range, source: 'Yahoo Finance · existing local cache' });
    payloads.set(key, result);
    return result;
}

function previewHtml() {
    const source = fs.readFileSync(path.join(root, 'dashboard.html'), 'utf8'), $ = cheerio.load(source);
    const markup = $('#tab-technical').removeClass('hidden').attr('style', 'display:block').prop('outerHTML');
    const styles = $('style').toArray().map((el) => $.html(el)).join('\n');
    const links = $('head link[rel="stylesheet"]').toArray().map((el) => $.html(el)).join('\n');
    const script = [...source.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].find((m) => m[1].includes('// ===== Technical analysis tab'))?.[1];
    if (!markup || !script) throw new Error('Technical-tab extraction failed');
    return `<!doctype html><html lang="th" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
      ${links}${styles}<style>body{display:block!important;background:#f5f5f3!important;padding:16px;color:#202124}#tab-technical{display:block!important}.preview-note{max-width:1320px;margin:0 auto 14px;font:14px system-ui}#preview-audit{white-space:pre-wrap;overflow-wrap:anywhere}</style>
      <script src="https://cdn.tailwindcss.com"></script><script src="https://unpkg.com/lightweight-charts@5.2.1/dist/lightweight-charts.standalone.production.js"></script></head>
      <body><div class="preview-note">Local preview · ข้อมูลแท่งจริงจาก cache เดิม · <button id="preview-theme">สลับธีม</button><details><summary>ตรวจค่าการวาดกราฟจริง</summary><pre id="preview-audit"></pre></details><p id="preview-error" role="alert"></p></div>${markup}
      <script>
      document.getElementById('preview-theme').onclick=()=>{document.documentElement.dataset.theme=document.documentElement.dataset.theme==='dark'?'light':'dark';window.dispatchEvent(new Event('themechange'));};
      window.addEventListener('error',e=>{document.getElementById('preview-error').textContent=e.message;});
      window.addEventListener('unhandledrejection',e=>{document.getElementById('preview-error').textContent=String(e.reason);});
      const library=window.LightweightCharts;
      if(library)window.LightweightCharts={...library,createChart:(container,options)=>{
        const chart=library.createChart(container,options),add=chart.addSeries.bind(chart),records=[];
        const publish=()=>{document.getElementById('preview-audit').textContent=JSON.stringify({logPriceScale:options.rightPriceScale.mode===library.PriceScaleMode.Logarithmic,tradeLines:records},null,2);};
        chart.addSeries=(type,settings,pane)=>{const series=add(type,settings,pane);
          if(type===library.LineSeries&&settings.title&&settings.title.startsWith('เส้น')){const record={title:settings.title,color:settings.color,width:settings.lineWidth,style:settings.lineStyle,autoscaleExcluded:settings.autoscaleInfoProvider()===null};records.push(record);const set=series.setData.bind(series);series.setData=data=>{record.points=data;set(data);publish();};}publish();return series;};return chart;}};
      </script><script>${script}</script><script>window.openTechnical(new URLSearchParams(location.search).get('symbol')||'AAPL');</script></body></html>`;
}

async function main() {
    if (process.argv.includes('--sweep')) {
        let checked = 0, primary = 0, noPrimary = 0, historical = 0, confirmedChannels = 0, hiddenChannels = 0, maxMs = 0;
        const failures = [];
        for (const symbol of symbols) for (const interval of ['1d', '1wk']) {
            const started = performance.now();
            try {
                const r = payload(symbol, interval);
                assert.equal(r.status, 'available');
                assert.ok(r.tradeLines.filter((line) => line.displayRole === 'primary').length <= 1);
                assert.ok(r.tradeLines.every((line) => line.style.lineStyle === 'solid'));
                for (const line of r.tradeLines) {
                    if (line.displayRole === 'primary') { assert.equal(line.brokenAt, null); primary++; }
                    if (line.status === 'broken') { historical++; if (line.points.length) assert.equal(line.points.at(-1).time, line.brokenAt); }
                    if (line.channel) { assert.ok(line.channelMeta.touchCount >= 2); confirmedChannels++; } else hiddenChannels++;
                }
                if (!r.tradeLineDisplay.primaryId) noPrimary++;
                assert.ok(r.plans.every((p) => !p.basisLineId || r.tradeLines.some((line) => line.id === p.basisLineId && line.status !== 'broken')));
                checked++;
            } catch (error) { failures.push({ symbol, interval, message: error.message }); }
            maxMs = Math.max(maxMs, performance.now() - started);
            if ((checked + failures.length) % 100 === 0) process.stdout.write(`Checked ${checked + failures.length} windows\n`);
        }
        process.stdout.write(`${JSON.stringify({ checked, failures, primary, noPrimary, historical, confirmedChannels, hiddenChannels, maxMs: Math.round(maxMs) }, null, 2)}\n`);
        if (failures.length) process.exitCode = 1;
        return;
    }
    const server = http.createServer((req, res) => {
        const url = new URL(req.url, 'http://127.0.0.1');
        res.setHeader('Cache-Control', 'no-store');
        try {
            if (url.pathname === '/api/technical/catalog') {
                res.setHeader('Content-Type', 'application/json');
                res.end(fs.readFileSync(path.join(root, 'services/ta/catalogLite.json')));
            } else if (url.pathname === '/api/technical') {
                res.setHeader('Content-Type', 'application/json');
                res.end(JSON.stringify(payload(url.searchParams.get('symbol') || 'AAPL', url.searchParams.get('interval') || '1d', url.searchParams.get('range') || '6mo')));
            } else if (url.pathname === '/') {
                res.setHeader('Content-Type', 'text/html;charset=utf-8'); res.end(previewHtml());
            } else { res.statusCode = 404; res.end('Not found'); }
        } catch (error) { res.statusCode = 400; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ error: error.message })); }
    });
    server.listen(3908, '127.0.0.1', () => process.stdout.write('Trade-line cached-data preview: http://127.0.0.1:3908\n'));
}

if (require.main === module) main().catch((error) => { process.stderr.write(`${error.stack}\n`); process.exitCode = 1; });
module.exports = { payload, previewHtml };
