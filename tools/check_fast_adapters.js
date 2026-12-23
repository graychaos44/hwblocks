#!/usr/bin/env node
'use strict';
// 빠른 맞춤 연결(HWBlocks.fastAdapters, 기본 꺼짐) 검사. 켠 판과 끈 판의 출력이 같은지, 끈 판은 예전과 같은지, 실제로 줄었는지 본다.
//  ① 규격 쌍 격자(정수 범위 x 목표 범위 x 문턱 x 번호 개수 x 실수)를 두 판으로 컴파일해 입력 전부(작으면) 또는 무작위 1만 x 시드 3 으로 틱마다 출력 비트 대조
//  ② 말뭉치(예제·부품·프리셋·기술 모음) 컴파일: 맞춤 연결이 없는 회로는 두 판 회로 JSON 이 바이트 같음, 있는 회로는 출력 대조
//  ③ 라이브러리 부품 쌍(출력 -> 다른 부품 입력) 표본: 두 부품을 실제로 이어 두 판 출력 대조 (FAST_PAIRS=개수, 기본 150, 0 이면 건너뜀)
//  ④ 심은 결함: 표를 거꾸로 뒤집은 가짜 빠른 판은 ①에서 잡혀야 한다
//  ⑤ 망 통계 net.adapters(종류·from·to)는 두 판이 같고, 켠 판은 뉴런·층이 늘지 않는다
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const H = require('../web/hwcore.js'), P = require('../web/ports.js'), B = require('./block_state.js'), S = require('./lib_store.js'), L = require('./hw_lib.js');
const ROOT = path.join(__dirname, '..');
const b = (type, fields = {}, kids = {}, extraState) => ({type, fields, inputs: Object.fromEntries(Object.entries(kids).map(([k, v]) => [k, {block: v}])), ...(extraState ? {extraState} : {})});
let seedBase = 12345;
const rng = seed => () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;

