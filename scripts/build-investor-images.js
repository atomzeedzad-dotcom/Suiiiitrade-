// Regenerates services/institutionalImages.json: one portrait / logo / place image per tracked investor.
//
//   node scripts/build-investor-images.js
//
// Only files that exist on Wikimedia Commons with a free licence are kept (a Wikipedia lead image can be a local
// fair-use upload, which is not ours to show). Portraits come from the lead image of the person's English Wikipedia
// article, logos from the Commons file named in `logo`, and `wikiFirm` is a fallback picture (usually the head
// office) for firms that have neither. Run it again when INVESTORS changes; it paces itself for the API limits.
const fs = require('fs');
const path = require('path');
const axios = require('axios');
const { INVESTORS } = require('../services/institutional');

const UA = process.env.WIKIMEDIA_USER_AGENT || 'PortfolioApp/1.0 (+https://portfolio-app-nine-pi.vercel.app/)';
const OUT = path.join(__dirname, '..', 'services', 'institutionalImages.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FREE = /^(public domain|cc0|cc[ -]by|cc[ -]by-sa|pd|attribution|gfdl|ogl|copyrighted free use)/i;

async function api(host, params) {
    for (let attempt = 0; attempt < 8; attempt += 1) {
        try {
            const res = await axios.get(`https://${host}/w/api.php`, { headers: { 'User-Agent': UA }, params: { format: 'json', formatversion: 2, ...params }, timeout: 20000 });
            await sleep(1200);
            return res.data;
        } catch (e) {
            const wait = Number(e.response && e.response.headers['retry-after']) || 15 * (attempt + 1);
            console.error(`  ${host} ${e.response ? e.response.status : e.code}, waiting ${wait}s`);
            await sleep(wait * 1000);
        }
    }
    throw new Error('Wikimedia API kept refusing the request');
}

const chunks = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

(async () => {
    // 1. lead image file name of every Wikipedia article (people and firms)
    const articles = [...new Set(INVESTORS.flatMap((i) => [i.wiki, i.wikiFirm]).filter(Boolean))];
    const lead = new Map(); // article title -> Commons/local file name
    for (const part of chunks(articles, 20)) {
        const r = await api('en.wikipedia.org', { action: 'query', prop: 'pageimages', piprop: 'name', redirects: 1, titles: part.join('|') });
        const q = r.query || {};
        const redirect = new Map([...(q.normalized || []), ...(q.redirects || [])].map((x) => [x.from, x.to]));
        const byTitle = new Map((q.pages || []).map((p) => [p.title, p.pageimage]));
        part.forEach((t) => {
            let title = t.replace(/_/g, ' ');
            title = redirect.get(title) || title;
            title = redirect.get(title) || title;
            if (byTitle.get(title)) lead.set(t, byTitle.get(title));
        });
    }

    // 2. resolve every file on Commons (exists there, free licence) to a 400 px thumbnail URL
    const want = new Map(); // file name -> info
    INVESTORS.forEach((i) => {
        [i.wiki && lead.get(i.wiki), i.wikiFirm && lead.get(i.wikiFirm), i.logo].filter(Boolean).forEach((f) => want.set(f.replace(/_/g, ' '), null));
    });
    for (const part of chunks([...want.keys()], 20)) {
        const r = await api('commons.wikimedia.org', {
            action: 'query', prop: 'imageinfo', iiprop: 'url|extmetadata', iiextmetadatafilter: 'LicenseShortName', iiurlwidth: 400,
            titles: part.map((f) => 'File:' + f).join('|')
        });
        const q = r.query || {};
        const norm = new Map((q.normalized || []).map((x) => [x.to, x.from]));
        (q.pages || []).forEach((p) => {
            const info = p.imageinfo && p.imageinfo[0];
            if (!info || p.missing) return;
            const name = (norm.get(p.title) || p.title).replace(/^File:/, '');
            const license = info.extmetadata && info.extmetadata.LicenseShortName && info.extmetadata.LicenseShortName.value;
            want.set(name, { src: info.thumburl || info.url, page: info.descriptionurl, license: license || null, free: !!license && FREE.test(license) });
        });
    }

    // 3. per investor: portrait > logo > place picture
    const out = {};
    const report = [];
    const take = (file) => {
        const info = file && want.get(file.replace(/_/g, ' '));
        return info && info.free ? { src: info.src, page: info.page, license: info.license } : null;
    };
    INVESTORS.forEach((i) => {
        const photo = take(i.wiki && lead.get(i.wiki));
        const firmImage = take(i.wikiFirm && lead.get(i.wikiFirm));
        // A firm article whose lead image is its logo (common for hedge funds) is a logo, not a place picture.
        const firmIsLogo = !!firmImage && /logo|wordmark/i.test(decodeURIComponent(firmImage.page || ''));
        const logo = take(i.logo) || (firmIsLogo ? firmImage : null);
        const place = firmImage && !firmIsLogo ? firmImage : null;
        out[i.id] = { ...(photo ? { photo } : {}), ...(logo ? { logo } : {}), ...(place && !logo ? { place } : {}) };
        report.push(`${i.id.padEnd(12)} ${photo ? 'photo' : '-----'} ${logo ? 'logo' : '----'} ${place ? 'place' : '-----'}${i.wiki && !photo ? '   (article has no free portrait)' : ''}${i.logo && !logo ? '   (LOGO FILE NOT FOUND/FREE)' : ''}`);
    });
    fs.writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), images: out }, null, 1) + '\n');
    console.log(report.join('\n'));
    console.log(`\nwrote ${path.relative(process.cwd(), OUT)}`);
})().catch((e) => { console.error(e.message); process.exit(1); });
