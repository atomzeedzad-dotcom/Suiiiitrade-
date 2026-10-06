'use strict';
// Themed peer groups for the "compare with similar stocks" card and the valuation engine's peer multiples.
// Yahoo's own sector labels split real competitors apart (AMZN is "Consumer Cyclical", IREN and the bitcoin
// miners are "Financial Services"), so peers come from these curated groups first and from Yahoo's
// recommendation list only when a symbol is in no group. Every member was checked against Yahoo
// (must exist, be common equity, have a market cap); nothing here is a placeholder.
// Order matters: a symbol's primary group is the FIRST group that lists it, so specific themes come
// before broad ones (NVDA is a semiconductor stock before it is a mega-cap).

const GROUPS = [
    { id: 'cloud-ai-infra', label: 'Cloud และโครงสร้างพื้นฐาน AI', members: ['AMZN', 'MSFT', 'GOOG', 'ORCL', 'CRWV', 'NBIS', 'IREN', 'APLD'] },
    { id: 'quantum', label: 'Quantum Computing', members: ['IONQ', 'RGTI', 'QBTS', 'QUBT'] },
    { id: '3d-printing', label: '3D Printing', members: ['SSYS', 'DDD', 'NNDM', 'MTLS', 'XMTR', 'PRLB'] },
    { id: 'crypto-miners', label: 'ขุดบิตคอยน์ / โฮสติ้ง AI', members: ['MARA', 'RIOT', 'CLSK', 'CORZ', 'HUT', 'CIFR', 'WULF', 'IREN', 'APLD'] },
    { id: 'semiconductors', label: 'เซมิคอนดักเตอร์', members: ['NVDA', 'AMD', 'AVGO', 'TSM', 'INTC', 'MU', 'QCOM', 'ASML', 'ARM', 'MRVL', 'TXN', 'AMAT', 'LRCX', 'KLAC'] },
    { id: 'cybersecurity', label: 'ความปลอดภัยไซเบอร์', members: ['CRWD', 'PANW', 'FTNT', 'ZS', 'NET', 'S', 'OKTA', 'CHKP'] },
    { id: 'software', label: 'ซอฟต์แวร์ / SaaS', members: ['CRM', 'NOW', 'ADBE', 'INTU', 'WDAY', 'SNOW', 'DDOG', 'MDB', 'TEAM', 'HUBS'] },
    { id: 'space', label: 'อวกาศ', members: ['RKLB', 'ASTS', 'LUNR', 'PL', 'RDW'] },
    { id: 'nuclear', label: 'นิวเคลียร์ / ยูเรเนียม', members: ['CCJ', 'OKLO', 'SMR', 'NNE', 'UEC', 'LEU'] },
    { id: 'ev-auto', label: 'รถยนต์ไฟฟ้าและรถยนต์', members: ['TSLA', 'RIVN', 'LCID', 'F', 'GM', 'NIO', 'XPEV', 'LI'] },
    { id: 'defense', label: 'กลาโหมและการบิน', members: ['LMT', 'RTX', 'NOC', 'GD', 'LHX', 'BA'] },
    { id: 'us-big-pharma', label: 'เภสัชกรรมรายใหญ่', members: ['LLY', 'JNJ', 'MRK', 'PFE', 'ABBV', 'BMY', 'AMGN', 'GILD', 'NVS', 'AZN'] },
    { id: 'biotech', label: 'ไบโอเทค', members: ['VRTX', 'REGN', 'MRNA', 'BIIB', 'ALNY', 'BNTX'] },
    { id: 'medtech', label: 'เครื่องมือแพทย์', members: ['MDT', 'ABT', 'SYK', 'BSX', 'ISRG', 'EW', 'ZBH', 'DXCM'] },
    { id: 'managed-care', label: 'ประกันสุขภาพและบริการสุขภาพ', members: ['UNH', 'ELV', 'CI', 'HUM', 'CNC', 'CVS'] },
    { id: 'th-healthcare', label: 'โรงพยาบาลไทย', members: ['BDMS.BK', 'BH.BK', 'BCH.BK', 'CHG.BK', 'RJH.BK'] },
    { id: 'us-big-banks', label: 'ธนาคารสหรัฐรายใหญ่', members: ['JPM', 'BAC', 'C', 'WFC', 'GS', 'MS', 'USB', 'PNC', 'TFC'] },
    { id: 'us-regional-banks', label: 'ธนาคารภูมิภาคสหรัฐ', members: ['FITB', 'KEY', 'RF', 'HBAN', 'MTB', 'CFG', 'ZION'] },
    { id: 'th-banks', label: 'ธนาคารไทย', members: ['KBANK.BK', 'SCB.BK', 'BBL.BK', 'KTB.BK', 'TTB.BK', 'TISCO.BK', 'KKP.BK'] },
    { id: 'insurance', label: 'ประกันภัยและประกันชีวิต', members: ['MET', 'PRU', 'AIG', 'ALL', 'PGR', 'TRV', 'CB'] },
    { id: 'payments', label: 'การชำระเงินและฟินเทค', members: ['V', 'MA', 'PYPL', 'XYZ', 'AXP', 'COF'] },
    { id: 'asset-mgmt', label: 'บริหารสินทรัพย์', members: ['BLK', 'BX', 'KKR', 'APO', 'ARES'] },
    { id: 'oil-majors', label: 'น้ำมันและก๊าซรายใหญ่', members: ['XOM', 'CVX', 'COP', 'SHEL', 'BP', 'TTE', 'EOG', 'OXY'] },
    { id: 'th-energy', label: 'พลังงานไทย', members: ['PTT.BK', 'PTTEP.BK', 'TOP.BK', 'BCP.BK', 'IRPC.BK'] },
    { id: 'gold-miners', label: 'เหมืองทองคำ', members: ['NEM', 'AEM', 'KGC', 'FNV', 'WPM', 'B', 'BTG', 'HMY'] },
    { id: 'reit', label: 'REIT สหรัฐ', members: ['O', 'PLD', 'SPG', 'AMT', 'PSA', 'WELL', 'VICI', 'EQIX', 'DLR'] },
    { id: 'staples', label: 'สินค้าอุปโภคบริโภค', members: ['KO', 'PEP', 'MDLZ', 'PG', 'CL', 'KHC', 'GIS', 'MNST'] },
    { id: 'airlines', label: 'สายการบิน', members: ['DAL', 'UAL', 'AAL', 'LUV'] },
    { id: 'th-retail', label: 'ค้าปลีกไทย', members: ['CPALL.BK', 'CRC.BK', 'HMPRO.BK', 'GLOBAL.BK', 'BJC.BK', 'CPAXT.BK'] },
    { id: 'th-telecom', label: 'โทรคมนาคมไทย', members: ['ADVANC.BK', 'TRUE.BK'] },
    { id: 'th-property', label: 'อสังหาริมทรัพย์ไทย', members: ['CPN.BK', 'LH.BK', 'AP.BK', 'SPALI.BK', 'SIRI.BK'] },
    { id: 'th-food', label: 'อาหารไทย', members: ['CPF.BK', 'CBG.BK', 'OSP.BK', 'TU.BK', 'GFPT.BK'] },
    { id: 'th-electronics', label: 'อิเล็กทรอนิกส์ไทย', members: ['DELTA.BK', 'HANA.BK', 'KCE.BK', 'CCET.BK'] },
    { id: 'th-transport', label: 'ขนส่งไทย', members: ['AOT.BK', 'BEM.BK', 'BTS.BK'] },
    { id: 'megacap-tech', label: 'เทคโนโลยีขนาดใหญ่', members: ['AAPL', 'MSFT', 'GOOG', 'AMZN', 'META', 'NVDA', 'TSLA'] },
    { id: 'media', label: 'สตรีมมิ่งและมีเดีย', members: ['NFLX', 'DIS', 'SPOT', 'ROKU', 'WBD'] }
];

