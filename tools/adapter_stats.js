#!/usr/bin/env node
'use strict';
// 맞춤 연결(어댑터) 실측표. 읽기만 하고 아무것도 쓰지 않는다.
//   node tools/adapter_stats.js            모두(말뭉치 + 부품 쌍 + 종류별 비용)
//   node tools/adapter_stats.js corpus     예제·부품·프리셋·기술 모음 전부 컴파일해 어댑터 개수·뉴런·층
//   node tools/adapter_stats.js pairs      라이브러리 부품 출력 -> 다른 부품 입력 모든 쌍(규격만으로 종류를 셈)과 종류별 한 개당 비용
//   --fast   HWBlocks.fastAdapters=true 로 잰다(기본 꺼짐)
// 뉴런 = 컴파일된 망의 연산 수(program.ops), 층 = program.layers 수. "한 개당 비용"은 어댑터가 든 회로 - 어댑터 없이 바로 낸 회로.
const fs = require('node:fs'), path = require('node:path');
const ROOT = path.join(__dirname, '..');
const H = require('../web/hwcore.js'), P = require('../web/ports.js'), B = require('./block_state.js'), S = require('./lib_store.js'), L = require('./hw_lib.js');
const FAST = process.argv.includes('--fast'); B.fastAdapters = FAST;
const mode = process.argv.slice(2).find(a => !a.startsWith('--')) || 'all';
const b = (type, fields = {}, kids = {}, extraState) => ({type, fields, inputs: Object.fromEntries(Object.entries(kids).map(([k, v]) => [k, {block: v}])), ...(extraState ? {extraState} : {})});
const fmt = (n, d = 1) => Number.isInteger(n) ? String(n) : n.toFixed(d);

// 규격 한 쌍(from -> to)을 실제 블록으로 컴파일해 어댑터가 더한 뉴런·층을 잰다. lift=1 이면 보내는 쪽이 한 층 깊다.
function costOf(from, to, lift = 0, fast = FAST) {
  const mk = (withPort) => {
    let input;
    if (from.kind === 'onehot') input = b('hw_vector', {}, Object.fromEntries(Array.from({length: from.n}, (_, i) => ['V' + i, b('hw_direction', {NAME: '방향', N: from.n, INDEX: i})])), {count: from.n});
    else {
      const f = P.normalize(from);
      input = b('hw_input', {NAME: '입력', MIN: f.min, MAX: f.max, INITIAL: Math.max(0, f.min), INTEGER: f.kind === 'real' ? 'FALSE' : 'TRUE', GRID: ''});
      if (lift) input = b('hw_arithmetic', {MODE: 'scale', SCALE: 1}, {A: input}, {mode: 'scale'});
    }
    const v = withPort ? b('hw_port', {SPEC: JSON.stringify(to)}, {VALUE: input}) : input;
    return {blocks: {blocks: [b('hw_output', {NAME: '결과'}, {VALUE: v})]}};
  };
  const stat = s => { const c = B.compileState(s, [], {fastAdapters: fast}), p = H.compile(c); return {adapters: c.adapters.length, kind: (c.adapters[0] || {}).kind, parts: c.parts.length, neurons: p.ops.length, layers: p.layers.length, weights: p.layers.reduce((a, l) => a + l.weights.length, 0)}; };
  const w = stat(mk(true)), n = stat(mk(false));
  return {kind: w.kind, adapters: w.adapters, parts: w.parts - n.parts, neurons: w.neurons - n.neurons, layers: w.layers - n.layers, weights: w.weights - n.weights};
}
const ok = (from, to) => { try { return costOf(from, to); } catch (e) { return null; } };

