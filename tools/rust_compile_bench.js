#!/usr/bin/env node
'use strict';
// JS side of tools/rust_compile_bench.sh: time H.compile (parse excluded). Usage: node tools/rust_compile_bench.js <circuit.json> <N>
process.env.OMP_NUM_THREADS = '1';
const fs = require('node:fs'), H = require('../web/hwcore.js');
const [file, nArg] = process.argv.slice(2), n = Number(nArg || 20);
const circuit = JSON.parse(fs.readFileSync(file, 'utf8'));
let t = process.hrtime.bigint();
const first = H.compile(circuit);
const firstMs = Number(process.hrtime.bigint() - t) / 1e6;
t = process.hrtime.bigint();
for (let i = 0; i < n; i++) H.compile(circuit);
const meanMs = Number(process.hrtime.bigint() - t) / 1e6 / n;
console.log(JSON.stringify({ops: first.ops.length, first_ms: +firstMs.toFixed(3), mean_ms: +meanMs.toFixed(3), n}));
