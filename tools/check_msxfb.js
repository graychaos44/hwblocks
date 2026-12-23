#!/usr/bin/env node
'use strict';
// 메탈슬러그 회로 작업자 피드백 4건(12-12) 검사. 바뀐 부분만 본다. 결과 파일은 임시 폴더에만 쓴다.
//   1 표 반복 문법(상수 · 표(번호, 반복 i=a..b -> 계산식))  2 crosscheck 명령  3 조건이 막아 주는 빼기 포화 무경고  4 내림(a)
// 실행: node tools/check_msxfb.js   (무거운 일 없음, 파이썬은 crosscheck 시험에만 씀)
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), cp = require('node:child_process'), assert = require('node:assert/strict');
const ROOT = path.join(__dirname, '..');
const L = require('./hw_lib.js'), HWT = require('./hwt.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'msxfb12-'));
const hw = (...a) => { const r = cp.spawnSync('node', [path.join(__dirname, 'hw.js'), ...a], {encoding: 'utf8', env: {...process.env, OMP_NUM_THREADS: '1'}}); return {rc: r.status, out: r.stdout, err: r.stderr, json: (() => { try { return JSON.parse(r.stdout); } catch (e) { return null; } })()}; };
const write = (n, t) => { const f = path.join(tmp, n); fs.writeFileSync(f, t); return f; };
let n = 0, seq = 0; const ok = (name, fn) => { fn(); n++; console.log('통과 ' + name); };
const compileText = text => L.compile(L.load(write('t' + (seq++) + '.hwt', text)));
const outputsOf = (c, ticks) => L.runCircuit(c.circuit, ticks).ticks.map(t => ({...t.outputs}));
const stripBlock = c => JSON.stringify({parts: c.circuit.parts.map(p => { const q = {...p}; delete q.blockId; return q; }), cells: c.circuit.cells, outputs: c.circuit.outputs});
const errOf = text => { try { compileText(text); } catch (e) { return e.info || {message: e.message}; } return null; };
const f32 = Math.fround;

// ======================================================================== 1) 상수 · 표 반복
const tableOf = (xs, text) => outputsOf(compileText(text), xs.map(x => ({x}))).map(o => o.t);
const X = 'x = 입력(x, 최소=-1, 최대=130, 정수=참)';
ok('1 표 반복: 손으로 쓴 표와 회로가 같고, 121칸 표가 독립 계산과 칸마다 같다', () => {
  const hand = compileText(`정하기 ${X}\n출력 t = 표(x, 1, 2, 5, 10, 17)\n`), gen = compileText(`정하기 ${X}\n출력 t = 표(x, 반복 i = 0..4 -> i*i + 1)\n`);
  assert.equal(stripBlock(gen), stripBlock(hand));
  const want = Array.from({length: 121}, (_, i) => (i * 37 + 11) % 101 - Math.floor(i / 7));
  const xs = Array.from({length: 123}, (_, i) => i - 1); // -1 과 121 은 끝값으로 붙들림
  const got = tableOf(xs, `정하기 ${X}\n출력 t = 표(x, 반복 i = 0..120 -> (i*37 + 11) % 101 - 내림(i/7))\n`);
  xs.forEach((x, k) => assert.equal(got[k], want[Math.min(120, Math.max(0, x))], 'x=' + x));
  assert.equal(compileText(`정하기 ${X}\n출력 t = 표(x, 반복 i = 0..120 -> i)\n`).program.ops.length > 0, true);
});
ok('1 표 반복: 낱칸·반복을 섞어 쓰고 상수 목록·이름·반복 목록·구간 함수·고르기(느린 계산)가 된다', () => {
  const src = `상수 Y = [0, 10, 18, 26]
상수 B = 4
상수 SQ = 반복 j = 0..5 -> j*j
정하기 ${X}
출력 t = 표(x, -7, 반복 d = 1..4 -> 구간최소(k, 0, 9, 절댓값(B*k - d*3) < 6, 고르기(k < 길이(Y), Y[k], 99)), 반복 e = 0..1 -> SQ[e+4] + 길이(SQ), -8)
`;
  // 독립 기준: 같은 식을 자바스크립트로
  const ref = [-7];
  for (let d = 1; d <= 4; d++) { let m = null; for (let k = 0; k <= 9; k++) if (Math.abs(4 * k - d * 3) < 6) { const v = k < 4 ? [0, 10, 18, 26][k] : 99; if (m === null || v < m) m = v; } ref.push(m); }
  for (let e = 0; e <= 1; e++) ref.push((e + 4) ** 2 + 6);
  ref.push(-8);
  assert.deepEqual(tableOf(ref.map((_, i) => i), src), ref);
  const c = compileText(src); assert.equal(c.circuit.parts.filter(p => p.op === 'index').length, 1);
});
ok('1 표 반복: 계산 규칙(우선순위·나머지·비교·i-1 붙여 쓰기·함수 이름)이 독립 계산과 같다', () => {
  const body = '반복 i = 0..9 -> i-1 + 2*i%4 + (i >= 5) + (i != 3)*10 + 최대(i, 6) - 최소(i, 2, 8) + 절댓값(i-5) + 올림(i/4) + 나머지(-i, 3) + 고르기(i == 2, 100, 0) + 구간합(k, 0, i, k % 2 == 0, k) + 구간개수(k, 0, i, k > 2) + 구간최대(k, 0, i, 1, k, 0)';
  const f = i => (i - 1) + 2 * i % 4 + (i >= 5 ? 1 : 0) + (i !== 3 ? 1 : 0) * 10 + Math.max(i, 6) - Math.min(i, 2, 8) + Math.abs(i - 5) + Math.ceil(i / 4) + ((-i % 3) + 3) % 3 + (i === 2 ? 100 : 0)
    + (() => { let s = 0; for (let k = 0; k <= i; k++) if (k % 2 === 0) s += k; return s; })() + Math.max(0, i - 2) + i;
  assert.deepEqual(tableOf(Array.from({length: 10}, (_, i) => i), `정하기 x = 입력(x, 최소=0, 최대=9, 정수=참)\n출력 t = 표(x, ${body})\n`), Array.from({length: 10}, (_, i) => f(i)));
});
ok('1 표 반복: 파이썬 생성기가 만든 점프 회로(jump1/gen_jump.py, 246)와 새 문법 회로가 부품 하나까지 같다', () => {
  const a = L.compile(L.load(path.join(__dirname, 'fixtures/jump_part_gen.hwt'))), b = L.compile(L.load(path.join(ROOT, 'examples/hwt/jump_table.hwt')));
  assert.equal(stripBlock(a), stripBlock(b));
  assert.equal(a.circuit.parts.length, b.circuit.parts.length);
  const t = a.circuit.parts.filter(p => p.op === 'index'); assert.equal(t.length, 2); assert.ok(t.every(p => p.candidates.length === 48));
});
ok('1 표 반복: 글 왕복(.hwt -> 블록 JSON -> .hwt)은 펼친 표가 되고 회로가 같다', () => {
  const f = write('tb.hwt', `상수 A = 3\n정하기 ${X}\n출력 t = 표(x, 반복 i = 0..5 -> A*i - 1)\n`), j = path.join(tmp, 'tb.json'), t2 = path.join(tmp, 'tb2.hwt');
  assert.equal(hw('convert', f, '-o', j).rc, 0); assert.equal(hw('convert', j, '-o', t2).rc, 0);
  const text2 = fs.readFileSync(t2, 'utf8'); assert.match(text2, /표\(x, -1, 2, 5, 8, 11, 14\)/);
  assert.equal(stripBlock(L.compile(L.load(t2))), stripBlock(L.compile(L.load(f))));
  assert.equal(hw('check', t2).rc, 0);
});
ok('1 표 반복: 오류는 줄:칸과 함께 한글로(모르는 이름·목록 범위 밖·빈 구간·거꾸로 범위·0 나누기·상수 두 번·인자 수)', () => {
  const at = (body, pre = '') => { const e = errOf(`${pre}정하기 ${X}\n출력 t = 표(x, ${body})\n`); assert.ok(e, body); return e; };
  let e = at('반복 i = 0..3 -> Q[i]'); assert.match(e.message, /모르는 이름 'Q'/); assert.equal(e.line, 2);
  e = at('반복 i = 0..4 -> Y[i]', '상수 Y = [1, 2, 3]\n'); assert.match(e.message, /Y\[3\] 은 범위 밖입니다 \(번호 0\.\.2\)/); assert.equal(e.line, 3);
  e = at('반복 i = 0..3 -> 구간최소(k, 0, 5, k > 9, k)'); assert.match(e.message, /조건이 맞는 칸이 하나도 없습니다/);
  assert.equal(tableOf([0, 1], `정하기 ${X}\n출력 t = 표(x, 반복 i = 0..1 -> 구간최소(k, 0, 5, k > 9, k, 77))\n`)[1], 77);
  e = at('반복 i = 5..2 -> i'); assert.match(e.message, /거꾸로/);
  e = at('반복 i = 0..2 -> 1/(i-1)'); assert.match(e.message, /0 으로 나눌 수 없습니다/);
  e = at('반복 i = 0..2 -> i', '상수 Z = 1\n상수 Z = 2\n'); assert.match(e.message, /상수 'Z' 을\(를\) 두 번 정했습니다/);
  e = at('반복 i = 0..2 -> 절댓값(i, 1)'); assert.match(e.message, /절댓값 인자는 1개입니다/);
  e = at('반복 i = 0..2 -> 없는함수(i)'); assert.match(e.message, /모르는 함수 '없는함수'/);
  e = at('반복 i = 0..200000 -> i'); assert.match(e.message, /100000 칸을 넘습니다/);
  e = at('반복 i = 0..2 ->'); assert.match(e.message, /계산식이 필요합니다/);
  e = at('반복 i = 0..2 -> Y', '상수 Y = [1, 2]\n'); assert.match(e.message, /숫자가 아닙니다/);
});
ok('1 표 반복: 이름이 상수 인 입력 칸도 그대로 쓸 수 있고(문장 `상수` 와 충돌 없음), 반복 꼴이 아니면 예전처럼 이름 읽기로 본다', () => {
  const c = compileText('정하기 상수 = 입력(상수, 최소=0, 최대=3, 정수=참)\n출력 상수2 = 표(상수, 5, 6, 7, 8)\n');
  assert.deepEqual(outputsOf(c, [0, 2, 3].map(v => ({상수: v}))).map(o => o.상수2), [5, 7, 8]);
  assert.ok(errOf('정하기 x = 입력(x, 최소=0, 최대=3, 정수=참)\n출력 t = 표(x, 반복, 1)\n'), '없는 이름 반복 읽기는 예전처럼 컴파일 오류');
});

// ======================================================================== 2) crosscheck
const JUMP = path.join(ROOT, 'examples/hwt/jump_table.hwt'), JREF = path.join(ROOT, 'examples/hwt/jump_ref.py') + ':circuit_ref';
const cross = (hwt, ref, ...rest) => hw('crosscheck', hwt, ref, ...rest);
ok('2 crosscheck: 점프 회로가 파이썬 판(jump_ref.py)과 10000/10000 일치, 도구가 입력 순서·f32 를 맞춤(기억 칸 잠금까지 이어서 비교)', () => {
  const r = cross(JUMP, JREF, '--n', '10000', '--edge', '999,14,15,46,47');
  assert.equal(r.rc, 0, r.out + r.err); assert.equal(r.json.matched, 10000); assert.equal(r.json.matchPercent, 100);
  assert.deepEqual(r.json.compared, ['점프', '점프조건', '점프잠금']); assert.deepEqual(r.json.notCompared, []);
  assert.ok(r.json.perName.점프잠금.distinct >= 20, '기억 칸 잠금이 여러 값을 지나가야 함(판별력)');
  assert.ok(r.json.perName.점프조건.topShare < 0.99);
});
ok('2 crosscheck: 상수 하나를 바꾼 회로(높이표 적 폭 14->15, 점프 높이 변형)는 어긋남으로 잡히고 종료 코드 1, 예에 틱·입력·두 쪽 값', () => {
  const src = fs.readFileSync(JUMP, 'utf8');
  for (const [from, to] of [['상수 WH_E = 14', '상수 WH_E = 15'], ['출력 점프 = 그리고(점프조건, 같다(잠금, 0))', '출력 점프 = 점프조건'], ['고르기(점프조건, 26, 0)', '고르기(점프조건, 25, 0)']]) {
    assert.ok(src.includes(from), from);
    const r = cross(write('mut' + (seq++) + '.hwt', src.replace(from, to)), JREF, '--n', '10000', '--edge', '999,14,15,46,47');
    assert.equal(r.rc, 1, from); assert.ok(r.json.mismatched > 0 && r.json.matchPercent < 100, from);
    const e = r.json.examples[0]; assert.ok(e.tick >= 1 && e.input && Object.values(e.diffs)[0].ref !== undefined, JSON.stringify(e));
  }
});
const refDir = tmp;
const wref = (name, code) => { write(name, code); return path.join(refDir, name); };
ok('2 crosscheck: f32 로 맞춘 입력이 두 쪽에 똑같이 들어간다(0.1 같은 값), 같은 시드는 같은 결과, 다른 시드는 다른 입력', () => {
  const hwt = write('id.hwt', '정하기 x = 입력(x, 최소=-100, 최대=100)\n출력 y = x\n출력 s = 크다(x, 0.1)\n');
  const ref = wref('id_ref.py', 'import struct\ndef f(inp):\n    x = inp["x"]\n    assert struct.unpack("f", struct.pack("f", x))[0] == x, "f32 아님"\n    return {"y": x, "s": 1 if x > struct.unpack("f", struct.pack("f", 0.1))[0] else 0}\n');
  const a = cross(hwt, ref + ':f', '--n', '3000', '--seed', '5'), b = cross(hwt, ref + ':f', '--n', '3000', '--seed', '5');
  assert.equal(a.rc, 0, a.out + a.err); assert.equal(a.json.matched, 3000); assert.equal(a.out, b.out);
  // 파이썬 판이 double 0.1 을 그대로 쓰면 f32(0.1) 바로 옆 값에서 어긋남 = 도구의 경계값 섞기가 그것을 잡는다
  const refD = wref('id_ref2.py', 'def f(inp):\n    return {"y": inp["x"], "s": 1 if inp["x"] > 0.1 else 0}\n');
  const d = cross(hwt, refD + ':f', '--n', '20000', '--edge', '0.1');
  assert.equal(d.rc, 1); assert.ok(d.json.perName.s.mismatches > 0 && d.json.perName.y.mismatches === 0, JSON.stringify(d.json.perName));
});
ok('2 crosscheck: 기억 칸(잠금 같은 상태)은 파이썬 판이 state 로 이어 굴리고, 기억 칸 이름으로 돌려주면 그 칸도 비교한다, 목록으로 돌려줘도 됨', () => {
  const hwt = write('cnt.hwt', '정하기 더 = 입력(더, 최소=0, 최대=1, 정수=참)\n정하기 합 = 기억(합, 최소=0, 최대=9, 정수=참)\n기억(합, 최소=0, 최대=9, 정수=참, 다음=고르기(더, 고르기(작다(합, 9), 더하기(합, 1), 0), 합))\n출력 값 = 합\n');
  const ref = wref('cnt_ref.py', 'def f(inp, state):\n    s = state.get("s", 0)\n    nxt = ((s + 1) if s < 9 else 0) if inp["더"] else s\n    state["s"] = nxt\n    return {"값": s, "합": s}\n');
  const r = cross(hwt, ref + ':f', '--n', '2000'); assert.equal(r.rc, 0, r.out); assert.deepEqual(r.json.compared, ['값', '합']);
  const lst = wref('cnt_ref2.py', 'S = [0]\ndef g(inp):\n    s = S[0]\n    S[0] = ((s + 1) if s < 9 else 0) if inp["더"] else s\n    return [s]\n');
  assert.equal(cross(hwt, lst + ':g', '--n', '500').rc, 0);
  const wrong = wref('cnt_ref3.py', 'def f(inp, state):\n    s = state.get("s", 0)\n    state["s"] = (s + 1) % 9 if inp["더"] else s\n    return {"합": s}\n');
  const w = cross(hwt, wrong + ':f', '--n', '2000'); assert.equal(w.rc, 1); assert.ok(w.json.mismatched > 0);
});
ok('2 crosscheck: 쓰는 법·파일·이름 오류는 말로 알려 준다(종료 코드 2 쓰는 법 / 1 실행), 출력 하나가 거의 상수면 판별력 주의', () => {
  const hwt = write('c0.hwt', '정하기 x = 입력(x, 최소=0, 최대=3, 정수=참)\n출력 y = x\n출력 z = 0\n');
  assert.equal(hw('crosscheck', hwt).rc, 2);
  const noColon = hw('crosscheck', hwt, 'ref.py'); assert.equal(noColon.rc, 2); assert.match(noColon.json.error.message, /<ref\.py>:<함수이름>/);
  assert.equal(hw('crosscheck', hwt, 'x.py:f', '--n', '0').rc, 2);
  const nofile = hw('crosscheck', hwt, path.join(tmp, '없는.py') + ':f'); assert.equal(nofile.rc, 1); assert.match(nofile.json.error.message, /파이썬 판 파일이 없습니다/);
  const nofn = hw('crosscheck', hwt, wref('r1.py', 'def f(inp):\n    return {"y": 0}\n') + ':g'); assert.equal(nofn.rc, 1); assert.match(nofn.json.error.message, /has no attribute 'g'/);
  const unk = hw('crosscheck', hwt, wref('r2.py', 'def f(inp):\n    return {"q": 0}\n') + ':f'); assert.equal(unk.rc, 1); assert.match(unk.json.error.message, /이름 q 이\(가\) 회로의 출력·기억 칸에 없습니다/);
  const boom = hw('crosscheck', hwt, wref('r3.py', 'def f(inp):\n    return {"y": 1 / (inp["x"] - 3)}\n') + ':f', '--n', '300'); assert.equal(boom.rc, 1); assert.match(boom.json.error.message, /틱 \d+ 입력 .* 파이썬 판이 실패/);
  const half = hw('crosscheck', hwt, wref('r4.py', 'def f(inp):\n    return {"y": inp["x"], "z": 0}\n') + ':f', '--n', '500'); assert.equal(half.rc, 0);
  assert.ok(half.json.warnings && /'z'/.test(half.json.warnings.join()), '상수 출력은 판별력 주의');
  const part = hw('crosscheck', hwt, wref('r5.py', 'def f(inp):\n    return {"y": inp["x"]}\n') + ':f', '--n', '500'); assert.deepEqual(part.json.notCompared, ['z']);
});
ok('2 crosscheck: --표 는 표 하나, --tol 은 실수 오차 허용, 입력 범위·정수 격자를 지킨다(범위 밖 값을 만들지 않음)', () => {
  const hwt = write('rng.hwt', '정하기 a = 입력(a, 최소=-3, 최대=7, 정수=참)\n정하기 b = 입력(b, 최소=0.5, 최대=2.5, 처음=1)\n출력 s = 더하기(a, b)\n');
  const ref = wref('rng_ref.py', 'def f(inp):\n    a, b = inp["a"], inp["b"]\n    assert a == int(a) and -3 <= a <= 7, a\n    assert 0.5 <= b <= 2.5, b\n    return {"s": a + b}\n');
  const t = hw('crosscheck', hwt, ref + ':f', '--n', '2000', '--표'); assert.equal(t.rc, 0, t.out + t.err); assert.match(t.out, /통과: 일치 2000\/2000 = 100%/);
  const tol = hw('crosscheck', hwt, wref('rng_ref2.py', 'def f(inp):\n    return {"s": inp["a"] + inp["b"] + 1e-7}\n') + ':f', '--n', '500', '--tol', '1e-5'); assert.equal(tol.rc, 0);
  assert.equal(hw('crosscheck', hwt, wref('rng_ref3.py', 'def f(inp):\n    return {"s": inp["a"] + inp["b"] + 1e-7}\n') + ':f', '--n', '500').rc, 1);
});

// ======================================================================== 3) 조건이 막아 주는 빼기·같지 않다 꼴의 범위 자르기 경고
const LOCK = next => `정하기 j = 입력(j, 최소=0, 최대=1, 정수=참)\n정하기 잠금 = 기억(잠금, 최소=0, 최대=26, 정수=참)\n기억(잠금, 최소=0, 최대=26, 정수=참, 다음=${next})\n출력 o = 잠금\n`;
const clipInfo = (file) => { const r = hw('check', file), v = hw('review', file); return {rc: r.rc, warn: r.json.warnings.length, proven: r.json.stats.clippedProven || 0, clipped: r.json.stats.clippedConnections, review: (v.json.findings || []).filter(f => f.kind === '범위 자르기').length, adapters: r.json.adapters}; };
const SAFE = [
  '고르기(크다(잠금, 0), 빼기(잠금, 1), 고르기(j, 26, 0))',        // 보고된 꼴: 크다 + 빼기 + 안쪽 고르기
  '고르기(크다(잠금, 0), 빼기(잠금, 1), 0)',
  '고르기(같다(잠금, 0), 0, 빼기(잠금, 1))',                          // 같지 않다 쪽 가지(끝값 0 을 건너뜀)
  '고르기(아니다(같다(잠금, 0)), 빼기(잠금, 1), 0)',
  '고르기(다르다(잠금, 0), 빼기(잠금, 1), 0)',
  '고르기(크다(1, 잠금), 0, 빼기(잠금, 1))',                          // 상수가 왼쪽
  '고르기(또는(작다(잠금, 1), j), 잠금, 빼기(잠금, 1))',              // 또는 이 거짓이면 두 쪽 다 거짓
  '고르기(같다(잠금, 26), 0, 더하기(잠금, 1))',                       // 위쪽 끝값을 건너뛰는 더하기
  '고르기(그리고(크다(잠금, 0), j), 빼기(잠금, 1), 잠금)',
  '고르기(크다(잠금, 0), 가중합(잠금, 편향=-1), 0)'
];
const UNSAFE = ['빼기(잠금, 1)', '고르기(같다(잠금, 3), 0, 빼기(잠금, 1))', '고르기(같다(잠금, 25), 0, 더하기(잠금, 1))', '고르기(j, 25, 고르기(크다(잠금, 0), 빼기(잠금, 2), 0))', '고르기(작다(잠금, 26), 더하기(잠금, 2), 잠금)', '고르기(또는(크다(잠금, 0), j), 빼기(잠금, 1), 0)'];
ok('3 범위 자르기: 조건이 막아 주는 꼴 10가지는 경고 0 · check 통계에 증명됨 1 · review 에도 없음, 회로는 그대로(자르기 1)', () => {
  for (const nx of SAFE) { const i = clipInfo(write('s' + (seq++) + '.hwt', LOCK(nx))); assert.deepEqual([i.rc, i.warn, i.proven, i.clipped, i.review], [0, 0, 1, 1, 0], nx); assert.equal(i.adapters.filter(a => a.proven).length, 1, nx); }
});
ok('3 범위 자르기: 정말 넘치는 꼴 6가지는 예전처럼 경고(증명됨 표시 없음)', () => {
  for (const nx of UNSAFE) { const i = clipInfo(write('u' + (seq++) + '.hwt', LOCK(nx))); assert.deepEqual([i.warn, i.proven, i.review > 0], [1, 0, true], nx); }
});
const observed = nx => {   // 무작위 입력 4000틱(점프조건 20%)을 실제로 돌려 자르기가 값을 바꾼 틱 수를 센다(증명과 따로 보는 독립 관측)
  const c = L.compile(L.load(write('o' + (seq++) + '.hwt', LOCK(nx))), {ids: true});
  let s = 99; const rnd = () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return s / 4294967296; };
  c.circuit.inputs = Array.from({length: 4000}, () => ({j: rnd() < 0.2 ? 1 : 0}));
  return L.observeClips(c, {}).find(Boolean);
};
ok('3 범위 자르기: 증명된 10꼴은 거짓 증명이 아니다 - 4000틱을 실제로 돌려도 잘린 틱 0, 대조로 정말 넘치는 꼴은 잘린 틱이 있다', () => {
  for (const nx of SAFE) { const o = observed(nx); assert.ok(o && o.ticks === 4000 && o.clippedTicks === 0, `${nx}: ${JSON.stringify(o)}`); }
  for (const nx of ['빼기(잠금, 1)', '고르기(같다(잠금, 3), 0, 빼기(잠금, 1))', '고르기(j, 25, 고르기(크다(잠금, 0), 빼기(잠금, 2), 0))']) { const o = observed(nx); assert.ok(o && o.clippedTicks > 0, `${nx}: ${JSON.stringify(o)}`); }
});
ok('3 범위 자르기: 12-11 점프 부품(파이썬 생성기판·새 문법판)의 잠금 꼴이 경고 없이 통과', () => {
  for (const f of [path.join(__dirname, 'fixtures/jump_part_gen.hwt'), JUMP]) { const r = hw('check', f); assert.equal(r.rc, 0); assert.deepEqual([r.json.warnings.length, r.json.stats.clippedProven], [0, 1], f); }
  const t = hw('check', JUMP, '--표').out; assert.match(t, /\[증명됨: 조건이 막아 줘서 받는 범위 안, 경고 아님\]/);
});

