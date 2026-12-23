#!/usr/bin/env node
'use strict';
// 서브 옵션 3: 결정 근거 추적(--trace-why) 검사.
// ①관찰만: 켜도 입력·출력·기억 칸·비트가 꺼진 실행과 같다(why 만 더 붙음).
// ②독립 기준 구현(예제 식을 손으로 푼 규칙)과 틱마다 출력값·끝 칸 이름을 대조한다.
// ③심은 결함 판(가중치·고르기 분기를 바꾼 회로)은 같은 기준과 어긋나야 통과.
const path = require('node:path'), fs = require('node:fs');
const HW = require('./hw.js'), ROOT = path.join(__dirname, '..');
const file = f => path.join(ROOT, 'examples/options', f);
// 기준 구현: a,b,c,i 한 틱 -> {출력: {value, leaf}}  (leaf = 값을 가장 크게 정한 입력 칸, null = 기여 없음)
function ref([a, b, c, i]) {
  const first = (terms) => { let best = null, bc = 0; for (const [name, k, v] of terms) if (Math.abs(k * v) > bc) { bc = Math.abs(k * v); best = name; } return best; };
  const sumLeaf = first([['a', 3, a], ['b', 1, b]]), sum = 3 * a + b;
  const pick = [['a', a], ['b', b], [sumLeaf, sum]][Math.max(0, Math.min(2, i))];
  const dbl = first([['합', 2, sum], ['c', 1, c]]);
  return {
    합: {value: sum, leaf: sumLeaf},
    고름: {value: c ? a : b, leaf: (c ? a : b) !== 0 ? (c ? 'a' : 'b') : null},
    표: {value: pick[1], leaf: pick[0]},
    겹: {value: 2 * sum + c, leaf: dbl === '합' ? sumLeaf : dbl}
  };
}
function mismatches(f) {
  const r = HW.cmdRun(file(f), {'trace-why': true});
  let n = 0, compared = 0;
  for (const t of r.ticks) {
    const want = ref(t.input);
    for (const [k, e] of Object.entries(want)) {
      const w = t.why[k]; compared += 2;
      if (!w || w.value !== e.value || w.chain[0].value !== e.value) n++;
      if (e.leaf !== null && (!w || w.source !== e.leaf)) n++;
      if (e.leaf === null && w && w.chain[w.chain.length - 1].kind === 'input') n++;
    }
  }
  return {n, compared, ticks: r.ticks.length};
}
let fail = 0;
const g = mismatches('trace.hwt');
console.log(`--trace-why 기준 구현 대조: ${g.ticks}틱 ${g.compared}건 어긋남 ${g.n}`);
if (g.n) fail++;
// ① 관찰만
const strip = r => JSON.stringify(r.ticks.map(t => [t.tick, t.input, t.outputs, t.memory, t.bits]));
let obsDiff = 0, obsTicks = 0;
for (const f of ['trace.hwt', 'memgroup.hwt', 'hold_last.hwt', 'indexexpr.hwt', '../hwt/counter.hwt', '../hwt/toggle.hwt', '../hwt/connect4_move.hwt', '../hwt/all22.hwt']) {
  const on = HW.cmdRun(file(f), {'trace-why': true}), off = HW.cmdRun(file(f), {});
  obsTicks += on.ticks.length;
  if (strip(on) !== strip(off) || JSON.stringify(off).includes('"why"') || !on.ticks.every(t => t.why)) obsDiff++;
  const stats = JSON.stringify(on.stats) === JSON.stringify(off.stats); if (!stats) obsDiff++;
}
console.log(`켜도 계산 불변(회로 8개 ${obsTicks}틱, 비트 포함 대조): 어긋남 ${obsDiff}`);
if (obsDiff) fail++;
// 모든 출력의 사슬이 끝까지 이어졌는지(첫 값 = 출력값, 끝은 칸/상수/문 닫힘 중 하나)
const all = HW.cmdRun(file('../hwt/connect4_move.hwt'), {'trace-why': true});
let chainBad = 0, chains = 0;
for (const t of all.ticks) for (const [k, w] of Object.entries(t.why)) { chains++; if (w.chain[0].value !== t.outputs[k] || !w.ends) chainBad++; }
console.log(`connect4_move 출력 사슬 ${chains}개 값·끝 표시 어긋남 ${chainBad}`);
if (chainBad) fail++;
// ③ 심은 결함
for (const f of ['planted/trace_bad_weight.hwt', 'planted/trace_bad_select.hwt']) {
  const m = mismatches(f);
  console.log(`심은 결함 ${f}: 어긋남 ${m.n}/${m.compared} -> ${m.n > 0 ? '잡힘' : '못 잡음'}`);
  if (m.n === 0) fail++;
}
// 명령줄: 표·JSON, 꺼진 기본 출력에 why 없음
const cp = require('node:child_process');
const base = [path.join(__dirname, 'hw.js'), 'run', file('trace.hwt')];
const offOut = cp.spawnSync('node', base, {encoding: 'utf8'}).stdout, onOut = cp.spawnSync('node', [...base, '--trace-why'], {encoding: 'utf8'}).stdout;
const tbl = cp.spawnSync('node', [...base, '--trace-why', '--표'], {encoding: 'utf8'}).stdout;
const cliOk = !offOut.includes('"why"') && JSON.parse(onOut).ticks[0].why.합.source === 'a' && /결정 근거/.test(tbl);
console.log(`명령줄 JSON·표: ${cliOk ? '통과' : '실패'}`);
if (!cliOk) fail++;
console.log(fail === 0 ? '결정 근거 추적 검사 통과' : `결정 근거 추적 검사 실패 ${fail}`);
process.exit(fail === 0 ? 0 : 1);
