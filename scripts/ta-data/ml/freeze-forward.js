'use strict';

const fs=require('node:fs');
const path=require('node:path');
const {latestFreezePath,makeFreezeRecord,nextFreezeFilename,readJson,verifyFreeze}=require('./forward');

const ROOT=path.resolve(__dirname,'../../..'),FORWARD_DIR=path.join(ROOT,'data/ta/forward');

function main(){
    fs.mkdirSync(FORWARD_DIR,{recursive:true});
    const filenames=fs.readdirSync(FORWARD_DIR),existingPath=latestFreezePath(FORWARD_DIR);
    if(fs.existsSync(existingPath)){
        const existing=readJson(existingPath),verified=verifyFreeze(ROOT,existing);
        if(verified.ok){process.stdout.write(`Existing frozen forward setup verified (${path.basename(existingPath)}): ${existing.freezeHash}\n`);return existing;}
        process.stdout.write(`Preserving ${path.basename(existingPath)}; its source hashes no longer match (${verified.problems.join(', ')}). Creating a new version.\n`);
    }
    const output=path.join(FORWARD_DIR,nextFreezeFilename(filenames));
    const record=makeFreezeRecord(ROOT);
    fs.writeFileSync(output,`${JSON.stringify(record,null,2)}\n`,{flag:'wx'});
    process.stdout.write(`Created ${path.relative(ROOT,output)}\nFreeze hash: ${record.freezeHash}\nCode hash: ${record.codeHash}\nConfig hash: ${record.configHash}\nData hash: ${record.dataHash}\nModel hash: ${record.modelHash}\nFixed universe: ${record.universe.length} symbols\n`);
    return record;
}

if(require.main===module)try{main();}catch(error){process.stderr.write(`${error.stack||error}\n`);process.exitCode=1;}
module.exports={main};
