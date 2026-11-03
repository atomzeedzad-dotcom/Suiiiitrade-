// Institutional and superinvestor holdings.
//
// Sources (all real, nothing estimated):
//  - SEC EDGAR Form 13F-HR: quarterly long US-listed positions of managers with > $100M. Filed up to 45 days
//    after quarter end, so it is always a lagged snapshot. Confidential positions and shorts are not included.
//  - OpenFIGI mapping API: CUSIP -> exchange ticker (13F only carries CUSIP and issuer name).
//  - Yahoo Finance quoteSummary: per-stock ownership breakdown, top institutions/funds and insider trades.
//  - Wikipedia page summaries: portrait photos (Wikimedia Commons) for managers who have one.
const axios = require('axios');

const SEC_HEADERS = {
    'User-Agent': process.env.SEC_USER_AGENT || 'portfolio-app-dev user@example.com',
    Accept: 'application/json, text/xml, */*'
};

// Curated managers, CIKs verified against data.sec.gov submissions.
//  group: legend = investors known by name, hedge = hedge funds, inst = asset managers / sovereign funds.
//  big:   13F tables with thousands of rows. Their parsed tables are kept in memory only (too large for the cache
//         table) and they are left out of the per-stock "who holds this" match, where Yahoo's institution list
//         already covers them.
//  ciks:  one manager filing under several entities (Vanguard split its 13F in 2026); periods are merged.
//  wiki:  Wikipedia article whose lead image is a portrait. logo: Wikimedia Commons file of the firm logo.
//  wikiFirm: article of the firm, used for a picture (usually its head office) when there is no portrait or logo.
//  site:  domain for the favicon fallback.
//  The images themselves are resolved ahead of time by scripts/build-investor-images.js into institutionalImages.json.
const INVESTORS = [
    { id: 'berkshire', group: 'legend', cik: '0001067983', manager: 'Berkshire Hathaway', person: 'Warren Buffett', style: 'หุ้นคุณค่า ถือยาว', wiki: 'Warren_Buffett', site: 'berkshirehathaway.com' },
    { id: 'pershing', group: 'legend', cik: '0001336528', manager: 'Pershing Square', person: 'Bill Ackman', style: 'พอร์ตกระจุก นักเคลื่อนไหว', wiki: 'Bill_Ackman', site: 'pershingsquareholdings.com' },
    { id: 'duquesne', group: 'legend', cik: '0001536411', manager: 'Duquesne Family Office', person: 'Stanley Druckenmiller', style: 'มหภาค ยืดหยุ่นสูง', wikiFirm: 'Duquesne_Family_Office' },
    { id: 'appaloosa', group: 'legend', cik: '0001656456', manager: 'Appaloosa', person: 'David Tepper', style: 'จังหวะตลาด หุ้นฟื้นตัว', wiki: 'David_Tepper' },
    { id: 'baupost', group: 'legend', cik: '0001061768', manager: 'Baupost Group', person: 'Seth Klarman', style: 'หุ้นคุณค่า เน้นส่วนเผื่อความปลอดภัย', wiki: 'Seth_Klarman', site: 'baupost.com' },
    { id: 'himalaya', group: 'legend', cik: '0001709323', manager: 'Himalaya Capital', person: 'Li Lu', style: 'หุ้นคุณค่า พอร์ตกระจุก', site: 'himcap.com', wikiFirm: 'Himalaya_Capital' },
    { id: 'scion', group: 'legend', cik: '0001649339', manager: 'Scion Asset Management', person: 'Michael Burry', style: 'สวนกระแส', logo: 'Scion Asset Management.png', wikiFirm: 'Scion_Asset_Management' },
    { id: 'icahn', group: 'legend', cik: '0000921669', manager: 'Icahn Capital', person: 'Carl Icahn', style: 'นักเคลื่อนไหว', wiki: 'Carl_Icahn', site: 'ielp.com' },
    { id: 'soros', group: 'legend', cik: '0001029160', manager: 'Soros Fund Management', person: 'George Soros', style: 'มหภาค', wiki: 'George_Soros' },
    { id: 'ark', group: 'legend', cik: '0001697748', manager: 'ARK Investment Management', person: 'Cathie Wood', style: 'นวัตกรรม เติบโตสูง', wiki: 'Cathie_Wood', site: 'ark-funds.com' },
    { id: 'akre', group: 'legend', cik: '0001112520', manager: 'Akre Capital Management', person: 'Chuck Akre', style: 'ธุรกิจคุณภาพ ถือยาว', site: 'akrefund.com', wikiFirm: 'Akre_Capital_Management' },
    { id: 'fundsmith', group: 'legend', cik: '0001569205', manager: 'Fundsmith', person: 'Terry Smith', style: 'ธุรกิจคุณภาพ ถือยาว', wiki: 'Terry_Smith_(businessman)', site: 'fundsmith.co.uk' },
    { id: 'gates', group: 'legend', cik: '0001166559', manager: 'Gates Foundation Trust', person: 'มูลนิธิ Bill & Melinda Gates', style: 'มูลนิธิ ถือยาว', wiki: 'Bill_Gates', site: 'gatesfoundation.org' },

    { id: 'bridgewater', group: 'hedge', cik: '0001350694', manager: 'Bridgewater Associates', person: 'ก่อตั้งโดย Ray Dalio', style: 'มหภาค กระจายกว้าง', wiki: 'Ray_Dalio', site: 'bridgewater.com' },
    { id: 'citadel', group: 'hedge', cik: '0001423053', manager: 'Citadel Advisors', person: 'Ken Griffin', style: 'หลายกลยุทธ์ ซื้อขายถี่', wiki: 'Ken_Griffin', logo: 'Citadel LLC Logo.svg', site: 'citadel.com', big: true },
    { id: 'renaissance', group: 'hedge', cik: '0001037389', manager: 'Renaissance Technologies', person: 'ก่อตั้งโดย Jim Simons', style: 'Quant แบบจำลองคณิตศาสตร์', wiki: 'Jim_Simons', logo: 'Renaissance Technologies.png', site: 'rentec.com', big: true },
    { id: 'twosigma', group: 'hedge', cik: '0001179392', manager: 'Two Sigma Investments', person: 'John Overdeck & David Siegel', style: 'Quant ข้อมูลขนาดใหญ่', logo: 'Two Sigma logo.svg', site: 'twosigma.com', big: true },
    { id: 'deshaw', group: 'hedge', cik: '0001009207', manager: 'D. E. Shaw & Co.', person: 'ก่อตั้งโดย David E. Shaw', style: 'Quant หลายกลยุทธ์', big: true, wikiFirm: 'D._E._Shaw_&_Co.' },
    { id: 'millennium', group: 'hedge', cik: '0001273087', manager: 'Millennium Management', person: 'Israel Englander', style: 'หลายผู้จัดการ', wiki: 'Israel_Englander', logo: 'Millennium Management logo 2024.png', site: 'mlp.com', big: true },
    { id: 'point72', group: 'hedge', cik: '0001603466', manager: 'Point72 Asset Management', person: 'Steve Cohen', style: 'หลายผู้จัดการ', wiki: 'Steven_A._Cohen', logo: '"Point72 Asset Management" logo.png', site: 'point72.com', big: true },
    { id: 'elliott', group: 'hedge', cik: '0001791786', manager: 'Elliott Investment Management', person: 'Paul Singer', style: 'นักเคลื่อนไหว', wiki: 'Paul_Singer_(businessman)', logo: 'Elliott Management Corporation logo.svg', site: 'elliottmgmt.com' },
    { id: 'trian', group: 'hedge', cik: '0001345471', manager: 'Trian Fund Management', person: 'Nelson Peltz', style: 'นักเคลื่อนไหว พอร์ตกระจุก', logo: 'Trian Partners.png', site: 'trianpartners.com' },
    { id: 'starboard', group: 'hedge', cik: '0001517137', manager: 'Starboard Value', person: 'Jeff Smith', style: 'นักเคลื่อนไหว', site: 'starboardvalue.com', wikiFirm: 'Starboard_Value' },
    { id: 'valueact', group: 'hedge', cik: '0001418814', manager: 'ValueAct Capital', person: 'Mason Morfit', style: 'นักเคลื่อนไหวเชิงร่วมมือ', site: 'valueact.com', logo: 'ValueAct Capital logo.svg' },
    { id: 'thirdpoint', group: 'hedge', cik: '0001040273', manager: 'Third Point', person: 'Dan Loeb', style: 'นักเคลื่อนไหว เหตุการณ์พิเศษ', site: 'thirdpoint.com', wikiFirm: 'Third_Point_LLC' },
    { id: 'tci', group: 'hedge', cik: '0001647251', manager: 'TCI Fund Management', person: 'Chris Hohn', style: 'ธุรกิจคุณภาพ พอร์ตกระจุก', wiki: 'Christopher_Hohn', site: 'tcifund.com' },
    { id: 'tiger', group: 'hedge', cik: '0001167483', manager: 'Tiger Global Management', person: 'Chase Coleman', style: 'เทคโนโลยี เติบโต', site: 'tigerglobal.com', wikiFirm: 'Tiger_Global_Management' },
    { id: 'coatue', group: 'hedge', cik: '0001135730', manager: 'Coatue Management', person: 'Philippe Laffont', style: 'เทคโนโลยี เติบโต', site: 'coatue.com', logo: 'Coatue-logo.png' },
    { id: 'altimeter', group: 'hedge', cik: '0001541617', manager: 'Altimeter Capital', person: 'Brad Gerstner', style: 'เทคโนโลยี เติบโต', wiki: 'Brad_Gerstner', site: 'altimeter.com' },
    { id: 'situational', group: 'hedge', cik: '0002045724', manager: 'Situational Awareness LP', person: 'Leopold Aschenbrenner', style: 'ธีม AI และโครงสร้างพื้นฐาน', wikiFirm: 'Situational_Awareness_LP' },
    { id: 'd1', group: 'hedge', cik: '0001747057', manager: 'D1 Capital Partners', person: 'Dan Sundheim', style: 'Long/short เติบโต', logo: 'D1 capital partners.png' },
    { id: 'lonepine', group: 'hedge', cik: '0001061165', manager: 'Lone Pine Capital', person: 'Stephen Mandel', style: 'หุ้นเติบโต', wiki: 'Stephen_Mandel', site: 'lonepinecapital.com' },
    { id: 'viking', group: 'hedge', cik: '0001103804', manager: 'Viking Global Investors', person: 'Andreas Halvorsen', style: 'Long/short พื้นฐาน', site: 'vikingglobal.com', wikiFirm: 'Viking_Global_Investors' },
    { id: 'maverick', group: 'hedge', cik: '0000934639', manager: 'Maverick Capital', person: 'Lee Ainslie', style: 'Long/short พื้นฐาน', site: 'maverickcap.com', logo: 'Maverick Capital.png' },
    { id: 'paulson', group: 'hedge', cik: '0001035674', manager: 'Paulson & Co.', person: 'John Paulson', style: 'เหตุการณ์พิเศษ', site: 'paulsonco.com', logo: 'PCI-Logo.jpg' },

    { id: 'blackrock', group: 'inst', cik: '0002012383', manager: 'BlackRock', person: null, style: 'ผู้จัดการสินทรัพย์ใหญ่ที่สุดในโลก', logo: 'BlackRock wordmark.svg', site: 'blackrock.com', big: true },
    { id: 'vanguard', group: 'inst', ciks: ['0002100119', '0002100121'], manager: 'Vanguard', person: null, style: 'กองทุนดัชนี ต้นทุนต่ำ', logo: 'Vanguard.svg', site: 'vanguard.com', big: true },
    { id: 'statestreet', group: 'inst', cik: '0000093751', manager: 'State Street', person: null, style: 'กองทุนดัชนีและ ETF (SPDR)', logo: 'State-street-logo-final.svg', site: 'statestreet.com', big: true },
    { id: 'fidelity', group: 'inst', cik: '0000315066', manager: 'Fidelity (FMR)', person: null, style: 'กองทุนรวมเชิงรุก', logo: 'Fidelity Logo.jpg', site: 'fidelity.com', big: true },
    { id: 'troweprice', group: 'inst', cik: '0000080255', manager: 'T. Rowe Price', person: null, style: 'กองทุนรวมหุ้นเติบโต', logo: 'T. Rowe Price wordmark.svg', site: 'troweprice.com', big: true },
    { id: 'norges', group: 'inst', cik: '0001374170', manager: 'Norges Bank', person: null, style: 'กองทุนความมั่งคั่งแห่งชาตินอร์เวย์', logo: 'Norges Bank logo.svg', site: 'nbim.no', big: true },
    { id: 'dodgecox', group: 'inst', cik: '0000200217', manager: 'Dodge & Cox', person: null, style: 'กองทุนรวมหุ้นคุณค่า', logo: 'Dodge-and-cox-logo.PNG', site: 'dodgeandcox.com' }
];
const BY_ID = new Map(INVESTORS.map((i) => [i.id, i]));
const ciksOf = (inv) => inv.ciks || [inv.cik];

