const test = require('node:test');
const assert = require('node:assert/strict');
const { parseInfoTable, mergeRows, compare, nameKey, quarterLabel } = require('../services/institutional');

const row = (cusip, name, value, shares, extra = '') => `
  <ns1:infoTable><ns1:nameOfIssuer>${name}</ns1:nameOfIssuer><ns1:titleOfClass>COM</ns1:titleOfClass>
  <ns1:cusip>${cusip}</ns1:cusip><ns1:value>${value}</ns1:value>
  <ns1:shrsOrPrnAmt><ns1:sshPrnamt>${shares}</ns1:sshPrnamt><ns1:sshPrnamtType>SH</ns1:sshPrnamtType></ns1:shrsOrPrnAmt>${extra}</ns1:infoTable>`;

test('13F rows with the same CUSIP are summed; options stay separate', () => {
    const xml = `<ns1:informationTable>${row('037833100', 'APPLE INC', 1000, 10)}${row('037833100', 'APPLE INC', 500, 5)}
      ${row('037833100', 'APPLE INC', 300, 3, '<ns1:putCall>Put</ns1:putCall>')}${row('00206R102', 'AT&amp;T INC', 200, 8)}</ns1:informationTable>`;
    const rows = parseInfoTable(xml);
    const apple = rows.find((r) => r.cusip === '037833100' && !r.putCall);
    assert.equal(apple.value, 1500);
    assert.equal(apple.shares, 15);
    assert.equal(rows.find((r) => r.putCall === 'PUT').value, 300);
    assert.equal(rows.find((r) => r.cusip === '00206R102').issuer, 'AT&T INC');
});

test('pre-2023 filings in thousands are scaled to dollars', () => {
    const rows = parseInfoTable(row('X1', 'A CO', 7, 100), { valueInThousands: true });
    assert.equal(rows[0].value, 7000);
});

test('quarter comparison classifies new, added, reduced, unchanged and exited positions', () => {
    const r = (cusip, shares, value) => ({ cusip, issuer: cusip, cls: 'COM', putCall: null, unit: 'SH', shares, value });
    const prev = { rows: [r('A', 100, 1000), r('B', 100, 1000), r('C', 100, 1000), r('D', 100, 1000)] };
    const cur = { rows: [r('A', 100, 1000), r('B', 150, 1500), r('C', 40, 400), r('E', 10, 100)] };
    const out = compare(cur, prev);
    const by = Object.fromEntries(out.holdings.map((h) => [h.cusip, h]));
    assert.equal(by.A.change, 'same');
    assert.equal(by.B.change, 'add');
    assert.equal(by.C.change, 'reduce');
    assert.equal(by.E.change, 'new');
    assert.deepEqual(out.exits.map((e) => e.cusip), ['D']);
    assert.equal(out.total, 3000);
    assert.ok(Math.abs(out.holdings.reduce((s, h) => s + h.weight, 0) - 1) < 1e-9);
});

test('a manager filing under several entities has its rows merged per CUSIP', () => {
    const r = (cusip, value, shares, putCall = null) => ({ cusip, issuer: cusip, cls: 'COM', putCall, unit: 'SH', value, shares });
    const out = mergeRows([[r('A', 100, 10), r('A', 5, 1, 'CALL')], [r('A', 50, 5), r('B', 7, 1)]]);
    const a = out.find((x) => x.cusip === 'A' && !x.putCall);
    assert.equal(a.value, 150);
    assert.equal(a.shares, 15);
    assert.equal(out.length, 3);
});

test('first filing has no change labels', () => {
    const out = compare({ rows: [{ cusip: 'A', issuer: 'A', unit: 'SH', putCall: null, shares: 1, value: 1 }] }, null);
    assert.equal(out.holdings[0].change, null);
    assert.deepEqual(out.exits, []);
});

test('issuer name key ignores corporate suffixes and share classes', () => {
    assert.equal(nameKey('Apple Inc.'), nameKey('APPLE INC'));
    assert.equal(nameKey('Alphabet Inc.'), nameKey('ALPHABET INC CAP STK CL A'));
    assert.equal(nameKey('The Coca-Cola Company'), nameKey('COCA COLA CO'));
    assert.equal(quarterLabel('2026-06-30'), 'Q2 2026');
});

test('an expired cache entry is served at once and rebuilt in the background (stale-while-revalidate)', async () => {
    const inst = require('../services/institutional');
    const writes = [];
    let builds = 0;
    inst.configure({
        cacheGet: async () => ({ data: { v: 'old' }, updated_at: new Date(Date.now() - 3600e3).toISOString() }),
        cacheSet: async (key, data) => { writes.push([key, data]); }
    });
    const first = await inst.cached('TEST_SWR', 60e3, async () => { builds += 1; return { v: 'new' }; }, { swr: true });
    assert.deepEqual(first, { v: 'old' });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(builds, 1);
    assert.deepEqual(writes, [['TEST_SWR', { v: 'new' }]]);
    const second = await inst.cached('TEST_SWR', 60e3, async () => { builds += 1; return { v: 'newer' }; }, { swr: true });
    assert.deepEqual(second, { v: 'new' });
    assert.equal(builds, 1);
});

test('without swr an expired entry is rebuilt before answering', async () => {
    const inst = require('../services/institutional');
    inst.configure({ cacheGet: async () => ({ data: { v: 'old' }, updated_at: new Date(Date.now() - 3600e3).toISOString() }), cacheSet: async () => {} });
    assert.deepEqual(await inst.cached('TEST_NOSWR', 60e3, async () => ({ v: 'new' })), { v: 'new' });
});

test('image manifest only holds free Wikimedia Commons files for tracked investors', () => {
    const { INVESTORS } = require('../services/institutional');
    const { images } = require('../services/institutionalImages.json');
    const ids = new Set(INVESTORS.map((i) => i.id));
    for (const [id, m] of Object.entries(images)) {
        assert.ok(ids.has(id), `unknown investor ${id}`);
        for (const kind of ['photo', 'logo', 'place']) {
            if (!m[kind]) continue;
            assert.match(m[kind].src, /^https:\/\/(upload|thumb)\.wikimedia\.org\/wikipedia\/commons\//, `${id}.${kind} must live on Commons`);
            assert.ok(m[kind].license && !/fair use/i.test(m[kind].license), `${id}.${kind} needs a free licence`);
            assert.match(m[kind].page, /^https:\/\/commons\.wikimedia\.org\/wiki\/File:/, `${id}.${kind} needs a credit page`);
        }
    }
    assert.ok(Object.keys(images).length === ids.size, 'every investor has an entry (possibly empty)');
});

test('investor images are served through our proxy, which only knows manifest files', () => {
    const { imageSource } = require('../services/institutional');
    const { images } = require('../services/institutionalImages.json');
    assert.equal(imageSource('scion', 'logo'), images.scion.logo.src);
    assert.equal(imageSource('scion', 'photo'), null);
    assert.equal(imageSource('constructor', 'logo'), null);
    assert.equal(imageSource('berkshire', 'src'), null);
});

test('owner-supplied portraits are served from the bundle and never leak their bytes into API objects', async () => {
    const inst = require('../services/institutional');
    const img = await inst.getImage('situational', 'photo');
    assert.equal(img.type, 'image/jpeg');
    assert.ok(img.body.length > 1000);
    assert.equal(inst.imageSource('situational', 'photo'), null);
});