// ======================================================================== 4) 내림(a)
ok('4 내림: 독립 기준(Math.floor) 과 -2^23..2^23 에서 비트까지 같다(음수·반 칸·f32 바로 옆 값 포함)', () => {
  const c = compileText('정하기 x = 입력(x, 최소=-8388607, 최대=8388607, 처음=0)\n출력 f = 내림(x)\n');
  const vals = [0, -0, 0.5, -0.5, 1.5, -1.5, 2.5, -2.5, 3.5, 2.9999998, -2.0000002, 0.99999994, -0.99999994, 1e-7, -1e-7, 8388607, -8388607, 8388606.5, -8388606.5, 4194303.75, -4194303.75, 1234567.5, -1234567.5];
  for (let i = -3000; i <= 3000; i++) vals.push(i / 8);
  let s = 12345; const rnd = () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return s / 4294967296; };
  for (let i = 0; i < 4000; i++) vals.push((rnd() * 2 - 1) * (i % 3 === 0 ? 8388607 : i % 3 === 1 ? 1000 : 10));
  const xs = vals.map(v => f32(v)), out = outputsOf(c, xs.map(x => ({x})));
  let bad = 0; out.forEach((o, i) => { if (!(o.f === Math.floor(xs[i]))) { bad++; if (bad < 4) console.log('  어긋남', xs[i], o.f, Math.floor(xs[i])); } });
  assert.equal(bad, 0); assert.ok(xs.length > 10000);
});
ok('4 내림: 정수 입력은 그대로, 표 번호·가중합·함수 안에서도 쓰인다, .hwt 왕복 뒤 같은 회로', () => {
  const c = compileText('정하기 x = 입력(x, 최소=-10, 최대=10, 정수=참)\n출력 f = 내림(x)\n');
  assert.deepEqual(outputsOf(c, [-10, -3, 0, 7, 10].map(x => ({x}))).map(o => o.f), [-10, -3, 0, 7, 10]);
  const t = compileText('정하기 x = 입력(x, 최소=0, 최대=4)\n출력 o = 표(내림(x), 10, 20, 30, 40, 50)\n출력 w = 가중합(2*내림(x), 편향=1)\n');
  assert.deepEqual(outputsOf(t, [0, 0.9, 1, 2.5, 3.99, 4].map(x => ({x}))).map(o => [o.o, o.w]), [[10, 1], [10, 1], [20, 3], [30, 5], [40, 7], [50, 9]]);
  const f = write('fl.hwt', '함수 하나(v)\n  결과 내림($v)\n끝\n정하기 x = 입력(x, 최소=-5, 최대=5)\n출력 y = 호출(하나, 더하기(x, 0.25))\n');
  assert.deepEqual(outputsOf(L.compile(L.load(f)), [-5, -2.3, 0, 4.9].map(x => ({x}))).map(o => o.y), [-5, -3, 0, 5]);
  const j = path.join(tmp, 'fl.blocks.json'), t2 = path.join(tmp, 'fl2.hwt');
  assert.equal(hw('convert', f, '-o', j).rc, 0); assert.equal(hw('convert', j, '-o', t2).rc, 0);
  assert.equal(stripBlock(L.compile(L.load(t2))), stripBlock(L.compile(L.load(f))));
});
ok('4 내림: 인자 수가 틀리면 줄:칸 오류, 맞으면 컴파일 통과', () => {
  const r = hw('check', write('flbad.hwt', '정하기 x = 입력(x, 최소=0, 최대=1)\n출력 o = 내림(x, 2)\n'));
  assert.equal(r.rc, 1); assert.match(r.json.error.message, /'내림' 에 인자가 너무 많습니다/); assert.equal(r.json.error.line, 2);
  assert.equal(hw('check', write('flalias.hwt', '정하기 x = 입력(x, 최소=0, 최대=1)\n출력 o = 내림(x)\n')).rc, 0);
});