function corpus() {
  const orig = P.adapt; let cur = null;
  P.adapt = function (v, t, api) { const a2 = Object.assign({}, api, {add: p => { if (cur) cur.cur++; return api.add(p); }}); return orig(v, t, a2); };
  const files = [];
  (function walk(d) { for (const f of fs.readdirSync(d).sort()) { if (['node_modules', 'out', 'fixtures', 'bad', 'defect', '.git', 'rust', 'reference', 'connections', 'adapters'].includes(f)) continue; const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else if (/\.(hwt|json)$/.test(f) && !/\.test\.json$|^index\.json$|params\.json$/.test(f)) files.push(p); } })(ROOT);
  const rows = []; let skipped = 0;
  for (const f of files) {
    let loaded; try { loaded = L.load(f); } catch (e) { skipped++; continue; }
    if (loaded.kind === 'circuit') { skipped++; continue; }
    let c; try { c = L.compile(loaded, {}); } catch (e) { skipped++; continue; }
    rows.push({file: path.relative(ROOT, f), kind: loaded.kind, parts: c.circuit.parts.length, neurons: c.program.ops.length, layers: c.program.layers.length, adapters: c.circuit.adapters.map(a => a.kind)});
  }
  P.adapt = orig;
  const by = {}; let tp = 0, tn = 0, tl = 0;
  for (const r of rows) { tp += r.parts; tn += r.neurons; tl += r.layers; for (const k of r.adapters) by[k] = (by[k] || 0) + 1; }
  console.log(`## 말뭉치: 컴파일 ${rows.length}개 (건너뜀 ${skipped}: 회로 JSON·자료 파일), fast=${FAST}`);
  console.log(`회로 전체: 부품 합 ${tp}, 뉴런 합 ${tn}, 층 합 ${tl}`);
  console.log(`어댑터 든 회로 ${rows.filter(r => r.adapters.length).length}개: ` + rows.filter(r => r.adapters.length).map(r => `${r.file}(${r.adapters.join('+')})`).join(', '));
  for (const [k, n] of Object.entries(by)) console.log(`  ${k}: ${n}회`);
  return {rows, by, tp, tn, tl};
}

// 라이브러리 부품 쌍: 출력 규격 A -> 입력 슬롯 규격 B. 종류는 규격만으로 정해지니 규격 쌍마다 한 번 재고 쌍 수로 가중한다.
function pairs() {
  const items = S.listing().items, freq = new Map();
  let total = 0, none = 0, fail = 0;
  for (const A of items) for (const Bp of items) Bp.ports.inputs.forEach(t => { total++; const key = JSON.stringify([A.ports.output, t]); freq.set(key, (freq.get(key) || 0) + 1); });
  const agg = {};
  for (const [key, n] of freq) {
    const [from, to] = JSON.parse(key); let r0, r1;
    try { r0 = costOf(from, to, 0); r1 = costOf(from, to, 1); } catch (e) { fail += n; continue; }
    if (!r0.adapters) { none += n; continue; }
    const a = agg[r0.kind] || (agg[r0.kind] = {n: 0, specs: 0, parts: 0, neurons: 0, layers0: 0, layers1: 0, weights: 0});
    a.n += n; a.specs++; a.parts += r0.parts * n; a.neurons += r0.neurons * n; a.layers0 += r0.layers * n; a.layers1 += r1.layers * n; a.weights += r0.weights * n;
  }
  console.log(`## 라이브러리 부품 쌍 (부품 ${items.length}개, 출력->입력 슬롯 ${total}쌍), fast=${FAST}`);
  console.log(`어댑터 필요 없음(호환) ${none}쌍, 만들 수 없는 변환 ${fail}쌍`);
  console.log('| 종류 | 쌍 수 | 한 개 부품 | 한 개 뉴런 | 한 개 층(보내는 쪽 입력칸) | 한 개 층(보내는 쪽 한 층 뒤) | 한 개 가중치 |');
  console.log('|---|---:|---:|---:|---:|---:|---:|');
  let sumN = 0, sumNeur = 0, sumL = 0;
  for (const [k, a] of Object.entries(agg).sort((x, y) => y[1].n - x[1].n)) { console.log(`| ${k} | ${a.n} | ${fmt(a.parts / a.n)} | ${fmt(a.neurons / a.n)} | ${fmt(a.layers0 / a.n)} | ${fmt(a.layers1 / a.n)} | ${fmt(a.weights / a.n)} |`); sumN += a.n; sumNeur += a.neurons; sumL += a.layers1; }
  console.log(`어댑터 필요 ${sumN}쌍: 뉴런 합 ${sumNeur}, 층 합(깊은 쪽) ${sumL}`);
  return agg;
}
if (require.main === module) {
  if (mode === 'all' || mode === 'corpus') corpus();
  if (mode === 'all' || mode === 'pairs') pairs();
}
module.exports = {costOf};
