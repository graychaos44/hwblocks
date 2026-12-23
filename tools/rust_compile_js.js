#!/usr/bin/env node
'use strict';
// JS side of tools/rust_compile_check.sh: runs web/hwcore.js (via tools/run_node.js `run`) on a list of circuits
// and writes one result file per circuit: {ok:true, result} or {ok:false, message, blockId}.
// Usage: node tools/rust_compile_js.js <outdir> <list.tsv>   (list lines: name <TAB> path [<TAB> noinputs])
process.env.OMP_NUM_THREADS = '1';
const fs = require('node:fs'), path = require('node:path');
const {run} = require('./run_node.js');
const [outdir, list] = process.argv.slice(2);
if (!outdir || !list) { console.error('usage: rust_compile_js.js <outdir> <list.tsv>'); process.exit(2); }
fs.mkdirSync(outdir, {recursive: true});
let n = 0;
for (const line of fs.readFileSync(list, 'utf8').split('\n')) {
  if (!line.trim()) continue;
  const [name, file, flag] = line.split('\t');
  let out;
  try {
    const circuit = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (flag === 'noinputs' && circuit.inputs === undefined) circuit.inputs = [];
    out = {ok: true, result: run(circuit)};
  } catch (e) {
    out = {ok: false, message: String(e && e.message), blockId: e && e.blockId === undefined ? null : (e ? e.blockId : null), hasBlockId: !!(e && e.blockId !== undefined)};
  }
  // blockId may hold Infinity/-Infinity (JSON.parse of 1e999): keep it as a marker object, not null
  fs.writeFileSync(path.join(outdir, name + '.js.json'), JSON.stringify(out, (k, v) => typeof v === 'number' && !Number.isFinite(v) ? {__num__: String(v)} : v));
  n++;
}
console.log(n + ' circuits run in JS');
