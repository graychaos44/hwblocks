#!/usr/bin/env node
'use strict';
// Random circuits for the differential check (JS compiler is the oracle). Fixed seed, deterministic.
// Usage: node tools/rust_compile_fuzz.js <outdir> <seed> <count>
const fs = require('node:fs'), path = require('node:path');
const [outdir, seedArg, countArg] = process.argv.slice(2);
if (!outdir) { console.error('usage: rust_compile_fuzz.js <outdir> <seed> <count>'); process.exit(2); }
fs.mkdirSync(outdir, {recursive: true});
let s = (Number(seedArg || 1) * 2654435761) >>> 0 || 1;
function rnd() { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }
const ri = n => Math.floor(rnd() * n), pick = a => a[ri(a.length)], chance = p => rnd() < p;
const COEF = [1, 1, 1, -1, -1, 2, 0.5, 0.1, -0.25, 3, 1e-3, 16777216, 2 ** -100, 2 ** 100, 1e30, 3e38, -3e38, -0, 0, Math.fround(1 / 3), 7, -2];
const BIAS = [0, 0, 0, 0, 1, -1, 0.5, -0, 2 ** -149, 1e-7, 100, -3.5, 16777216, 1e30];
const CONST = [0, -0, 1, -1, 0.5, 0.1, 3, 1e-7, 2 ** -149, 1e10, 16777216, 255, -2, 2.5, 1e-45, 3.4028234663852886e38];
const EPS = [1e-6, 1e-4, 1e-2, 0.5, 2 ** -20, 1e-30];
const RELS = ['>', '>=', '=='];
const POW2 = [2, 4, 0.5, 0.25, 8, 2 ** 20, 2 ** -20, 2 ** 100, 2 ** -100, 1, 2 ** 127];
function cellSpec(i, memory) {
  const kind = pick(['bit', 'bit', 'int', 'int8', 'real', 'half', 'wide', 'unbounded', 'quarter']);
  const c = {id: 'c' + i, name: 'in' + i, policy: 1};
  if (kind === 'bit') Object.assign(c, {min: 0, max: 1, grid: 1, initial: ri(2)});
  else if (kind === 'int') Object.assign(c, {min: -8, max: 8, grid: 1, initial: 0});
  else if (kind === 'int8') Object.assign(c, {min: 0, max: 15, grid: 1, initial: ri(16)});
  else if (kind === 'real') Object.assign(c, {min: -4, max: 4, initial: 0});
  else if (kind === 'half') Object.assign(c, {min: -2, max: 2, grid: 0.5, initial: 0});
  else if (kind === 'quarter') Object.assign(c, {min: 0, max: 1, grid: 0.25, initial: 0.25});
  else if (kind === 'wide') Object.assign(c, {min: -1e6, max: 1e6, grid: 1, initial: 0});
  else Object.assign(c, {initial: 0});
  if (memory) { c.policy = 3; c.name = 'mem' + i; if (c.min === undefined) { c.min = -100; c.max = 100; } }
  return c;
}
function value(c) {
  const lo = c.min === undefined ? -100 : c.min, hi = c.max === undefined ? 100 : c.max, g = c.grid;
  if (chance(0.002)) return pick([hi * 2 + 1, 0.3, -1e39 > 0 ? 0 : 1e5]);   // sometimes out of range
  if (g) { const n = Math.round((hi - lo) / g); return Math.fround(lo + g * ri(Math.min(n, 1 << 20) + 1)); }
  return Math.fround(lo + rnd() * (hi - lo)) * (chance(0.1) ? 0 : 1);
}
function circuit() {
  const nIn = 1 + ri(5), nMem = chance(0.35) ? 1 + ri(2) : 0;
  const cells = [], parts = [];
  for (let i = 0; i < nIn; i++) cells.push(cellSpec(i, false));
  for (let i = 0; i < nMem; i++) cells.push(cellSpec(nIn + i, true));
  const all = cells.slice();
  for (const c of cells) parts.push({id: c.id, op: 'source'});
  const ids = cells.map(c => c.id), bitLike = cells.filter(c => c.max === 1 && c.grid === 1).map(c => c.id);
  let n = 0;
  const ref = () => pick(ids);
  const refBit = () => {
    if (bitLike.length && chance(0.93)) return pick(bitLike);
    if (chance(0.97)) {   // make a compare so that a real 0/1 value exists
      const cid = 'p' + (n++), q = {id: cid, op: 'compare', a: ref(), b: ref(), relation: pick(RELS)};
      parts.push(q); ids.push(cid); bitLike.push(cid); return cid;
    }
    return ref();
  };
  const term = () => [ref(), pick(COEF)];
  const nOps = 2 + ri(chance(0.1) ? 200 : 30);
  for (let k = 0; k < nOps; k++) {
    const id = 'p' + (n++), op = pick(['constant', 'affine', 'affine', 'affine', 'reglu', 'boolean', 'multiply', 'select', 'select', 'compare', 'compare', 'compare', 'index', 'index', 'min', 'max', 'abs', 'clamp', 'divide', 'and', 'or', 'not']);
    let p;
    if (op === 'constant') p = {id, op, value: pick(CONST)};
    else if (op === 'affine') p = {id, op, terms: Array.from({length: ri(5)}, term), bias: pick(BIAS)};
    else if (op === 'reglu') p = {id, op, terms: Array.from({length: ri(4)}, term), bias: pick(BIAS), gate: Array.from({length: ri(3)}, term), gateBias: pick(BIAS)};
    else if (op === 'boolean') p = {id, op, value: ref()};
    else if (op === 'multiply') p = {id, op, a: ref(), b: ref()};
    else if (op === 'select') p = {id, op, condition: refBit(), yes: ref(), no: ref()};
    else if (op === 'compare') { p = {id, op, a: ref(), b: ref(), relation: pick(RELS)}; if (chance(0.12)) p.epsilon = pick(EPS); }
    else if (op === 'index') p = {id, op, index: ref(), candidates: Array.from({length: 1 + ri(4)}, ref)};
    else if (op === 'min' || op === 'max') p = {id, op, a: ref(), b: ref()};
    else if (op === 'abs') p = {id, op, value: ref()};
    else if (op === 'clamp') { const a = pick([-2, -0.5, 0, 1, 3, -0]), b = pick([-1, 0, 0.5, 2, 5]); p = {id, op, value: ref(), low: chance(0.97) ? Math.min(a, b) : a, high: Math.max(a, b)}; }
    else if (op === 'divide') p = {id, op, value: ref(), divisor: chance(0.97) ? pick(POW2) : pick([3, 0, -2, 0.1])};
    else if (op === 'and' || op === 'or') p = {id, op, a: refBit(), b: refBit()};
    else p = {id, op, a: refBit()};
    if (chance(0.3)) p.blockId = 'b' + k;
    parts.push(p); ids.push(id);
    if (['compare', 'and', 'or', 'not', 'boolean'].includes(op) && chance(0.7)) bitLike.push(id);
  }
  // memory cells: next = a random part (often out of range -> rejection path) or a clamped step
  for (const c of cells.filter(c => c.policy === 3)) {
    if (chance(0.6)) {
      const nid = 'n_' + c.id;
      parts.push({id: nid, op: 'clamp', value: pick(ids), low: c.min, high: c.max});
      c.next = nid;
    } else c.next = pick(ids);
  }
  if (chance(0.5)) for (let i = parts.length - 1; i > 0; i--) { const j = ri(i + 1); [parts[i], parts[j]] = [parts[j], parts[i]]; }
  const outs = Array.from({length: 1 + ri(4)}, (_, i) => ({name: 'o' + i, value: pick(ids)}));
  const inCells = cells.filter(c => c.policy === 1);
  const inputs = Array.from({length: 6 + ri(12)}, () => chance(0.15) ? Object.fromEntries(inCells.filter(() => chance(0.6)).map(c => [c.name, value(c)])) : inCells.map(value));
  const out = {version: 1, cells, parts, outputs: outs, inputs};
  return out;
}
const count = Number(countArg || 100);
for (let i = 0; i < count; i++) {
  const c = circuit();
  const json = JSON.stringify(c, (_, v) => Object.is(v, -0) ? '__neg0__' : v).replace(/"__neg0__"/g, '-0.0');
  fs.writeFileSync(path.join(outdir, 'fuzz_' + String(i).padStart(5, '0') + '.circuit.json'), json);
}
console.log(count + ' fuzz circuits written to ' + outdir);
