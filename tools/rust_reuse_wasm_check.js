#!/usr/bin/env node
'use strict';
// Wasm: the reuse passes give the same bits as the plain wasm runner (and web/hwcore.js) on a stream.
// usage: node tools/rust_reuse_wasm_check.js <circuit.json> <stream.json> <opt> [train.json]   (opt: cse, incr, cse,incr, table ...)
const fs = require('node:fs');
const [file, streamFile, opt, trainFile] = process.argv.slice(2);
(async () => {
  const H = require('../web/hwcore.js'), W = await require('../web/hwcore_wasm.js').load();
  const text = fs.readFileSync(file, 'utf8'), ticks = JSON.parse(fs.readFileSync(streamFile, 'utf8')).inputs;
  const js = H.createRunner(H.compile(JSON.parse(text)));
  let prog = W.compile(text);
  const train = trainFile ? JSON.parse(fs.readFileSync(trainFile, 'utf8')).inputs : JSON.parse(text).inputs;
  if (/cse|table/.test(opt)) prog = W.optimize(prog, opt, train);
  const r = W.createRunner(prog);
  if (r.opt) r.opt(opt);
  let mism = 0;
  const hx = x => H.hex(x);
  for (const t of ticks) {
    const a = js.step(t);
    r.advance(t);
    const bb = r.bits(), names = Object.keys(a.cells), outs = Object.keys(a.outputs);
    names.forEach((n, i) => { if (hx(a.cells[n]) !== W.hexBits(bb.cells[i]) || hx(a.nextCells[n]) !== W.hexBits(bb.nextCells[i])) mism++; });
    outs.forEach((n, i) => { if (hx(a.outputs[n]) !== W.hexBits(bb.outputs[i])) mism++; });
  }
  console.log(JSON.stringify({opt, ticks: ticks.length, mismatches: mism}));
  process.exit(mism ? 1 : 0);
})();