function compileBoth(state, inputs = []) {
  const one = fast => { try { const c = B.compileState(state, inputs, {fastAdapters: fast}); return {c, p: H.compile(c)}; } catch (e) { return {err: e.message}; } };
  return {slow: one(false), fast: one(true)};
}
function makeInputs(c, p, n, rand, exhaustive) {
  const cells = p.cells.filter(x => x.policy === 1), groups = (c.onehot || []).map(g => g.members.map(id => cells.findIndex(x => x.id === id)));
  const inGroup = new Set(groups.flat());
  const dom = cells.map(x => { const lo = x.min, hi = x.max; return {lo, hi, int: x.grid >= 1}; });
  const pick = d => { const r = rand(); if (r < 0.1) return d.lo; if (r < 0.2) return d.hi; const v = d.lo + rand() * (d.hi - d.lo); return d.int ? Math.round(v) + 0 : Math.fround(v); };
  const ticks = [];
  if (exhaustive) {
    if (!cells.every(x => x.grid >= 1 && Number.isInteger(x.min) && Number.isInteger(x.max))) return null; // 실수 칸이 있으면 무작위로만
    // 정수 칸만 모든 값(곱이 작을 때). 원핫 묶음은 한 개만 켜진 모든 경우.
    const axes = [];
    cells.forEach((x, i) => { if (!inGroup.has(i)) axes.push({kind: 'cell', i, vals: Array.from({length: x.max - x.min + 1}, (_, k) => x.min + k)}); });
    groups.forEach(g => axes.push({kind: 'group', g, vals: g.map((_, k) => k)}));
    let total = 1; for (const a of axes) total *= a.vals.length;
    if (total > 4096) return null;
    for (let t = 0; t < total; t++) { const row = new Array(cells.length).fill(0); let r = t; for (const a of axes) { const v = a.vals[r % a.vals.length]; r = Math.floor(r / a.vals.length); if (a.kind === 'cell') row[a.i] = v; else a.g.forEach((ci, k) => { row[ci] = +(k === v); }); } ticks.push(row); }
    return ticks;
  }
  for (let t = 0; t < n; t++) { const row = cells.map(d => 0); cells.forEach((x, i) => { if (!inGroup.has(i)) row[i] = pick(dom[i]); }); groups.forEach(g => { const k = Math.floor(rand() * g.length); g.forEach((ci, j) => { row[ci] = +(j === k); }); }); ticks.push(row); }
  return ticks;
}
let outOfFacts = 0;
function runBits(p, ticks) { const r = H.createRunner(p), out = []; for (const row of ticks) { const s = r.step(row); for (const o of p.outputs) { const q = p.facts[o.wire], v = s.outputs[o.name]; if (v < q.min || v > q.max) outOfFacts++; } out.push(JSON.stringify([Object.entries(s.outputs).map(([k, v]) => k + ':' + H.hex(v)), Object.entries(s.nextCells || {}).map(([k, v]) => k + ':' + H.hex(v))])); } return out; }
const stat = (c, p) => ({adapters: c.adapters.length, neurons: p.ops.length, layers: p.layers.length, parts: c.parts.length});
const tot = {slow: {n: 0, neurons: 0, layers: 0, parts: 0}, fast: {neurons: 0, layers: 0, parts: 0}};
let compared = 0, bad = 0, ticksCompared = 0, factsWider = 0, factsNarrower = 0;
function equivalent(label, state, {n = 10000, seeds = 3, quiet = false} = {}) {
  const say = (...a) => { if (!quiet) console.log(...a); };
  const {slow, fast} = compileBoth(state);
  if (slow.err || fast.err) { if (slow.err !== fast.err) { bad++; say(`어긋남(컴파일 실패 문구가 다름): ${label} 끈=${slow.err || 'ok'} 켠=${fast.err || 'ok'}`); } return null; }
  compared++;
  const sa = JSON.stringify(slow.c.adapters), fa = JSON.stringify(fast.c.adapters);
  if (sa !== fa) { bad++; say(`어긋남(망 통계 어댑터 목록): ${label}`); }
  const s = stat(slow.c, slow.p), f = stat(fast.c, fast.p);
  if (s.adapters) { tot.slow.n += s.adapters; for (const k of ['neurons', 'layers', 'parts']) { tot.slow[k] += s[k]; tot.fast[k] += f[k]; } }
  if (f.neurons > s.neurons || f.layers > s.layers) { bad++; say(`어긋남(켠 판이 더 큼): ${label} 뉴런 ${s.neurons}->${f.neurons} 층 ${s.layers}->${f.layers}`); }
  // 출력 칸의 범위 표시(facts): 켠 판이 더 넓거나 좁아졌는지 센다(값과 상관없는 안내용)
  for (const o of slow.p.outputs) { const q = slow.p.facts[o.wire], r = fast.p.facts[fast.p.outputs.find(x => x.name === o.name).wire]; if (r.min < q.min || r.max > q.max) factsWider++; else if (r.min > q.min || r.max < q.max) factsNarrower++; }
  const ex = makeInputs(slow.c, slow.p, 0, null, true);
  const sets = ex ? [ex] : Array.from({length: seeds}, (_, k) => makeInputs(slow.c, slow.p, n, rng(seedBase + k * 7919), false));
  for (const ticks of sets) {
    ticksCompared += ticks.length;
    // 같은 틱 입력으로 두 망을 돌린다. 입력 칸 순서가 두 망에서 같아야 한다(부품이 늘어도 칸은 안 바뀐다).
    const a = runBits(slow.p, ticks), c2 = runBits(fast.p, ticks), i = a.findIndex((x, k) => x !== c2[k]);
    if (i >= 0) { bad++; say(`어긋남(출력): ${label} 틱 ${i} 입력 ${JSON.stringify(ticks[i])} 끈 ${a[i]} 켠 ${c2[i]}`); return {bad: true}; }
  }
  return {s, f};
}
function portState(from, to) {
  let input;
  if (from.kind === 'onehot') input = b('hw_vector', {}, Object.fromEntries(Array.from({length: from.n}, (_, i) => ['V' + i, b('hw_direction', {NAME: '방향', N: from.n, INDEX: i})])), {count: from.n});
  else { const f = P.normalize(from); input = b('hw_input', {NAME: '입력', MIN: f.min, MAX: f.max, INITIAL: Math.max(f.min, Math.min(f.max, 0)), INTEGER: f.kind === 'real' ? 'FALSE' : 'TRUE', GRID: ''}); }
  const v = b('hw_port', {SPEC: JSON.stringify(to)}, {VALUE: input});
  return {blocks: {blocks: [b('hw_output', {NAME: '결과'}, {VALUE: v})]}};
}

