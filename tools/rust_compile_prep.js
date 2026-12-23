#!/usr/bin/env node
'use strict';
// Builds the library circuits (same way as tools/check_library.js) into <outdir> without touching out/library.
// Usage: node tools/rust_compile_prep.js <outdir>
process.env.OMP_NUM_THREADS = '1';
const fs = require('node:fs'), path = require('node:path');
const store = require('./lib_store.js'), B = require('./block_state.js'), {workspace} = require('./make_library.js');
const outdir = process.argv[2];
if (!outdir) { console.error('usage: rust_compile_prep.js <outdir>'); process.exit(2); }
fs.mkdirSync(outdir, {recursive: true});
const listing = JSON.parse(fs.readFileSync('library/index.json'));
const w = (name, circuit) => fs.writeFileSync(path.join(outdir, name + '.circuit.json'), JSON.stringify(circuit, (_, v) => Object.is(v, -0) ? '__neg0__' : v).replace(/"__neg0__"/g, '-0.0'));
let n = 0;
for (const entry of listing.circuitItems || []) {
  const circuit = JSON.parse(fs.readFileSync('library/' + entry.path));
  const test = JSON.parse(fs.readFileSync('library/' + entry.test));
  circuit.inputs = test.pairs.map(p => p.input);
  w('lib_' + entry.id, circuit); n++;
}
for (const entry of listing.items) {
  const file = 'library/' + entry.path, item = store.readPart(entry.path), test = JSON.parse(fs.readFileSync(file.replace('.json', '.test.json')));
  const circuit = B.compileState(workspace(item)); circuit.inputs = test.pairs.map(p => p.input);
  w('lib_' + item.id, circuit); n++;
}
console.log(n + ' library circuits written to ' + outdir);
