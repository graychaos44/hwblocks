#!/usr/bin/env node
'use strict';
// Where does the recursive JS compiler run out of stack on this machine (node default stack)?
// Chain of N affine parts declared in reverse order, so the first get() recurses N deep. Usage: node tools/rust_compile_depth.js [write <N> <file>]
const H = require('../web/hwcore.js'), fs = require('node:fs');
function chain(n, kind) {
  const parts = [{id: 'x', op: 'source'}];
  const body = [];
  for (let i = 0; i < n; i++) {
    const prev = i === 0 ? 'x' : 'p' + (i - 1);
    body.push(kind === 'select' ? {id: 'p' + i, op: 'select', condition: 'c', yes: prev, no: 'x'} : {id: 'p' + i, op: 'affine', terms: [[prev, 1]], bias: 1});
  }
  if (kind === 'select') parts.push({id: 'c', op: 'compare', a: 'x', b: 'x', relation: '>='});
  body.reverse();
  return {version: 1, cells: [{id: 'x', name: 'x', policy: 1, min: 0, max: 1, grid: 1, initial: 0}], parts: parts.concat(body), outputs: [{name: 'o', value: 'p' + (n - 1)}], inputs: [[0], [1]]};
}
function works(n, kind) { try { H.compile(chain(n, kind)); return true; } catch (e) { if (e instanceof RangeError) return false; throw e; } }
if (process.argv[2] === 'write') { fs.writeFileSync(process.argv[4], JSON.stringify(chain(Number(process.argv[3]), process.argv[5] || 'affine'))); process.exit(0); }
for (const kind of ['affine', 'select']) {
  let lo = 10, hi = 2000000;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (works(mid, kind)) lo = mid; else hi = mid; }
  console.log(JSON.stringify({kind, largest_ok: lo, first_range_error: hi}));
}
// huge candidate lists: Math.min(...candidates) spreads the list into call arguments
let lo = 1000, hi = 2000000;
const idx = n => ({version: 1, cells: [{id: 'x', name: 'x', policy: 1, min: 0, max: 1, grid: 1, initial: 0}], parts: [{id: 'x', op: 'source'}, {id: 'i', op: 'index', index: 'x', candidates: Array(n).fill('x')}], outputs: [{name: 'i', value: 'i'}], inputs: [[0]]});
const idxOk = n => { try { H.compile(idx(n)); return true; } catch (e) { if (e instanceof RangeError) return false; throw e; } };
while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (idxOk(mid)) lo = mid; else hi = mid; }
console.log(JSON.stringify({kind: 'index candidates', largest_ok: lo, first_range_error: hi}));