// ① 규격 쌍 격자
function specGrid() {
  const ints = [[0, 1], [0, 3], [-1, 1], [0, 8], [-8, 8], [-4, 4], [1, 8], [0, 63], [0, 64], [0, 65], [-31, 32], [-100, 100], [-90, 90], [0, 1000], [-5000, 5000], [3, 9], [-9, -3], [10, 20]];
  const tos = [[-1, 1], [0, 3], [0, 8], [-4, 4], [1, 8], [0, 1], [2, 5], [-70, 70], [-10, 10], [0, 63], [0, 64], [-9, -3], [5, 5], [0, 100]];
  const specs = [];
  for (const [a, c] of ints) for (const [x, y] of tos) specs.push([{kind: 'int', min: a, max: c}, {kind: 'int', min: x, max: y}]);
  for (const n of [1, 2, 3, 4, 9, 12]) { specs.push([{kind: 'index', n}, {kind: 'int', min: 0, max: Math.max(0, n - 2)}]); specs.push([{kind: 'int', min: 0, max: n - 1}, {kind: 'onehot', n}]); specs.push([{kind: 'index', n}, {kind: 'onehot', n}]); specs.push([{kind: 'int', min: 1, max: Math.max(1, n - 1)}, {kind: 'onehot', n: n + 1}]); specs.push([{kind: 'int', min: 0, max: n - 1}, {kind: 'onehot', n: n + 2}]); }
  for (const [a, c] of ints) { specs.push([{kind: 'int', min: a, max: c}, {kind: 'bool'}]); for (const k of [-3, 0, 2, 7]) specs.push([{kind: 'int', min: a, max: c}, {kind: 'bool', threshold: k}]); }
  for (const t of [{kind: 'real', min: -2, max: 2}, {kind: 'real', min: 0.5, max: 3.5}, {kind: 'real', min: -1, max: 1}]) for (const f of [{kind: 'real', min: -5, max: 5}, {kind: 'real', min: 0, max: 1}, {kind: 'int', min: -5, max: 5}, {kind: 'int', min: 0, max: 8}, {kind: 'bool'}]) specs.push([f, t]);
  specs.push([{kind: 'real', min: -5, max: 1}, {kind: 'real', min: -2, max: 2}], [{kind: 'real', min: 0, max: 5}, {kind: 'real', min: -2, max: 2}], [{kind: 'real', min: 3, max: 5}, {kind: 'real', min: -2, max: 2}], [{kind: 'real', min: -9, max: -3}, {kind: 'real', min: -2, max: 2}]);
  specs.push([{kind: 'int', min: -8, max: 8}, {kind: 'int', min: 0, max: 32, map: true}]);
  specs.push([{kind: 'onehot', n: 5}, {kind: 'int', min: 0, max: 9}], [{kind: 'onehot', n: 5}, {kind: 'index', n: 5}]);
  return specs;
}
function runGrid(label) {
  const specs = specGrid(); let withAdapter = 0, n = 0;
  const kinds = {};
  for (const [from, to] of specs) {
    n++;
    const r = equivalent(`${label} ${JSON.stringify(from)} -> ${JSON.stringify(to)}`, portState(from, to), {n: 10000, seeds: 3});
    if (r && r.s.adapters) { withAdapter++; const k = JSON.stringify(B.compileState(portState(from, to)).adapters.map(a => a.kind)); const e = kinds[k] || (kinds[k] = {n: 0, sn: 0, fn: 0, sl: 0, fl: 0}); e.n++; e.sn += r.s.neurons; e.fn += r.f.neurons; e.sl += r.s.layers; e.fl += r.f.layers; }
  }
  return {n, withAdapter, kinds};
}

