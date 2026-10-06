'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { verifyReferences } = require('./reference-check');

const ROOT = path.resolve(__dirname, '../..');
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const pct = (value) => value == null || !Number.isFinite(value) ? 'unknown' : `${(value * 100).toFixed(2)}%`;
const n = (value, digits = 2) => value == null || !Number.isFinite(value) ? 'unknown' : Number(value).toFixed(digits);
const escapeCsv = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`;

function render() {
    const dataDir = path.join(ROOT, 'data/ta'), docsDir = path.join(ROOT, 'docs');
    const manifest = read(path.join(dataDir, 'manifest.json'));
    const validation = read(path.join(dataDir, 'validation.json'));
    const result = read(path.join(dataDir, 'backtest-results.json'));
    const reference = verifyReferences();
    const resultLines = Object.entries(result.rules).map(([name, stats]) => {
        const a = stats.train, b = stats.validation, c = stats.test, random = stats.randomTest;
        if (c.signals === 0 && result.rulesWithoutAutoSignals.includes(name)) return `| ${name} | Not objectively testable from daily OHLCV | — | — | — | — | — | — |`;
        return `| ${name} | ${a.signals} | ${pct(a.expectancy)} | ${b.signals} / ${pct(b.expectancy)} | ${c.signals} | ${pct(c.expectancy)} | ${n(c.averageR)} | ${pct(c.hitRate)} | ${n(c.profitFactor)} | ${pct(c.maxDrawdown)} | ${n(c.signalsPerSymbolYear)} | ${pct(random.expectancy)} |`;
    });
    const regimeLines = Object.entries(result.regimes).sort(([a], [b]) => a.localeCompare(b)).map(([key, stats]) => {
        const [rule, kind, regime] = key.split(':');
        return `| ${rule} | ${kind} | ${regime} | ${stats.signals} | ${pct(stats.expectancy)} | ${pct(stats.hitRate)} | ${n(stats.profitFactor)} |`;
    });
    const unavailable = result.rulesWithoutAutoSignals.map((rule) => {
        const row = result.ruleCoverage[rule] || {};
        const reason = Object.keys(row.statuses || {}).map((status) => `${status} (${row.statuses[status]} symbols)`).join(', ');
        return `- \`${rule}\`: ${reason || result.perSymbol.find((symbol) => symbol.rules[rule])?.rules[rule]?.status || 'not objectively tested'}`;
    }).join('\n');
    const excluded = result.dataset.excludedSymbols.map((row) => `| ${row.symbol} | ${row.reason} |`).join('\n');
    const issues = Object.entries(validation.summary.byType).map(([type, count]) => `| ${type} | ${count} |`).join('\n');
    const fetchStatus = manifest.symbols.reduce((counts, row) => { counts[row.status] = (counts[row.status] || 0) + 1; return counts; }, {});
    const thaiSymbols = manifest.symbols.filter((row) => row.symbol.endsWith('.BK')).length;
    const firstDates = manifest.symbols.filter((row) => row.first_date).map((row) => row.first_date).sort();
    const lastDates = manifest.symbols.filter((row) => row.last_date).map((row) => row.last_date).sort();
    const text = `# Technical Analysis dataset and walk-forward results

Generated from the local fetched dataset on ${result.generatedAt.slice(0, 10)}. These are historical research measurements, not a prediction or promise of future returns. Yahoo Finance data and derived analytics remain for internal personal/analytical use only and must not be redistributed.

## Dataset

- Source: ${manifest.source}; fetch completed ${manifest.fetched_at}.
- Candidate universe: ${manifest.symbols.length} Yahoo symbol candidates (${fetchStatus.verified || 0} verified; ${fetchStatus.invalid_data || 0} returned unusable data; ${fetchStatus.unavailable || 0} unavailable). It contains ${thaiSymbols} distinct .BK symbols. Daily bars fetched: ${validation.summary.bars.toLocaleString('en-US')}; valid bars used in backtests: ${result.dataset.barsBacktested.toLocaleString('en-US')} across ${result.dataset.symbolsBacktested} symbols.
- Raw fetch date span: ${firstDates[0]} to ${lastDates.at(-1)}. Individual symbol histories vary. The request targeted 20 years; provider history can be shorter.
- SET50 membership is the official SET H1 2026 list; it is not presented as the H2 2026 list because the H2 file was gated behind member login at fetch time.
- \`^SET\` returned one malformed quote; \`^SET50\` returned no history. No Thai index benchmark is available in this Yahoo fetch, so SET relative-strength versus SET/SET50 was not tested.
- Yahoo Finance chart data is provided through the existing \`yahoo-finance2\` client. Its chart endpoint is unofficial/undocumented; provider availability and adjustments can change.
- All original Yahoo rows, split/dividend events, checksum manifest and validation issues are retained locally under ignored \`data/ta/\`; invalid rows were not modified. Backtest excluded malformed OHLC rows explicitly: ${Object.values(result.dataset.exclusions).reduce((sum, count) => sum + count, 0)} rows (${JSON.stringify(result.dataset.exclusions)}). Zero/missing volume rows remain for price-only analysis; volume-dependent rules are unavailable when recent required volume is absent or zero.

## Validation report

Validation covered ${validation.summary.symbols} candidate symbols and ${validation.summary.bars.toLocaleString('en-US')} stored rows: ${validation.summary.issueCount.toLocaleString('en-US')} issue occurrences. Counts are occurrences and may overlap on the same bar. Gaps over five weekdays, duplicate dates and non-monotonic dates: 0.

| Issue type | Occurrences |
|---|---:|
${issues}

The 7,652 zero-volume observations are not deleted or imputed. Split-associated raw price jumps are preserved and marked for review. QUBT has two split-day jumps (2007-08-29: 1:100; 2018-07-03: 1:200) while provider adjusted close equals raw close near the events, so QUBT was excluded from research pending resolved adjusted history. No split or dividend adjustment was applied to OHLC.

| Excluded symbol | Reason |
|---|---|
${excluded}

## Reproducible method

- Rules use fixed defaults; there was no parameter tuning. Each symbol is split chronologically by its valid-bar count: first 60% train, next 20% validation, final 20% test. The final segment was evaluated once after rules were frozen.
- A rule at close of bar t enters at bar t+1 open. Default exit is close after 10 holding-day intervals, or stop first. One position per symbol at a time; same-day stop fills assume adverse opening gaps. When a daily bar also reaches a stop, the stop is applied before any later target logic.
- Signals without enough remaining bars for the full 10-bar horizon are excluded at each split boundary; no trade is silently shortened. Random entries follow the same rule.
- Returns use entry notional: long return = exit/entry - 1; short return = 1 - exit/entry. Each side's percentage fee is applied to that side's adjusted notional, so round-trip cost is fee × (entry notional + exit notional). Portfolio sleeves mark linear P&L against entry notional and charge fees at entry and exit.
- Both-side transaction costs: US 0.1% per side and SET 0.25% per side. The SET rate is the assumption explicitly supplied in the prompt, not an official exchange fee quotation. No slippage, taxes, borrow fees, FX conversion, short availability or market-impact model is added.
- Labeling separately produces 5/10/20-bar forward returns and MFE/MAE using adjusted-close ratios when present; adjusted factors scale future OHLC for labels. Backtest fills use raw OHLC, while measured P&L and daily portfolio marking use provider adjusted-price ratios where present; this does not change executable fill prices.
- Average R uses net trade return divided by a fallback 2% entry-price risk because these indicator rules do not supply rule-specific structural stops. This is a study convention, not an optimized stop.
- Pooled portfolio drawdown/equity return uses daily marked positions in equal-weight symbol sleeves, with cash flat when a sleeve has no position. Per-symbol CSV drawdown is measured on closed-trade equity, so it does not show interim mark-to-market drawdown inside an open trade.
- Random-entry baseline is deterministic per symbol/rule and uses the same side, nominal holding period and target signal count, subject to no-overlap. Buy-and-hold baselines use the same holdout window; the 10-bar passive baseline is also reported for horizon comparability. These baselines are descriptive, not significance tests.
- Regimes use ADX14 >=25 versus <25, realized volatility20 above/below its trailing 120-observation median, and close versus SMA200. Unknown warm-up periods are left unknown.
- The table evaluates the exact fixed event predicates in \`services/ta/signals.js\`. In particular, ADX directional events require a +DI/-DI cross with ADX >=25, and confirmed double-top/bottom neckline breaks also require valid recent volume and volume_ratio20 >=1.2. A listed rule name alone does not imply a broader textbook setup.
- No broad market statistics are inferred from current constituents as if they were historical membership. Current-list survivorship means individual-symbol and pooled results can be biased.

## Independent implementation check

Existing EMA/RSI/ATR/MACD are compared with a second implementation using a deterministic 301-bar fixture. Maximum absolute deviation: ${JSON.stringify(reference.maximumAbsoluteDeviation)}. The test fixture uses SMA-seeded EMA and Wilder smoothing; this confirms arithmetic consistency, not market predictiveness.

## Baselines

| Baseline | Trades/symbols | Hit rate | Average net return | Profit factor | Max drawdown | Equity return |
|---|---:|---:|---:|---:|---:|---:|
| Buy and hold through each symbol's full test segment | ${result.baselines.buyAndHoldFullTest.signals} | ${pct(result.baselines.buyAndHoldFullTest.hitRate)} | ${pct(result.baselines.buyAndHoldFullTest.averageReturn)} | ${n(result.baselines.buyAndHoldFullTest.profitFactor)} | ${pct(result.baselines.buyAndHoldFullTest.maxDrawdown)} | ${pct(result.baselines.buyAndHoldFullTest.equityReturn)} |
| Passive 10-bar hold per symbol | ${result.baselines.buyAndHold10Bar.signals} | ${pct(result.baselines.buyAndHold10Bar.hitRate)} | ${pct(result.baselines.buyAndHold10Bar.averageReturn)} | ${n(result.baselines.buyAndHold10Bar.profitFactor)} | ${pct(result.baselines.buyAndHold10Bar.maxDrawdown)} | ${pct(result.baselines.buyAndHold10Bar.equityReturn)} |

## Pooled results by rule

Net expectancy and hit rate include transaction costs. Profit factor is gross positive trade returns divided by absolute gross negative trade returns. Pooled drawdown is daily marked equal-weight sleeve portfolio drawdown. Random entry expectation is shown as a comparator. Results below include every automatically testable rule; patterns marked unavailable below are not counted as zero-edge evidence.

| Rule | Train signals | Train expectancy | Validation signals / expectancy | Test signals | Test expectancy | Avg R | Hit rate | Profit factor | Max drawdown | Signals / symbol-year | Random expectancy |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
${resultLines.join('\n')}

## Rule data availability

The harness generated ${Object.keys(result.rules).length} rule definitions. ${Object.values(result.ruleCoverage).filter((row) => row.testedSymbols > 0).length} could be computed on at least one symbol; rules with a market-specific or data limitation are explicitly reported below and in the symbol-level CSV.

| Rule | Tested symbols | Unavailable symbols | Statuses |
|---|---:|---:|---|
${Object.entries(result.ruleCoverage).filter(([, row]) => row.unavailableSymbols > 0).map(([rule, row]) => `| ${rule} | ${row.testedSymbols} | ${row.unavailableSymbols} | ${Object.entries(row.statuses).map(([status, count]) => `${status}: ${count}`).join('; ')} |`).join('\n')}

## Regime results (final test)

Each row reports all trades for that rule in the indicated regime bucket; small sample sizes and selection effects are not adjusted.

| Rule | Dimension | Regime | Trades | Net expectancy | Hit rate | Profit factor |
|---|---|---|---:|---:|---:|---:|
${regimeLines.join('\n')}

## Rules not automatically backtested

${unavailable}

Intraday Volume Profile, value-area/POC, anchored VWAP and Market Profile require intraday price-volume observations not present in these daily bars. Elliott Wave and harmonic patterns remain low-objectivity, no-auto-trade concepts. Wyckoff/VSA remains a subjective checklist. Confluence score remains unweighted: weights are unknown and no final-test-based scoring model was fit. Fibonacci extensions, many multi-candle/chart patterns, Renko/Point-and-Figure and full multi-timeframe weekly/daily playbooks are documented but not represented as tested standalone signals in this rule set.

## Conclusion and UI use

No rule is recommended as a proven predictive signal from this study. A positive final-test expectancy by itself is insufficient when training/validation performance is weak, random-entry comparisons are similar, drawdown is large, and the universe has survivorship/market-data limitations. Rules can be shown in the UI as descriptive indicator states with formulas, as-of dates, missing-data status and caveats; keep trade advice and automated ranking disabled until a pre-registered strategy clears an independent later period and realistic market-specific execution costs.

The exhaustive per-symbol results are in [ta-backtest-per-symbol.csv](ta-backtest-per-symbol.csv), generated from \`data/ta/backtest-results.json\`. The underlying Yahoo data stays in ignored local storage.

## Supabase proposal

See [ta_dataset.sql](../supabase/ta_dataset.sql). It is a proposal only and has not been executed. It defines a server-only table with RLS and revoked browser grants plus an idempotent daily \`pg_cron\` + \`pg_net\` design for a protected Vercel endpoint. The proposed rotating batch updates priority portfolio/watchlist names before the wider universe; 40 symbols/day takes up to seven runs for 272 candidates, so the proposal tracks backlog instead of promising a nightly full-universe refresh. Vercel Hobby cron timing is hourly-window rather than minute-precise, and function duration must be checked against the deployed compute configuration.
`;
    const csvRows = ['market,symbol,first_date,last_date,valid_bars,rule,train_signals,train_expectancy,validation_signals,validation_expectancy,test_signals,test_hit_rate,test_average_return,test_average_r,test_expectancy,test_profit_factor,test_max_drawdown,random_expectancy,status'];
    for (const symbol of result.perSymbol) {
        const market = manifest.symbols.find((row) => row.symbol === symbol.symbol)?.market || (symbol.symbol.endsWith('.BK') ? 'SET' : 'US');
        for (const [rule, periods] of Object.entries(symbol.rules)) {
            const status = periods.status || '';
            const train = periods.train?.metrics || {}, validationPeriod = periods.validation?.metrics || {}, test = periods.test?.metrics || {};
            const randomMetric = periods.randomTest?.metrics || {};
            csvRows.push([market, symbol.symbol, symbol.firstDate, symbol.lastDate, symbol.bars, rule, train.signals ?? '', train.expectancy ?? '', validationPeriod.signals ?? '', validationPeriod.expectancy ?? '', test.signals ?? '', test.hitRate ?? '', test.averageReturn ?? '', test.averageR ?? '', test.expectancy ?? '', test.profitFactor ?? '', test.maxDrawdown ?? '', randomMetric.expectancy ?? '', status].map(escapeCsv).join(','));
        }
    }
    fs.writeFileSync(path.join(docsDir, 'ta-dataset.md'), text, 'utf8');
    fs.writeFileSync(path.join(docsDir, 'ta-backtest-per-symbol.csv'), `${csvRows.join('\n')}\n`, 'utf8');
    process.stdout.write(`Wrote docs/ta-dataset.md and ${csvRows.length - 1} per-symbol/rule rows.\n`);
}

if (require.main === module) render();
module.exports = { render };