// ======================================================================== 5) 제곱근(a) · 나눗셈(a, b)
const rng = seed => { let s = seed; return () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return s / 4294967296; }; };
const logUniform = (r, lo, hi) => Math.exp(Math.log(lo) + r() * (Math.log(hi) - Math.log(lo)));
ok('5 제곱근: 아래..위 에서 Math.sqrt 와 상대오차 5e-7 이내(기본 범위 0.0625..4096, 정수 0..20000 전부 + 무작위), 0 은 0, 위 넘으면 sqrt(위)', () => {
  const c = compileText('정하기 x = 입력(x, 최소=0, 최대=100000)\n출력 r = 제곱근(x)\n'), r = rng(7);
  const xs = [0, 0.0625, 0.25, 1, 4, 16, 64, 256, 1024, 4096, 4095.9998, 3.9999998, 4.0000005];
  for (let i = 1; i <= 20000; i++) xs.push(i / 4);
  for (let i = 0; i < 6000; i++) xs.push(f32(logUniform(r, 0.0625, 4096)));
  const out = outputsOf(c, xs.map(x => ({x})));
  let worst = 0;
  xs.forEach((x, i) => { if (x < 0.0625 || x > 4096) return; const want = Math.sqrt(x), e = want === 0 ? Math.abs(out[i].r) : Math.abs(out[i].r - want) / want; worst = Math.max(worst, e); assert.ok(e < 5e-7, `x=${x} ${out[i].r} ${want}`); });
  assert.equal(out[0].r, 0); assert.ok(worst > 1e-9, '오차 0 이면 측정이 비어 있음');
  const big = outputsOf(c, [5000, 100000].map(x => ({x}))).map(o => o.r); big.forEach(v => assert.ok(Math.abs(v - 64) / 64 < 5e-7, '위 넘음 ' + v));
  console.log('  제곱근 최악 상대오차 ' + worst.toExponential(2));
});
ok('5 제곱근: 범위를 바꿔 쓴다(아래=1, 위=16 / 위=2^20) + 아래보다 작은 a 는 절대오차 sqrt(아래) 의 10% 이내', () => {
  const a = compileText('정하기 x = 입력(x, 최소=0, 최대=20)\n출력 r = 제곱근(x, 아래=1, 위=16)\n');
  const xa = Array.from({length: 1601}, (_, i) => 1 + i * 0.01).filter(x => x <= 16);
  outputsOf(a, xa.map(x => ({x}))).forEach((o, i) => assert.ok(Math.abs(o.r - Math.sqrt(xa[i])) / Math.sqrt(xa[i]) < 5e-7, 'x=' + xa[i]));
  const lowx = Array.from({length: 101}, (_, i) => i / 100);
  outputsOf(a, lowx.map(x => ({x}))).forEach((o, i) => assert.ok(Math.abs(o.r - Math.sqrt(lowx[i])) <= 0.1, 'x=' + lowx[i] + ' ' + o.r));
  const b = compileText('정하기 x = 입력(x, 최소=0, 최대=2000000)\n출력 r = 제곱근(x, 아래=1, 위=1048576)\n'), r = rng(3);
  const xb = Array.from({length: 3000}, () => f32(logUniform(r, 1, 1048576)));
  outputsOf(b, xb.map(x => ({x}))).forEach((o, i) => assert.ok(Math.abs(o.r - Math.sqrt(xb[i])) / Math.sqrt(xb[i]) < 5e-7, 'x=' + xb[i]));
});
ok('5 나눗셈: |b| 가 아래..위 일 때 a/b 와 상대오차 5e-7 이내(부호 4가지 · 2의 거듭제곱 경계 · 무작위 3만), 바깥은 잘라 넣고 b=0 은 +아래', () => {
  const c = compileText('정하기 a = 입력(a, 최소=-1000, 최대=1000)\n정하기 b = 입력(b, 최소=-300, 최대=300)\n출력 q = 나눗셈(a, b, 아래=0.25, 위=100)\n'), r = rng(11);
  const ins = [];
  for (const m of [0.25, 0.2500001, 0.5, 0.9999999, 1, 1.0000001, 2, 3, 3.9999998, 4, 8, 16, 32, 64, 99.99999, 100]) for (const sg of [1, -1]) for (const a of [7, -7, 0.001]) ins.push({a, b: sg * f32(m)});
  for (let i = 0; i < 30000; i++) ins.push({a: f32((r() * 2 - 1) * 1000), b: f32((r() < 0.5 ? -1 : 1) * logUniform(r, 0.25, 100))});
  const edge = ins.length; ins.push({a: 10, b: 0}, {a: 10, b: 0.1}, {a: 10, b: -0.1}, {a: 10, b: 150}, {a: 10, b: -200}, {a: 0, b: 5});
  const out = outputsOf(c, ins); let worst = 0;
  for (let i = 0; i < edge; i++) { const want = ins[i].a / ins[i].b, e = Math.abs(out[i].q - want) / Math.abs(want); worst = Math.max(worst, e); assert.ok(e < 5e-7, JSON.stringify(ins[i]) + ' ' + out[i].q); }
  [40, 40, -40, 0.1, -0.1, 0].forEach((want, k) => { const g = out[edge + k].q; assert.ok(want === 0 ? g === 0 : Math.abs(g - want) / Math.abs(want) < 5e-7, `바깥 ${k}: ${g} (원하는 값 ${want})`); });   // b=0 -> 10/0.25, 0.1 -> 10/0.25, -0.1 -> -10/0.25, 150 -> 10/100, -200 -> -10/100
  console.log('  나눗셈 최악 상대오차 ' + worst.toExponential(2));
});
ok('5 나눗셈: 상수로 나누면 역수 곱 한 블록(3 으로 나누기 포함), 나누기(a, 변수) 는 나눗셈 안내 오류, 아래·위 빠짐/거꾸로 오류, .hwt 왕복 뒤 같은 회로', () => {
  const c = compileText('정하기 a = 입력(a, 최소=-100, 최대=100)\n출력 q = 나눗셈(a, 3)\n');
  assert.equal(c.circuit.parts.filter(p => p.kind !== 'input' && p.kind !== 'output' && p.kind !== 'cell').length <= 3, true);
  outputsOf(c, [-100, -7, 9, 100].map(a => ({a}))).forEach((o, i) => { const a = [-100, -7, 9, 100][i]; assert.ok(Math.abs(o.q - a / 3) / Math.abs(a / 3) < 2e-7); });
  const e1 = errOf('정하기 a = 입력(a, 최소=0, 최대=9)\n정하기 b = 입력(b, 최소=1, 최대=9)\n출력 q = 나누기(a, b)\n');
  assert.match(e1.message, /나눗셈\(a, b, 아래=, 위=\)/); assert.equal(e1.line, 3);
  assert.match(errOf('정하기 a = 입력(a, 최소=0, 최대=9)\n정하기 b = 입력(b, 최소=1, 최대=9)\n출력 q = 나눗셈(a, b)\n').message, /아래=/);
  assert.match(errOf('정하기 a = 입력(a, 최소=0, 최대=9)\n정하기 b = 입력(b, 최소=1, 최대=9)\n출력 q = 나눗셈(a, b, 아래=5, 위=2)\n').message, /위= 는 아래= 보다/);
  assert.match(errOf('정하기 a = 입력(a, 최소=0, 최대=9)\n출력 q = 제곱근(a, 아래=0)\n').message, /0 보다 커야/);
  const f = write('dv.hwt', '정하기 a = 입력(a, 최소=0, 최대=900)\n정하기 b = 입력(b, 최소=-9, 최대=9)\n정하기 d = 제곱근(더하기(곱하기(a, a), 곱하기(b, b)), 위=1000000)\n출력 거리 = d\n출력 비 = 나눗셈(a, b, 아래=0.5, 위=8)\n');
  const j = path.join(tmp, 'dv.blocks.json'), t2 = path.join(tmp, 'dv2.hwt');
  assert.equal(hw('convert', f, '-o', j).rc, 0); assert.equal(hw('convert', j, '-o', t2).rc, 0);
  const A = L.compile(L.load(f)), B = L.compile(L.load(t2)), ins = [{a: 3, b: 4}, {a: 600, b: -2}, {a: 0, b: 1}];
  assert.deepEqual(outputsOf(B, ins), outputsOf(A, ins)); assert.ok(Math.abs(outputsOf(A, ins)[0].거리 - 5) < 5e-6);
});
ok('5 제곱근·나눗셈: 부품 수가 문서에 적은 범위 안이고 함수 정의는 하나(부르는 곳마다 같은 몸을 한 번씩만 씀)', () => {
  const cnt = t => L.compile(L.load(write('cn' + (seq++) + '.hwt', t))).circuit.parts.length;
  const base = '정하기 x = 입력(x, 최소=0, 최대=300)\n정하기 b = 입력(b, 최소=1, 최대=50, 처음=1)\n';
  const one = cnt(base + '출력 r = 제곱근(x)\n'), two = cnt(base + '출력 r = 제곱근(x)\n출력 s = 제곱근(b)\n');
  assert.ok(one > 30 && one < 80, '제곱근 한 번 ' + one); assert.ok(two < one * 2, '두 번 ' + two);
  const d = cnt(base + '출력 q = 나눗셈(x, b, 아래=1, 위=50)\n'); assert.ok(d > 20 && d < 70, '나눗셈 ' + d);
  console.log(`  부품 수: 제곱근 ${one}(두 번 ${two}), 나눗셈(1..50) ${d}`);
});