// ③ 라이브러리 부품 쌍 표본
function libPairs(count) {
  const items = S.listing().items.filter(i => i.network.weights <= 400);
  const cand = [];
  for (const A of items) for (const Bp of items) Bp.ports.inputs.forEach((t, j) => { if (A.id === Bp.id) return; try { const a = P.normalize(A.ports.output); if (a.kind === 'vector') return; } catch (e) { return; } cand.push([A, Bp, j]); });
  const rand = rng(777); let picked = [], seen = new Set();
  // 규격 쌍(종류별)을 고르게 섞어 뽑는다: 같은 규격 쌍이 쏠리지 않게 규격 쌍마다 하나씩 먼저.
  const byKey = new Map();
  for (const c of cand) { const k = JSON.stringify([c[0].ports.output, c[1].ports.inputs[c[2]]]); if (!byKey.has(k)) byKey.set(k, []); byKey.get(k).push(c); }
  for (const arr of byKey.values()) { picked.push(arr[Math.floor(rand() * arr.length)]); }
  for (let i = picked.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [picked[i], picked[j]] = [picked[j], picked[i]]; }
  picked = picked.slice(0, count);
  let ran = 0, ad = 0, skipped = 0;
  for (const [A, Bp, j] of picked) {
    const a = S.part(A.id), bb = S.part(Bp.id);
    const mkArgs = (item, replaceSlot, repl) => Object.fromEntries(item.ports.inputs.map((s, i) => {
      if (i === replaceSlot) return ['V' + i, repl];
      if (s.kind === 'onehot') return ['V' + i, b('hw_vector', {}, Object.fromEntries(Array.from({length: s.n}, (_, k) => ['V' + k, b('hw_direction', {NAME: 'q' + i, N: s.n, INDEX: k})])), {count: s.n})];
      const q = P.normalize(s); return ['V' + i, b('hw_input', {NAME: 'q' + i, MIN: q.min, MAX: q.max, INITIAL: Math.max(q.min, Math.min(q.max, 0)), INTEGER: ['int', 'bool', 'index'].includes(q.kind) ? 'TRUE' : 'FALSE', GRID: ''})];
    }));
    const inner = b('hw_call', {NAME: a.name}, mkArgs(a, -1, null), {count: a.ports.inputs.length});
    const outer = b('hw_call', {NAME: bb.name}, mkArgs(bb, j, inner), {count: bb.ports.inputs.length});
    // 입력 이름이 두 부품에서 겹치지 않게 안쪽 부품 입력 이름을 바꾼다.
    const rename = (blk, pre) => { if (blk && blk.type === 'hw_input') blk.fields.NAME = pre + blk.fields.NAME; if (blk && blk.type === 'hw_direction') blk.fields.NAME = pre + blk.fields.NAME; for (const v of Object.values(blk.inputs || {})) rename(v.block, pre); };
    rename(inner, 'a_');
    const state = {blocks: {blocks: [a.definition, bb.definition, b('hw_output', {NAME: '결과'}, {VALUE: outer})]}};
    const r = equivalent(`부품 쌍 ${A.id} -> ${Bp.id}[${j}]`, state, {n: 2000, seeds: 3});
    if (r === null) { skipped++; continue; } ran++; if (r.s.adapters) ad++;
  }
  return {candidates: cand.length, specPairs: byKey.size, ran, withAdapter: ad, skipped};
}

// ② 말뭉치
function corpus() {
  const files = [];
  (function walk(d) { for (const f of fs.readdirSync(d).sort()) { if (['node_modules', 'out', 'fixtures', 'bad', 'defect', '.git', 'rust', 'reference', 'connections', 'adapters'].includes(f)) continue; const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else if (/\.(hwt|json)$/.test(f) && !/\.test\.json$|^index\.json$|params\.json$/.test(f)) files.push(p); } })(ROOT);
  let n = 0, withAd = 0, same = 0;
  for (const f of files) {
    let loaded; try { loaded = L.load(f); } catch (e) { continue; } if (loaded.kind === 'circuit') continue;
    const mk = fast => { B.fastAdapters = fast; try { return JSON.stringify(L.compile(loaded, {}).circuit); } catch (e) { return 'ERR:' + e.message; } finally { B.fastAdapters = undefined; } };
    const sj = mk(false), fj = mk(true); n++;
    if (sj.startsWith('ERR:')) { if (sj !== fj) { bad++; console.log('어긋남(말뭉치 오류 문구):', f); } continue; }
    const adapters = JSON.parse(sj).adapters.length;
    if (!adapters) { if (sj === fj) same++; else { bad++; console.log('어긋남(어댑터 없는데 회로가 다름):', path.relative(ROOT, f)); } continue; }
    withAd++;
    const st = loaded.kind === 'libitem' ? loaded.state : (loaded.state);
    equivalent('말뭉치 ' + path.relative(ROOT, f), st, {n: 3000, seeds: 3});
  }
  return {n, withAd, same};
}

// ④ 심은 결함: 켠 판의 표를 거꾸로 뒤집는다 -> ①이 잡아야 한다
function planted() {
  const orig = P.adapt;
  P.adapt = (v, t, api) => orig(v, t, api.fast ? {...api, add: p => api.add(p.op === 'index' ? {...p, candidates: [...p.candidates].reverse()} : p)} : api);
  const before = bad;
  try { for (const [from, to] of [[{kind: 'int', min: -8, max: 8}, {kind: 'int', min: -1, max: 1}], [{kind: 'int', min: 0, max: 8}, {kind: 'bool'}], [{kind: 'index', n: 4}, {kind: 'onehot', n: 4}]]) equivalent('심은 결함', portState(from, to), {n: 1000, seeds: 1, quiet: true}); } finally { P.adapt = orig; }
  const caught = bad - before; bad = before; return caught;
}

