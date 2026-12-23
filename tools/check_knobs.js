#!/usr/bin/env node
'use strict';
// 손잡이(.hwt `손잡이 이름 = 기본값 [최소..최대]`) 검사. 바뀐 부분만 본다.
//   1 기본값이면 숫자를 직접 쓴 회로와 비트까지 같다  2 --knob 값이면 그 숫자를 직접 쓴 회로와 같다  3 표 계산식에서도 읽힌다
//   4 오류(범위 밖·거꾸로·없는 이름·두 번·정하기 충돌·안쪽 문장)  5 knobs 명령  6 crosscheck 가 knobs 인자로 같은 값을 넘긴다(어긋난 판은 잡힘)
//   7 손잡이를 안 쓰면 state 에 knobs 가 안 생김(기존 출력 그대로)
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), cp = require('node:child_process'), assert = require('node:assert/strict');
const L = require('./hw_lib.js'), HWT = require('./hwt.js');
const ROOT = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'knobs1215-'));
const hw = (...a) => { const r = cp.spawnSync('node', [path.join(__dirname, 'hw.js'), ...a], {encoding: 'utf8', env: {...process.env, OMP_NUM_THREADS: '1'}}); let json = null; try { json = JSON.parse(r.stdout); } catch (e) { /* 표 출력 */ } return {rc: r.status, out: r.stdout, json}; };
const write = (n, t) => { const f = path.join(tmp, n); fs.writeFileSync(f, t); return f; };
let n = 0, seq = 0; const ok = (name, fn) => { fn(); n++; console.log('통과 ' + name); };
const compileText = (text, knobs) => { HWT.knobOverrides = knobs || null; try { return L.compile(L.load(write('t' + (seq++) + '.hwt', text))); } finally { HWT.knobOverrides = null; } };
const stripBlock = c => JSON.stringify({parts: c.circuit.parts.map(p => { const q = {...p}; delete q.blockId; return q; }), cells: c.circuit.cells, outputs: c.circuit.outputs});
const errOf = (text, knobs) => { try { compileText(text, knobs); } catch (e) { return e.info || {message: e.message}; } return null; };

const BODY = lit => `정하기 d = 입력(d, 최소=0, 최대=60, 정수=참)
정하기 큼 = 크거나같다(d, ${lit.T})
정하기 힘 = 곱하기(d, ${lit.G})
정하기 높이 = 표(d, 반복 i = 0..60 -> 내림(i / ${lit.S}))
출력 켬 = 큼
출력 힘 = 힘
출력 높이 = 높이
`;
const KN = `손잡이 T = 10 [0..50] "문턱"\n손잡이 G = 2 [1..8]\n손잡이 S = 3 [1..10]\n`;
const withKnobs = KN + BODY({T: 'T', G: 'G', S: 'S'});
const literal = (t, g, s) => compileText(BODY({T: t, G: g, S: s}));

