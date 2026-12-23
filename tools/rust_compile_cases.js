#!/usr/bin/env node
'use strict';
// Rejection and quirk cases for the Rust compiler check. Writes <outdir>/<name>.circuit.json.
// Sources: tools/edge_test.js (divisors, 0/1 inputs, epsilons, onehot), tools/reject_test.py (same checks for Python),
// plus one case for every `need(...)` / `throw` in web/hwcore.js `lower` and `compile` that those tests do not reach.
// Usage: node tools/rust_compile_cases.js <outdir>
const fs = require('node:fs'), path = require('node:path');
const outdir = process.argv[2];
if (!outdir) { console.error('usage: rust_compile_cases.js <outdir>'); process.exit(2); }
fs.mkdirSync(outdir, {recursive: true});
let count = 0;
const clone = x => structuredClone(x);
const base = () => ({version: 1, cells: [{id: 'x', name: 'x', policy: 1, min: -1, max: 1, initial: 0}],
  parts: [{id: 'x', op: 'source'}], outputs: [], inputs: [[0], [1], [-1]]});
// mod(c) edits a copy of base; outs = output part ids
function make(name, mod, outs) {
  const c = base(); mod(c);
  if (outs) c.outputs = outs.map(v => ({name: v, value: v}));
  const json = JSON.stringify(c, (_, v) => Object.is(v, -0) ? '__neg0__' : v).replace(/"__neg0__"/g, '-0.0');
  fs.writeFileSync(path.join(outdir, name + '.circuit.json'), json); count++;
}
const P = (c, ...ps) => c.parts.push(...ps);
// 1. divide (edge_test, reject_test)
for (const [i, d] of [0, -2, 3, 10, 2 ** -149, 2 ** 128, 1.5, 2 ** -150, 0.1].entries())
  make('divide_bad_' + i, c => P(c, {id: 'bad', op: 'divide', value: 'x', divisor: d}), ['bad']);
for (const [i, d] of [2, 0.5, 2 ** 127, 2 ** -127, 1, 2 ** 100, 2 ** -100].entries())
  make('divide_ok_' + i, c => P(c, {id: 'ok', op: 'divide', value: 'x', divisor: d, blockId: 'd' + i}), ['ok']);