const LIST_TTL = 6 * 3600e3;        // filing list: new 13Fs arrive a few times a quarter
const FIGI_TTL = 30 * 86400e3;      // CUSIP -> ticker rarely changes
const STOCK_TTL = 6 * 3600e3;       // Yahoo ownership modules
const OVERVIEW_BUDGET = 40e3;       // stay inside the 60 s serverless limit on a cold cache
const MEM_MAX = 300;                // documents kept in memory (parsed 13F tables of big filers are several MB each)
const mem = new Map();              // key -> { at, data }, oldest first
const figiMem = new Map();          // cusip -> { at, data }; kept apart so thousands of tiny entries never evict documents

// deps are injected by server.js so the cache table and Yahoo client are shared (and tests can stub them)
let deps = {
    cacheGet: async () => null,      // (key) -> { data, updated_at } | null
    cacheGetMany: null,              // (keys) -> [{ symbol, data, updated_at }]; optional batch read
    cacheSet: async () => {},        // (key, data) -> void
    createYahooClient: null,
    toYahooSymbol: (s) => s,
    http: axios
};
function configure(next) { deps = { ...deps, ...next }; }

const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

const inflight = new Map();
function once(key, fn) {
    if (inflight.has(key)) return inflight.get(key);
    const p = Promise.resolve().then(fn).finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
}

