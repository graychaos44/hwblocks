#!/usr/bin/env node
'use strict';
// Speed in node, JS (web/hwcore.js) vs wasm (web/hwcore_wasm.js + web/hwcore.wasm).
// usage: node tools/rust_wasm_bench.js <js|wasm> advance <circuit.json> <ticks>
//        node tools/rust_wasm_bench.js <js|wasm> compile <circuit.json> <N>
// advance: one tick after the other from `inputs` (reset at the end of the list), list form, warm-up pass first.
// compile: "first" = first compile in the process (cold), "mean" = mean of N more. JS side excludes JSON.parse,
// "parse_mean" adds it (the wasm side always parses inside the module, from the file text).
const fs = require('node:fs'), path = require('node:path');
const [mode, what, file, nArg, optArg, streamArg, trainArg] = process.argv.slice(2);   // optional: opt-in passes (cse,incr,table), a stream file, a training stream file
const N = Number(nArg);
if (!['js', 'wasm'].includes(mode) || !['advance', 'compile'].includes(what) || !file || !(N > 0)) { console.error('usage: rust_wasm_bench.js <js|wasm> <advance|compile> <circuit.json> <N>'); process.exit(2); }
const text = fs.readFileSync(file, 'utf8'), now = () => Number(process.hrtime.bigint());
(async () => {
  let compile, createRunner, wasmCore = null;
  if (mode === 'js') { const H = require('../web/hwcore.js'); compile = t => H.compile(typeof t === 'string' ? JSON.parse(t) : t); createRunner = H.createRunner; }
  else { const core = wasmCore = await require('../web/hwcore_wasm.js').load(); compile = t => core.compile(t); createRunner = core.createRunner; }
  if (what === 'advance') {
    const circuit = JSON.parse(text);
    let ticks = circuit.inputs;
    if (streamArg) ticks = JSON.parse(fs.readFileSync(streamArg, 'utf8')).inputs;
    let prog = compile(text);
    if (optArg && mode === 'wasm' && /cse|table/.test(optArg)) prog = wasmCore.optimize(prog, optArg, trainArg ? JSON.parse(fs.readFileSync(trainArg, 'utf8')).inputs : JSON.parse(text).inputs);
    const r = createRunner(prog);
    if (optArg && mode === 'wasm' && /incr/.test(optArg)) r.opt(optArg);
    for (const t of ticks) r.advance(t);
    r.reset();
    const t0 = now(); let i = 0;
    for (let n = 0; n < N; n++) { r.advance(ticks[i]); if (++i === ticks.length) { i = 0; r.reset(); } }
    const dt = now() - t0;
    console.log(JSON.stringify({mode, ticks: N, seconds: +(dt / 1e9).toFixed(6), ns_per_tick: +(dt / N).toFixed(1)}));
  } else {
    const circuit = JSON.parse(text);
    const src = mode === 'js' ? circuit : text; // js: parse excluded
    let t0 = now(); let p = compile(src); const first = (now() - t0) / 1e6; if (p.free) p.free();
    t0 = now();
    for (let n = 0; n < N; n++) { p = compile(src); if (p.free) p.free(); }
    const mean = (now() - t0) / 1e6 / N;
    const out = {mode, first_ms: +first.toFixed(3), mean_ms: +mean.toFixed(3), n: N};
    if (mode === 'js') { t0 = now(); for (let n = 0; n < N; n++) compile(JSON.parse(text)); out.parse_plus_compile_mean_ms = +((now() - t0) / 1e6 / N).toFixed(3); }
    console.log(JSON.stringify(out));
  }
})();
