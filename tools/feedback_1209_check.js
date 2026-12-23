#!/usr/bin/env node
'use strict';
// 퀜4 사용 피드백(회차 036~047) 반영 항목 검사. 항목마다 재현 사례가 고친 뒤 기대대로 나오는지 본다. 결과 파일은 임시 폴더에만 쓴다.
// 실행: node tools/feedback_1209_check.js   (무거운 일 없음)
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), cp = require('node:child_process'), assert = require('node:assert/strict');
const ROOT = path.join(__dirname, '..');
const H = require('../web/hwcore.js'), B = require('./block_state.js'), L = require('./hw_lib.js'), R = require('./hw_review.js'), {run} = require('./run_node.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fb1209-'));
const hw = (...a) => { const r = cp.spawnSync('node', [path.join(__dirname, 'hw.js'), ...a], {encoding: 'utf8', env: {...process.env, ...(globalThis.__env || {})}}); return {rc: r.status, out: r.stdout, err: r.stderr, json: (() => { try { return JSON.parse(r.stdout); } catch (e) { return null; } })()}; };
const write = (n, t) => { const f = path.join(tmp, n); fs.writeFileSync(f, t); return f; };
let n = 0; const ok = (name, fn) => { fn(); n++; console.log('통과 ' + name); };
const outputs = (circuit, ticks) => run({...H.normalizeRelations(circuit), inputs: ticks}).ticks.map(t => ({...t.outputs}));

// 1) 비교 < <= != (글 / 회로 JSON / 블록 JSON 모두)
const ticks3 = [[1, 3], [3, 3], [4, 3]];
const want = [{lt: 1, le: 1, ne: 1}, {lt: 0, le: 1, ne: 0}, {lt: 0, le: 0, ne: 1}];
ok('1 .hwt 작다·작거나같다·다르다', () => {
  const f = write('rel.hwt', '정하기 a = 입력(a, 최소=0, 최대=5, 정수=참)\n정하기 b = 입력(b, 최소=0, 최대=5, 정수=참)\n출력 lt = 작다(a, b)\n출력 le = 작거나같다(a, b)\n출력 ne = 다르다(a, b)\n');
  const c = L.compile(L.load(f)); assert.deepEqual(outputs(c.circuit, ticks3), want);
});
const relCircuit = {version: 1, parts: [{id: 'sa', op: 'source'}, {id: 'sb', op: 'source'}, {id: 'lt', op: 'compare', a: 'sa', b: 'sb', relation: '<'}, {id: 'le', op: 'compare', a: 'sa', b: 'sb', relation: '<='}, {id: 'ne', op: 'compare', a: 'sa', b: 'sb', relation: '!='}],
  cells: [{id: 'sa', name: 'a', policy: 1, min: 0, max: 5, grid: 1}, {id: 'sb', name: 'b', policy: 1, min: 0, max: 5, grid: 1}], outputs: [{name: 'lt', value: 'lt'}, {name: 'le', value: 'le'}, {name: 'ne', value: 'ne'}]};
ok('1 회로 JSON(조립기) < <= != : normalizeRelations 를 거치면 되고, 코어 compile 은 그대로 거절', () => {
  assert.deepEqual(outputs(relCircuit, ticks3), want);
  assert.throws(() => H.compile(relCircuit), /지원하지 않는 비교/); // 코어 세 구현의 거절이 같아야 하므로 compile 은 안 바뀜
  H.compile(H.normalizeRelations(relCircuit));
  const l = L.load(write('rel.circuit.json', JSON.stringify(relCircuit)));
  assert.ok(l.circuit.parts.every(p => p.op !== 'compare' || ['>', '>=', '=='].includes(p.relation)));
  assert.equal(H.normalizeRelations(relCircuit.parts[2]) === relCircuit.parts[2], true); // 부품 한 개를 넘겨도 안 터짐(parts 없음 -> 그대로)
  const plain = {version: 1, parts: [{id: 'sa', op: 'source'}], cells: [], outputs: []};
  assert.equal(H.normalizeRelations(plain), plain); // 관계가 없으면 같은 객체(바이트 동일)
});
ok('1 블록 JSON MODE < <= !=', () => {
  const inp = nm => ({block: {type: 'hw_input', fields: {NAME: nm, MIN: 0, MAX: 5, INITIAL: 0, INTEGER: 'TRUE', GRID: ''}}});
  for (const [mode, ex] of [['<', [1, 0, 0]], ['<=', [1, 1, 0]], ['!=', [1, 0, 1]]]) {
    const st = {blocks: {blocks: [{type: 'hw_output', fields: {NAME: 'x'}, inputs: {VALUE: {block: {type: 'hw_decision', fields: {MODE: mode, EPSILON: ''}, extraState: {mode}, inputs: {A: inp('a'), B: inp('b')}}}}}]}};
    assert.deepEqual(outputs(B.compileState(st, []), ticks3).map(o => o.x), ex, mode);
  }
});