function remember(key, data, at = Date.now()) {
    mem.delete(key);
    mem.set(key, { at, data });
    if (mem.size > MEM_MAX) for (const k of mem.keys()) { if (mem.size <= MEM_MAX * 0.8) break; mem.delete(k); }
}

// ttl: ms, null (never expires) or a function of the cached data returning either.
// swr: an expired copy is returned at once and rebuilt in the background, so a reader never waits on SEC/Yahoo
// for data that only changes a few times a quarter.
async function cached(key, ttl, build, { persist = true, swr = false } = {}) {
    const ttlOf = (d) => (typeof ttl === 'function' ? ttl(d) : ttl);
    const fresh = (d, at) => { const t = ttlOf(d); return t == null || Date.now() - at < t; };
    const run = () => once('build:' + key, async () => {
        const data = await build();
        remember(key, data);
        if (persist) Promise.resolve(deps.cacheSet(key, data)).catch(() => {});
        return data;
    });
    let stale = null;
    const hit = mem.get(key);
    if (hit) {
        if (fresh(hit.data, hit.at)) { remember(key, hit.data, hit.at); return hit.data; }
        stale = hit.data;
    } else if (persist) {
        try {
            const row = await deps.cacheGet(key);
            if (row && row.data) {
                const at = Date.parse(row.updated_at);
                remember(key, row.data, at);
                if (fresh(row.data, at)) return row.data;
                stale = row.data;
            }
        } catch (_) { /* cache read failure: rebuild */ }
    }
    if (swr && stale) { run().catch(() => {}); return stale; }
    return run();
}

async function mapLimit(items, limit, fn) {
    const out = new Array(items.length);
    let i = 0;
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
        while (i < items.length) { const n = i++; out[n] = await fn(items[n], n); }
    }));
    return out;
}

function httpError(status, message) { return Object.assign(new Error(message), { status }); }