ok('1 기본값이면 숫자를 직접 쓴 회로와 같다(부품·칸·출력 비트까지)', () => {
  assert.equal(stripBlock(compileText(withKnobs)), stripBlock(literal(10, 2, 3)));
  const a = L.runCircuit(compileText(withKnobs).circuit, [{d: 0}, {d: 9}, {d: 10}, {d: 60}]), b = L.runCircuit(literal(10, 2, 3).circuit, [{d: 0}, {d: 9}, {d: 10}, {d: 60}]);
  assert.equal(JSON.stringify(a.ticks.map(t => t.bits)), JSON.stringify(b.ticks.map(t => t.bits)));
});
ok('2 값을 바꾸면 그 숫자를 직접 쓴 회로와 같고, 기본값과는 다르다', () => {
  const c = compileText(withKnobs, {T: 20, G: '3', S: 7});
  assert.equal(stripBlock(c), stripBlock(literal(20, 3, 7)));
  assert.notEqual(stripBlock(c), stripBlock(literal(10, 2, 3)));
});
ok('3 표 계산식(반복 ... -> 내림(i / S))에서도 손잡이 값이 읽힌다', () => {
  const run = (k) => L.runCircuit(compileText(withKnobs, k).circuit, Array.from({length: 61}, (_, d) => ({d}))).ticks.map(t => t.outputs.높이);
  for (const S of [1, 3, 7, 10]) assert.deepEqual(run({S}), Array.from({length: 61}, (_, d) => Math.floor(d / S)), 'S=' + S);
});
ok('4 오류: 범위 밖 기본값·거꾸로 범위·준 값 범위 밖·없는 이름·두 번·정하기 충돌·안쪽 문장·숫자 아님', () => {
  const X = '정하기 d = 입력(d, 최소=0, 최대=9, 정수=참)\n출력 o = d\n';
  assert.match(errOf('손잡이 A = 20 [0..10]\n' + X).message, /기본값 20 .* 범위 0\.\.10 밖/);
  assert.match(errOf('손잡이 A = 5 [10..0]\n' + X).message, /거꾸로/);
  assert.match(errOf('손잡이 A = 5 [0..10]\n' + X, {A: 11}).message, /준 값 11 .* 범위 0\.\.10 밖/);
  assert.match(errOf('손잡이 A = 5 [0..10]\n' + X, {A: 'x'}).message, /숫자가 아닙니다/);
  assert.match(errOf('손잡이 A = 5\n' + X, {B: 1}).message, /손잡이 'B' .* 없습니다 \(있는 것: A\)/);
  assert.match(errOf(X, {B: 1}).message, /손잡이가 없습니다/);
  assert.match(errOf('손잡이 A = 5\n손잡이 A = 6\n' + X).message, /두 번/);
  assert.match(errOf('손잡이 A = 5\n정하기 A = 입력(A, 최소=0, 최대=9)\n출력 o = A\n').message, /손잡이 이름이라 정하기로/);
  assert.match(errOf('상수 A = 5\n손잡이 A = 6\n' + X).message, /이미 상수/);
  assert.match(errOf('함수 f(a)\n손잡이 A = 5\n결과 $a\n끝\n' + X).message, /맨 바깥/);
  const e = errOf('손잡이 A = 5 [0..10]\n' + X, {A: 11}); assert.equal(e.line, 1);
});
ok('5 knobs 명령: 이름·기본값·범위·지금 값·설명·줄:칸을 JSON 으로 내고, --knob 값이 지금 값에 반영된다', () => {
  const f = write('kn.hwt', withKnobs);
  const r = hw('knobs', f, '--knob', 'T=20', '--knob', 'G=4,S=5');
  assert.equal(r.rc, 0); assert.equal(r.json.count, 3);
  assert.deepEqual(r.json.knobs.map(k => [k.name, k.default, k.min, k.max, k.value]), [['T', 10, 0, 50, 20], ['G', 2, 1, 8, 4], ['S', 3, 1, 10, 5]]);
  assert.equal(r.json.knobs[0].note, '문턱'); assert.equal(r.json.knobs[0].line, 1);
  assert.match(hw('knobs', f, '--표').out, /THRESH|T +\| 10/);
  assert.equal(hw('knobs', write('nk.hwt', BODY({T: 1, G: 1, S: 1}))).json.count, 0);
  assert.equal(hw('check', f, '--knob', 'T=99').rc, 1);   // 범위 밖은 모든 명령에서 막힘
  assert.equal(hw('check', f, '--knob', 'T').rc, 2);       // 이름=값 꼴이 아님
});
ok('6 crosscheck: 파이썬 판이 knobs 인자를 받으면 회로와 같은 값이 넘어간다(값을 바꿔도 100%, 값을 한쪽만 바꾼 판은 잡힘)', () => {
  const ex = path.join(ROOT, 'examples/knobs/knobs_demo.hwt'), ref = path.join(ROOT, 'examples/knobs/knobs_demo_ref.py') + ':ref';
  assert.equal(hw('crosscheck', ex, ref, '--n', '1500').json.matched, 1500);
  const r2 = hw('crosscheck', ex, ref, '--n', '1500', '--knob', 'THRESH=20,GAIN=3,STEP=7').json;
  assert.equal(r2.matched, 1500); assert.deepEqual(r2.knobs, {THRESH: 20, GAIN: 3, STEP: 7});
  // 파이썬 판이 손잡이를 안 받고 기본값을 박아 두면(= 세 곳을 따로 고치던 옛 방식) 값을 바꾼 순간 어긋남
  const stale = write('stale_ref.py', 'import math\ndef ref(inp):\n    d = int(inp["d"])\n    return {"켬": 1 if d >= 10 else 0, "힘": d * 2, "높이": math.floor(d / 3)}\n');
  assert.equal(hw('crosscheck', ex, stale + ':ref', '--n', '1500').json.matched, 1500);
  const r3 = hw('crosscheck', ex, stale + ':ref', '--n', '1500', '--knob', 'GAIN=3').json;
  assert.equal(r3.ok, false); assert.ok(r3.mismatched > 100);
});
ok('7 손잡이를 안 쓴 파일은 state 에 knobs 가 생기지 않고 출력이 그대로다', () => {
  const s = HWT.parse(BODY({T: 10, G: 2, S: 3})).state; assert.equal(s.knobs, undefined);
  for (const f of ['examples/hwt/toggle.hwt', 'examples/hwt/counter.hwt', 'examples/hwt/jump_table.hwt', 'examples/msx_style.hwt']) assert.equal(HWT.parse(fs.readFileSync(path.join(ROOT, f), 'utf8')).state.knobs, undefined, f);
  assert.equal(HWT.parse(withKnobs).state.knobs.length, 3);
});
fs.rmSync(tmp, {recursive: true, force: true});
console.log(`손잡이 검사 통과 ${n}/7`);
