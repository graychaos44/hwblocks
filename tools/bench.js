#!/usr/bin/env node
'use strict';
process.env.OMP_NUM_THREADS = '2';
const fs = require('node:fs'), path = require('node:path');
const {performance} = require('node:perf_hooks');
const H = require('../web/hwcore.js');
// 먼저 git show HEAD:web/hwcore.js > out/hwcore_before.cjs 로 기준선을 보존한다.
const before = require(path.resolve(process.argv[2] || 'out/hwcore_before.cjs'));
const ticks = 100000;
function measure(core, data, fast) {
  const program = core.compile(data), runner = core.createRunner(program), times = [];
  const inputs = data.inputs;
  const run = fast ? x => runner.advance(x) : x => runner.step(x);
  for (let trial = 0; trial < 3; trial++) {
    runner.reset();
    for (let i = 0; i < 10000; i++) run(inputs[i % inputs.length]);
    runner.reset();
    const start = performance.now();
    for (let i = 0; i < ticks; i++) run(inputs[i % inputs.length]);
    times.push(performance.now() - start);
  }
  return {layers: core.statistics(program).layers, weights: core.statistics(program).weights,
    milliseconds: times.sort((a, b) => a - b)[1], samples: times};
}
const rows = [];
for (const name of ['toggle', 'counter', 'table', 'counter_full', 'connect4']) {
  const data = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../examples', name + '.json'), 'utf8'));
  rows.push({name, before: measure(before, data, false), after: measure(H, data, false), fast: measure(H, data, true)});
}
console.log(JSON.stringify({node: process.version, ticks, repeats: 3, warmup: 10000, omp: 2, rows}, null, 2));