// Groups whose members Yahoo files under Financial Services but that must NOT be valued like banks.
const NOT_FINANCIAL_GROUPS = new Set(['cloud-ai-infra', 'crypto-miners', 'payments']);

const normalize = (s) => String(s || '').trim().toUpperCase();

// Second share classes Yahoo lists separately; they share the first class's peer group.
const ALIASES = { GOOGL: 'GOOG', 'BRK.B': 'BRK-B', 'BF.B': 'BF-B' };

function groupsFor(symbol) {
    const sym = ALIASES[normalize(symbol)] || normalize(symbol);
    const alt = sym.replace(/\.([A-Z])$/, '-$1');
    return GROUPS.filter((g) => g.members.includes(sym) || g.members.includes(alt));
}

function primaryGroup(symbol) {
    return groupsFor(symbol)[0] || null;
}

// Members of the symbol's groups, primary first, without the symbol itself and without duplicates.
function peersFor(symbol) {
    const sym = ALIASES[normalize(symbol)] || normalize(symbol);
    return groupsFor(symbol).map((g) => ({
        id: g.id,
        label: g.label,
        peers: g.members.filter((m) => m !== sym && m !== sym.replace(/\.([A-Z])$/, '-$1'))
    })).filter((g) => g.peers.length);
}

module.exports = { GROUPS, NOT_FINANCIAL_GROUPS, groupsFor, primaryGroup, peersFor };
