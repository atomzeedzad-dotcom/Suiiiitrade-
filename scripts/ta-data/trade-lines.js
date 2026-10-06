'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { checksumRaw, createGzipCsvWriter, fileNameForSymbol, validateBars } = require('./lib');
const { buildTradeLineRows } = require('../../services/ta/tradeLines/engine');

const ROOT = path.resolve(__dirname, '../..');
const DATA = path.join(ROOT, 'data/ta');
const RAW = path.join(DATA, 'raw');
const OUT = path.join(DATA, 'trade-lines');
const MANIFEST_PATH = path.join(DATA, 'trade-lines-manifest.json');
const QUALITY_PATH = path.join(OUT, 'quality-report.json');
const DATA_FILE = path.join(OUT, 'line-observations.csv.gz');
const MAX_LABEL_HORIZON = 20;
const SCHEMA_VERSION = 1;

function sha256(input) { return crypto.createHash('sha256').update(input).digest('hex'); }
function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
function safeNumber(value) { return Number.isFinite(Number(value)) ? Number(value) : null; }

function cleanForResearch(bars) {
    const clean = [], seen = new Set(), dropped = {};
    let previous = null;
    for (const bar of bars || []) {
        let reason = null;
        if (!bar || !/^\d{4}-\d{2}-\d{2}$/.test(String(bar.date || ''))) reason = 'invalid_date';
        else if (seen.has(bar.date)) reason = 'duplicate_date';
        else if (previous && bar.date <= previous) reason = 'non_monotonic_date';
        else if (!['open', 'high', 'low', 'close'].every((key) => Number.isFinite(Number(bar[key])) && Number(bar[key]) > 0)) reason = 'invalid_ohlc';
        else if (Number(bar.high) < Number(bar.low) || Number(bar.open) < Number(bar.low) || Number(bar.open) > Number(bar.high) || Number(bar.close) < Number(bar.low) || Number(bar.close) > Number(bar.high)) reason = 'ohlc_outside_range';
        else if (bar.volume != null && (!Number.isFinite(Number(bar.volume)) || Number(bar.volume) < 0)) reason = 'invalid_volume';
        if (reason) { dropped[reason] = (dropped[reason] || 0) + 1; continue; }
        seen.add(bar.date); previous = bar.date;
        clean.push({ date: bar.date, open: Number(bar.open), high: Number(bar.high), low: Number(bar.low), close: Number(bar.close), adjClose: safeNumber(bar.adjClose), volume: safeNumber(bar.volume) });
    }
    return { bars: clean, dropped };
}

function summarizeSymbol(item, raw, validation, clean) {
    const bars = clean.bars;
    const traded = bars.filter((bar) => Number.isFinite(bar.volume) && bar.volume > 0);
    const dollarVolumes = traded.map((bar) => bar.close * bar.volume);
    const avg = dollarVolumes.length ? dollarVolumes.reduce((a, b) => a + b, 0) / dollarVolumes.length : null;
    const sorted = dollarVolumes.slice().sort((a, b) => a - b);
    const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : null;
    const gaps = validation.issues.filter((x) => x.type === 'gap_over_five_weekdays').length;
    const splitJumps = validation.issues.filter((x) => x.type === 'split_day_jump_over_40_percent');
    return {
        symbol: item.symbol, market: item.market, manifest_status: item.status,
        source_rows: (raw.bars || []).length, clean_rows: bars.length,
        first_date: bars[0]?.date || null, last_date: bars.at(-1)?.date || null,
        zero_volume_bars: validation.counts.zero_volume || 0,
        average_close_times_volume: avg, median_close_times_volume: median,
        gaps_over_five_weekdays: gaps, split_day_jumps_over_40pct: splitJumps.length,
        validation_issue_counts: validation.counts, dropped_for_research: clean.dropped,
        raw_bytes: Buffer.byteLength(JSON.stringify(raw)), raw_checksum: item.checksum
    };
}

function datasetHeader() {
    return ['symbol','market','bar_index','line_id','line_type','side','date','features_available_through','bar_close','zone_break_retest','repaint_risk','repaint_changed_20bars','repaint_compared_at','geometry_json','context_json','labels_json'];
}

