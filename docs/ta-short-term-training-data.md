# Short-term U.S. forecast data contract

The trainer accepts only a local, approved dataset. It never downloads market data. Put the manifest, bars, point-in-time security master, exchange calendar and evidence snapshots beneath `data/ta/approved/`.

## Current local readiness

There is no eligible dataset under `data/ta/approved/`. Existing `data/ta/raw/` files are day-stamped daily OHLCV from Yahoo Finance; the local manifest covers mixed U.S., SET, crypto and failed index candidates and contains no provider license evidence. Existing files therefore cannot satisfy this short-term target's interval, point-in-time universe or rights requirements.

The existing `data/ta/us-model-exploratory/` reports are daily direction studies, marked `exploratory_only_not_supported`, with no retained weights and unresolved Yahoo use rights. They do not validate a 15-minute outcome. Do not convert daily bars into synthetic 5-minute rows.

## Alpaca Paper account: local IEX sample only

`scripts/ta-data/download-alpaca-iex.js` can fetch a deliberately small 5-minute sample from Alpaca's historical bars endpoint using the `iex` feed. This is only an engineering/schema smoke test: a Paper-only account is entitled to IEX market data, which represents one venue rather than the consolidated U.S. market. The script writes to `data/ta/incoming/alpaca-iex/<fetch-id>/`, which is ignored by Git and is outside the trainer's approved-data root.

Set `APCA_API_KEY_ID` and `APCA_API_SECRET_KEY` in the local, git-ignored `.env` file. Never paste either value into chat, source, screenshots, logs, or commit history. From the repository root, request at most 30 symbols and 14 calendar dates:

```powershell
node scripts/ta-data/download-alpaca-iex.js --symbols AAPL,MSFT --start 2026-09-01 --end 2026-09-05
```

The output `manifest.json` marks `rightsStatus: review_required`, `trainingApproved: false`, and `forecastApproved: false`. This downloader does not generate the trainer's approved manifest, does not mark the data as consolidated-market data, and cannot enable training or web probabilities. Review the account's effective data-use terms before retaining or using downloaded bars beyond local format/ingestion checks. The trainer continues to read only the separately reviewed `data/ta/approved/` contract below.

### Sample acquired 2026-10-04

A local QA-only sample was fetched for AAPL and MSFT for 2026-09-29 through 2026-10-02: 656 five-minute IEX bars total (AAPL 330, MSFT 326). Raw JSONL validation found 0 malformed timestamps, invalid OHLCV rows, off-grid timestamps, or duplicate symbol/timestamp rows. The observed UTC timestamps span 2026-09-29 12:10 through 2026-10-02 19:55; this is a small IEX sample and may include extended-hours bars, so it does not meet the trainer's regular-session contract. Its manifest remains `rightsStatus: review_required`, `trainingApproved: false`, and `forecastApproved: false` at `data/ta/incoming/alpaca-iex/2026-10-04T12-59-04-325Z/manifest.json`. Do not move it into `approved/` or use it for training/forecasts. It confirms only that credentials, API access, pagination, local writing, and basic schema checks work.

## Files

`manifest.json` records the source/product/version, 5-minute interval, regular session, New York timezone, `bar_start` timestamps, split-adjustment version, coverage, hashes and reviewer approvals. Every referenced path is relative to the manifest directory and must resolve inside the approved-data directory, including after following symlinks.

`bars.jsonl` has one JSON object per line with numeric `open`, `high`, `low`, `close` and `volume`, plus `symbol`, stable `instrumentId`, ISO timestamp, `interval: "5m"`, `session: "regular"`, `priceAdjustmentBasis: "split_adjusted"` and the matching `adjustmentVersion`. Bars must belong to a scheduled U.S. regular session. The trainer rejects invalid or out-of-session rows and never fabricates missing bars; a 5-minute gap splits the feature history and its labels cannot cross the gap.

`security-master.json` has `{ "version": "...", "records": [...] }`. Each record has `instrumentId`, point-in-time `symbol`, `securityType: "COMMON_STOCK"`, `isPrimaryListing: true`, `country: "US"`, `listingExchange`, `validFrom` and optional `validThrough` dates. Every market row must match exactly one active record.

