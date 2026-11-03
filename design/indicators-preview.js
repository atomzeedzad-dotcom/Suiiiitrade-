'use strict';
// Local review of the indicators tab: the real dashboard.html without its login redirect; everything else comes from the
// local server. Needs the `api` launch config running on port 3902.
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const API_PORT = 3902;

http.createServer((req, res) => {
    const pathname = req.url.split('?')[0];
    if (pathname !== '/' && pathname !== '/dashboard.html') {
        const up = http.request({ host: '127.0.0.1', port: API_PORT, path: req.url, method: req.method, headers: req.headers }, (r) => {
            res.writeHead(r.statusCode, r.headers);
            r.pipe(res);
        });
        up.on('error', () => { res.writeHead(502); res.end(); });
        req.pipe(up);
        return;
    }
    const html = fs.readFileSync(path.resolve(__dirname, '../dashboard.html'), 'utf8').replace(/\n\s*checkAuth\(\);/, '\n');
    res.setHeader('Content-Type', 'text/html;charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(html);
}).listen(3910, () => console.log('indicators preview on http://localhost:3910/?tab=indicators'));