// ⑥ 파이썬 기준 구현 대조: 켠 판 회로를 py/hwblocks_load.py --check-network 로 비트 대조(check_adapters.js 와 같은 방식)
function pythonCheck() {
  const HW = require('./hw_env.js'), {spawnSync} = require('node:child_process'), {run} = require('./run_node.js'), os = require('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hwfast-')); let n = 0;
  const specs = [[{kind: 'int', min: -8, max: 8}, {kind: 'int', min: -1, max: 1}], [{kind: 'int', min: 0, max: 8}, {kind: 'int', min: -4, max: 4}], [{kind: 'int', min: 0, max: 8}, {kind: 'bool'}], [{kind: 'int', min: -10, max: 10}, {kind: 'bool', threshold: 3}], [{kind: 'index', n: 4}, {kind: 'onehot', n: 4}], [{kind: 'int', min: -100, max: 100}, {kind: 'int', min: 0, max: 4}], [{kind: 'real', min: -5, max: 5}, {kind: 'real', min: -2, max: 2}], [{kind: 'real', min: -5, max: 1}, {kind: 'real', min: -2, max: 2}], [{kind: 'real', min: 0, max: 5}, {kind: 'real', min: -2, max: 2}]];
  for (const [from, to] of specs) {
    const c = B.compileState(portState(from, to), [], {fastAdapters: true}), p = H.compile(c);
    c.inputs = makeInputs(c, p, 64, rng(99), false);
    const stem = path.join(dir, 'c' + n++); fs.writeFileSync(stem + '.circuit.json', JSON.stringify(c)); fs.writeFileSync(stem + '.node.json', JSON.stringify(run(c)));
    const py = spawnSync(HW.python(), ['py/hwblocks_load.py', stem + '.circuit.json', stem + '.node.json', '--check-network'], {encoding: 'utf8', cwd: ROOT});
    HW.failIfNoPython(py, 'check_fast_adapters');
    if (py.status !== 0) { bad++; console.log('어긋남(파이썬 대조):', JSON.stringify(from), '->', JSON.stringify(to), (py.stdout + py.stderr).slice(0, 300)); }
  }
  fs.rmSync(dir, {recursive: true, force: true}); return specs.length;
}

const t0 = Date.now();
const g = runGrid('격자');
console.log(`① 규격 쌍 격자: ${g.n}쌍 컴파일, 맞춤 연결이 든 것 ${g.withAdapter}쌍`);
for (const [k, e] of Object.entries(g.kinds)) console.log(`   ${k} 규격 쌍 ${e.n}개: 뉴런 평균 ${(e.sn / e.n).toFixed(1)} -> ${(e.fn / e.n).toFixed(1)}, 층 평균 ${(e.sl / e.n).toFixed(1)} -> ${(e.fl / e.n).toFixed(1)} (끈 -> 켠, 보내는 쪽 입력칸 기준 단독 회로)`);
const cp = corpus();
console.log(`② 말뭉치: 컴파일 ${cp.n}개, 맞춤 연결 없는 ${cp.same}개는 두 판 회로 JSON 바이트 같음, 맞춤 연결 든 ${cp.withAd}개는 출력 대조`);
const pairCount = Number(process.env.FAST_PAIRS ?? 150);
if (pairCount > 0) { const lp = libPairs(pairCount); console.log(`③ 부품 쌍 표본: 규격 쌍 ${lp.specPairs}종 중 ${lp.ran}쌍 실제로 이어 대조(맞춤 연결 든 것 ${lp.withAdapter}, 컴파일 안 되는 쌍 ${lp.skipped} 건너뜀)`); }
const caught = planted();
console.log(`④ 심은 결함(표 뒤집기) 3건 -> 잡힘 ${caught >= 3 ? '3건 모두' : caught + '건'}`);
if (caught < 3) bad++;
console.log(`⑥ 파이썬 기준 구현(py/hwblocks_load.py --check-network) 비트 대조: 켠 판 회로 ${pythonCheck()}개`);
console.log(`⑤ 맞춤 연결이 든 회로 합계(대조된 것 ${tot.slow.n}개 연결): 뉴런 ${tot.slow.neurons} -> ${tot.fast.neurons}, 층 합 ${tot.slow.layers} -> ${tot.fast.layers}, 부품 합 ${tot.slow.parts} -> ${tot.fast.parts}`);
if (outOfFacts) bad++;
console.log(`출력 값이 자기 범위 표시 밖: ${outOfFacts}건(켠·끈 판 모두 셈)`);
console.log(`출력 칸 범위 표시: 켠 판이 더 넓어진 칸 ${factsWider}, 더 좁아진 칸 ${factsNarrower}`);
console.log(`출력 대조 ${compared}개 회로, ${ticksCompared} 틱, 어긋남 ${bad} (${((Date.now() - t0) / 1000).toFixed(0)}초)`);
process.exit(bad === 0 ? 0 : 1);