make('divide_string', c => P(c, {id: 'bad', op: 'divide', value: 'x', divisor: '2'}), ['bad']);
make('divide_missing', c => P(c, {id: 'bad', op: 'divide', value: 'x'}), ['bad']);
make('divide_value_missing', c => P(c, {id: 'bad', op: 'divide', divisor: 2}), ['bad']);
// 2. and/or/not with real inputs, and with bits
for (const op of ['and', 'or', 'not']) {
  make('logic_real_' + op, c => P(c, {id: 'bad', op, a: 'x', b: 'x', blockId: 'L' + op}), ['bad']);
  make('logic_missing_' + op, c => P(c, {id: 'bad', op, b: 'x'}), ['bad']);
}
make('logic_bits', c => {
  c.cells.push({id: 'u', name: 'u', policy: 1, min: 0, max: 1, grid: 1, initial: 0}, {id: 'v', name: 'v', policy: 1, min: 0, max: 1, grid: 1, initial: 1});
  P(c, {id: 'u', op: 'source'}, {id: 'v', op: 'source'}, {id: 'a1', op: 'and', a: 'u', b: 'v'}, {id: 'o1', op: 'or', a: 'u', b: 'v'}, {id: 'n1', op: 'not', a: 'u'},
    {id: 'chain', op: 'and', a: 'o1', b: 'n1'}, {id: 'cmp', op: 'compare', a: 'x', b: 'u', relation: '>='}, {id: 'mixed', op: 'or', a: 'cmp', b: 'u'});
  c.inputs = [[0, 0, 1], [1, 1, 0], [-1, 1, 1], [0.5, 0, 0]];
}, ['a1', 'o1', 'n1', 'chain', 'mixed']);
// 3. clamp
make('clamp_reversed', c => P(c, {id: 'bad', op: 'clamp', value: 'x', low: 2, high: 1, blockId: 'cl'}), ['bad']);
make('clamp_low_string', c => P(c, {id: 'bad', op: 'clamp', value: 'x', low: '0', high: 1}), ['bad']);
make('clamp_high_missing', c => P(c, {id: 'bad', op: 'clamp', value: 'x', low: 0}), ['bad']);
make('clamp_ok', c => P(c, {id: 'k', op: 'clamp', value: 'x', low: -0.5, high: 0.25, blockId: 'k1'}), ['k']);
make('clamp_equal', c => P(c, {id: 'k', op: 'clamp', value: 'x', low: 0.5, high: 0.5}), ['k']);
make('clamp_value_missing', c => P(c, {id: 'k', op: 'clamp', low: 0, high: 1}), ['k']);
make('clamp_huge', c => P(c, {id: 'k', op: 'clamp', value: 'x', low: -1e39, high: 1}), ['k']);
// min/max/abs and the quirks of user-supplied rangeOperation / bitInputs
make('minmax_abs', c => {
  c.cells.push({id: 'y', name: 'y', policy: 1, min: -4, max: 4, grid: 0.5, initial: 0});
  P(c, {id: 'y', op: 'source'}, {id: 'mn', op: 'min', a: 'x', b: 'y'}, {id: 'mx', op: 'max', a: 'x', b: 'y', blockId: 'mx'}, {id: 'ab', op: 'abs', value: 'y'});
  c.inputs = [[0, 0], [1, -4], [-1, 4], [0.5, 0.5], [0, -0.5]];
}, ['mn', 'mx', 'ab']);
make('min_missing', c => P(c, {id: 'mn', op: 'min', a: 'x', blockId: 'mm'}), ['mn']);
make('abs_bitinputs_real', c => P(c, {id: 'ab', op: 'abs', value: 'x', bitInputs: ['x']}), ['ab']);
make('abs_bitinputs_bit', c => {
  c.cells.push({id: 'u', name: 'u', policy: 1, min: 0, max: 1, grid: 1, initial: 0});
  P(c, {id: 'u', op: 'source'}, {id: 'ab', op: 'abs', value: 'u', bitInputs: ['u']});
  c.inputs = [[0, 0], [1, 1]];
}, ['ab']);
make('abs_bitinputs_missing', c => P(c, {id: 'ab', op: 'abs', value: 'x', bitInputs: ['nope']}), ['ab']);
make('abs_bitinputs_notarray', c => P(c, {id: 'ab', op: 'abs', value: 'x', bitInputs: 'x'}), ['ab']);
make('abs_rangeoperation_user', c => P(c, {id: 'ab', op: 'abs', value: 'x', rangeOperation: {a: 'x', b: 'x', maximum: true}}), ['ab']);
make('abs_rangeoperation_bad', c => P(c, {id: 'ab', op: 'abs', value: 'x', rangeOperation: {a: 'nope', b: 'x'}}), ['ab']);
make('affine_user_rangeoperation_stripped', c => P(c, {id: 'a', op: 'affine', terms: [['x', 1]], bias: 0, rangeOperation: {a: 'nope', b: 'x'}, bitInputs: ['nope']}), ['a']);
make('divide_bitinputs', c => P(c, {id: 'a', op: 'divide', value: 'x', divisor: 2, bitInputs: ['x']}), ['a']);
// 4. onehot
const hot = (initials, members, extra = {}) => c => {
  c.cells = initials.map((v, i) => ({id: 'h' + i, name: 'h' + i, policy: 1, min: 0, max: 1, grid: 1, initial: v, ...(extra.cell || {})}));
  c.parts = initials.map((_, i) => ({id: 'h' + i, op: 'source'}));
  c.onehot = [{name: 'dir', members: members || initials.map((_, i) => 'h' + i), ...(extra.group || {})}];
  c.inputs = extra.inputs || [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
};
make('onehot_ok', hot([1, 0, 0]), ['h0']);
make('onehot_sum0', hot([0, 0, 0]), ['h0']);
make('onehot_sum2', hot([1, 1, 0]), ['h0']);
make('onehot_dupe', hot([1, 0, 0], ['h0', 'h0']), ['h0']);
make('onehot_unknown', hot([1, 0, 0], ['h0', 'zz']), ['h0']);
make('onehot_empty', hot([1, 0, 0], []), ['h0']);
make('onehot_no_name', hot([1, 0, 0], null, {group: {name: 5}}), ['h0']);
make('onehot_not_int', hot([1, 0, 0], null, {cell: {grid: undefined}}), ['h0']);
make('onehot_max2', hot([1, 0, 0], null, {cell: {max: 2}}), ['h0']);
make('onehot_runtime_none', hot([1, 0, 0], null, {inputs: [[1, 0, 0], [0, 0, 0]]}), ['h0']);
make('onehot_runtime_two', hot([1, 0, 0], null, {inputs: [[1, 1, 0]]}), ['h0']);
make('onehot_runtime_half', hot([1, 0, 0], null, {inputs: [[0.5, 0.5, 0]]}), ['h0']);
make('onehot_not_array', c => { hot([1, 0, 0])(c); c.onehot = {name: 'x', members: ['h0']}; }, ['h0']);
make('onehot_false', c => { hot([1, 0, 0])(c); c.onehot = false; }, ['h0']);
// 5. epsilon
function eps(e, bound = 10) { return c => { c.cells[0].min = -bound; c.cells[0].max = bound; delete c.cells[0].grid; c.cells.push({id: 'y', name: 'y', policy: 1, min: -bound, max: bound, initial: 0}); P(c, {id: 'y', op: 'source'}, {id: 'cmp', op: 'compare', a: 'x', b: 'y', relation: '>', ...(e === undefined ? {} : {epsilon: e})}); c.inputs = [[0, 0], [1, 0], [0, 1], [bound, -bound]]; }; }
for (const [i, e] of [0, -1, 2 ** -149, null, '0.1', 1e-40, 1e-6, 0.5, 1e-30].entries()) make('epsilon_' + i, eps(e), ['cmp']);
for (const [i, rel] of ['>', '>=', '==', '<', '!='].entries()) make('relation_' + i, c => { eps(1e-3)(c); c.parts.at(-1).relation = rel; }, ['cmp']);
make('relation_missing', c => { eps(1e-3)(c); delete c.parts.at(-1).relation; }, ['cmp']);
make('epsilon_too_wide', c => { eps(1e-30, 3e38)(c); }, ['cmp']);
make('compare_unbounded', c => { eps(1e-3)(c); delete c.cells[0].min; delete c.cells[0].max; delete c.cells[1].min; delete c.cells[1].max; }, ['cmp']);
make('compare_finite_runtime', c => { eps(undefined, 3.4028234663852886e38)(c); c.inputs = [[0, 0], [3.4028234663852886e38, -3.4028234663852886e38]]; }, ['cmp']);
for (const rel of ['>', '>=', '==']) make('compare_float_grid_' + rel, c => { eps(undefined, 1)(c); c.parts.at(-1).relation = rel; c.cells[0].grid = 0.25; c.cells[1].grid = 0.125; c.inputs = [[0.25, 0.125], [-1, 1], [0.5, 0.5]]; }, ['cmp']);
for (const rel of ['>', '>=', '==']) make('compare_long_' + rel, c => { eps(undefined, 100)(c); c.parts.at(-1).relation = rel; c.inputs = [[0, 0], [1e-7, 0], [-1e-7, 0], [100, -100], [0.1, 0.1]]; }, ['cmp']);
// 6. ids and parts
make('part_dup_id', c => P(c, {id: 'a', op: 'constant', value: 1}, {id: 'a', op: 'constant', value: 2}), ['a']);
make('part_empty_id', c => P(c, {id: '', op: 'constant', value: 1}), []);
make('part_number_id', c => P(c, {id: 5, op: 'constant', value: 1}), []);
make('part_no_id', c => P(c, {op: 'constant', value: 1}), []);
make('part_null', c => P(c, null), []);
make('part_number', c => P(c, 7), []);
make('part_string', c => P(c, 'abc'), []);
make('part_array', c => P(c, [1, 2]), []);
make('lowered_id_collision', c => P(c, {id: '__lower0', op: 'constant', value: 3}, {id: '__lower2', op: 'constant', value: 4}, {id: 'mx', op: 'max', a: 'x', b: '__lower0'}, {id: 'k', op: 'clamp', value: 'x', low: -0.5, high: 0.5}), ['mx', 'k', '__lower0']);
make('part_unknown_op', c => P(c, {id: 'a', op: 'frobnicate', blockId: 'u1'}), []);
make('part_no_op', c => P(c, {id: 'a'}), []);
make('part_numeric_op', c => P(c, {id: 'a', op: 3}), []);
make('part_source_unregistered', c => P(c, {id: 'src', op: 'source'}), []);
// 7. terms, numbers
make('terms_missing', c => P(c, {id: 'a', op: 'affine', blockId: 'a1'}), ['a']);
make('terms_not_array', c => P(c, {id: 'a', op: 'affine', terms: 'x'}), ['a']);
make('term_not_pair', c => P(c, {id: 'a', op: 'affine', terms: [['x']]}), ['a']);
make('term_triple', c => P(c, {id: 'a', op: 'affine', terms: [['x', 1, 2]]}), ['a']);
make('term_unknown_ref', c => P(c, {id: 'a', op: 'affine', terms: [['nope', 1]], blockId: 'a2'}), ['a']);
make('term_numeric_ref', c => P(c, {id: 'a', op: 'affine', terms: [[3, 1]]}), ['a']);
make('term_coef_string', c => P(c, {id: 'a', op: 'affine', terms: [['x', '1']]}), ['a']);
make('term_coef_huge', c => P(c, {id: 'a', op: 'affine', terms: [['x', 1e39]]}), ['a']);
make('term_coef_max_round', c => P(c, {id: 'a', op: 'affine', terms: [['x', 3.4028235e38]]}), ['a']);
make('bias_huge', c => P(c, {id: 'a', op: 'affine', terms: [['x', 1]], bias: 1e39}), ['a']);
make('bias_null', c => P(c, {id: 'a', op: 'affine', terms: [['x', 1]], bias: null}), ['a']);
make('bias_string', c => P(c, {id: 'a', op: 'affine', terms: [['x', 1]], bias: '0'}), ['a']);
make('bias_negzero_chain', c => P(c, {id: 'a', op: 'affine', terms: [['x', 1]], bias: -0}, {id: 'b', op: 'affine', terms: [['a', 1]], bias: 0}, {id: 'k', op: 'constant', value: -0}, {id: 'z', op: 'affine', terms: [['k', 1], ['x', 1]], bias: -0}), ['a', 'b', 'z']);
make('constant_missing', c => P(c, {id: 'k', op: 'constant'}), ['k']);
make('constant_huge', c => P(c, {id: 'k', op: 'constant', value: 1e39}), ['k']);
make('constant_max_round', c => P(c, {id: 'k', op: 'constant', value: 3.4028235e38}), ['k']);
make('constant_tiny', c => P(c, {id: 'k', op: 'constant', value: 1e-50}, {id: 'k2', op: 'affine', terms: [['k', 3]], bias: 1e-45}), ['k', 'k2']);
// 8. cycles
make('cycle_two', c => P(c, {id: 'a', op: 'affine', terms: [['b', 1]], blockId: 'ca'}, {id: 'b', op: 'affine', terms: [['a', 1]], blockId: 'cb'}), ['a']);
make('cycle_self', c => P(c, {id: 'a', op: 'affine', terms: [['a', 1]]}), ['a']);
make('forward_ref_ok', c => P(c, {id: 'a', op: 'affine', terms: [['b', 2], ['x', 1]]}, {id: 'b', op: 'affine', terms: [['x', 3]], bias: 1}), ['a', 'b']);
make('blockid_outer_vs_inner', c => P(c, {id: 'a', op: 'affine', terms: [['b', 1]], blockId: 'outer'}, {id: 'b', op: 'affine', terms: [['nope', 1]], blockId: 'inner'}), ['a']);
make('blockid_inner_first', c => P(c, {id: 'b', op: 'affine', terms: [['nope', 1]], blockId: 'inner'}, {id: 'a', op: 'affine', terms: [['b', 1]], blockId: 'outer'}), ['a']);
make('blockid_falsy', c => P(c, {id: 'b', op: 'affine', terms: [['nope', 1]], blockId: 0}), ['b']);
make('blockid_object', c => P(c, {id: 'b', op: 'affine', terms: [['nope', 1]], blockId: {k: [1, 2]}}), ['b']);
// 9. cells
const cellMod = patch => c => { Object.assign(c.cells[0], patch); };
for (const [name, patch] of Object.entries({
  policy2: {policy: 2}, policy_string: {policy: '1'}, name_empty: {name: ''}, name_number: {name: 5}, id_other: {id: 'zz'}, id_number: {id: 4},
  min_gt_initial: {min: 0.5}, initial_gt_max: {initial: 2}, min_string: {min: '-1'}, min_null: {min: null}, max_huge: {max: 1e39}, initial_null: {initial: null},
  grid3: {grid: 3, min: -3, max: 3}, grid0: {grid: 0}, grid_neg: {grid: -1}, grid_null: {grid: null}, grid_string: {grid: '1'}, grid_tiny: {grid: 2 ** -150},
  grid_small_ok: {grid: 2 ** -149, min: -1, max: 1}, grid_big: {grid: 2 ** 128, min: -1, max: 1}, grid_127: {grid: 2 ** 127, min: -(2 ** 127), max: 2 ** 127, initial: 0},
  grid_initial_mismatch: {grid: 0.5, initial: 0.25}, grid_half: {grid: 0.5, min: -2, max: 2}, grid_ok: {grid: 1, min: -3, max: 3},
  default_range: {min: undefined, max: undefined, initial: undefined}, policy_float: {policy: 1.0},
})) make('cell_' + name, cellMod(patch), ['x']);
make('cell_dup_name', c => { c.cells.push({id: 'y', name: 'x', policy: 1, initial: 0}); P(c, {id: 'y', op: 'source'}); }, ['x']);
make('cell_dup_id', c => { c.cells.push({id: 'x', name: 'x2', policy: 1, initial: 0}); }, ['x']);
make('cell_null', c => { c.cells.push(null); }, ['x']);
make('cell_id_not_source', c => { c.cells.push({id: 'k', name: 'k', policy: 1, initial: 0}); P(c, {id: 'k', op: 'constant', value: 1}); }, ['x']);
// 10. outputs
make('out_dup_name', c => { c.outputs = [{name: 'o', value: 'x'}, {name: 'o', value: 'x'}]; }, null);
make('out_empty_name', c => { c.outputs = [{name: '', value: 'x'}]; }, null);
make('out_no_value', c => { c.outputs = [{name: 'o'}]; }, null);
make('out_unknown', c => { c.outputs = [{name: 'o', value: 'nope'}]; }, null);
make('out_null', c => { c.outputs = [null]; }, null);
make('out_two_names_same_part', c => { c.outputs = [{name: 'o', value: 'x'}, {name: 'p', value: 'x'}]; }, null);
// 11. memory cells (policy 3) and the recompile with a disabled set
function memory(next, patch = {}) { return c => { c.cells.push({id: 'm', name: 'm', policy: 3, min: 0, max: 3, grid: 1, initial: 0, next: 'nx', ...patch}); P(c, {id: 'm', op: 'source'}, ...next); c.inputs = [[0], [1], [1], [-1], [0]]; }; }
make('mem_no_next', c => { memory([])(c); delete c.cells.at(-1).next; }, ['m']);
make('mem_unknown_next', c => { memory([])(c); c.cells.at(-1).next = 'zz'; }, ['m']);
make('mem_provable', memory([{id: 'nx', op: 'select', condition: 'bt', yes: 'one', no: 'm'}, {id: 'one', op: 'constant', value: 1}, {id: 'zero', op: 'constant', value: 0},
  {id: 'bt', op: 'compare', a: 'x', b: 'zero', relation: '>'}]), ['m', 'nx']);
make('mem_rejected_range', memory([{id: 'nx', op: 'affine', terms: [['m', 1], ['x', 1]], bias: 1}]), ['m', 'nx']);
make('mem_rejected_grid', memory([{id: 'nx', op: 'affine', terms: [['m', 0.5]], bias: 0}], {min: 0, max: 3}), ['m', 'nx']);
make('mem_next_nofinite', memory([{id: 'nx', op: 'affine', terms: [['m', 1]], bias: 0}]), ['m', 'nx']);
make('mem_runtime_range', memory([{id: 'nx', op: 'affine', terms: [['m', 1], ['x', 1]], bias: 1}], {min: 0, max: 3}), ['nx']);
make('mem_two_rejected', c => {
  c.cells.push({id: 'm1', name: 'm1', policy: 3, min: 0, max: 5, grid: 1, initial: 0, next: 'n1'}, {id: 'm2', name: 'm2', policy: 3, min: 0, max: 5, initial: 0, next: 'n2'});
  P(c, {id: 'm1', op: 'source'}, {id: 'm2', op: 'source'}, {id: 'n1', op: 'affine', terms: [['m1', 1]], bias: 1}, {id: 'n2', op: 'affine', terms: [['m2', 1]], bias: 0.5},
    {id: 'cm', op: 'compare', a: 'm1', b: 'm2', relation: '>='}, {id: 'cmp3', op: 'compare', a: 'x', b: 'm2', relation: '=='});
  c.inputs = [[0], [0.5], [0.25]]; c.cells.at(-1).max = 5;
}, ['cm', 'cmp3']);
// 12. select / index / boolean / multiply
const sel = (patchPart = {}, inputs) => c => {
  c.cells.push({id: 'y', name: 'y', policy: 1, min: -8, max: 8, grid: 1, initial: 2});
  P(c, {id: 'y', op: 'source'}, {id: 'k0', op: 'constant', value: 0}, {id: 'cnd', op: 'compare', a: 'y', b: 'k0', relation: '>='}, {id: 'one', op: 'constant', value: 1},
    {id: 'sl', op: 'select', condition: 'cnd', yes: 'y', no: 'one', ...patchPart});
  c.inputs = inputs || [[0, 3], [0, -3], [0, 0], [0, 8]];
};
make('select_ok', sel(), ['sl']);
make('select_narrow_gt', c => { sel({}, [[0, 3], [0, 1], [0, 0], [0, -8]])(c); c.parts.find(p => p.id === 'cnd').relation = '>'; }, ['sl']);
make('select_narrow_eq', c => { sel({}, [[0, 3], [0, 0]])(c); c.parts.find(p => p.id === 'cnd').relation = '=='; }, ['sl']);
make('select_nonbit_condition', c => { sel({condition: 'x'}, [[0.5, 0], [1, 0]])(c); }, ['sl']);
make('select_missing_yes', c => { sel({yes: undefined})(c); }, ['sl']);
make('select_unknown_cond', c => { sel({condition: 'zz'})(c); }, ['sl']);
make('select_unbounded', c => { sel()(c); delete c.cells[1].min; delete c.cells[1].max; }, ['sl']);
make('select_float_grid', c => { sel()(c); c.cells[1].grid = 0.25; c.cells[1].min = -2; c.cells[1].max = 2; c.cells[1].initial = 0; c.inputs = [[0, 0.25], [0, -0.25], [0, 0]]; }, ['sl']);
make('select_eps_compare', c => { sel()(c); c.parts.find(p => p.id === 'cnd').epsilon = 0.01; c.cells[1].grid = 0.001; delete c.cells[1].grid; c.cells[1].grid = undefined; c.inputs = [[0, 0.5], [0, -0.5]]; delete c.cells[1].grid; c.cells[1].initial = 0; c.cells[1].min = -1; c.cells[1].max = 1; }, ['sl']);
// select branch narrowing decides whether a memory declaration is provable (the next value's min/max are exact)
function selMem(rel, yesId, noId, lo, hi) {
  return c => {
    c.cells.push({id: 'y', name: 'y', policy: 1, min: -3, max: 3, grid: 1, initial: 0},
      {id: 'm', name: 'm', policy: 3, min: lo, max: hi, grid: 1, initial: lo, next: 'nx'});
    P(c, {id: 'y', op: 'source'}, {id: 'm', op: 'source'}, {id: 'k', op: 'constant', value: 0}, {id: 'one', op: 'constant', value: 1}, {id: 'two', op: 'constant', value: 2},
      {id: 'cnd', op: 'compare', a: 'y', b: 'k', relation: rel}, {id: 'nx', op: 'select', condition: 'cnd', yes: yesId, no: noId},
      {id: 'cm', op: 'compare', a: 'm', b: 'k', relation: '>'});   // consumer: its form depends on m's facts (disabled or not)
    c.inputs = [[0, 0], [0, 1], [0, -1], [0, 3], [0, -3]];
  };
}
make('select_mem_gt_yes', selMem('>', 'y', 'one', 1, 3), ['m', 'nx', 'cm']);      // yes branch y>0 -> min 1 (k+step)
make('select_mem_ge_yes', selMem('>=', 'y', 'one', 0, 3), ['m', 'nx', 'cm']);     // yes branch y>=0 -> min 0
make('select_mem_ge_no', selMem('>=', 'two', 'y', -3, 2), ['m', 'nx', 'cm']);     // no branch y<0 -> max -1 (k-step)
make('select_mem_gt_no', selMem('>', 'two', 'y', -3, 2), ['m', 'nx', 'cm']);      // no branch y<=0 -> max 0
make('select_mem_gt_no_zero', selMem('>', 'k', 'y', -3, 0), ['m', 'nx', 'cm']);  // no branch y<=0 -> max 0 exactly
make('select_mem_eq_yes', selMem('==', 'y', 'one', 0, 1), ['m', 'nx', 'cm']);     // yes branch y==0 -> min=max=0
make('select_mem_gt_yes_tight', selMem('>', 'y', 'one', 2, 3), ['m', 'nx', 'cm']);
make('index_ok', c => { c.cells[0].min = -1; c.cells[0].max = 3; c.cells[0].initial = 0; P(c, {id: 'a', op: 'constant', value: -0}, {id: 'b', op: 'constant', value: 1}, {id: 'i', op: 'index', index: 'x', candidates: ['a', 'b', 'x']}, {id: 'j', op: 'index', index: 'x', candidates: ['a', 'b', 'x']}); c.inputs = [[-1], [0], [0.5], [1], [2], [3]]; }, ['i', 'j']);
make('index_empty', c => P(c, {id: 'i', op: 'index', index: 'x', candidates: []}), ['i']);
make('index_not_array', c => P(c, {id: 'i', op: 'index', index: 'x', candidates: 'x'}), ['i']);
make('index_missing_candidates', c => P(c, {id: 'i', op: 'index', index: 'x'}), ['i']);
make('index_unknown_cand', c => P(c, {id: 'i', op: 'index', index: 'x', candidates: ['x', 'zz']}), ['i']);
make('index_no_index', c => P(c, {id: 'i', op: 'index', candidates: ['x']}), ['i']);
make('boolean_ops', c => { c.cells[0].min = -100; c.cells[0].max = 100; c.cells.push({id: 'u', name: 'u', policy: 1, min: 0, max: 1, grid: 1, initial: 0}); P(c, {id: 'u', op: 'source'}, {id: 'b1', op: 'boolean', value: 'x'}, {id: 'b2', op: 'boolean', value: 'u'}, {id: 'k', op: 'constant', value: 2.5}, {id: 'b3', op: 'boolean', value: 'k'}); c.inputs = [[0.5, 0], [-0.5, 1], [99.9, 1], [-0, 0]]; }, ['b1', 'b2', 'b3']);
make('boolean_missing', c => P(c, {id: 'b', op: 'boolean'}), ['b']);
make('multiply_ok', c => { c.cells.push({id: 'y', name: 'y', policy: 1, min: -2, max: 2, initial: 0}); P(c, {id: 'y', op: 'source'}, {id: 'm', op: 'multiply', a: 'x', b: 'y'}); c.inputs = [[0.5, 2], [-1, 2], [1, -2], [0, 0]]; }, ['m']);
make('multiply_missing', c => P(c, {id: 'm', op: 'multiply', a: 'x'}), ['m']);
make('reglu_ok', c => P(c, {id: 'r', op: 'reglu', terms: [['x', 2]], bias: 0.5, gate: [['x', 1]], gateBias: -0.25}, {id: 'r2', op: 'reglu', terms: [], bias: 1, gate: [['x', -1]]}), ['r', 'r2']);
make('reglu_no_gate', c => P(c, {id: 'r', op: 'reglu', terms: [['x', 2]]}), ['r']);
make('reglu_const_fold', c => P(c, {id: 'k', op: 'constant', value: 2}, {id: 'r', op: 'reglu', terms: [['k', 3]], bias: 1, gate: [['k', -1]], gateBias: 3}, {id: 'r2', op: 'reglu', terms: [['k', 3]], bias: 1, gate: [['k', -1]], gateBias: 1}), ['r', 'r2']);
make('affine_const_fold', c => P(c, {id: 'k', op: 'constant', value: 0.1}, {id: 'k2', op: 'constant', value: 0.2}, {id: 'a', op: 'affine', terms: [['k', 1], ['k2', 1], ['x', 1]], bias: 0}, {id: 'b', op: 'affine', terms: [['k', 3], ['k2', -7]], bias: 1e-9}, {id: 'c', op: 'affine', terms: [['k', 1e38], ['k', 1e38], ['k', 1e38], ['k', 1e38], ['x', 1]], bias: 0}), ['a', 'b', 'c']);
make('top_version2', c => { c.version = 2; }, ['x']);
make('top_version_string', c => { c.version = '1'; }, ['x']);
make('top_parts_object', c => { c.parts = {}; }, ['x']);
make('top_cells_missing', c => { delete c.cells; }, ['x']);
make('top_outputs_missing', c => { delete c.outputs; });
make('inputs_wrong_length', c => { c.inputs = [[0], [0, 1]]; }, ['x']);
make('inputs_unknown_name', c => { c.inputs = [{y: 1}]; }, ['x']);
make('inputs_object_ok', c => { c.inputs = [{x: 1}, {}, {x: -1}]; }, ['x']);
make('inputs_string', c => { c.inputs = [[0], 'x']; }, ['x']);
make('inputs_null', c => { c.inputs = [[0], null]; }, ['x']);
make('inputs_number_string', c => { c.inputs = [['1']]; }, ['x']);
make('inputs_out_of_range', c => { c.inputs = [[0], [1.5]]; }, ['x']);
make('inputs_grid_mismatch', c => { c.cells[0].grid = 1; c.inputs = [[0], [0.5]]; }, ['x']);
make('inputs_huge', c => { c.inputs = [[1e39]]; }, ['x']);
make('inputs_empty', c => { c.inputs = []; }, ['x']);
make('inputs_missing', c => { delete c.inputs; }, ['x']);

// 13. number literals that serde_json alone would refuse or change (1e999, -1e999, subnormals, -0, 1e-46): written as raw text
function raw(name, text) { fs.writeFileSync(path.join(outdir, name + '.circuit.json'), text); count++; }
const T = {
  coef: lit => `{"version":1,"cells":[{"id":"x","name":"x","policy":1,"min":-1,"max":1,"initial":0}],"parts":[{"id":"x","op":"source"},{"id":"a","op":"affine","terms":[["x",${lit}]],"bias":0}],"outputs":[{"name":"a","value":"a"}],"inputs":[[0],[1],[-1]]}`,
  bias: lit => `{"version":1,"cells":[{"id":"x","name":"x","policy":1,"min":-1,"max":1,"initial":0}],"parts":[{"id":"x","op":"source"},{"id":"a","op":"affine","terms":[["x",1]],"bias":${lit}}],"outputs":[{"name":"a","value":"a"}],"inputs":[[0],[1],[-1]]}`,
  constant: lit => `{"version":1,"cells":[],"parts":[{"id":"k","op":"constant","value":${lit}},{"id":"a","op":"affine","terms":[["k",1]],"bias":0}],"outputs":[{"name":"a","value":"a"},{"name":"k","value":"k"}],"inputs":[[],[]]}`,
  cellmin: lit => `{"version":1,"cells":[{"id":"x","name":"x","policy":1,"min":${lit},"max":1,"initial":0}],"parts":[{"id":"x","op":"source"}],"outputs":[{"name":"x","value":"x"}],"inputs":[[0]]}`,
  cellmax: lit => `{"version":1,"cells":[{"id":"x","name":"x","policy":1,"min":-1,"max":${lit},"initial":0}],"parts":[{"id":"x","op":"source"}],"outputs":[{"name":"x","value":"x"}],"inputs":[[0]]}`,
  initial: lit => `{"version":1,"cells":[{"id":"x","name":"x","policy":1,"min":-1,"max":1,"initial":${lit}}],"parts":[{"id":"x","op":"source"}],"outputs":[{"name":"x","value":"x"}],"inputs":[[0]]}`,
  grid: lit => `{"version":1,"cells":[{"id":"x","name":"x","policy":1,"min":-1,"max":1,"initial":0,"grid":${lit}}],"parts":[{"id":"x","op":"source"}],"outputs":[{"name":"x","value":"x"}],"inputs":[[0]]}`,
  divisor: lit => `{"version":1,"cells":[{"id":"x","name":"x","policy":1,"min":-1,"max":1,"initial":0}],"parts":[{"id":"x","op":"source"},{"id":"d","op":"divide","value":"x","divisor":${lit}}],"outputs":[{"name":"d","value":"d"}],"inputs":[[1]]}`,
  epsilon: lit => `{"version":1,"cells":[{"id":"x","name":"x","policy":1,"min":-1,"max":1,"initial":0}],"parts":[{"id":"x","op":"source"},{"id":"c","op":"compare","a":"x","b":"x","relation":">","epsilon":${lit}}],"outputs":[{"name":"c","value":"c"}],"inputs":[[1]]}`,
  clamp: lit => `{"version":1,"cells":[{"id":"x","name":"x","policy":1,"min":-1,"max":1,"initial":0}],"parts":[{"id":"x","op":"source"},{"id":"k","op":"clamp","value":"x","low":${lit},"high":2}],"outputs":[{"name":"k","value":"k"}],"inputs":[[1]]}`,
  version: lit => `{"version":${lit},"cells":[],"parts":[],"outputs":[],"inputs":[]}`,
  policy: lit => `{"version":1,"cells":[{"id":"x","name":"x","policy":${lit},"min":-1,"max":1,"initial":0}],"parts":[{"id":"x","op":"source"}],"outputs":[],"inputs":[[0]]}`,
  input: lit => `{"version":1,"cells":[{"id":"x","name":"x","policy":1,"min":-1,"max":1,"initial":0}],"parts":[{"id":"x","op":"source"}],"outputs":[{"name":"x","value":"x"}],"inputs":[[0],[${lit}]]}`,
  tick: lit => `{"version":1,"cells":[{"id":"x","name":"x","policy":1,"min":-1,"max":1,"initial":0}],"parts":[{"id":"x","op":"source"}],"outputs":[{"name":"x","value":"x"}],"inputs":[[0],${lit}]}`,
  ref: lit => `{"version":1,"cells":[{"id":"x","name":"x","policy":1,"min":-1,"max":1,"initial":0}],"parts":[{"id":"x","op":"source"},{"id":"a","op":"affine","terms":[[${lit},1]]}],"outputs":[],"inputs":[[0]]}`,
  partid: lit => `{"version":1,"cells":[],"parts":[{"id":${lit},"op":"constant","value":1}],"outputs":[],"inputs":[]}`,
  blockid: lit => `{"version":1,"cells":[],"parts":[{"id":"a","op":"affine","terms":[["zz",1]],"blockId":${lit}}],"outputs":[],"inputs":[]}`,
  output: lit => `{"version":1,"cells":[],"parts":[],"outputs":[{"name":"o","value":${lit}}],"inputs":[]}`,
  onehotmember: lit => `{"version":1,"cells":[{"id":"h","name":"h","policy":1,"min":0,"max":1,"grid":1,"initial":1}],"parts":[{"id":"h","op":"source"}],"onehot":[{"name":"d","members":["h",${lit}]}],"outputs":[],"inputs":[[1]]}`,
  index: lit => `{"version":1,"cells":[{"id":"x","name":"x","policy":1,"min":0,"max":3,"grid":1,"initial":0}],"parts":[{"id":"x","op":"source"},{"id":"a","op":"constant","value":1},{"id":"i","op":"index","index":"x","candidates":["a",${lit}]}],"outputs":[{"name":"i","value":"i"}],"inputs":[[0]]}`,
  memnext: lit => `{"version":1,"cells":[{"id":"m","name":"m","policy":3,"min":-1,"max":1,"initial":0,"next":${lit}}],"parts":[{"id":"m","op":"source"}],"outputs":[],"inputs":[[]]}`,
};
const LITS = {inf: '1e999', ninf: '-1e999', Inf2: '1E+400', huge: '123456789012345678901234567890', big32: '3.4028236e38', small: '1e-46', nsmall: '-1e-46', subn: '5e-324', nsubn: '-5e-324', f32min: '1.4e-45', f32sub: '1e-40', tiny400: '1e-400', negzero: '-0', negzero2: '-0.0', negzeroE: '-0e5', zero: '0.0', one: '1.0', onee: '1e0', frac: '0.1', f32max: '3.4028234663852886e38', f32maxup: '3.4028235e38'};
for (const [tn, tf] of Object.entries(T)) for (const [ln, lit] of Object.entries(LITS)) raw(`lit_${tn}_${ln}`, tf(lit));

// 14. deep dependency chains declared in reverse order (the first get() recurses N deep in JS). JS runs out of stack
// near 1198 (affine) / 1900 (select) on this machine, and the limit moves with JIT state; 1000 is safe on both sides.
for (const [kind, n] of [['affine', 1000], ['select', 1000]]) {
  const body = [];
  for (let i = 0; i < n; i++) { const prev = i === 0 ? 'x' : 'p' + (i - 1); body.push(kind === 'select' ? {id: 'p' + i, op: 'select', condition: 'c', yes: prev, no: 'x'} : {id: 'p' + i, op: 'affine', terms: [[prev, 1]], bias: 1}); }
  body.reverse();
  const parts = [{id: 'x', op: 'source'}]; if (kind === 'select') parts.push({id: 'c', op: 'compare', a: 'x', b: 'x', relation: '>='});
  const c = {version: 1, cells: [{id: 'x', name: 'x', policy: 1, min: 0, max: 1, grid: 1, initial: 0}], parts: parts.concat(body), outputs: [{name: 'o', value: 'p' + (n - 1)}], inputs: [[0], [1]]};
  raw('depth_' + kind + '_' + n, JSON.stringify(c));
}

// 15. two run-time checks fail in the same tick and layer: the reported error must be the first in operation order
// (matters for the incremental pass, which visits only the dirty operations)
for (const selectFirst of [true, false]) {
  const F = 3e38;
  const sel = [{id: 's', op: 'select', condition: 'z', yes: 'x', no: 'y'}];
  const cmp = [{id: 'c', op: 'compare', a: 'x', b: 'y', relation: '>'}];
  const c = {version: 1, cells: [{id: 'x', name: 'x', policy: 1, min: -F, max: F, initial: 0}, {id: 'y', name: 'y', policy: 1, min: -F, max: F, initial: 0}, {id: 'z', name: 'z', policy: 1, min: -1, max: 1, initial: 0}],
    parts: [{id: 'x', op: 'source'}, {id: 'y', op: 'source'}, {id: 'z', op: 'source'}, ...(selectFirst ? [...sel, ...cmp] : [...cmp, ...sel])],
    outputs: [{name: 's', value: 's'}, {name: 'c', value: 'c'}], inputs: [[0, 0, 0], [F, -F, 0.5]]};
  raw('errorder_' + (selectFirst ? 'select_first' : 'compare_first'), JSON.stringify(c));
}
console.log(count + ' cases written to ' + outdir);