`calendar.json` has `{ "version": "...", "timezone": "America/New_York", "sessions": [{ "date": "YYYY-MM-DD", "open": "09:30", "close": "16:00" }] }`. Include the actual exchange sessions and early closes for the full data range. The calendar version must match the manifest.

The rights, cost and adjustment evidence files are frozen local snapshots. The manifest stores each snapshot's source URL, version/review details and SHA-256. Rights approvals cover raw storage, model training, retained weights, derived app forecasts and cloud processing; their effective dates cover the data. Cost evidence identifies commission, fees, spread and slippage components for the same market/universe and coverage period; their nonzero total is the neutral-band cost input. These fields and hashes ensure the declared snapshot has not changed. A human reviewer still has to confirm that the source terms and cost evidence actually authorize or support the stated use; the script does not fetch or interpret the linked pages.

The declared `coverage.from`, `coverage.through`, `symbolCount` and `instrumentCount` must match the rows exactly. The security-master and calendar snapshot hashes, bar-file hash and evidence hashes are checked before any training rows are built.

Research-sample guards are fixed before evaluating candidate metrics: at least 450 observed exchange sessions, six purged expanding folds, at least 1,000 training labels and 10 instruments in each fold, and at least 300 validation labels across 30 sessions and 10 instruments in each fold. These operational floors prevent a tiny sparse panel from passing the research gate; they do not establish accuracy or replace baseline comparisons, confidence intervals, a sealed historical holdout, calibration, or prospective shadow evaluation. A different floor requires a documented protocol revision made before inspecting new candidate metrics.

## Run

From the repository root:

```powershell
node scripts/ta-data/train-short-term.js --manifest data/ta/approved/<dataset-folder>/manifest.json
```

A successful run writes a development report under `data/ta/us-intraday/`. This version never writes model weights and never enables web probabilities. It compares the logistic candidate to a class-prior model, confirmed trend/structure rule and three-bar momentum rule using chronological, purged folds. A separate calibration review and prospective shadow period are still required before a later artifact can support the web.

If the manifest, data, reviewer evidence, calendar, security master, 450-session history, sample floors, coverage or quality checks are missing, the strict trainer returns a specific blocked reason and writes no training metrics. The Alpaca batches remain under `data/ta/incoming/` with QA-only manifests; the strict trainer still has no eligible dataset under `data/ta/approved/`.

### Local exploratory fit (2026-10-04)

At the user's direction, a separate in-memory development experiment used regular-session IEX bars for a fixed cohort of 12 symbols (AAPL, AMD, AMZN, AVGO, GOOGL, JPM, META, MSFT, NVDA, TSLA, WMT, XOM), 2024-10-01 through 2026-10-02. It deduplicated overlapping fetch windows, excluded extended-hours bars, built 133,843 technical rows from 466,557 regular-session bars across 500 feature sessions, and evaluated a multinomial logistic candidate in six expanding chronological folds with a 15-minute purge. Labels used a 0.5 ATR volatility band and no assumed transaction cost; no cost-adjusted trading performance was calculated. The user reported Alpaca Support permits training; no support document was copied or shared.

The candidate did **not** beat the class-prior, technical-trend, or momentum baselines on Brier score and log loss in any fold (0/6 wins against each baseline). Accuracy was 60.3–62.1%, but balanced accuracy was about 33.3%; it selected the majority sideways class for over 99.9% of validation rows. Treat this as a failed research candidate, not a usable predictor. Model weights were not written, no web forecast was enabled, and the later holdout beginning 2026-05-12 remains untouched. Full fold metrics are in the local ignored report `data/ta/us-intraday/alpaca-iex-exploratory-2026-10-04T13-41-11-061Z.json`.

A one-fold diagnostic tested inverse-frequency class weighting. Uncorrected weighted probabilities improved balanced accuracy only to 35.6% while worsening Brier from 0.185 to 0.223; correcting them back to the observed class prior again predicted sideways for essentially every row. This diagnostic does not justify changing the production trainer. The current result points to weak out-of-sample signal for this feature set/objective, not a validated fix for class imbalance.

The strict trainer still requires an approved manifest, source evidence, an exchange calendar, a point-in-time security master, and documented costs before its normal run. Separately, any future retained model or web output needs explicit rights for those uses. The endpoint has no server-owned model-artifact loader; no result from this experiment can enable web probabilities. Calibration and prospective shadow evaluation also remain required before any future model could be considered for the web.