async function main() {
    const args = process.argv.slice(2);
    const limitIndex = args.indexOf('--limit');
    const limit = limitIndex >= 0 ? Math.max(1, Number(args[limitIndex + 1]) || 1) : Infinity;
    const mode = args[0] === 'audit' ? 'audit' : 'generate';
    const sourceManifest = readJson(path.join(DATA, 'manifest.json'));
    const included = [], excluded = [], qualityRows = [], inputChecksums = [];
    fs.mkdirSync(OUT, { recursive: true });

    let candidates = sourceManifest.symbols.slice().sort((a, b) => a.market.localeCompare(b.market) || a.symbol.localeCompare(b.symbol));
    if (Number.isFinite(limit)) candidates = candidates.slice(0, limit);
    const total = candidates.length;
    const writer = mode === 'generate' ? createGzipCsvWriter(DATA_FILE, datasetHeader()) : null;

    try {
    for (let n = 0; n < candidates.length; n++) {
        const item = candidates[n], file = path.join(RAW, fileNameForSymbol(item.symbol));
        if (!fs.existsSync(file)) { excluded.push({ symbol: item.symbol, reason: 'raw_file_missing' }); continue; }
        const raw = readJson(file), actual = checksumRaw(raw);
        if (actual !== item.checksum) throw new Error(`Source manifest checksum mismatch for ${item.symbol}`);
        const validation = validateBars(item.symbol, raw.bars || [], raw.events || {});
        const clean = cleanForResearch(raw.bars || []);
        const quality = summarizeSymbol(item, raw, validation, clean);
        qualityRows.push(quality);
        inputChecksums.push({ symbol: item.symbol, checksum: actual });
        if (item.status !== 'verified') {
            excluded.push({ symbol: item.symbol, market: item.market, reason: item.error || item.status });
            continue;
        }
        if (!['US', 'SET', 'CRYPTO'].includes(item.market)) {
            excluded.push({ symbol: item.symbol, market: item.market, reason: 'non_instrument_index_or_other_market' });
            continue;
        }
        if (item.symbol === 'QUBT') {
            excluded.push({ symbol: item.symbol, reason: 'unresolved_split_adjustment_jumps_from_phase_2' });
            continue;
        }
        if (item.market === 'CRYPTO') {
            included.push({ symbol: item.symbol, market: 'CRYPTO', bars: clean.bars.length, first: clean.bars[0]?.date || null, last: clean.bars.at(-1)?.date || null, role: 'out_of_universe_robustness_only' });
        } else if (clean.bars.length < 300) {
            excluded.push({ symbol: item.symbol, reason: 'fewer_than_300_clean_daily_rows', cleanBars: clean.bars.length });
            continue;
        } else included.push({ symbol: item.symbol, market: item.market, bars: clean.bars.length, first: clean.bars[0]?.date || null, last: clean.bars.at(-1)?.date || null, role: item.symbol === 'SPY' ? 'benchmark_and_etf' : 'research_universe' });

        if (mode === 'generate' && item.symbol !== '^SET' && item.symbol !== '^SET50') {
            const researchRows = buildTradeLineRows(item.symbol, clean.bars, { stride: 20, minHistory: 220, labelHorizons: [5, 10, 20], costPerSide: 0 });
            await writer.writeRows(researchRows.map((row) => [
                    row.symbol, item.market, row.bar_index, row.line_id, row.line_type, row.side, row.date,
                    row.features_available_through, row.bar_close, row.setup_flags.zone_break_retest, row.repaint_risk, row.repaint_measurement.changed,
                    row.repaint_measurement.compared_at, row.geometry, row.context, row.labels
            ]));
        }
        if ((n + 1) % 20 === 0 || n + 1 === total) process.stdout.write(`Processed ${n + 1}/${total} symbols\n`);
    }
    } catch (error) {
        if (writer) await writer.abort();
        throw error;
    }

    const issueTotals = qualityRows.reduce((out, row) => {
        for (const [type, count] of Object.entries(row.validation_issue_counts)) out[type] = (out[type] || 0) + count;
        return out;
    }, {});
    const quality = {
        generated_at: new Date().toISOString(), source: 'existing local data/ta/raw only',
        rule_note: 'Validation is diagnostic; research rows exclude explicitly counted invalid/duplicate/out-of-order rows and do not overwrite raw files. Weekday gaps are a proxy, not exchange-calendar validation.',
        symbols_audited: qualityRows.length,
        aggregate: {
            raw_rows: qualityRows.reduce((sum, row) => sum + row.source_rows, 0),
            clean_rows: qualityRows.reduce((sum, row) => sum + row.clean_rows, 0),
            zero_volume_bars: qualityRows.reduce((sum, row) => sum + row.zero_volume_bars, 0),
            gaps_over_five_weekdays: qualityRows.reduce((sum, row) => sum + row.gaps_over_five_weekdays, 0),
            split_day_jumps_over_40pct: qualityRows.reduce((sum, row) => sum + row.split_day_jumps_over_40pct, 0),
            validation_issues: issueTotals
        },
        by_symbol: qualityRows
    };
    fs.writeFileSync(QUALITY_PATH, JSON.stringify(quality, null, 2) + '\n');

    const totalBars = included.reduce((sum, row) => sum + row.bars, 0);
    const byMarket = included.reduce((out, row) => { out[row.market] = (out[row.market] || 0) + 1; return out; }, {});
    let datasetRecord = { path: path.relative(ROOT, DATA_FILE).replace(/\\/g, '/'), rows: 0, sha256: null, bytes: 0 };
    if (mode === 'generate') {
        await writer.close();
        const compressed = fs.readFileSync(DATA_FILE);
        datasetRecord = { path: path.relative(ROOT, DATA_FILE).replace(/\\/g, '/'), rows: writer.rowCount, sha256: sha256(compressed), bytes: compressed.length, uncompressed_bytes: writer.uncompressedBytes };
    }
    const sourceHash = sha256(JSON.stringify(inputChecksums.sort((a,b) => a.symbol.localeCompare(b.symbol))));
    const codeFiles = ['scripts/ta-data/trade-lines.js','services/ta/tradeLines/engine.js','services/ta/tradeLinesPrototype.js','services/ta/patterns.js','services/ta/technical.js','scripts/ta-data/lib.js'];
    const codeHash = sha256(codeFiles.map((name) => `${name}\n${fs.readFileSync(path.join(ROOT, name))}`).join('\n'));
    const manifest = {
        schema_version: SCHEMA_VERSION, generated_at: new Date().toISOString(), mode,
        command: `node scripts/ta-data/trade-lines.js${Number.isFinite(limit) ? ` --limit ${limit}` : ''}`,
        source_manifest: 'data/ta/manifest.json', source_hash: sourceHash, code_hash: codeHash,
        source_license_note: 'Existing local Yahoo-derived data; Yahoo terms require express prior permission for automated collection. No new Yahoo collection or raw-data redistribution was performed; legal entitlement for this cached corpus remains unverified.',
        universe: { symbols: included.length, bars: totalBars, by_market: byMarket, included, excluded },
        dataset: datasetRecord,
        schema: datasetHeader(),
        generation: { evaluation_stride_bars: 20, first_feature_after_bars: 220, label_horizons: [5,10,20], costs_per_side_in_generation: 0, label_costs_applied_in_evaluation: true, raw_data_is_local_only: true },
        quality_report: { path: path.relative(ROOT, QUALITY_PATH).replace(/\\/g, '/'), symbols: qualityRows.length, raw_rows: quality.aggregate.raw_rows, clean_rows: quality.aggregate.clean_rows, issue_counts: issueTotals }
    };
    fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n');
    process.stdout.write(JSON.stringify({ mode, source_symbols_audited: qualityRows.length, included_symbols: included.length, bars: totalBars, dataset_rows: datasetRecord.rows, dataset_sha256: datasetRecord.sha256, quality: manifest.quality_report }, null, 2) + '\n');
}

main().catch((error) => {
    process.stderr.write(`${error.stack || error}\n`);
    process.exitCode = 1;
});
