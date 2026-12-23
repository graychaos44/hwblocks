#!/usr/bin/env node
'use strict';
// Counts which compiler paths a corpus reaches (JS compiler as the observer). Usage: node tools/rust_compile_coverage.js <dir> [...]
process.env.OMP_NUM_THREADS = '1';
const fs = require('node:fs'), path = require('node:path'), H = require('../web/hwcore.js');
const tot = {circuits: 0, compiled: 0, memoryRecompiled: 0, shortCompare: 0, approximateCompare: 0, longCompare: 0, index: 0, reglu: 0, boolean: 0, affine: 0, layersMax: 0, opsMax: 0};
for (const dir of process.argv.slice(2)) for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.json') && !f.endsWith('.node.json'))) {
  tot.circuits++;
  let p;
  try { p = H.compile(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))); } catch (e) { continue; }
  tot.compiled++;
  if (p.disabled.length) tot.memoryRecompiled++;
  for (const o of p.ops) {
    tot[o.kind]++;
    if (o.shortCompare === true) tot.shortCompare++;
    if (o.approximateCompare) tot.approximateCompare++;
    if (o.shortCompare === false && !o.approximateCompare) tot.longCompare++;
  }
  tot.layersMax = Math.max(tot.layersMax, p.layers.length); tot.opsMax = Math.max(tot.opsMax, p.ops.length);
}
console.log(JSON.stringify(tot));
