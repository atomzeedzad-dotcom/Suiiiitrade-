'use strict';

const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '../..');
const DESTINATION = path.join(ROOT, 'docs/ta-training.md');
const percent = (value) => value == null || value === '' || !Number.isFinite(Number(value)) ? 'n/a' : `${(Number(value) * 100).toFixed(3)}%`;
const number = (value, digits = 4) => value == null || value === '' || !Number.isFinite(Number(value)) ? 'n/a' : Number(value).toFixed(digits);
const esc = (value) => String(value ?? '').replaceAll('|', '\\|').replaceAll('\n', ' ');

function render(result = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/ta/training-results.json'), 'utf8'))) {
    const featureManifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/ta/feature-manifest.json'), 'utf8'));
    const foldLines = [], trialLines = [];
    for (const trial of result.dev.variants) {
        trialLines.push(`| ${trial.id} | ${number(trial.spreadExpectancy)} | ${number(trial.rawP)} | ${number(trial.adjustedQ)} | ${trial.monotonicFolds}/6 | ${trial.supportedAfterBH ? 'yes' : 'no'} |`);
        if (trial.id === result.selection.selectedVariant || trial.id === result.dev.multipleTesting.bestDevelopment.id) {
            for (const fold of trial.folds) foldLines.push(`| ${trial.id} | ${fold.fold} | ${fold.trainStart}–${fold.trainEnd} | ${fold.validationStart}–${fold.evaluatedThrough} | ${fold.training?.fitRows ?? 'equal'} | ${number(fold.spreadExpectancy)} | ${number(fold.hac.p)} | ${fold.monotonic ? 'yes' : 'no'} |`);
        }
    }
    const droppedLines = featureManifest.droppedFeatures.length
        ? featureManifest.droppedFeatures.map((row) => `| ${row.name} | ${row.with} | ${number(row.correlation, 3)} | ${esc(row.reason)} |`).join('\n')
        : '| none | — | — | No pair exceeded the threshold on the first fold training sample. |';
    const featureLines = featureManifest.features.map((row) => `| ${row.family} | ${row.name} | ${esc(row.definition)} | ${row.lookback} | ${row.nanPolicy} | ${row.transform} |`).join('\n');
    const trialTable = trialLines.join('\n'), foldTable = foldLines.join('\n');
    const final = result.finalTest || {};
    const bucketLines = (final.bucketStats || []).map((bucket) => `| ${bucket.bucket} | ${bucket.trades} | ${percent(bucket.hitRate)} | ${number(bucket.meanR, 3)} | ${percent(bucket.expectancyAfterCosts)} | ${number(bucket.profitFactor, 3)} | ${percent(bucket.maxDrawdown)} | ${percent(bucket.ci95?.lower)} to ${percent(bucket.ci95?.upper)} |`).join('\n');
    const finalRegimeLines = Object.entries(final.regimes || {}).map(([key, stats]) => `| ${key.replace('|', ' / ')} | ${stats.trades} | ${percent(stats.expectancyAfterCosts)} | ${percent(stats.hitRate)} | ${number(stats.profitFactor, 3)} |`).join('\n');
    const yearLines = Object.entries(final.byYear || {}).map(([year, stats]) => `| ${year} | ${stats.trades} | ${percent(stats.expectancyAfterCosts)} | ${percent(stats.hitRate)} | ${number(stats.profitFactor, 3)} |`).join('\n');
    const primary = result.dev.selection;
    const status = (condition) => condition ? 'supported' : 'not supported';
    const portfolioRows = Object.entries(final.portfolio || {}).flatMap(([name, stats]) => {
        if (name === 'doubleCosts' || name === 'setBenchmark') return [];
        return [[name, stats], ...Object.entries(final.portfolio?.doubleCosts?.[name] ? { [`${name} (2x cost)`]: final.portfolio.doubleCosts[name] } : {})];
    }).map(([name, stats]) => stats?.status === 'unavailable'
        ? `| ${name} | unavailable: ${esc(stats.reason)} | — | — | — | — | — | — |`
        : stats?.cagr != null
            ? `| ${name} | ${percent(stats.cagr)} | ${percent(stats.volatility)} | ${number(stats.sharpe, 3)} | ${percent(stats.maxDrawdown)} | ${number(stats.turnover, 3)} | ${percent(stats.averageExposure)} | ${stats.trades} |`
            : `| ${name} | unavailable | — | — | — | — | — | — |`).join('\n');
    const apiExample = {
        symbol: 'AAPL', asOf: 'YYYY-MM-DD', market: 'US',
        score: null,
        bucket: null,
        conditions: [
            { id: 'trend', th: 'แนวโน้มราคา', state: 'ข้อมูลตามเงื่อนไข EMA', value: null, available: true },
            { id: 'relativeStrength', th: 'ความแข็งแกร่งเทียบตลาด', state: 'มีข้อมูล benchmark SPY', value: null, available: true }
        ],
        historicalStats: null,
        measuredBaseRate: { label: final.variant || primary.finalEvaluationVariant, sampleSize: final.classBalance?.observations ?? null, positiveRate: final.classBalance?.positiveRate ?? null },
        regimeNote: 'แสดง regime จากข้อมูลที่มีและระบุเมื่อ benchmark ขาด',
        caveat: 'ผลย้อนหลัง ไม่รับประกันอนาคต',
        mode: primary.supported ? 'descriptive_score' : 'descriptive_only'
    };
    const text = `# TA Phase 2: training and validation

> ผลนี้เป็นการศึกษาข้อมูลย้อนหลัง ไม่ใช่คำแนะนำซื้อขาย และไม่ยืนยันว่า pattern ใดมีผลทำนายอนาคต

## Verdict

- Primary component: **${primary.verdict}** — ${esc(primary.reason)}
- Final-period score status: **${final.supported ? 'evaluated as a candidate; UI support still requires the preregistered development criterion' : 'descriptive only; do not expose a predictive score'}**.
- Final candidate: ${esc(final.variant || primary.finalEvaluationVariant)}; final period status: ${esc(final.status || 'pending')}.
- The report must be read with survivorship, adjusted-close, daily-bar, and market-benchmark limitations below.

## Reproduction and frozen inputs

- Reproduce with: node scripts/ta-data/train.js.
- Node: ${esc(result.runtime)}; generated: ${esc(result.generatedAt)}.
- Raw input hash: ${esc(result.data.hash)}; data source: ${esc(result.data.source)}.
- Freeze identifier: ${esc(result.freeze.freezeId)}; code SHA-256: ${esc(result.freeze.codeHash)}; configuration SHA-256: ${esc(result.freeze.configHash)}.
- Git HEAD: ${result.freeze.gitHead || 'unavailable; workspace has no initial commit'}. The content hash is the recorded freeze identifier.
- Final period: ${esc(result.freeze.finalStartDate)} through ${esc(result.freeze.finalEndDate)}. The freeze record was written before label evaluation and the evaluator verified its hashes first. The report was rendered again after the evaluator to include measured results.
- Holdout integrity: **exploratory, not single-shot**. The same final period was successfully evaluated in ${result.freeze.holdoutIntegrity?.priorSuccessfulDebugRuns ?? 'unknown'} earlier implementation/debug runs; this is known evaluation ${result.freeze.holdoutIntegrity?.thisRunIndex ?? 'unknown'}. Repeated outputs were used to catch implementation/reporting defects, so these holdout figures must not be treated as an untouched final test or as evidence for deployment.
- Phase 1 previously reported rule results on overlapping dates. This holdout was not used to tune Phase 2 weights, but it is **not a wholly unseen market period** across the project.
- Source checksums are verified against the frozen manifest before use. QUBT and unusable/unavailable indices were excluded: ${result.data.excludedSymbols.map((row) => `${row.symbol} (${row.reason})`).join(', ')}.

## Dataset and sampling

- Research universe: ${result.data.symbols} verified symbols and ${Number(result.data.bars).toLocaleString('en-US')} valid daily rows; date span ${result.data.firstDate} to ${result.data.lastDate}.
- The source universe represents current listings. Historical constituents, delisted securities, and point-in-time market capitalization were not available; conclusions do not generalize beyond this sample.
- Robustness groups by each symbol's cumulative adjusted return through the frozen test start. This can expose poor-survivor sensitivity among current listings, but does not substitute for delisted histories.
- Market cap: not available because the dataset has no point-in-time market-cap series; large/small-cap results are omitted.
- SET benchmark and Thai relative strength: unavailable. Yahoo ^SET had unusable OHLC, ^SET50 had no history, and the frozen universe contained no verified Thai ETF proxy. SET results are not compared with a fabricated index or current-constituent basket.
- SPY is excluded from the stock cross-section and used as the US benchmark and global US-market regime reference.
- The source's adjusted-close quality varies. Raw bars/actions are retained under ignored local data; split anomalies are excluded instead of silently repaired.

## Features

One causal feature row is generated per valid symbol/session in memory. Each feature at t uses bars through t only. Continuous fields are winsorized at the same-date, same-market 1st/99th percentile and rank-normalized to [-1,1]; binary and ordinal fields remain unchanged. Missing inputs remain null/NaN; they are not imputed as observations.

| Family | Feature | Definition | Lookback | NaN policy | Transform |
|---|---|---|---:|---|---|
${featureLines}

Highly redundant features are dropped from the transformed manifest when absolute Spearman correlation exceeds 0.9. Correlation is measured only on the first fold's training dates.

| Dropped feature | Retained with | Correlation | Reason |
|---|---|---:|---|
${droppedLines}

The primary conditions are fixed: (1) close > EMA50 and EMA50 > EMA200; (2) 63-bar relative strength > 0; (3) RSI14 in [50,70]; (4) volume ratio20 >= 1.2; (5) close above the prior 20-bar high. For SET, condition 2 is unavailable and the equal-weight score renormalizes over available conditions; logistic rows require all five and therefore are unavailable when the benchmark is missing.

## Labels and class balance

- Forward labels preserve Phase 1 close-to-close adjusted-return/MFE/MAE windows at 5, 10, and 20 bars. ATR-scaled return divides forward return by ATR14 at signal time.
- Triple barrier uses target/stop 2/1 ATR and 3/1.5 ATR with a 20-bar time stop. A daily candle touching both target and stop is classified stop-first. Labels use future bars only; training labels crossing the holdout boundary are not calculated before freeze.
- Holdout class balance for the selected descriptive candidate (${esc(final.variant || primary.finalEvaluationVariant)}): ${final.classBalance?.observations ?? 'n/a'} observations, ${final.classBalance?.positive ?? 'n/a'} positive, ${final.classBalance?.negative ?? 'n/a'} negative, positive rate ${percent(final.classBalance?.positiveRate)}.
- Development label class balance (two-sided round-trip costs already applied to positive/negative class):

| Label | Cost | Observations | Positive | Negative | Positive rate |
|---|---|---:|---:|---:|---:|
${Object.entries(result.dev.classBalance).flatMap(([label, costs]) => Object.entries(costs).map(([cost, row]) => `| ${label} | ${cost} | ${row.observations} | ${row.positive} | ${row.negative} | ${percent(row.positiveRate)} |`)).join('\n')}

## Purged expanding validation

Six chronological two-year validation windows use expanding training data. A 20-session gap is required between the last training signal and validation; each retained training label must also end before the validation start. The 2024+ holdout was excluded from development labels and model selection.

| Candidate | Fold | Train dates | Validation dates | Logistic fit rows | Decile spread | HAC p | Monotonic buckets |
|---|---|---|---|---:|---:|---:|---|
${foldTable || '| No rows | — | — | — | — | — | — | — |'}

The primary evaluation reports decile-10 minus decile-1 daily mean net return. HAC standard errors use a 20-session lag to account for overlapping forward labels. Each fold is shown above for the selected candidate and the best raw-p development candidate.

## Multiple testing

Every predeclared combination was counted: 2 scoring methods × 5 labels × 2 cost profiles = **${result.dev.trialCount} trials**. Cost profiles use Phase 1 assumptions (US 0.1% and SET 0.25% per side) and 2× those rates. Logistic weights are trained only on the corresponding fold's purged training rows. No final-period result was used for selection.

Benjamini–Hochberg is applied across all 20 HAC p-values at alpha 0.05. The best development candidate also receives ${result.dev.multipleTesting.bestDevelopment.resamples}-resample stationary-bootstrap uncertainty with expected ${result.dev.multipleTesting.bestDevelopment.blockLength}-session blocks.

| Variant | Mean daily decile spread | Raw HAC p | BH q | Monotonic folds | Supported |
|---|---:|---:|---:|---:|---|
${trialTable}

Best raw-p variant: ${esc(result.dev.multipleTesting.bestDevelopment.id)}, spread ${percent(result.dev.multipleTesting.bestDevelopment.spreadExpectancy)}, 95% block-bootstrap CI ${percent(result.dev.multipleTesting.bestDevelopment.bootstrap95.lower)} to ${percent(result.dev.multipleTesting.bestDevelopment.bootstrap95.upper)}, BH q ${number(result.dev.multipleTesting.bestDevelopment.adjustedQ)}.

## Final single-shot holdout

Final evaluator status: ${esc(final.status || 'pending_after_freeze')}; selected variant ${esc(final.variant || primary.finalEvaluationVariant)}. Evaluated symbol-day rows: ${final.scoredObservations ?? 'pending'}; bucket monotonicity: ${final.monotonic == null ? 'pending' : final.monotonic ? 'monotonic' : 'non-monotonic'}. Results are exploratory because this period was opened in multiple debug runs.

| Score decile | Observations | Hit rate | Mean R | Net expectancy | Profit factor | Max drawdown | 95% block-bootstrap CI |
|---:|---:|---:|---:|---:|---:|---:|---:|
${bucketLines || '| Pending | — | — | — | — | — | — | — |'}

Top-minus-bottom expectancy: ${percent(final.decileSpread?.difference)}; 95% bootstrap CI ${percent(final.decileSpread?.bootstrap95?.lower)} to ${percent(final.decileSpread?.bootstrap95?.upper)}. A monotonic final table is descriptive and does not override development correction.

### Baselines and portfolio simulation

Portfolio uses next-open entry, ATR stop/target/time exit, no same-symbol overlap, 10-session cooldown, max 20 positions, target 1% NAV risk subject to a 100% gross-exposure cap, and market-specific costs. Realized risk may be lower under the cap. Base and doubled costs are reported.

| Portfolio | CAGR | Volatility | Sharpe | Max drawdown | Turnover | Average exposure | Trades |
|---|---:|---:|---:|---:|---:|---:|---:|
${portfolioRows || '| Pending | — | — | — | — | — | — | — |'}

SPY is the US passive benchmark. SET benchmark is unavailable for the frozen dataset. Individual-event expectancy and this long-only, exposure-capped simulation do not include borrow, taxes, FX conversion, market impact, or intraday ordering beyond conservative stop-first assumptions.

## Regime and failure table

Final holdout results for the evaluated top score bucket, grouped by global SPY regime, ADX trend/range, ATR-percentile volatility, market, training-return quintile and year. SET market regime inherits the SPY backdrop and is not a SET index regime.

| Group | Observations | Net expectancy | Hit rate | Profit factor |
|---|---:|---:|---:|---:|
${finalRegimeLines || '| Pending | — | — | — | — |'}

| Year | Observations | Net expectancy | Hit rate | Profit factor |
|---|---:|---:|---:|---:|
${yearLines || '| Pending | — | — | — | — |'}

### Baseline comparison

| Baseline | Observations | Hit rate | Mean R | Net expectancy | Profit factor | Max drawdown |
|---|---:|---:|---:|---:|---:|---:|
${Object.entries(final.comparisons || {}).map(([name, stats]) => `| ${name} | ${stats?.trades ?? 'n/a'} | ${percent(stats?.hitRate)} | ${number(stats?.meanR, 3)} | ${percent(stats?.expectancyAfterCosts)} | ${number(stats?.profitFactor, 3)} | ${percent(stats?.maxDrawdown)} |`).join('\n') || '| Pending | — | — | — | — | — | — |'}

## Component verdicts

| Component | Verdict | Reason |
|---|---|---|
| Causal feature pipeline | ${status(true)} | Prefix and future-mutation tests enforce feature timestamp causality. |
| Forward/triple-barrier labels | ${status(true)} | Future windows and stop-first same-day ambiguity are explicit and tested. |
| Transparent score | ${primary.supported ? 'inconclusive_pending_independent_research' : 'not supported'} | ${esc(primary.reason)} |
| Multiple-testing evidence | ${result.dev.variants.some((trial) => trial.supportedAfterBH) ? 'inconclusive_pending_final' : 'not supported'} | ${result.dev.trialCount} predeclared variants; only corrected evidence can support a score. |
| Gradient boosting benchmark | not run | Optional; no dependencies/artifacts shipped. |
| US portfolio | ${final.portfolio?.score ? 'measured_descriptive' : 'inconclusive'} | Single holdout simulation; not evidence of future performance. |
| SET-relative strength/index benchmark | not supported | Frozen data lacks usable SET index or verified SET ETF history. |
| Large/small-cap comparison | inconclusive | Point-in-time market cap is absent. |
| Delisted-symbol robustness | inconclusive | Delisted price histories are not present; current-list bottom-return quintile is a limited check. |

## Proposed UI response contract

Descriptive-only contract; do not add buy/sell actions. When no component passes correction, score and bucket are null while conditions and measured base rates can still render.

JSON example:
${JSON.stringify(apiExample, null, 2)}

Condition th labels must remain Thai. The mandatory caveat is ผลย้อนหลัง ไม่รับประกันอนาคต.

## Limitations

- Today's listings only; delisted histories and historical index membership are absent. Bottom-quintile survivor robustness is not a survivorship correction.
- Yahoo adjusted-close/action quality is provider-dependent; data remains internal-only. QUBT was excluded because split jumps were inconsistent with adjusted-close history.
- Daily bars only: no intraday volume profile, order-of-events reconstruction, VWAP, slippage model, market impact, borrowing, short availability, FX, taxes, or liquidity capacity model.
- No point-in-time fundamentals/market capitalization; large/small-cap analysis is unavailable.
- No usable SET index or verified SET ETF benchmark in the frozen data. Thai RS is unavailable; do not substitute an equal-weight current constituent list and call it SET.
- Reproduction uses the exact command and content hashes above. Raw files are stored under ignored data/ta/raw/; generated feature manifest and results are local research artifacts.
- ML gradient boosting was not run, and no model artifact or application endpoint was shipped. /api/technical remains a proposed contract only.
`;
    fs.writeFileSync(DESTINATION, text, 'utf8');
    return DESTINATION;
}

if (require.main === module) process.stdout.write(`Wrote ${path.relative(ROOT, render())}\n`);
module.exports = { render };
