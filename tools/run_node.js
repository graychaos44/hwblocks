#!/usr/bin/env node
'use strict';
process.env.OMP_NUM_THREADS = '2';
const fs = require('node:fs');
const H = require('../web/hwcore.js');
function network(program) {
  const terms = t => t.map(([w, k]) => [w, H.hex(k)]);
  return {ops: program.ops.map(o => ({kind: o.kind, terms: terms(o.terms), bias: H.hex(o.bias),
    gate: terms(o.gate), gateBias: H.hex(o.gateBias), candidates: o.candidates})),
    next: program.cells.map(c => c.nextWire), outputs: Object.fromEntries(program.outputs.map(o => [o.name, o.wire]))};
}
function run(circuit) {
  if (!Array.isArray(circuit.inputs)) throw new Error('inputs 틱 목록이 필요합니다.');
  const program = H.compile(circuit), runner = H.createRunner(program);
  const ticks = circuit.inputs.map(input => {
    const result = runner.step(input), bits = {};
    for (const key of ['cells', 'nextCells', 'outputs']) bits[key] = Object.fromEntries(Object.entries(result[key]).map(([name, v]) => [name, H.hex(v)]));
    return {...result, bits};
  });
  return {version: 1, statistics: H.statistics(program), network: network(program), ticks};
}
if (require.main === module) {
  try {
    if (process.argv.length !== 3) throw new Error('사용: node tools/run_node.js examples/toggle.json');
    process.stdout.write(JSON.stringify(run(JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))), null, 2) + '\n');
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = {run, network};
