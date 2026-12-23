#!/usr/bin/env node
'use strict';
// Circuits whose intermediate or output values are NaN / Infinity (JS allows them: only cells, compare differences,
// select conditions and next cells are checked at run time). Usage: node tools/rust_compile_nan.js <outdir>
const fs = require('node:fs'), path = require('node:path');
const outdir = process.argv[2];
fs.mkdirSync(outdir, {recursive: true});
let count = 0;
function write(name, extraParts, outs, inputs, cellOver = {}) {
  const c = {version: 1, cells: [{id: 'x', name: 'x', policy: 1, min: -10, max: 10, initial: 0, ...cellOver}, {id: 'g', name: 'g', policy: 1, min: 0, max: 3, grid: 1, initial: 0}],
    parts: [{id: 'x', op: 'source'}, {id: 'g', op: 'source'},
      {id: 'big', op: 'affine', terms: [['x', 3e38], ['x', 3e38]], bias: 0},        // +inf at x=10
      {id: 'nbig', op: 'affine', terms: [['x', -3e38], ['x', -3e38]], bias: 0},     // -inf at x=10
      {id: 'nan', op: 'affine', terms: [['big', 1], ['nbig', 1]], bias: 0},         // inf + -inf = NaN at x=10
      ...extraParts],
    outputs: outs.map(v => ({name: v, value: v})), inputs};
  fs.writeFileSync(path.join(outdir, name + '.circuit.json'), JSON.stringify(c)); count++;
}
const IN = [[0, 0], [10, 1], [-10, 2], [5, 3], [10, 0], [-10, 1], [0, 2]];
write('nan_plain', [], ['big', 'nbig', 'nan'], IN);
write('nan_reglu_gate', [{id: 'r', op: 'reglu', terms: [['x', 1]], bias: 0.5, gate: [['nan', 1]], gateBias: 0}, {id: 'r2', op: 'reglu', terms: [['nan', 1]], bias: 0, gate: [['x', 1]], gateBias: 0},
  {id: 'r3', op: 'reglu', terms: [['big', 1]], bias: 0, gate: [['x', -1]], gateBias: 0}], ['r', 'r2', 'r3'], IN);
write('nan_boolean', [{id: 'b', op: 'boolean', value: 'nan'}, {id: 'bi', op: 'boolean', value: 'big'}], ['b', 'bi'], IN);
write('nan_index_row', [{id: 'k0', op: 'constant', value: 1}, {id: 'k1', op: 'constant', value: 2}, {id: 'ix', op: 'index', index: 'nan', candidates: ['k0', 'k1', 'x']},
  {id: 'iy', op: 'index', index: 'big', candidates: ['k0', 'k1', 'x']}, {id: 'iz', op: 'index', index: 'nbig', candidates: ['k0', 'k1', 'x']}], ['ix', 'iy', 'iz'], IN);
// two different NaN bit patterns meeting: computed NaN (0xffc00000 on x86) and the literal NaN of an index read (0x7fc00000)
write('nan_mix_order', [{id: 'k0', op: 'constant', value: 1}, {id: 'ix', op: 'index', index: 'nan', candidates: ['k0', 'x']},
  {id: 'm1', op: 'affine', terms: [['ix', 1], ['nan', 1]], bias: 0}, {id: 'm2', op: 'affine', terms: [['nan', 1], ['ix', 1]], bias: 0},
  {id: 'm3', op: 'affine', terms: [['ix', 2], ['nan', 3]], bias: 1}, {id: 'm4', op: 'affine', terms: [['nan', 3], ['ix', 2]], bias: 1},
  {id: 'm5', op: 'reglu', terms: [['ix', 1]], bias: 0, gate: [['nan', 1]], gateBias: 0}, {id: 'm6', op: 'reglu', terms: [['nan', 1]], bias: 0, gate: [['ix', 1]], gateBias: 0},
  {id: 'm7', op: 'multiply', a: 'ix', b: 'nan'}, {id: 'm8', op: 'multiply', a: 'nan', b: 'ix'}], ['ix', 'm1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8'], IN);
write('nan_multiply', [{id: 'm', op: 'multiply', a: 'big', b: 'nbig'}, {id: 'm2', op: 'multiply', a: 'x', b: 'big'}, {id: 'm3', op: 'multiply', a: 'big', b: 'x'}], ['m', 'm2', 'm3'], IN);
write('nan_zero_times_inf', [{id: 'z', op: 'affine', terms: [['big', 0]], bias: 0}, {id: 'z2', op: 'affine', terms: [['big', -0]], bias: -0}, {id: 'z3', op: 'reglu', terms: [['big', 1]], bias: 0, gate: [['g', 0]], gateBias: 0}], ['z', 'z2', 'z3'], IN);
write('nan_min_max_abs', [{id: 'mn', op: 'min', a: 'x', b: 'g'}, {id: 'ab', op: 'abs', value: 'big'}, {id: 'ab2', op: 'abs', value: 'nan'}, {id: 'cl', op: 'clamp', value: 'x', low: -1, high: 1}], ['mn', 'ab', 'ab2', 'cl'], IN);
write('nan_clamp_nan', [{id: 'cl', op: 'clamp', value: 'nan', low: -1, high: 1}, {id: 'dv', op: 'divide', value: 'nan', divisor: 2}], ['cl', 'dv'], IN);
// rejected at run time: compare difference not finite, select with a NaN condition, next cell NaN
write('nan_compare_diff', [{id: 'c', op: 'compare', a: 'big', b: 'x', relation: '>'}], ['c'], IN);
write('nan_compare_diff_ok_input', [{id: 'c', op: 'compare', a: 'big', b: 'x', relation: '>'}], ['c'], [[0, 0], [1, 1]]);
write('nan_select_cond', [{id: 's', op: 'select', condition: 'nan', yes: 'x', no: 'g'}], ['s'], IN);
write('nan_select_cond_ok_input', [{id: 's', op: 'select', condition: 'nan', yes: 'x', no: 'g'}], ['s'], [[0, 0], [1, 1]]);
const mem = {version: 1, cells: [{id: 'x', name: 'x', policy: 1, min: -10, max: 10, initial: 0}, {id: 'm', name: 'm', policy: 3, min: -1e38, max: 1e38, initial: 0, next: 'nan2'}],
  parts: [{id: 'x', op: 'source'}, {id: 'm', op: 'source'}, {id: 'big', op: 'affine', terms: [['x', 3e38], ['x', 3e38]]}, {id: 'nbig', op: 'affine', terms: [['x', -3e38], ['x', -3e38]]}, {id: 'nan2', op: 'affine', terms: [['big', 1], ['nbig', 1]]}],
  outputs: [{name: 'nan2', value: 'nan2'}], inputs: [[0], [10]]};
fs.writeFileSync(path.join(outdir, 'nan_next_cell.circuit.json'), JSON.stringify(mem)); count++;
console.log(count + ' NaN/inf circuits written to ' + outdir);
