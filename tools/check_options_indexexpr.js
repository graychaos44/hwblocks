#!/usr/bin/env node
'use strict';
// 서브 옵션 4: 번호 식 빼기(-)·나머지(%) 검사.
// ①예제(둥글게 읽기)를 기준 구현과 매 틱 대조. ②무작위 식 나무를 글자와 값으로 따로 만들어(글자는 .hwt 로 컴파일, 값은 기준 계산) 대조.
// ③범위 밖·0 으로 나머지는 컴파일 오류. ④심은 결함: 나머지를 JS 식(음수 유지)으로 계산한 기준 -> 어긋나야 통과.
// 나머지 규칙 = 항상 0 이상(수학 나머지), 뒤 수는 1 이상.
const path = require('node:path'), fs = require('node:fs'), os = require('node:os');
const HW = require('./hw.js'), ROOT = path.join(__dirname, '..');
let fail = 0;
const mod = (a, m) => ((a % m) + m) % m;
// ① 예제
function exampleMismatch(badMod) {
  const m = badMod ? ((a, b) => a % b) : mod;
  const r = HW.cmdRun(path.join(ROOT, 'examples/options/indexexpr.hwt'), {});
  let n = 0, compared = 0;
  for (const t of r.ticks) {
    const x = t.input;
    for (let i = 0; i < 6; i++) {
      const kk = ((i * 5 - 1) % 6 + 6) % 6; // 기준: 건너 칸 번호
      const want = {['앞차' + i]: x[i] - x[mod(i - 1 + 6, 6)], ['건너' + i]: x[badMod ? Math.abs(m(i * 5 - 1, 6)) : kk]};
      for (const [k, v] of Object.entries(want)) { compared++; if (t.outputs[k] !== v) n++; }
    }
    compared += 2; if (t.outputs.끝0 !== x[5]) n++; if (t.outputs.끝5 !== x[0]) n++;
  }
  return {n, compared, ticks: r.ticks.length};
}
const ex = exampleMismatch(false);
console.log(`예제 기준 구현 대조: ${ex.ticks}틱 ${ex.compared}건 어긋남 ${ex.n}`);
if (ex.n) fail++;
// ② 무작위 식 나무
let seed = 12345; const rnd = n => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >>> 8) % n; };
function tree(d) {
  if (d === 0 || rnd(4) === 0) return rnd(3) === 0 ? {v: 'i', t: 'i'} : {n: rnd(20)};
  const op = ['+', '-', '*', '%'][rnd(4)], a = tree(d - 1);
  let b = tree(d - 1); if (op === '%') b = {n: 1 + rnd(9)};
  return {op, a, b};
}
const text = t => t.op ? `(${text(t.a)}${t.op}${text(t.b)})` : t.v ? 'i' : String(t.n);
function val(t, i, o) {
  if (!t.op) return t.v ? i : t.n;
  const a = val(t.a, i, o), b = val(t.b, i, o);
  if (t.op === '+') return a + b; if (t.op === '*') return a * b;
  if (t.op === '-') return a - b;
  return o.badMod ? a % b : mod(a, b);
}
const trees = Array.from({length: 150}, () => tree(3));
function exprRun(badMod) {
  let n = 0, compared = 0;
  for (let s = 0; s < trees.length; s += 25) {
    const part = trees.slice(s, s + 25);
    // 한 파일에 25개 식 x 반복 i = -3..4 (정수식은 번호식이라 반복 변수 i 를 쓴다). 출력은 반복 안에서 못 내니 정하기 + 아래에서 읽기.
    const lines = ['제목 "번호 식 무작위"', '반복 i = -3..4'];
    part.forEach((t, k) => lines.push(`  정하기 v${k}[i+3] = 정수식(${text(t)})`));
    lines.push('끝');
    part.forEach((t, k) => { for (let i = -3; i <= 4; i++) lines.push(`출력 "e${k}_${i + 3}" = v${k}[${i + 3}]`); });
    lines.push('틱 []');
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hwidx-')), 'x.hwt'); fs.writeFileSync(f, lines.join('\n') + '\n');
    let r;
    try { r = HW.cmdRun(f, {}); } catch (e) { n += part.length * 8; compared += part.length * 8; continue; }
    part.forEach((t, k) => { for (let i = -3; i <= 4; i++) { compared++; if (r.ticks[0].outputs[`e${k}_${i + 3}`] !== val(t, i, {badMod})) n++; } });
    fs.rmSync(path.dirname(f), {recursive: true, force: true});
  }
  return {n, compared};
}
const rr = exprRun(false);
console.log(`무작위 번호 식 ${trees.length}개 x 8값 기준 대조: ${rr.compared}건 어긋남 ${rr.n}`);
if (rr.n) fail++;
// ③ 오류
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hwidxe-'));
const errCases = [
  ['나머지 0', '입력묶음(판, 1, 3)\n정하기 x = 칸읽기(판, 0, 2%0)\n출력 "o" = x\n', /나머지/],
  ['나머지 음수', '입력묶음(판, 1, 3)\n정하기 x = 칸읽기(판, 0, 2%(0-3))\n출력 "o" = x\n', /나머지/],
  ['빼기로 범위 밖(0-1)', '입력묶음(판, 1, 3)\n정하기 x = 칸읽기(판, 0, 0-1)\n출력 "o" = x\n', /범위/],
  ['반복에서 i-1 이 -1', '입력묶음(판, 1, 3)\n반복 i = 0..2\n  정하기 y[i] = 칸읽기(판, 0, i-1)\n끝\n출력 "o" = y[0]\n', /범위/],
  ['나머지 결과도 칸 수 이상', '입력묶음(판, 1, 3)\n정하기 x = 칸읽기(판, 0, 8%5)\n출력 "o" = x\n', /범위/],
  ['이름 번호 범위 밖', '정하기 q[1] = 수(1)\n출력 "o" = q[3-3]\n', /먼저 이름을 정해/],
  ['쓸 수 없는 기호 /', '입력묶음(판, 1, 3)\n정하기 x = 칸읽기(판, 0, 4/2)\n출력 "o" = x\n', /번호 식/]
];
let errOk = 0;
for (const [name, src, re] of errCases) {
  const f = path.join(dir, 'e.hwt'); fs.writeFileSync(f, src);
  let msg = null; try { HW.cmdCheck(f); } catch (e) { msg = e.message; }
  const ok = msg && re.test(msg); if (ok) errOk++; else { fail++; console.log(`  오류 알림 실패: ${name} -> ${msg}`); }
}
console.log(`범위 밖·0 나머지 컴파일 오류: ${errOk}/${errCases.length}`);
fs.rmSync(dir, {recursive: true, force: true});
// ④ 심은 결함
const bx = exampleMismatch(true), br = exprRun(true);
console.log(`심은 결함(나머지를 음수 유지로 계산한 기준): 예제 어긋남 ${bx.n}/${bx.compared}, 무작위 ${br.n}/${br.compared} -> ${bx.n > 0 && br.n > 0 ? '잡힘' : '못 잡음'}`);
if (!(bx.n > 0 && br.n > 0)) fail++;
console.log(fail === 0 ? '번호 식 빼기 나머지 검사 통과' : `번호 식 빼기 나머지 검사 실패 ${fail}`);
process.exit(fail === 0 ? 0 : 1);