// 2) 없는 선 참조는 조용히 빠지지 않고 오류
ok('2 없는 선·null·빠진 키는 오류, 여럿 블록의 남는 입력도 오류', () => {
  const base = p => ({version: 1, parts: [{id: 'sa', op: 'source'}, p], cells: [{id: 'sa', name: 'a', policy: 1, min: 0, max: 1, grid: 1}], outputs: [{name: 'x', value: 'x'}]});
  for (const p of [{id: 'x', op: 'and', a: 'sa', b: 'nope'}, {id: 'x', op: 'and', a: 'sa'}, {id: 'x', op: 'select', condition: 'sa', yes: 'sa', no: null}, {id: 'x', op: 'affine', terms: [['sa', 1], ['zz', 1]], bias: 0}])
    assert.throws(() => H.compile(base(p)), /없는 부품 참조/);
  const inp = nm => ({block: {type: 'hw_input', fields: {NAME: nm, MIN: 0, MAX: 1, INITIAL: 0, INTEGER: 'TRUE', GRID: ''}}});
  const mk = many => ({blocks: {blocks: [{type: 'hw_output', fields: {NAME: 'x'}, inputs: {VALUE: {block: many}}}]}});
  assert.throws(() => B.compileState(mk({type: 'hw_many', fields: {MODE: 'and'}, extraState: {count: 2}, inputs: {V0: inp('a'), V1: inp('b'), V2: inp('c')}}), []), /조용히 빠집니다/);
  assert.throws(() => B.compileState(mk({type: 'hw_many', fields: {MODE: 'and'}, extraState: {count: 3}, inputs: {V0: inp('a'), V2: inp('b')}}), []), /비어 있는 값 연결/);
  B.compileState(mk({type: 'hw_many', fields: {MODE: 'and'}, extraState: {count: 2}, inputs: {V0: inp('a'), V1: inp('b')}}), []); // 정상은 통과
});

// 3) 이름표: trace-why 사슬, review 위치, 회로 JSON 정하기 이름 보존(옵션)
const counter = path.join(ROOT, 'examples/hwt/counter.hwt');
ok('3 trace-why 사슬에 정하기 이름과 줄:칸', () => {
  const r = hw('run', counter, '--trace-why', '--ticks', '2');
  const chain = r.json.ticks[0].why['다음 횟수'].chain;
  assert.ok(chain.some(e => /정하기 .* \(\d+:\d+\)/.test(e.label || '')), JSON.stringify(chain));
  assert.ok(chain.every(e => e.name !== undefined)); // 내부 이름도 그대로
  assert.equal(hw('run', counter, '--ticks', '2').json.ticks[0].why, undefined); // 옵션 없으면 그대로
});
ok('3 review 위치에 정하기 이름', () => {
  const f = write('unused.hwt', '정하기 a = 입력(a)\n정하기 안씀 = 더하기(a, 1)\n출력 y = a\n');
  const r = R.review(L.load(f)); const g = r.findings.find(x => x.kind === '안 쓰이는 부품');
  assert.ok(g && /정하기 안씀/.test(g.at), JSON.stringify(g));
});
ok('3 convert --keep-names 는 기본 꺼짐', () => {
  const a = path.join(tmp, 'a.circuit.json'), b = path.join(tmp, 'b.circuit.json');
  hw('convert', counter, '-o', a); hw('convert', counter, '-o', b, '--keep-names');
  const ca = JSON.parse(fs.readFileSync(a, 'utf8')), cb = JSON.parse(fs.readFileSync(b, 'utf8'));
  assert.equal(ca.partNames, undefined); assert.ok(Object.keys(cb.partNames).length > 5);
  const {partNames, ...rest} = cb; assert.equal(rest.parts.length, ca.parts.length);
});