// One retry for SEC rate limiting (429), server errors and timeouts; client errors fail straight away.
async function secGet(url, responseType = 'json') {
    for (let attempt = 0; ; attempt += 1) {
        try {
            const res = await deps.http.get(url, { headers: SEC_HEADERS, timeout: 30000, responseType, transformResponse: responseType === 'text' ? [(d) => d] : undefined, maxContentLength: 64 * 1024 * 1024 });
            return res.data;
        } catch (e) {
            const status = e.response && e.response.status;
            if (attempt >= 1 || (status && status < 500 && status !== 429)) throw e;
            await sleep(status === 429 ? 1500 : 600);
        }
    }
}

// ---------- 13F parsing ----------
const TAG_RE = {};
const tag = (block, name) => {
    const re = TAG_RE[name] || (TAG_RE[name] = new RegExp(`<(?:\\w+:)?${name}>([\\s\\S]*?)</(?:\\w+:)?${name}>`, 'i'));
    const m = block.match(re);
    return m ? m[1].trim() : '';
};
const decodeXml = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'");
const rowKey = (r) => r.cusip + (r.putCall ? ':' + r.putCall : '');

// Rows that share a CUSIP (and put/call flag) are one position split across sub-managers; they are summed.
function parseInfoTable(xml, { valueInThousands = false } = {}) {
    const rows = new Map();
    const re = /<(?:\w+:)?infoTable>([\s\S]*?)<\/(?:\w+:)?infoTable>/gi;
    let m;
    while ((m = re.exec(xml))) {
        const b = m[1];
        const cusip = tag(b, 'cusip').toUpperCase();
        if (!cusip) continue;
        const putCall = tag(b, 'putCall').toUpperCase() || null;
        const value = Number(tag(b, 'value')) * (valueInThousands ? 1000 : 1);
        const shares = Number(tag(b, 'sshPrnamt'));
        const unit = tag(b, 'sshPrnamtType').toUpperCase() || 'SH';
        const key = rowKey({ cusip, putCall });
        const row = rows.get(key) || { cusip, issuer: decodeXml(tag(b, 'nameOfIssuer')), cls: decodeXml(tag(b, 'titleOfClass')), putCall, unit, value: 0, shares: 0 };
        if (Number.isFinite(value)) row.value += value;
        if (Number.isFinite(shares)) row.shares += shares;
        rows.set(key, row);
    }
    return [...rows.values()];
}

function mergeRows(lists) {
    const out = new Map();
    lists.flat().forEach((r) => {
        const k = rowKey(r);
        const cur = out.get(k);
        if (cur) { cur.value += r.value; cur.shares += r.shares; } else out.set(k, { ...r });
    });
    return [...out.values()];
}

// Latest original 13F-HR per report period (amendments can be partial "new holdings" filings, so they are skipped).
async function cikFilings(cik) {
    const list = await cached(`F13LIST_${cik}`, LIST_TTL, async () => {
        const j = await secGet(`https://data.sec.gov/submissions/CIK${cik}.json`);
        const f = j.filings && j.filings.recent;
        if (!f) return [];
        const byPeriod = new Map();
        f.form.forEach((form, i) => {
            if (form !== '13F-HR') return;
            const period = f.reportDate[i];
            const cur = byPeriod.get(period);
            if (!cur || f.filingDate[i] > cur.filedAt) byPeriod.set(period, { accession: f.accessionNumber[i], period, filedAt: f.filingDate[i] });
        });
        return [...byPeriod.values()].sort((a, b) => b.period.localeCompare(a.period)).slice(0, 4);
    }, { swr: true });
    return list.map((x) => ({ ...x, cik }));
}

// A manager filing under several entities only gets periods that every entity reported, so totals stay comparable.
async function filingList(inv) {
    const lists = await Promise.all(ciksOf(inv).map(cikFilings));
    if (lists.length === 1) return lists[0];
    return lists[0].filter((f) => lists.every((l) => l.some((g) => g.period === f.period))).map((f) => {
        const parts = lists.map((l) => l.find((g) => g.period === f.period));
        return { accession: parts.map((p) => p.accession).join('+'), period: f.period, filedAt: parts.map((p) => p.filedAt).sort().pop(), cik: parts[0].cik, parts };
    });
}

// A filed 13F never changes, so its parsed table is cached without expiry (in memory only for very large filers).
async function parseFiling(filing, persist) {
    return cached(`F13v2_${filing.accession}`, null, () => once(`f13:${filing.accession}`, async () => {
        const dir = `https://www.sec.gov/Archives/edgar/data/${Number(filing.cik)}/${filing.accession.replace(/-/g, '')}`;
        const idx = await secGet(`${dir}/index.json`);
        const items = (idx.directory && idx.directory.item) || [];
        const xmlFiles = items.map((x) => x.name).filter((n) => /\.xml$/i.test(n) && !/primary_doc/i.test(n));
        if (!xmlFiles.length) throw httpError(502, 'ไม่พบตารางข้อมูลใน 13F');
        // Since 2023-01-03 the value column is in dollars; earlier filings reported thousands.
        const valueInThousands = filing.filedAt < '2023-01-03';
        let rows = [];
        for (const name of xmlFiles) {
            const xml = await secGet(`${dir}/${name}`, 'text');
            rows = parseInfoTable(String(xml), { valueInThousands });
            if (rows.length) break;
        }
        // Some filers still report thousands after 2023. Value per share then sits near $0.0x instead of a real
        // share price, so a median implied price under $1 means the column is in thousands.
        const implied = rows.filter((r) => r.unit === 'SH' && !r.putCall && r.shares > 0).map((r) => r.value / r.shares).sort((a, b) => a - b);
        if (!valueInThousands && implied.length && implied[Math.floor(implied.length / 2)] < 1) {
            rows.forEach((r) => { r.value *= 1000; });
        }
        return { accession: filing.accession, period: filing.period, filedAt: filing.filedAt, url: `${dir}/`, rows };
    }), { persist });
}