// ======================================================================== 6) review: 같은 식 반복 소음 · 의도한 자르기
const review = text => { const r = hw('review', write('rv' + (seq++) + '.hwt', text)); assert.equal(r.rc, 0, r.out + r.err); return r.json; };
const XY = '정하기 x = 입력(x, 최소=0, 최대=314)\n정하기 y = 입력(y, 최소=0, 최대=314)\n';
const kinds = (j, kind) => j.findings.filter(f => f.kind === kind);
ok('6 review 같은 식 반복: 서로 다른 줄에 같은 식을 두 번 쓴 것만 세고(경고·비율), 반복 펼침·컴파일러 펼침은 따로 참고 한 줄', () => {
  const dup = review(XY + '정하기 p = 곱하기(x, y)\n정하기 q = 곱하기(x, y)\n출력 o = 더하기(p, q)\n');
  assert.equal(dup.cse.userOps, 1); assert.match(kinds(dup, '같은 식 반복')[0].message, /서로 다른 줄에 쓴 같은 연산이 1개/);
  const loop = review(XY + '반복 i = 0..4\n  정하기 t[i] = 곱하기(x, y)\n끝\n출력 o = 가중합(t[0], t[1], t[2], t[3], t[4])\n');
  assert.equal(loop.cse.userOps, 0); assert.equal(loop.cse.expandedOps >= 4, true, JSON.stringify(loop.cse)); assert.equal(kinds(loop, '같은 식 반복').length, 0);
  assert.match(kinds(loop, '펼친 연산 겹침')[0].message, /같은 줄이 반복·함수 호출로 여러 번 펼쳐진 것 [4-9]개/);
  assert.equal(loop.counts.경고, 0);
  const sel = review(XY + '출력 o = 제곱근(x)\n');   // 컴파일러가 비교·고르기를 펼친 겹침은 있어도 쓴 식 겹침은 0
  assert.equal(sel.cse.userOps, 0); assert.ok(sel.cse.internalOps > 0, JSON.stringify(sel.cse)); assert.equal(kinds(sel, '같은 식 반복').length, 0);
  assert.equal(dup.cse.removedOps, dup.cse.userOps + dup.cse.internalOps + dup.cse.expandedOps);
  assert.equal(loop.cse.removedOps, loop.cse.userOps + loop.cse.internalOps + loop.cse.expandedOps);
});
ok('6 review 같은 식 반복: 같은 식을 서로 다른 줄에 많이 쓰면 경고(25% 이상·10개 이상)로 남아 진짜 신호가 살아 있다', () => {
  let t = XY; for (let k = 0; k < 12; k++) t += `정하기 a${k} = 가중합(2*곱하기(x, y), 곱하기(y, x), 편향=${k % 2 ? 0 : 0})\n`;
  t += '출력 o = ' + Array.from({length: 12}, (_, k) => 'a' + k).reduce((u, v) => `더하기(${u}, ${v})`) + '\n';
  const j = review(t); assert.ok(j.cse.userOps >= 10, JSON.stringify(j.cse));
  assert.equal(kinds(j, '같은 식 반복')[0].severity, '경고');
});
ok('6 자르기(..., 의도=참): 회로는 그대로, review 의 범위 좁힘 참고만 빠지고 안 붙인 자르기는 그대로 참고, .hwt 왕복에 의도가 남는다', () => {
  const plain = XY + '출력 a = 자르기(x, 아래=0, 위=30)\n', intent = XY + '출력 a = 자르기(x, 아래=0, 위=30, 의도=참)\n';
  assert.equal(stripBlock(compileText(plain)), stripBlock(compileText(intent)));
  assert.equal(kinds(review(plain), '범위 좁힘').length, 1); assert.equal(kinds(review(intent), '범위 좁힘').length, 0);
  const mixed = review(XY + '출력 a = 자르기(x, 아래=0, 위=30)\n출력 b = 자르기(y, 아래=0, 위=30, 의도=참)\n'); assert.equal(kinds(mixed, '범위 좁힘').length, 1);
  const f = write('it.hwt', intent), j = path.join(tmp, 'it.blocks.json'), t2 = path.join(tmp, 'it2.hwt');
  assert.equal(hw('convert', f, '-o', j).rc, 0); assert.equal(hw('convert', j, '-o', t2).rc, 0);
  assert.match(fs.readFileSync(t2, 'utf8'), /자르기\(x, 아래=0, 위=30, 의도=참\)/); assert.equal(kinds(hw('review', t2).json, '범위 좁힘').length, 0);
  assert.match(errOf(XY + '출력 a = 자르기(x, 아래=0, 위=30, 의도=3)\n').message, /참 또는 거짓/);
});
ok('6 제곱근·나눗셈이 만든 함수는 review 에 소음을 내지 않는다(범위 좁힘·항상 같은 조건 없음, 경고 0)', () => {
  const j = review(XY.replace('최소=0, 최대=314)\n정하기 y', '최소=0, 최대=314)\n정하기 y').replace('입력(y, 최소=0', '입력(y, 최소=1, 처음=1') + '출력 r = 제곱근(x)\n출력 q = 나눗셈(x, y, 아래=1, 위=314)\n');
  assert.equal(kinds(j, '범위 좁힘').length, 0); assert.equal(kinds(j, '항상 같은 조건').length, 0); assert.equal(j.counts.경고, 0, JSON.stringify(j.findings.map(f => f.kind)));
});

