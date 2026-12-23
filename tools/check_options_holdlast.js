#!/usr/bin/env node
'use strict';
// 서브 옵션 2: 입력 되풀이(--hold-last) 검사.
// 기준 = 입력을 직접 펼쳐(마지막 입력을 복사) 옵션 없이 돌린 결과. 매 틱 입력·출력·기억 칸을 대조한다.
// 심은 결함: 펼칠 때 마지막이 아닌 첫 입력을 되풀이한 기준 -> 어긋나야 통과. 옵션을 끄면 예전처럼 오류인지도 본다.
const path = require('node:path');
const HW = require('./hw.js'), ROOT = path.join(__dirname, '..');
const F = path.join(ROOT, 'examples/options/hold_last.hwt'), STAR = path.join(ROOT, 'examples/options/hold_last_star.hwt');
const strip = r => JSON.stringify(r.ticks.map(t => [t.input, t.outputs, t.memory, t.bits]));
const cases = [];
for (const n of [1, 2, 3, 4, 5, 8, 20, 100]) cases.push({name: `파일 입력 3틱, --ticks ${n}`, opts: {ticks: String(n)}, inputs: [[1], [0], [2]]});
for (const n of [2, 6, 9]) cases.push({name: `--inputs 2틱, --ticks ${n}`, opts: {inputs: '[[3],[1]]', ticks: String(n)}, inputs: [[3], [1]]});
for (const n of [3, 7]) cases.push({name: `--inputs 객체 1틱, --ticks ${n}`, opts: {inputs: '{"증가":2}', ticks: String(n)}, inputs: [{증가: 2}]});
function expand(inputs, n, wrong) { const keep = wrong ? inputs[0] : inputs[inputs.length - 1]; return inputs.concat(Array.from({length: Math.max(0, n - inputs.length)}, () => JSON.parse(JSON.stringify(keep)))).slice(0, n); }
function diff(wrong) {
  let n = 0, compared = 0;
  for (const c of cases) {
    const got = HW.cmdRun(F, {...c.opts, 'hold-last': true});
    const want = HW.cmdRun(F, {inputs: JSON.stringify(expand(c.inputs, Number(c.opts.ticks), wrong))});
    compared += got.ticks.length; n += strip(got) === strip(want) ? 0 : 1;
  }
  return {n, compared};
}
let fail = 0;
const g = diff(false);
console.log(`--hold-last 기준 구현 대조: 사례 ${cases.length}개 ${g.compared}틱 어긋남(사례) ${g.n}`);
if (g.n !== 0) fail++;
// 파일의 `틱 [2] * 6` 와 같은 효과
const star = HW.cmdRun(STAR, {}), held = HW.cmdRun(F, {ticks: '8', 'hold-last': true});
const starDiff = strip(star) === strip(held) ? 0 : 1;
console.log(`.hwt '틱 [2] * 6' 와 대조: ${held.ticks.length}틱 어긋남 ${starDiff}`);
if (starDiff) fail++;
// 기본 꺼짐: 옵션 없이 틱이 모자라면 예전과 같은 오류, 충분하면 결과 동일
let msg = null; try { HW.cmdRun(F, {ticks: '8'}); } catch (e) { msg = e.message; }
const offOk = msg && /입력 틱은 3개뿐/.test(msg);
console.log(`옵션 끄면 예전 오류 유지: ${offOk ? '통과' : '실패 ' + msg}`);
if (!offOk) fail++;
const noop = strip(HW.cmdRun(F, {})) === strip(HW.cmdRun(F, {'hold-last': true})) && strip(HW.cmdRun(F, {ticks: '2'})) === strip(HW.cmdRun(F, {ticks: '2', 'hold-last': true}));
console.log(`틱이 모자라지 않으면 옵션이 아무것도 안 바꿈: ${noop ? '통과' : '실패'}`);
if (!noop) fail++;
const w = diff(true);
console.log(`심은 결함(첫 입력을 되풀이한 기준): 어긋남(사례) ${w.n}/${cases.length} -> ${w.n > 0 ? '잡힘' : '못 잡음'}`);
if (w.n === 0) fail++;
// 명령줄 쓰는 법: 값 없는 깃발
const cp = require('node:child_process');
const r = cp.spawnSync('node', [path.join(__dirname, 'hw.js'), 'run', F, '--ticks', '5', '--hold-last'], {encoding: 'utf8'});
const j = JSON.parse(r.stdout);
const cliOk = r.status === 0 && j.tickCount === 5 && /hold-last/.test(j.inputSource);
console.log(`명령줄 --hold-last: ${cliOk ? '통과' : '실패'}`);
if (!cliOk) fail++;
console.log(fail === 0 ? '입력 되풀이 검사 통과' : `입력 되풀이 검사 실패 ${fail}`);
process.exit(fail === 0 ? 0 : 1);
