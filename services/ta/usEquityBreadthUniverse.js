'use strict';

// Frozen directly from the Alpaca SIP expansion manifest used by events-v1.
const SOURCE_MANIFEST_SHA256 = '1f1e5ab28be2dc6b2ebb0a8e0b1aac8ef20f3cea00424bfd280d9edceaac43d9';
const UNIVERSE_SHA256 = '5f514a837018c58e0d6dc0fd27205d1b39855d058e86fce52c00fa975ace0f25';
const SYMBOLS = Object.freeze([
    'AAPL', 'ABBV', 'ABT', 'ADBE', 'AMAT', 'AMD', 'AMGN', 'AMZN', 'AVGO', 'BA',
    'BAC', 'CAT', 'CHTR', 'CMCSA', 'COF', 'COIN', 'COP', 'COST', 'CRM', 'CSCO',
    'CVX', 'DE', 'DHR', 'DIS', 'EOG', 'GE', 'GOOGL', 'GS', 'HD', 'HON',
    'HOOD', 'IBM', 'INTC', 'JNJ', 'JPM', 'KO', 'LLY', 'LOW', 'MA', 'MCD',
    'META', 'MRK', 'MSFT', 'MSTR', 'NEE', 'NFLX', 'NKE', 'NOW', 'NVDA', 'ORCL',
    'PANW', 'PEP', 'PFE', 'PG', 'PLTR', 'QCOM', 'RTX', 'SBUX', 'SLB', 'TGT',
    'TMO', 'TSLA', 'TXN', 'UBER', 'UNH', 'UPS', 'V', 'WFC', 'WMT', 'XOM'
]);

module.exports = { SOURCE_MANIFEST_SHA256, SYMBOLS, UNIVERSE_SHA256 };
