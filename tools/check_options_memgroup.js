#!/usr/bin/env node
'use strict';
// 서브 옵션 1: 기억 칸 묶음(기억묶음 / 묶음다음) 검사.
// 독립 기준 구현(레지 3칸 + 리셋)과 매 틱 출력·기억 칸(현재/다음)을 대조한다. 칸마다 따로 쓴 손판과도 출력을 대조한다.
// 심은 결함 판(examples/options/planted/memgroup_bad_*.hwt)은 대조가 어긋나야 통과(어긋남 0 이면 검사가 못 잡은 것).
const path = require('node:path');
const HW = require('./hw.js'), ROOT = path.join(__dirname, '..');
const run = f => HW.cmdRun(path.join(ROOT, f), {});
function reference(inputs) { // [증가량, 지움] 틱 목록 -> 틱마다 {r:[3], next:[3]}
  let s = [0, 0, 0]; const out = [];
  for (const [inc, clr] of inputs) {
    const next = s.map((v, i) => clr ? 0 : Math.min(v + inc * (i + 1), 9));
    out.push({r: s.slice(), sum: s[0] + s[1] + s[2], next}); s = next;
  }
  return out;
}
function mismatches(file) {
  const r = run(file), ref = reference(r.ticks.map(t => t.input));
  let n = 0, compared = 0;
  r.ticks.forEach((t, i) => {
    const e = ref[i], want = {r0: e.r[0], r1: e.r[1], r2: e.r[2], 합: e.sum};
    for (const [k, v] of Object.entries(want)) { compared++; if (t.outputs[k] !== v) n++; }
    for (let c = 0; c < 3; c++) { const m = t.memory[`레지[${c}]`]; compared += 2; if (!m || m.현재 !== e.r[c]) n++; if (!m || m.다음 !== e.next[c]) n++; }
  });
  return {n, compared, ticks: r.ticks.length};
}
let fail = 0;
const good = mismatches('examples/options/memgroup.hwt');
console.log(`기억묶음 기준 구현 대조: ${good.ticks}틱 ${good.compared}건 어긋남 ${good.n}`);
if (good.n !== 0) fail++;
// 손으로 쓴 판과 출력·기억 칸이 틱마다 같다
const a = run('examples/options/memgroup.hwt'), b = run('examples/options/memgroup_manual.hwt');
let handDiff = Math.abs(a.ticks.length - b.ticks.length), handN = 0;
a.ticks.forEach((t, i) => { handN++; if (JSON.stringify([t.outputs, t.memory]) !== JSON.stringify([b.ticks[i].outputs, b.ticks[i].memory])) handDiff++; });
console.log(`손으로 쓴 판과 대조: ${handN}틱 어긋남 ${handDiff}`);
if (handDiff !== 0) fail++;
// 심은 결함: 대조가 어긋나야 한다
for (const f of ['planted/memgroup_bad_next', 'planted/memgroup_bad_reset']) {
  const m = mismatches(`examples/options/${f}.hwt`);
  const caught = m.n > 0;
  console.log(`심은 결함 ${f}: 어긋남 ${m.n}/${m.compared} -> ${caught ? '잡힘' : '못 잡음'}`);
  if (!caught) fail++;
}
// 오류 알림: 개수 불일치, 선언 없는 묶음, 이중 선언
const errCases = [
  ['개수 불일치', '기억묶음(q, 개수=2, 최소=0, 최대=3, 정수=참)\n묶음다음(q, 0)\n출력 "x" = q[0]\n', /식 수/],
  ['선언 없음', '묶음다음(q, 0, 0)\n', /기억묶음으로 선언되지/],
  ['이중 선언', '기억묶음(q, 개수=1)\n기억묶음(q, 개수=1)\n', /두 번 선언/],
  ['개수 빠짐', '기억묶음(q)\n', /개수/]
];
const os = require('node:os'), fs = require('node:fs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hwopt-'));
for (const [name, src, re] of errCases) {
  const f = path.join(dir, 'e.hwt'); fs.writeFileSync(f, src);
  let msg = null; try { HW.cmdCheck(f); } catch (e) { msg = e.message; }
  const ok = msg && re.test(msg);
  console.log(`오류 알림 ${name}: ${ok ? '통과' : '실패 ' + msg}`);
  if (!ok) fail++;
}
fs.rmSync(dir, {recursive: true, force: true});
console.log(fail === 0 ? '기억 칸 묶음 검사 통과' : `기억 칸 묶음 검사 실패 ${fail}`);
process.exit(fail === 0 ? 0 : 1);
