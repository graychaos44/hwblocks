#!/usr/bin/env node
'use strict';
// Stage 3 wasm check: web/hwcore_wasm.js (web/hwcore.wasm) vs web/hwcore.js on the same circuits, in one node process.
// Both sides do what tools/run_node.js `run` does: compile, statistics, network, every tick (cells, nextCells, outputs as f32 hex).
// Compared: network, statistics, tick bits (the wasm side from the raw f32 bits `runner.bits()`, and again from `runner.step()` values),
// or, when both reject, the message and blockId. Anything else is a difference.
// Usage: node tools/rust_wasm_check.js [--fuzz SEEDS COUNT] [--wasm path]      exit 1 on any difference
process.env.OMP_NUM_THREADS = '1';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert');
const {execFileSync} = require('node:child_process');
const root = path.join(__dirname, '..');
const H = require('../web/hwcore.js');
const {run: jsRun, network} = require('./run_node.js');
const HW = require('../web/hwcore_wasm.js');

const args = process.argv.slice(2);
let fuzzSeeds = 1, fuzzCount = 1500, wasmPath;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--fuzz') { fuzzSeeds = Number(args[++i]); fuzzCount = Number(args[++i]); }
  else if (args[i] === '--wasm') wasmPath = args[++i];
  else { console.error('usage: rust_wasm_check.js [--fuzz SEEDS COUNT] [--wasm path]'); process.exit(2); }
}
const W = path.join(root, 'out/rust_s3');
fs.rmSync(W, {recursive: true, force: true});
fs.mkdirSync(W, {recursive: true});
const sh = (script, ...a) => execFileSync('node', [path.join(root, 'tools', script), ...a], {cwd: root, env: process.env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']}).trim();

// ---- circuit groups -------------------------------------------------------------------------------------------------
const groups = []; // {group, name, file}
const addDir = (group, dir, prefix = '') => {
  for (const f of fs.readdirSync(dir).sort()) if (f.endsWith('.circuit.json')) groups.push({group, name: prefix + f.slice(0, -13), file: path.join(dir, f)});
};
for (const f of fs.readdirSync(path.join(root, 'examples')).sort()) if (f.endsWith('.json')) groups.push({group: 'example', name: 'ex_' + f.slice(0, -5), file: path.join(root, 'examples', f)});
for (const f of fs.readdirSync(path.join(root, 'out')).sort()) if (f.endsWith('.circuit.json')) groups.push({group: 'out', name: 'out_' + f.slice(0, -13), file: path.join(root, 'out', f)});
sh('rust_compile_prep.js', W + '/library'); addDir('library', W + '/library');
fs.mkdirSync(W + '/edge');
execFileSync('node', [path.join(root, 'tools/edge_test.js'), path.join(root, 'web/hwcore.js')], {cwd: root, env: {...process.env, HW_EDGE_OUT: W + '/edge'}, stdio: 'ignore'});
addDir('edge', W + '/edge', 'edge_');
sh('rust_compile_cases.js', W + '/cases'); addDir('reject', W + '/cases', 'case_');
for (const f of fs.readdirSync(path.join(root, 'tools/fixtures')).sort()) if (/^rust_.*\.circuit\.json$/.test(f)) groups.push({group: 'fixture', name: 'fx_' + f.slice(5, -13), file: path.join(root, 'tools/fixtures', f)});
sh('rust_compile_nan.js', W + '/nan'); addDir('nan', W + '/nan');
// long runs: inputs shuffled with a fixed generator until >= 1200 ticks
{
  let seed = 20261030;
  const rnd = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  fs.mkdirSync(W + '/long');
  for (const g of groups.filter(g => g.group === 'example' || g.group === 'out').slice()) {
    const c = JSON.parse(fs.readFileSync(g.file, 'utf8'));
    if (!c.parts) continue;
    const seq = [];
    while (seq.length < 1200) { const b = c.inputs.slice(); for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } seq.push(...b); }
    c.inputs = seq;
    const q = W + '/long/' + g.name + '.circuit.json';
    fs.writeFileSync(q, JSON.stringify(c));
    groups.push({group: 'long', name: 'long_' + g.name, file: q});
  }
}
for (let s = 1; s <= fuzzSeeds; s++) { sh('rust_compile_fuzz.js', W + '/fuzz' + s, String(s), String(fuzzCount)); addDir('fuzz', W + '/fuzz' + s, 'fuzz' + s + '_'); }

// ---- the two sides --------------------------------------------------------------------------------------------------
function errInfo(e) { return {message: String(e && e.message), hasBlockId: !!(e && e.blockId !== undefined), blockId: e ? e.blockId : undefined}; }
const hexMap = (names, values) => { const o = {}; for (let i = 0; i < names.length; i++) o[names[i]] = values[i]; return o; };

function viaJS(text) {
  try { const c = JSON.parse(text); if (c.inputs === undefined && false) c.inputs = []; return {ok: true, result: jsRun(c)}; }
  catch (e) { return {ok: false, err: errInfo(e)}; }
}

function viaWasm(core, text) {
  try {
    const circuit = JSON.parse(text);
    if (!Array.isArray(circuit.inputs)) throw new Error('inputs 틱 목록이 필요합니다.'); // same first check as run_node.js
    const program = core.compile(text);
    const stats = core.statistics(program), net = core.network(program);
    const runner = core.createRunner(program), runner2 = core.createRunner(program);
    const ticks = [], stepTicks = [];
    const cellNames = program.cells.map(c => c.name);
    try {
      for (const input of circuit.inputs) {
        runner.advance(input);
        const b = runner.bits(), bits = {cells: {}, nextCells: {}, outputs: {}};
        for (let j = 0; j < cellNames.length; j++) { bits.cells[cellNames[j]] = HW.hexBits(b.cells[j]); bits.nextCells[cellNames[j]] = HW.hexBits(b.nextCells[j]); }
        for (let j = 0; j < program.outputs.length; j++) bits.outputs[program.outputs[j]] = HW.hexBits(b.outputs[j]);
        ticks.push({tick: runner.tick, bits});
        const r = runner2.step(input), bits2 = {};
        for (const key of ['cells', 'nextCells', 'outputs']) bits2[key] = Object.fromEntries(Object.entries(r[key]).map(([n, v]) => [n, H.hex(v)]));
        stepTicks.push({tick: r.tick, bits: bits2});
      }
    } finally { runner.free(); runner2.free(); program.free(); }
    return {ok: true, result: {version: 1, statistics: stats, network: net, ticks}, stepTicks};
  } catch (e) { return {ok: false, err: errInfo(e)}; }
}

function same(a, b) { try { assert.deepStrictEqual(a, b); return true; } catch (_) { return false; } }

(async () => {
  const core = await HW.load(wasmPath);
  const summary = {}; let bad = 0; const lines = [];
  for (const g of groups) {
    const text = fs.readFileSync(g.file, 'utf8');
    const a = viaJS(text), b = viaWasm(core, text);
    let res, detail = '', ticks = '-', ops = '-';
    if (a.ok && b.ok) {
      ops = a.result.network.ops.length; ticks = a.result.ticks.length;
      const jt = a.result.ticks.map(t => ({tick: t.tick, bits: t.bits}));
      if (!same(a.result.network, b.result.network)) { res = 'FAIL'; detail = 'network differs'; }
      else if (!same(a.result.statistics, b.result.statistics)) { res = 'FAIL'; detail = 'statistics differ: ' + JSON.stringify(b.result.statistics).slice(0, 200); }
      else {
        let n = 0, first = '';
        const cmp = (x, y, tag) => { for (let i = 0; i < Math.max(x.length, y.length); i++) for (const key of ['cells', 'nextCells', 'outputs']) {
          const p = x[i] && x[i].bits[key], q = y[i] && y[i].bits[key];
          if (!p || !q || !same(p, q) || x[i].tick !== y[i].tick) { n++; if (!first) first = tag + ' tick ' + i + ' ' + key; } } };
        cmp(b.result.ticks, jt, 'raw'); cmp(b.stepTicks, jt, 'step');
        res = n ? 'FAIL' : 'PASS'; detail = n ? n + ' mismatches, first: ' + first : '';
      }
    } else if (!a.ok && !b.ok) {
      const x = a.err, y = b.err;
      if (x.message === y.message && x.hasBlockId === y.hasBlockId && (!x.hasBlockId || Object.is(x.blockId, y.blockId) || same(x.blockId, y.blockId))) res = 'PASS(reject)';
      else { res = 'FAIL'; detail = 'reject differs: js ' + JSON.stringify(x.message) + ' / wasm ' + JSON.stringify(y.message); }
    } else { res = 'FAIL'; detail = a.ok ? 'JS accepts, wasm rejects: ' + b.err.message : 'JS rejects (' + a.err.message + '), wasm accepts'; }
    const s = summary[g.group] || (summary[g.group] = [0, 0, 0, 0]);
    s[0]++; if (res === 'PASS') s[1]++; else if (res === 'PASS(reject)') s[2]++; else { s[3]++; bad++; }
    if (['example', 'out', 'library', 'long'].includes(g.group) || res === 'FAIL') lines.push(`| ${g.group} | ${g.name} | ${ops} | ${ticks} | ${res} |` + (detail ? '\n    ' + detail : ''));
  }
  console.log('| group | circuit | ops | ticks | result |\n|---|---|---:|---:|---|');
  console.log(lines.join('\n'));
  console.log('\n| group | circuits | identical (ran) | identical rejection | FAIL |\n|---|---:|---:|---:|---:|');
  let t = [0, 0, 0, 0];
  for (const [k, s] of Object.entries(summary)) { console.log(`| ${k} | ${s.join(' | ')} |`); t = t.map((x, i) => x + s[i]); }
  console.log(`| total | ${t.join(' | ')} |`);
  console.log(core.dead ? 'wasm instance trapped at some point' : 'wasm instance alive at the end');
  process.exit(bad || core.dead ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