// ======================================================================== 7) check: 함수별 부품 수
const FN = n => '함수 노름(a, b)\n  결과 더하기(곱하기($a, $a), 곱하기($b, $b))\n끝\n정하기 dx = 입력(dx, 최소=-300, 최대=300)\n정하기 dy = 입력(dy, 최소=-300, 최대=300)\n'
  + Array.from({length: n}, (_, i) => `정하기 d${i} = 노름(dx, ${i + 1})\n`).join('') + '출력 r = ' + Array.from({length: n}, (_, i) => 'd' + i).reduce((u, v) => `더하기(${u}, ${v})`) + '\n';
ok('7 check --functions 함수별 비용(기본 꺼짐) · --table 별칭: 부름 횟수·부품 수·한 번에 드는 몫이 실제 부품 수 증가와 맞고, --표 에 표가 나온다', () => {
  const a = hw('check', write('fn3.hwt', FN(3)), '--functions').json, b = hw('check', write('fn4.hwt', FN(4)), '--functions').json;
  const f3 = a.functions.find(x => x.name === '노름'), f4 = b.functions.find(x => x.name === '노름');
  assert.deepEqual([f3.calls, f3.parts, f3.partsPerCall, f3.at], [3, 9, 3, '1:1']); assert.deepEqual([f4.calls, f4.parts, f4.partsPerCall], [4, 12, 3]);
  assert.ok(b.stats.parts - a.stats.parts >= 3, '전체 부품 수도 한 번 더 부른 만큼 늘어난다');
  assert.equal(f4.parts - f3.parts, 3); // 한 번 더 부르면 몸 하나(곱하기 둘 + 더하기 하나)만큼 늘어난다: 독립 계산
  const g = hw('check', write('fn_g.hwt', '정하기 x = 입력(x, 최소=0, 최대=300)\n출력 r = 제곱근(x)\n출력 s = 제곱근(x, 아래=1, 위=100)\n'), '--functions').json;
  assert.deepEqual(g.functions.map(x => x.name).sort(), ['__제곱근_0p0625_4096', '__제곱근_1_100'].sort()); assert.ok(g.functions.every(x => x.calls === 1 && x.parts > 20));
  assert.ok(g.functions.reduce((u, x) => u + x.parts, 0) <= g.stats.parts);
  assert.match(hw('check', write('fn3b.hwt', FN(3)), '--functions', '--table').out, /함수별 부품 수[\s\S]*노름\s*\|\s*1:1\s*\|\s*3\s*\|\s*9\s*\|\s*3/);
  assert.equal(hw('check', write('nofn.hwt', '정하기 x = 입력(x, 최소=0, 최대=1)\n출력 r = x\n'), '--functions').json.functions, undefined);
  assert.equal(hw('check', write('fn3c.hwt', FN(3))).json.functions, undefined);   // 기본 꺼짐: 옵션 없으면 예전 출력 그대로
  const kor = hw('check', write('fn3d.hwt', FN(3)), '--표'), eng = hw('check', write('fn3e.hwt', FN(3)), '--table');   // 영문 별칭
  assert.equal(eng.rc, 0); assert.equal(eng.out.replace(/fn3e/g, 'x'), kor.out.replace(/fn3d/g, 'x'));
  assert.equal(hw('run', write('fn3f.hwt', FN(3) + '틱 {"dx": 1, "dy": 2}\n'), '--expand').rc, 0);
});

fs.rmSync(tmp, {recursive: true, force: true});
console.log(`check_msxfb: ${n}건 통과`);