async function filingHoldings(inv, filing) {
    if (!filing.parts) return parseFiling(filing, !inv.big);
    const parts = await Promise.all(filing.parts.map((p) => parseFiling(p, !inv.big)));
    return { accession: filing.accession, period: filing.period, filedAt: filing.filedAt, url: parts[0].url, rows: mergeRows(parts.map((p) => p.rows)) };
}

// ---------- CUSIP -> ticker ----------
async function figiTickers(cusips) {
    const out = {};
    const keep = (c, data, at = Date.now()) => { figiMem.set(c, { at, data }); if (data.ticker) out[c] = data.ticker; };
    const todo = [];
    for (const c of [...new Set(cusips)]) {
        const hit = figiMem.get(c);
        if (hit && Date.now() - hit.at < FIGI_TTL) keep(c, hit.data, hit.at);
        else todo.push(c);
    }
    // Persistent cache first, read in batches (one query per page instead of one per CUSIP).
    const found = new Set();
    const fresh = (row) => row && row.data && Date.now() - Date.parse(row.updated_at) < FIGI_TTL;
    if (todo.length && deps.cacheGetMany) {
        for (let i = 0; i < todo.length; i += 150) {
            try {
                const rows = await deps.cacheGetMany(todo.slice(i, i + 150).map((c) => 'FIGI_' + c));
                (rows || []).forEach((row) => {
                    if (!fresh(row)) return;
                    const c = String(row.symbol).slice(5);
                    keep(c, row.data, Date.parse(row.updated_at)); found.add(c);
                });
            } catch (_) { /* fall back to OpenFIGI below */ }
        }
    } else {
        await mapLimit(todo, 8, async (c) => {
            try { const row = await deps.cacheGet('FIGI_' + c); if (fresh(row)) { keep(c, row.data, Date.parse(row.updated_at)); found.add(c); } } catch (_) { /* fall through */ }
        });
    }
    const still = todo.filter((c) => !found.has(c));
    // OpenFIGI: 10 jobs per request and 25 requests a minute without a key; 100 jobs and 25 requests per 6 s with one.
    const per = process.env.OPENFIGI_API_KEY ? 100 : 10;
    for (let i = 0; i < still.length && i < per * 10; i += per) {
        const chunk = still.slice(i, i + per);
        let res;
        try {
            const headers = { 'Content-Type': 'application/json' };
            if (process.env.OPENFIGI_API_KEY) headers['X-OPENFIGI-APIKEY'] = process.env.OPENFIGI_API_KEY;
            res = await deps.http.post('https://api.openfigi.com/v3/mapping',
                chunk.map((c) => ({ idType: 'ID_CUSIP', idValue: c, exchCode: 'US' })), { headers, timeout: 15000 });
        } catch (e) { break; } // rate limited or down: leave the rest unmapped, show issuer names
        (res.data || []).forEach((r, k) => {
            if (!r || r.error) return; // a per-job error is not a "no match"; try again next time
            const c = chunk[k];
            const hit = Array.isArray(r.data) ? (r.data.find((d) => d.marketSector === 'Equity') || r.data[0]) : null;
            const data = { ticker: hit && hit.ticker ? String(hit.ticker).replace(/\//g, '.') : null };
            keep(c, data);
            Promise.resolve(deps.cacheSet('FIGI_' + c, data)).catch(() => {});
        });
    }
    return out;
}
// Every CUSIP that was looked up (found or not) is in memory afterwards; anything missing hit the rate limit.
const figiDone = (cusips) => cusips.every((c) => figiMem.has(c));

// ---------- photos and logos ----------
// Resolved ahead of time by scripts/build-investor-images.js (Wikimedia Commons files with a free licence), so a page
// view never calls Wikipedia: no rate limit, no extra latency. Order of preference in the UI: portrait, logo, place
// picture, favicon of `site`, initials.
let imageManifest = null;
function images() {
    if (!imageManifest) {
        let commons = {}, local = {};
        try { commons = require('./institutionalImages.json').images || {}; } catch (_) { /* none */ }
        // Portraits the site owner supplied for people with no free image; embedded so the server bundle carries them.
        try { local = require('./institutionalImagesLocal.json').images || {}; } catch (_) { /* none */ }
        imageManifest = Object.fromEntries(Object.keys({ ...commons, ...local }).map((id) => [id, { ...commons[id], ...local[id] }]));
    }
    return imageManifest;
}
// Browsers loading 40+ Commons files at once get HTTP 429 from upload.wikimedia.org, so the page is given our own
// URL (/api/institutions/image/<id>/<kind>) and the server fetches the file once; the CDN keeps it for a month.
const IMAGE_KINDS = ['photo', 'logo', 'place'];
const viaProxy = (id, kind, m) => (m ? { src: `/api/institutions/image/${id}/${kind}`, page: m.page || null, license: m.license || null, credit: m.credit || null } : null);
const imagery = (inv) => {
    const m = images()[inv.id] || {};
    return Object.fromEntries(IMAGE_KINDS.map((k) => [k, viaProxy(inv.id, k, m[k])]));
};
// Manifest entry for the proxy; only files listed there, so the route is not an open proxy.
const imageEntry = (id, kind) => (IMAGE_KINDS.includes(kind) && Object.prototype.hasOwnProperty.call(images(), id) ? images()[id][kind] || null : null);
const imageSource = (id, kind) => { const m = imageEntry(id, kind); return m ? m.src || null : null; };

// ---------- investor snapshot ----------
const isEquity = (r) => !r.putCall && r.unit === 'SH';

function compare(cur, prev) {
    const prevBy = new Map((prev ? prev.rows : []).filter(isEquity).map((r) => [r.cusip, r]));
    const curEq = cur.rows.filter(isEquity);
    const total = curEq.reduce((s, r) => s + r.value, 0);
    const prevTotal = [...prevBy.values()].reduce((s, r) => s + r.value, 0);
    const holdings = curEq.map((r) => {
        const p = prevBy.get(r.cusip);
        let change = 'new', pct = null;
        if (!prev) change = null;
        else if (p) {
            pct = p.shares > 0 ? (r.shares - p.shares) / p.shares : null;
            change = pct == null ? 'same' : pct > 0.005 ? 'add' : pct < -0.005 ? 'reduce' : 'same';
        }
        return { cusip: r.cusip, issuer: r.issuer, cls: r.cls, shares: r.shares, value: r.value,
            weight: total > 0 ? r.value / total : 0, prevShares: p ? p.shares : 0, change, changePct: pct };
    }).sort((a, b) => b.value - a.value);
    const curSet = new Set(curEq.map((r) => r.cusip));
    const exits = prev ? [...prevBy.values()].filter((r) => !curSet.has(r.cusip))
        .map((r) => ({ cusip: r.cusip, issuer: r.issuer, cls: r.cls, prevShares: r.shares, prevValue: r.value, prevWeight: prevTotal > 0 ? r.value / prevTotal : 0 }))
        .sort((a, b) => b.prevValue - a.prevValue) : [];
    const options = cur.rows.filter((r) => r.putCall).map((r) => ({ cusip: r.cusip, issuer: r.issuer, putCall: r.putCall, value: r.value, shares: r.shares }))
        .sort((a, b) => b.value - a.value);
    return { total, prevTotal, holdings, exits, options };
}

async function loadInvestor(inv) {
    const list = await filingList(inv);
    if (!list.length) throw httpError(404, 'ไม่พบรายงาน 13F ของผู้จัดการรายนี้');
    const [cur, prev] = await Promise.all([filingHoldings(inv, list[0]), list[1] ? filingHoldings(inv, list[1]) : null]);
    return { cur, prev, ...compare(cur, prev) };
}

function quarterLabel(period) {
    const [y, m] = period.split('-').map(Number);
    return `Q${Math.ceil(m / 3)} ${y}`;
}
// A manager whose latest report is more than ~2 quarters old has probably stopped filing.
function isStale(period) { return Date.now() - Date.parse(period) > 200 * 86400e3; }

const publicInfo = (inv) => ({ id: inv.id, group: inv.group, manager: inv.manager, person: inv.person, style: inv.style, cik: ciksOf(inv).join(', '), site: inv.site || null });

// Everything the investor page and the overview card need, computed once per filing pair. Both filings are final,
// so the snapshot is kept until a newer 13F appears. Tickers are attached when it is read: OpenFIGI is rate
// limited, and a mapping that fails today should not stay missing for the whole quarter.
async function snapshot(inv) {
    const list = await filingList(inv);
    if (!list.length) throw httpError(404, 'ไม่พบรายงาน 13F ของผู้จัดการรายนี้');
    return cached(`INSTSNAP_v2_${inv.id}_${list[0].accession}`, null, () => once('snap:' + inv.id, async () => {
        const d = await loadInvestor(inv);
        const counts = { new: 0, add: 0, reduce: 0, same: 0 };
        d.holdings.forEach((h) => { if (counts[h.change] != null) counts[h.change] += 1; });
        return {
            period: d.cur.period, filedAt: d.cur.filedAt, prevPeriod: d.prev ? d.prev.period : null,
            totalValue: d.total, prevTotalValue: d.prev ? d.prevTotal : null, positions: d.holdings.length,
            top10Weight: d.holdings.slice(0, 10).reduce((s, h) => s + h.weight, 0),
            counts: { ...counts, exit: d.exits.length },
            holdings: d.holdings.slice(0, 60), exits: d.exits.slice(0, 20), options: d.options.slice(0, 10),
            filingUrl: d.cur.url
        };
    }));
}

// Images are attached when a response goes out, so changing the manifest never waits for a new filing.
const withImagery = (list) => list.map((x) => (BY_ID.has(x.id) ? { ...x, ...imagery(BY_ID.get(x.id)) } : x));

// The finished investor page (snapshot + tickers) is one cached document per filing, so opening a manager is a
// single read. It is rebuilt after 10 minutes only while some tickers are still unmapped.
async function getInvestor(id) {
    const inv = BY_ID.get(id);
    if (!inv) throw httpError(404, 'ไม่พบนักลงทุนรายนี้');
    const list = await filingList(inv);
    if (!list.length) throw httpError(404, 'ไม่พบรายงาน 13F ของผู้จัดการรายนี้');
    const page = await cached(`INSTINV_v1_${inv.id}_${list[0].accession}`, (r) => (r && r.complete ? null : 10 * 60e3), async () => {
        const s = await snapshot(inv);
        const cusips = [...s.holdings, ...s.exits].map((h) => h.cusip);
        const tickers = await figiTickers(cusips);
        const t = (h) => ({ ...h, ticker: tickers[h.cusip] || null });
        return {
            ...s, holdings: s.holdings.map(t), exits: s.exits.map(t),
            quarter: quarterLabel(s.period), prevQuarter: s.prevPeriod ? quarterLabel(s.prevPeriod) : null,
            source: 'SEC EDGAR Form 13F-HR', complete: figiDone(cusips)
        };
    }, { swr: true });
    const [who] = withImagery([publicInfo(inv)]);
    const { complete, ...rest } = page;
    return { investor: who, ...rest, stale: isStale(page.period) };
}

// Overview cards. On a cold cache the large filers can take longer than one request allows: whatever is not ready
// by the deadline comes back as `pending` (the work keeps going and is cached), and the overview is only kept for a
// minute until every card is in (a few minutes while some tickers are still unmapped).
async function getOverview() {
    const o = await cached('INSTOVERVIEW_v4', (x) => (x && x.pending ? 60e3 : x && x.unmapped ? 5 * 60e3 : LIST_TTL), () => once('inst:overview', async () => {
        const deadline = Date.now() + OVERVIEW_BUDGET;
        const investors = await mapLimit(INVESTORS, 6, async (inv) => {
            const base = publicInfo(inv);
            if (Date.now() > deadline) { snapshot(inv).catch(() => {}); return { ...base, pending: true }; }
            try {
                const s = await Promise.race([snapshot(inv), sleep(deadline - Date.now()).then(() => null)]);
                if (!s) return { ...base, pending: true };
                return {
                    ...base, period: s.period, filedAt: s.filedAt,
                    totalValue: s.totalValue, positions: s.positions,
                    top: s.holdings.slice(0, 5).map((h) => ({ cusip: h.cusip, issuer: h.issuer, weight: h.weight })),
                    buys: s.counts.new + s.counts.add, sells: s.counts.reduce + s.counts.exit
                };
            } catch (e) { return { ...base, error: 'โหลดรายงาน 13F ไม่สำเร็จ' }; }
        });
        const cusips = investors.flatMap((i) => (i.top || []).map((h) => h.cusip));
        const tickers = await figiTickers(cusips);
        investors.forEach((i) => (i.top || []).forEach((h) => { h.ticker = tickers[h.cusip] || null; }));
        let latest = '';
        investors.forEach((i) => { if (i.period && i.period > latest) latest = i.period; });
        const pending = investors.filter((i) => i.pending).length;
        return {
            investors, period: latest, quarter: latest ? quarterLabel(latest) : null, pending, unmapped: !figiDone(cusips),
            groups: { legend: 'นักลงทุนระดับโลก', hedge: 'เฮดจ์ฟันด์', inst: 'สถาบันการลงทุน' },
            source: 'SEC EDGAR Form 13F-HR · OpenFIGI · รูปภาพ Wikimedia Commons', builtAt: new Date().toISOString()
        };
    }), { swr: true });
    const investors = withImagery(o.investors).map((i) => (i.period ? { ...i, quarter: quarterLabel(i.period), stale: isStale(i.period) } : i));
    return { ...o, investors };
}

// ---------- per stock ----------
const STOP = new Set(['INC', 'CORP', 'CORPORATION', 'CO', 'COMPANY', 'LTD', 'LIMITED', 'PLC', 'HLDGS', 'HOLDINGS', 'HOLDING', 'GROUP', 'GRP',
    'THE', 'NEW', 'DEL', 'CL', 'CLASS', 'COM', 'SA', 'NV', 'AG', 'SE', 'LP', 'LLC', 'ADR', 'SPONSORED', 'SPON', 'ADS', 'ORD', 'SHS', 'N', 'V', 'A', 'B', 'C']);
function nameKey(name) {
    return String(name || '').toUpperCase().replace(/&/g, ' AND ').replace(/[^A-Z0-9 ]+/g, ' ').split(/\s+/)
        .filter((w) => w && !STOP.has(w)).slice(0, 1).join(' '); // first meaningful word: a loose filter, OpenFIGI confirms
}

// Managers matched per stock: the large index/quant filers hold nearly every listed company, so they would add noise
// and multi-megabyte reads to every lookup; Yahoo's institution table covers them.
const MATCHED = INVESTORS.filter((i) => !i.big);

// One compact document with every matched manager's full holdings (about 3,000 rows), so a stock lookup is a single
// cache read instead of dozens of 13F tables. Row: [cusip, nameKey, shares, value, weight, change, changePct, rank].
async function matchIndex() {
    return cached('INSTMATCH_v1', LIST_TTL, async () => {
        const loaded = await mapLimit(MATCHED, 4, async (inv) => {
            try { return { inv, d: await loadInvestor(inv) }; } catch (_) { return { inv }; }
        });
        if (!loaded.some((x) => x.d)) throw httpError(502, 'โหลดรายงาน 13F ไม่สำเร็จ');
        return {
            builtAt: new Date().toISOString(),
            investors: loaded.filter((x) => x.d).map(({ inv, d }) => ({
                id: inv.id, period: d.cur.period,
                rows: [
                    ...d.holdings.map((h, i) => [h.cusip, nameKey(h.issuer), h.shares, h.value, h.weight, h.change, h.changePct, i + 1]),
                    ...d.exits.map((h) => [h.cusip, nameKey(h.issuer), 0, 0, 0, 'exit', -1, null, h.prevShares])
                ]
            }))
        };
    }, { swr: true });
}

// Which tracked managers hold this stock. 13F has no ticker, so candidate CUSIPs are found by issuer name
// and then confirmed with OpenFIGI; an unconfirmed name match is never shown.
async function superinvestorHolders(symbol, companyName) {
    const key = nameKey(companyName);
    if (!key) return [];
    const idx = await matchIndex();
    const cand = new Set();
    idx.investors.forEach((m) => m.rows.forEach((r) => { if (r[1] === key) cand.add(r[0]); }));
    if (!cand.size) return [];
    const tickers = await figiTickers([...cand]);
    const want = symbol.toUpperCase().replace(/-/g, '.');
    const ok = new Set([...cand].filter((c) => tickers[c] && tickers[c].toUpperCase() === want));
    const out = [];
    idx.investors.forEach((m) => {
        const inv = BY_ID.get(m.id);
        if (!inv) return;
        const who = { ...publicInfo(inv), quarter: quarterLabel(m.period), stale: isStale(m.period) };
        m.rows.filter((r) => ok.has(r[0])).forEach((r) => out.push(r[5] === 'exit'
            ? { ...who, shares: 0, value: 0, weight: 0, change: 'exit', changePct: -1, prevShares: r[8] }
            : { ...who, shares: r[2], value: r[3], weight: r[4], change: r[5], changePct: r[6], rank: r[7] }));
    });
    return out.sort((a, b) => b.value - a.value);
}

const num = (v) => (v == null || !Number.isFinite(Number(v)) ? null : Number(v));
const iso = (v) => { const t = v instanceof Date ? v.getTime() : Date.parse(v || ''); return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : null; };

async function getStockOwnership(symbol) {
    const sym = symbol.toUpperCase();
    const r = await cached(`INSTSTOCK_v3_${sym}`, STOCK_TTL, () => once('inst:stock:' + sym, async () => {
        const yf = deps.createYahooClient();
        const ySym = deps.toYahooSymbol(sym);
        const r = await yf.quoteSummary(ySym, { modules: ['price', 'majorHoldersBreakdown', 'institutionOwnership', 'fundOwnership', 'insiderTransactions', 'netSharePurchaseActivity'] });
        const owners = (list) => ((list && list.ownershipList) || []).map((o) => ({
            name: o.organization, pctHeld: num(o.pctHeld), shares: num(o.position), value: num(o.value), pctChange: num(o.pctChange), reportDate: iso(o.reportDate)
        })).filter((o) => o.name).slice(0, 10);
        const b = r.majorHoldersBreakdown || {};
        const net = r.netSharePurchaseActivity || {};
        const insiders = ((r.insiderTransactions && r.insiderTransactions.transactions) || []).slice(0, 15).map((t) => ({
            name: t.filerName, relation: t.filerRelation, text: t.transactionText || '', shares: num(t.shares), value: num(t.value), date: iso(t.startDate)
        }));
        const name = (r.price && (r.price.longName || r.price.shortName)) || sym;
        let superinvestors = [];
        if (!/\.[A-Z]{1,3}$/.test(sym) || /\.[ABC]$/.test(sym)) { // 13F covers US-listed securities only
            try { superinvestors = await superinvestorHolders(sym, name); } catch (_) { superinvestors = []; }
        }
        return {
            symbol: sym, name, currency: (r.price && r.price.currency) || null,
            breakdown: {
                insiders: num(b.insidersPercentHeld), institutions: num(b.institutionsPercentHeld),
                institutionsFloat: num(b.institutionsFloatPercentHeld), institutionsCount: num(b.institutionsCount)
            },
            institutions: owners(r.institutionOwnership),
            funds: owners(r.fundOwnership),
            insiders,
            insiderNet: {
                period: net.period || null, buyCount: num(net.buyInfoCount), buyShares: num(net.buyInfoShares),
                sellCount: num(net.sellInfoCount), sellShares: num(net.sellInfoShares), netShares: num(net.netInfoShares)
            },
            superinvestors, trackedCount: MATCHED.length,
            sources: { ownership: 'Yahoo Finance', superinvestors: 'SEC EDGAR Form 13F-HR · OpenFIGI' }
        };
    }), { swr: true });
    return { ...r, superinvestors: withImagery(r.superinvestors || []) };
}

// Wikimedia's robot policy rejects generic/example user agents with 403; name the app and where it runs.
const WIKIMEDIA_UA = process.env.WIKIMEDIA_USER_AGENT || 'PortfolioApp/1.0 (+https://portfolio-app-nine-pi.vercel.app/)';
// Fetches one manifest image from Commons for /api/institutions/image (retried once when Wikimedia throttles).
async function getImage(id, kind) {
    const local = imageEntry(id, kind);
    if (local && local.data) return { type: local.type, body: Buffer.from(local.data, 'base64') };
    const src = imageSource(id, kind);
    if (!src) throw Object.assign(new Error('ไม่พบรูปนี้'), { status: 404 });
    for (let attempt = 0; ; attempt += 1) {
        try {
            const res = await axios.get(src, { responseType: 'arraybuffer', timeout: 15000, headers: { 'User-Agent': WIKIMEDIA_UA } });
            const type = String(res.headers['content-type'] || '');
            if (!/^image\//.test(type)) throw new Error(`Commons returned ${type || 'no type'}`);
            return { type, body: Buffer.from(res.data) };
        } catch (e) {
            if (attempt >= 1 || !e.response || e.response.status !== 429) throw e;
            await sleep(1500);
        }
    }
}

module.exports = {
    configure, INVESTORS, getOverview, getInvestor, getStockOwnership, getImage, imageSource,
    // exported for tests
    parseInfoTable, mergeRows, compare, nameKey, quarterLabel, cached
};