// 4) 범위 자르기: 관측으로 무해/실제를 구분, 기억 칸 선언 범위가 좁으면 알림
const clipSrc = ticks => '정하기 x = 입력(x, 최소=0, 최대=4, 정수=참)\n정하기 n = 기억(n, 최소=0, 최대=3, 정수=참)\n정하기 다음 = 고르기(크거나같다(n, 3), 0, 더하기(n, x))\n기억(n, 최소=0, 최대=3, 정수=참, 다음=다음)\n출력 y = 다음\n틱 ' + ticks + '\n';
ok('4 범위 자르기 관측: 잘린 적 없음 / 실제로 잘림', () => {
  const a = hw('check', write('clip0.hwt', clipSrc('[0] * 10'))).json.warnings[0], b = hw('check', write('clip1.hwt', clipSrc('[4] * 4'))).json.warnings[0];
  assert.match(a.message, /잘린 적 없음/); assert.equal(a.observed.clippedTicks, 0);
  assert.match(b.message, /2틱에서 실제로 값이 잘림/); assert.equal(b.observed.clippedTicks, 2);
  const ra = R.review(L.load(path.join(tmp, 'clip0.hwt'))).findings.find(x => x.kind === '범위 자르기'), rb = R.review(L.load(path.join(tmp, 'clip1.hwt'))).findings.find(x => x.kind === '범위 자르기');
  assert.equal(ra.severity, '참고'); assert.equal(rb.severity, '경고'); // 관측 8틱 이상 + 잘린 적 없음일 때만 참고
});
ok('4 기억 칸 선언이 다음값보다 좁으면 컴파일 알림', () => {
  const c = {version: 1, parts: [{id: 'cs', op: 'source'}, {id: 'one', op: 'constant', value: 1}, {id: 'nx', op: 'affine', terms: [['cs', 1], ['one', 1]], bias: 0}],
    cells: [{id: 'cs', name: 'n', policy: 3, min: 0, max: 3, grid: 1, next: 'nx'}], outputs: [{name: 'y', value: 'nx'}]};
  const p = H.compile(c); assert.equal(p.rangeNotes.length, 1); assert.match(L.rangeNoteText(p.rangeNotes[0]), /선언 범위 0\.\.3/);
  const good = H.compile({...c, cells: [{...c.cells[0], next: 'one'}]}); assert.equal(good.rangeNotes.length, 0);
});

// 5) 같은 식 반복: 컴파일러가 펼친 연산은 식 반복으로 세지 않음
ok('5 같은 식 반복에서 펼친 연산 분리', () => {
  // (12-12 msxfb2) 컴파일러가 만든 겹침은 같은 식 반복 문구 꼬리가 아니라 따로 '펼친 연산 겹침' 참고 한 줄로 나가고, 같은 식 반복은 서로 다른 줄에 쓴 것만 센다
  const r = R.review(L.load(counter)); const g = r.findings.find(x => x.kind === '같은 식 반복'), h = r.findings.find(x => x.kind === '펼친 연산 겹침');
  assert.ok(g && /서로 다른 줄에 쓴/.test(g.message) && !/컴파일러가 만든/.test(g.message), JSON.stringify(g)); assert.ok(h && h.severity === '참고' && /컴파일러가 비교·고르기를 펼치며 만든 것/.test(h.message), JSON.stringify(h));
  assert.ok(r.cse.internalOps > 0 && r.cse.removedOps > r.cse.internalOps && r.cse.removedOps === r.cse.internalOps + r.cse.expandedOps + r.cse.userOps);
});

// 6) trio_check / pair_check
ok('6 require 만으로는 아무것도 안 돌고 격리 검사 함수 export, 회로 파일 인자', () => {
  const before = fs.existsSync(path.join(ROOT, 'out/judge/trio_check.json')) ? fs.statSync(path.join(ROOT, 'out/judge/trio_check.json')).mtimeMs : null;
  const t0 = Date.now();
  const m = require('./trio_check.js'), p = require('./pair_check.js');
  assert.ok(Date.now() - t0 < 5000); assert.equal(typeof m.isolation, 'function'); assert.equal(typeof p.isolation, 'function');
  const after = fs.existsSync(path.join(ROOT, 'out/judge/trio_check.json')) ? fs.statSync(path.join(ROOT, 'out/judge/trio_check.json')).mtimeMs : null;
  assert.equal(before, after);
  const small = {version: 1, parts: [{id: 'R_a', op: 'source'}, {id: 'T_x', op: 'and', a: 'R_a', b: 'R_a'}], cells: [{id: 'R_a', name: 'a', policy: 1}], outputs: []};
  const f = write('iso.json', JSON.stringify(small));
  const r = cp.spawnSync('node', [path.join(__dirname, 'trio_check.js'), '--isolation', f], {encoding: 'utf8'});
  assert.ok(JSON.parse(r.stdout).violations >= 1);
});

