#!/usr/bin/env node
'use strict';
// 사목 두 수 앞보기 망(A 한 틱, B K 틱)을 기준 규칙(tools/think_rules.js)과 대조하고, 비트와 틱 시간을 잰다.
// 사용: node tools/think_eval.js  -> out/think/eval.json, out/think/states.json, out/think/bits_*.json
const fs = require('node:fs'), path = require('node:path');
const H = require('../web/hwcore.js');
const {think, tier} = require('./think_rules.js');
const S = require('./think_states.js');
const root = path.resolve(__dirname, '..'), out = path.join(root, 'out/think');
fs.mkdirSync(out, {recursive: true});
const load = n => JSON.parse(fs.readFileSync(path.join(root, 'examples/think', n + '.json'), 'utf8'));
const flat = load('think_flat'), ticks = load('think_ticks');
const K = 7;

const real = S.realStates(1000, 20261206);
const rnd = S.randomLegal(20000, 20261207);
const extra = S.thinkStates(1000, 20261208);
const full = S.fullBoards(100, 20261209);
const sets = [['실제 대국 판', real], ['무작위 합법 판', rnd], ['추가 앞보기 대국 판', extra], ['꽉 찬 판', full]];
const all = sets.flatMap(([name, list]) => list.map(b => ({name, b})));
fs.writeFileSync(path.join(out, 'states.json'), JSON.stringify(all.map(x => x.b)));
const expect = all.map(x => think(x.b));
const tiers = all.map(x => tier(x.b));

const progA = H.compile(flat), progB = H.compile(ticks);
const rA = H.createRunner(progA), rB = H.createRunner(progB);
const res = {states: {}, tierCounts: {}, A: {}, B: {}, timing: {}};
for (const [name, list] of sets) res.states[name] = list.length;
res.states.total = all.length;
for (const t of [0, 1, 2, 3, 4, 5]) res.tierCounts[t] = tiers.filter(x => x === t).length;
// 단계별 상태 수를 상태 묶음별로도
res.tierBySet = {};
all.forEach((x, i) => { const key = x.name; res.tierBySet[key] ??= {}; res.tierBySet[key][tiers[i]] = (res.tierBySet[key][tiers[i]] || 0) + 1; });

// A: 한 틱
const bitsA = [], mismatchA = [];
const mk = () => ({tick: 0, cells: Object.create(null), nextCells: Object.create(null), outputs: Object.create(null)});
const resA = mk();
for (let i = 0; i < all.length; i++) {
  rA.reset(); const o = rA.step(all[i].b, resA).outputs['열'];
  bitsA.push(H.hex(o));
  if (o !== expect[i]) mismatchA.push(i);
}
// B: 상태마다 처음부터 K 틱(같은 판을 K번 넣는다). 중간 준비됨 0/1 도 본다.
const bitsB = [], mismatchB = [], readyBad = [];
const resB = mk();
for (let i = 0; i < all.length; i++) {
  rB.reset(); const row = [];
  for (let t = 1; t <= K; t++) {
    const r = rB.step(all[i].b, resB);
    row.push(H.hex(r.outputs['열']), H.hex(r.outputs['준비됨']));
    if (r.outputs['준비됨'] !== (t >= K ? 1 : 0)) readyBad.push([i, t]);
    if (t === K && r.outputs['열'] !== expect[i]) mismatchB.push(i);
  }
  bitsB.push(row);
}
// B 연속 실행: 리셋 없이 판만 바꿔 넣는다(판이 바뀌면 처음부터 다시 하는지). 앞 3000개 판.
let seqBad = 0;
rB.reset();
const seqN = Math.min(3000, all.length);
for (let i = 0; i < seqN; i++) {
  let last;
  for (let t = 1; t <= K; t++) last = rB.step(all[i].b, resB);
  if (last.outputs['열'] !== expect[i] || last.outputs['준비됨'] !== 1) seqBad++;
}
// 판이 도중에 바뀌는 경우: 3틱 한 판 + 이어서 다른 판 K 틱 -> 두 번째 판 답이 맞아야 한다.
let midBad = 0;
const midN = 2000;
for (let i = 0; i < midN; i++) {
  rB.reset();
  const a = all[i].b, b = all[(i * 7 + 13) % all.length].b;
  for (let t = 0; t < 3; t++) rB.step(a, resB);
  let last, firstReady = null;
  for (let t = 1; t <= K; t++) { last = rB.step(b, resB); if (t < K && last.outputs['준비됨'] === 1) firstReady = t; }
  if (JSON.stringify(a) === JSON.stringify(b)) continue;
  if (last.outputs['열'] !== think(b) || last.outputs['준비됨'] !== 1 || firstReady !== null) midBad++;
}
const byTier = list => { const o = {}; for (const i of list) o[tiers[i]] = (o[tiers[i]] || 0) + 1; return o; };
res.A = {mismatch: mismatchA.length, mismatchByTier: byTier(mismatchA), firstBad: mismatchA.slice(0, 5)};
res.B = {mismatch: mismatchB.length, mismatchByTier: byTier(mismatchB), readyBad: readyBad.length, seqNoReset: {n: seqN, bad: seqBad}, boardChangedMidway: {n: midN, bad: midBad}, firstBad: mismatchB.slice(0, 5)};
fs.writeFileSync(path.join(out, 'bits_A.json'), JSON.stringify(bitsA));
fs.writeFileSync(path.join(out, 'bits_B.json'), JSON.stringify(bitsB));

// 시간: 한 결정에 드는 JS 틱 시간(ns). 실제 대국 판 앞 2000개, 3번 반복의 중앙값 평균.
const sample = real.slice(0, 2000), nowNs = () => process.hrtime.bigint();
function timeIt(fn) { const rs = []; for (let rep = 0; rep < 3; rep++) { const t0 = nowNs(); for (const b of sample) fn(b); rs.push(Number(nowNs() - t0) / sample.length); } rs.sort((a, b) => a - b); return rs[1]; }
rA.reset(); const tA = timeIt(b => { rA.reset(); rA.advance(b); });
const tB = timeIt(b => { rB.reset(); for (let t = 0; t < K; t++) rB.advance(b); });
res.timing = {unit: 'ns/결정', sample: sample.length, A_1tick: Math.round(tA), B_Kticks_total: Math.round(tB), B_per_tick: Math.round(tB / K), ratioBoverA: +(tB / tA).toFixed(2)};
fs.writeFileSync(path.join(out, 'eval.json'), JSON.stringify(res, null, 1));
console.log(JSON.stringify(res));
