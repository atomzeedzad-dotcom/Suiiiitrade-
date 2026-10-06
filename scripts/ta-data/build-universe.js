'use strict';

const path = require('node:path');
const peerGroups = require('../../services/peerGroups');
const { writeUniverseFile } = require('./universe');

async function main() {
    const output = path.resolve(__dirname, '../../knowledge-base/technical-analysis/universe.json');
    const universe = await writeUniverseFile(output, peerGroups.GROUPS);
    process.stdout.write(`Wrote ${universe.symbols.length} candidate symbols to ${output}\n`);
}

if (require.main === module) main().catch((error) => { process.stderr.write(`${error.name}: ${error.message}\n`); process.exitCode = 1; });

module.exports = { main };