// 7) --out-dir
ok('7 build --out-dir', () => {
  const d = path.join(tmp, 'outd'); const r = hw('build', counter, '--out-dir', d);
  assert.ok(fs.existsSync(path.join(d, 'counter.hwc')), r.out);
});

// 8) hwrun 없을 때 안내
ok('8 hwrun 없으면 build 시작 안내 + 요약에 굵게', () => {
  globalThis.__env = {HW_HWRUN: path.join(tmp, 'no-hwrun')};
  const j = hw('build', counter, '--out-dir', path.join(tmp, 'o8')); const t = hw('build', counter, '--out-dir', path.join(tmp, 'o8'), '--표');
  globalThis.__env = {};
  assert.match(j.json.notice, /hwrun 이 없어/); assert.match(t.out, /^안내: hwrun 이 없어/); assert.match(t.out, /\*\*건너뜀 1\*\*/);
});
ok('8 numpy 없는 파이썬 안내(HW_PYTHON)', () => {
  const code = "import sys; sys.modules['numpy']=None; import runpy; runpy.run_path(sys.argv[1], run_name='x')";
  for (const f of ['py/hwblocks_load.py', 'py/hwblocks_connect.py']) {
    const r = cp.spawnSync('python3', ['-c', code, path.join(ROOT, f)], {encoding: 'utf8'});
    assert.equal(r.status, 2, f + r.stderr); assert.match(r.stderr, /HW_PYTHON/);
  }
});

// 9) 러너 step 결과 객체
ok('9 step() 은 결과 객체를 안 넘기면 매번 새 객체, 넘기면 그 객체를 덮어씀', () => {
  const r = H.createRunner(H.compile(H.normalizeRelations(relCircuit))); const a = r.step([1, 3]), b = r.step([4, 3]);
  assert.notEqual(a, b); assert.notEqual(a.outputs, b.outputs); assert.equal(a.outputs.lt, 1);
  const buf = {tick: 0, cells: {}, nextCells: {}, outputs: {}}; const c = r.step([1, 3], buf), d = r.step([4, 3], buf); assert.equal(c, d);
});

// 10) 오류 문구
ok('10 bare i / 틱 줄 / 칸 선언 불일치 문구', () => {
  const e1 = hw('check', write('i.hwt', '정하기 a = 입력(a, 최소=0, 최대=5, 정수=참)\n반복 i = 0..2\n  정하기 q[i] = 같다(a, i)\n끝\n출력 s = a\n')).json.error.message;
  assert.match(e1, /정수식\(i\)/);
  const e2 = hw('check', write('t.hwt', '정하기 a = 입력(a)\n출력 s = a\n틱 [a=1]\n')).json.error.message; assert.match(e2, /\{"칸이름": 값\}/);
  const e3 = hw('check', write('d.hwt', '정하기 n = 기억(n, 최소=0, 최대=63, 처음=63, 정수=참)\n기억(n, 최소=0, 최대=63, 정수=참, 다음=빼기(n, 1))\n출력 y = n\n')).json.error.message;
  assert.match(e3, /다른 항목: 처음/);
});
// 여유: judge_rules 의 W 인자(기본은 그대로)
ok('판정 규칙 W 인자', () => {
  const J = require('./judge_rules.js'), b = Array(42).fill(0), v = b.slice(); v[35] = -1; v[36] = -1; v[37] = -1;
  assert.equal(J.evalBoard(v), J.evalBoard(v, J.W)); assert.notEqual(J.evalBoard(v, {me3: 50, me2: 20, opp3: -4, center: 30}), J.evalBoard(v));
  assert.equal(J.play(b), J.play(b, {W: J.W}));
});
fs.rmSync(tmp, {recursive: true, force: true});
console.log(`feedback_1209_check: ${n}개 통과`);
