#!/usr/bin/env node
'use strict';
// Run a .hwc file through the wasm build of the Rust core (pure C ABI exports, node's built-in WebAssembly, no glue code).
//   node tools/rust_wasm_run.js <circuit.hwc> <example.json> [--wasm file.wasm]   prints the same JSON shape as `hwrun` / out/<name>.node.json
//   node tools/rust_wasm_run.js --bench N <circuit.hwc> <example.json>             prints {"ticks","seconds","ns_per_tick"} (step + input only)
// Exit codes: 0 ok, 1 file or input rejected (message on stderr), 3 wasm trap (always a failure for the checks).
const fs = require('node:fs'), path = require('node:path');
const DEFAULT_WASM = path.join(__dirname, '..', 'rust', 'hwcore_wasm', 'target', 'wasm32-unknown-unknown', 'release', 'hwcore_wasm.wasm');

function open(wasmPath) {
  const inst = new WebAssembly.Instance(new WebAssembly.Module(fs.readFileSync(wasmPath)), {});
  const X = inst.exports, dec = new TextDecoder('utf-8');
  const text = () => dec.decode(new Uint8Array(X.memory.buffer, X.hw_text_out_ptr(), X.hw_text_out_len()));
  return {
    X,
    // returns {handle} or {error}
    load(bytes) {
      const ptr = X.hw_text_in(bytes.length);
      new Uint8Array(X.memory.buffer, ptr, bytes.length).set(bytes);
      const h = X.hw_hwc_load(bytes.length);
      return h > 0 ? {handle: h} : {error: text()};
    },
    names(h, what) { X.hw_hwc_names(h, what); return JSON.parse(text()); },
    message: text,
    bits(h) {
      const n = X.hw_hwc_collect(h);
      return new Uint32Array(X.memory.buffer, X.hw_bits_out_ptr(), n);
    },
  };
}

const f32 = v => {
  if (typeof v !== 'number') throw new Error('input must be a number');
  const f = Math.fround(v);
  if (!Number.isFinite(v) || !Number.isFinite(f)) throw new Error('input must be a finite f32 number');
  return f;
};
const f32bits = new DataView(new ArrayBuffer(4));
const bitsOf = f => { f32bits.setFloat32(0, f, true); return f32bits.getUint32(0, true); };
const hex = b => '0x' + (b >>> 0).toString(16).padStart(8, '0');

// one tick of the example -> list of [input index, f32 bits]
function tickInputs(t, inNames) {
  const out = [];
  if (Array.isArray(t)) {
    if (t.length !== inNames.length) throw new Error('input list length differs');
    t.forEach((v, i) => out.push([i, bitsOf(f32(v))]));
  } else if (t && typeof t === 'object') {
    for (const k of Object.keys(t)) {
      let hit = false;
      inNames.forEach((n, i) => { if (n === k) { out.push([i, bitsOf(f32(t[k]))]); hit = true; } });
      if (!hit) throw new Error('unknown input name: ' + k);
    }
  } else throw new Error('each tick must be an object or an array');
  return out;
}

function main(argv) {
  let bench = 0, wasmPath = DEFAULT_WASM;
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--bench') bench = Number(argv[++i]);
    else if (argv[i] === '--wasm') wasmPath = argv[++i];
    else rest.push(argv[i]);
  }
  if (rest.length !== 2) { console.error('usage: rust_wasm_run.js [--bench N] [--wasm f.wasm] <circuit.hwc> <example.json>'); return 2; }
  const core = open(wasmPath), X = core.X;
  let code = 0;
  try {
    const r = core.load(fs.readFileSync(rest[0]));
    if (r.error !== undefined) { console.error(r.error); return 1; }
    const h = r.handle;
    const inNames = core.names(h, 0), cellNames = core.names(h, 1), outNames = core.names(h, 2);
    const doc = JSON.parse(fs.readFileSync(rest[1], 'utf8'));
    if (!Array.isArray(doc.inputs)) { console.error('example needs an `inputs` tick list'); return 1; }
    const ticks = doc.inputs.map(t => tickInputs(t, inNames));  // converted before running/timing
    const step = row => {
      for (const [i, b] of row) X.hw_hwc_set_input(h, i, b);
      return X.hw_hwc_step(h);
    };
    if (bench > 0) {
      if (!ticks.length) { console.error('example has no ticks'); return 1; }
      for (const row of ticks) if (step(row) !== 0) { console.error(core.message()); return 1; }
      X.hw_hwc_reset(h);
      const t0 = process.hrtime.bigint();
      let i = 0;
      for (let n = 0; n < bench; n++) {
        step(ticks[i]);
        if (++i === ticks.length) { i = 0; X.hw_hwc_reset(h); }
      }
      const dt = Number(process.hrtime.bigint() - t0) / 1e9;
      console.log(JSON.stringify({ticks: bench, seconds: +dt.toFixed(6), ns_per_tick: +(dt * 1e9 / bench).toFixed(1)}));
      return 0;
    }
    const nc = cellNames.length;
    const parts = [];
    for (let t = 0; t < ticks.length; t++) {
      const s = step(ticks[t]);
      if (s !== 0) { console.error(core.message()); return 1; }
      const b = core.bits(h);
      const map = (names, off) => '{' + names.map((n, i) => JSON.stringify(n) + ':"' + hex(b[off + i]) + '"').join(',') + '}';
      parts.push('{"tick":' + (t + 1) + ',"bits":{"cells":' + map(cellNames, 0) + ',"nextCells":' + map(cellNames, nc) + ',"outputs":' + map(outNames, 2 * nc) + '}}');
    }
    process.stdout.write('{"version":1,"ticks":[' + parts.join(',') + ']}\n');
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) { console.error('wasm trap: ' + e.message); return 3; }
    console.error(e.message); return 1;
  }
  return code;
}
process.exitCode = main(process.argv.slice(2));
