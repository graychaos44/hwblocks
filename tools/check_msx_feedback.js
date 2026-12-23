#!/usr/bin/env node
'use strict';
// 메탈슬러그 X 선수 셋(소넷·하이쿠·오퍼스)이 꼽은 불편 7가지 반영 검사. 바뀐 부분만 본다. 결과 파일은 임시 폴더에만 쓴다.
// 실행: node tools/check_msx_feedback.js   (무거운 일 없음)
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), cp = require('node:child_process'), assert = require('node:assert/strict');
const ROOT = path.join(__dirname, '..');
const H = require('../web/hwcore.js'), B = require('./block_state.js'), L = require('./hw_lib.js'), HWT = require('./hwt.js'), {run} = require('./run_node.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'msxfb-'));
const hw = (...a) => { const r = cp.spawnSync('node', [path.join(__dirname, 'hw.js'), ...a], {encoding: 'utf8'}); return {rc: r.status, out: r.stdout, err: r.stderr, json: (() => { try { return JSON.parse(r.stdout); } catch (e) { return null; } })()}; };
const write = (n, t) => { const f = path.join(tmp, n); fs.writeFileSync(f, t); return f; };
let n = 0, seq = 0; const ok = (name, fn) => { fn(); n++; console.log('통과 ' + name); };
const compileText = text => L.compile(L.load(write('t' + (seq++) + '.hwt', text)));
const outputsOf = (c, ticks) => run({...c.circuit, inputs: ticks}).ticks.map(t => ({...t.outputs}));

// 1) 비정수 입력을 그리고/또는 에 쓰면 해결책이 오류에 붙는다
ok('1 실수를 그리고 에 쓰면 해결책 한 줄', () => {
  const f = write('p1.hwt', '정하기 x = 입력(x, 최소=0, 최대=1)\n정하기 y = 입력(y, 최소=0, 최대=1, 정수=참)\n출력 o = 그리고(x, y)\n');
  const r = hw('check', f);
  assert.equal(r.rc, 1);
  const m = r.json.error.message;
  assert.ok(/정확히 바꿀 수 없습니다/.test(m) && /정수=참/.test(m) && /크다\(x, 0\)/.test(m), m);
  // 해결책 두 가지가 실제로 컴파일되는지
  compileText('정하기 x = 입력(x, 최소=0, 최대=1, 정수=참)\n정하기 y = 입력(y, 최소=0, 최대=1, 정수=참)\n출력 o = 그리고(x, y)\n');
  compileText('정하기 x = 입력(x, 최소=0, 최대=1)\n정하기 y = 입력(y, 최소=0, 최대=1, 정수=참)\n출력 o = 그리고(크다(x, 0), y)\n');
});

// 2) 범위 넘침(자르기) 경고: 실행 중 첫 잘림에 자리마다 1회, 결과에 횟수. 옵션 없으면 출력 그대로
const clipFile = write('clip.hwt', '정하기 증가 = 입력(증가, 최소=0, 최대=5, 정수=참)\n정하기 횟수 = 기억(횟수, 최소=0, 최대=4, 정수=참)\n정하기 합 = 더하기(횟수, 증가)\n기억(횟수, 최소=0, 최대=4, 정수=참, 다음=합)\n출력 현재 = 횟수\n틱 [1] * 3\n틱 [3]\n틱 [0]\n틱 [3]\n');
ok('2 --clip-warn: stderr 경고 1회(이름·값·범위), 결과 clips 횟수, 계산은 그대로', () => {
  const plain = hw('run', clipFile), warn = hw('run', clipFile, '--clip-warn');
  assert.equal(plain.json.clips, undefined); assert.equal(plain.err, '');
  const strip = j => JSON.stringify({...j, clips: undefined, clippedSites: undefined});
  assert.equal(strip(warn.json), strip(plain.json)); // 틱별 출력·기억·비트는 같다
  assert.equal(warn.err.trim().split('\n').length, 1, warn.err); // 같은 자리는 경고 한 번
  assert.ok(/틱 4 .*정하기 합.* 값 6 .*0\.\.4/.test(warn.err), warn.err);
  assert.equal(warn.json.clips.length, 1);
  assert.deepEqual([warn.json.clips[0].count, warn.json.clips[0].firstTick, warn.json.clips[0].firstValue], [2, 4, 6]); // 틱 4(값 6)와 틱 6(0+3 이 아니라 4+3=7)
});
ok('2 check: 옵션 없으면 예전 출력, --clip-warn 이면 처음 잘린 틱·값 덧붙임', () => {
  const a = hw('check', clipFile), b = hw('check', clipFile, '--clip-warn');
  assert.ok(!/첫 잘림/.test(a.out) && /첫 잘림: 틱 4 값 6/.test(b.out), b.out);
  assert.ok(a.json.warnings[0].observed.clippedTicks === 2 && b.json.warnings[0].observed.firstTick === 4);
});

// 3) 우선순위 첫번째참(조건 -> 값, ..., 기본) 과 사이(x, 아래, 위)
const PRI = `정하기 hp = 입력(hp, 최소=0, 최대=100, 정수=참)
정하기 적 = 입력(적, 최소=0, 최대=1, 정수=참)
정하기 탄 = 입력(탄, 최소=0, 최대=9, 정수=참)
출력 행동 = 첫번째참(
  크거나같다(5, hp) -> 1,
  그리고(적, 크거나같다(탄, 1)) -> 2,
  적 -> 3,
  사이(hp, 6, 20) -> 4,
  0)
출력 중간 = 사이(hp, 20, 80)
`;
const NEST = `정하기 hp = 입력(hp, 최소=0, 최대=100, 정수=참)
정하기 적 = 입력(적, 최소=0, 최대=1, 정수=참)
정하기 탄 = 입력(탄, 최소=0, 최대=9, 정수=참)
출력 행동 = 고르기(크거나같다(5, hp), 1, 고르기(그리고(적, 크거나같다(탄, 1)), 2, 고르기(적, 3, 고르기(그리고(크거나같다(hp, 6), 크거나같다(20, hp)), 4, 0))))
출력 중간 = 그리고(크거나같다(hp, 20), 크거나같다(80, hp))
`;
const stripBlock = c => JSON.stringify({parts: c.circuit.parts.map(p => { const q = {...p}; delete q.blockId; return q; }), cells: c.circuit.cells, outputs: c.circuit.outputs});
const gridTicks = []; for (let hp = 0; hp <= 100; hp++) for (let e = 0; e <= 1; e++) for (let t = 0; t <= 9; t++) gridTicks.push([hp, e, t]);
// 독립 기준 규칙: 부품·블록 없이 if 문으로 쓴 같은 규칙
const refRule = ([hp, e, t]) => ({행동: 5 >= hp ? 1 : (e && t >= 1) ? 2 : e ? 3 : (hp >= 6 && hp <= 20) ? 4 : 0, 중간: +(hp >= 20 && hp <= 80)});
ok('3 첫번째참·사이: 겹친 고르기와 회로(부품·가중치)가 같고, 독립 기준 규칙과 2020틱 모두 같음', () => {
  const a = compileText(PRI), b = compileText(NEST);
  assert.equal(stripBlock(a), stripBlock(b));
  assert.equal(a.circuit.parts.length, b.circuit.parts.length);
  const out = outputsOf(a, gridTicks);
  gridTicks.forEach((t, i) => assert.deepEqual(out[i], refRule(t), JSON.stringify(t)));
});
ok('3 첫번째참·사이: .hwt -> 블록 JSON -> .hwt 왕복에서 같은 글 모양이고 회로가 같다', () => {
  const f = write('pri.hwt', PRI), j = path.join(tmp, 'pri.blocks.json'), t2 = path.join(tmp, 'pri2.hwt');
  assert.equal(hw('convert', f, '-o', j).rc, 0); assert.equal(hw('convert', j, '-o', t2).rc, 0);
  const text2 = fs.readFileSync(t2, 'utf8');
  assert.ok(/첫번째참\(크거나같다\(5, hp\) -> 1, /.test(text2) && /사이\(hp, 20, 80\)/.test(text2), text2);
  assert.equal(stripBlock(L.compile(L.load(t2))), stripBlock(L.compile(L.load(f))));
  // 블록 JSON 쪽에서 컴파일해도 같다
  assert.equal(stripBlock(L.compile(L.load(j))), stripBlock(compileText(NEST)));
  assert.equal(hw('check', t2).rc, 0);
});
ok('3 첫번째참·사이: 파이썬 기준 구현(내보내기 대조)도 비트가 같다', () => {
  const f = write('pri_py.hwt', PRI + '틱 [3, 1, 5]\n틱 [30, 1, 5]\n틱 [30, 1, 0]\n틱 [30, 0, 0]\n틱 [10, 0, 0]\n틱 [90, 0, 0]\n');
  const r = hw('export', f, '-o', path.join(tmp, 'pri.hwc'));
  if (r.json && r.json.python && r.json.python.mismatches !== null) assert.equal(r.json.python.mismatches, 0, r.out);
  else console.log('  (파이썬 없음: 건너뜀) ' + (r.json && r.json.python && r.json.python.log));
});
ok('3 첫번째참: 기본만(인자 1개)·한 짝, 오류 문구(짝 아닌 앞 인자, 조건 달린 마지막, 짝수 입력)', () => {
  const only = compileText('정하기 x = 입력(x, 정수=참)\n출력 o = 첫번째참(x)\n틱 [1]\n틱 [0]\n');
  assert.deepEqual(outputsOf(only, [[1], [0]]).map(o => o.o), [1, 0]);
  const one = compileText('정하기 x = 입력(x, 정수=참)\n출력 o = 첫번째참(x -> 7, 9)\n');
  assert.deepEqual(outputsOf(one, [[1], [0]]).map(o => o.o), [7, 9]);
  const bad = text => hw('check', write('b' + (seq++) + '.hwt', text)).json.error.message;
  assert.match(bad('정하기 x = 입력(x, 정수=참)\n출력 o = 첫번째참(x, 7, 9)\n'), /1번째 인자는 '조건 -> 값'/);
  assert.match(bad('정하기 x = 입력(x, 정수=참)\n출력 o = 첫번째참(x -> 7)\n'), /마지막 인자는 조건 없는 기본값/);
  assert.throws(() => B.compileState({blocks: {blocks: [{type: 'hw_output', fields: {NAME: 'o'}, inputs: {VALUE: {block: {type: 'hw_many', fields: {MODE: 'priority'}, extraState: {count: 2}, inputs: {V0: {block: {type: 'hw_number', fields: {VALUE: 1}}}, V1: {block: {type: 'hw_number', fields: {VALUE: 1}}}}}}}}]}}, []), /홀수/);
});
ok('3 사이: 양 끝 포함, 실수 입력도 됨, 아래>위 이면 항상 0', () => {
  const c = compileText('정하기 x = 입력(x, 최소=0, 최대=10)\n출력 o = 사이(x, 2, 4)\n출력 r = 사이(x, 5, 3)\n');
  const xs = [0, 1.99, 2, 3, 4, 4.01, 10].map(v => [v]);
  assert.deepEqual(outputsOf(c, xs).map(o => [o.o, o.r]), [[0, 0], [0, 0], [1, 0], [1, 0], [1, 0], [0, 0], [0, 0]]);
});

// 4) 표준 상태 부품: 카운터(리셋)·이전 값·올라갔나·내려갔나·N틱마다. 이미 있던 것(토글·상승·하강)은 목록에 있는지만 본다
const declare = specs => specs.map((sp, i) => `정하기 x${i} = 입력(x${i}, 최소=${sp.kind === 'bool' ? 0 : sp.min}, 최대=${sp.kind === 'bool' ? 1 : sp.max}, 처음=${sp.kind === 'bool' ? 0 : Math.max(sp.min, 0)}, 정수=참)`).join('\n');
const MSX_IDS = ['counter_reset', 'prev_value', 'increased', 'decreased', 'every_n'];
ok('4 목록에 새 부품 5개와 이미 있던 토글·상승·하강, 시험 쌍 20 이상, 목록 해시가 부품 파일과 같음', () => {
  const store = require('./lib_store.js'), listing = store.listing();
  for (const id of [...MSX_IDS, 'toggle', 'rising', 'falling', 'changed', 'counter', 'cooldown']) {
    const e = listing.items.find(i => i.id === id); assert.ok(e, id + ' 없음');
    assert.deepEqual(e, store.entryFromItem({...store.part(e), path: e.path}), id + ' 목록 항목');
    assert.ok(JSON.parse(fs.readFileSync(path.join(ROOT, 'library', e.path.replace('.json', '.test.json')), 'utf8')).pairs.length >= 20, id);
  }
  assert.equal(new Set(listing.items.map(i => i.id)).size, listing.items.length);
});
ok('4 새 부품 5개: 독립 기준 규칙(msx_rules)과 무작위 3000틱 비트 같음, 사용 한 줄로 .hwt 에서 부름', () => {
  const rules = require('./msx_rules.js'), store = require('./lib_store.js');
  let seed = 7; const rnd = m => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % m; };
  for (const id of MSX_IDS) {
    const item = store.item(id), specs = item.ports.inputs;
    const rows = Array.from({length: 3000}, () => specs.map((sp, k) => sp.kind === 'bool' ? (rnd(100) < (id === 'every_n' && k === 0 ? 6 : 45) ? 1 : 0) : sp.min + rnd(sp.max - sp.min + 1)));   // 리셋은 드물게
    const c = compileText(`사용 ${id}\n${declare(specs)}\n출력 y = 호출(${id}, ${specs.map((_, i) => 'x' + i).join(', ')})\n`);
    const out = outputsOf(c, rows), st = {};
    rows.forEach((r, t) => assert.equal(out[t].y, rules.rule(id, r, st), `${id} 틱 ${t} 입력 ${r}`));
  }
});
ok('4 새 부품 설계대로: 리셋이 이김, 상한 낮추면 내려감, N틱마다 간격, 처음 이전값 0', () => {
  const t = (id, ticks) => { const sp = require('./lib_store.js').item(id).ports.inputs; const c = compileText(`사용 ${id}\n${declare(sp)}\n출력 y = 호출(${id}, ${sp.map((_, i) => 'x' + i).join(', ')})\n`); return outputsOf(c, ticks).map(o => o.y); };
  assert.deepEqual(t('counter_reset', [[1, 0, 3], [1, 0, 3], [1, 0, 3], [1, 0, 3], [1, 1, 3], [1, 0, 3], [0, 0, 3], [1, 0, 1]]), [1, 2, 3, 3, 0, 1, 1, 1]);
  assert.deepEqual(t('every_n', [[0, 3], [0, 3], [0, 3], [0, 3], [0, 3], [0, 3], [1, 3], [0, 3], [0, 3], [0, 3]]), [0, 0, 1, 0, 0, 1, 0, 0, 0, 1]);
  assert.deepEqual(t('every_n', [[0, 1], [0, 1], [1, 1], [0, 1]]), [1, 1, 0, 1]);
  assert.deepEqual(t('prev_value', [[5], [-3], [-3], [0]]), [0, 5, -3, -3]);
  assert.deepEqual(t('increased', [[5], [5], [2], [3]]), [1, 0, 0, 1]);
  assert.deepEqual(t('decreased', [[-2], [-2], [-5], [4]]), [1, 0, 1, 0]);
});

// 5) 기억 칸 갈래별 갱신: 기억(..., 조건=식, 다음=식) 줄 여러 개 또는 갱신(이름, 조건 -> 값, ..., [기본])
const UPD_HEAD = `정하기 맞음 = 입력(맞음, 정수=참)
정하기 회복 = 입력(회복, 정수=참)
정하기 리셋 = 입력(리셋, 정수=참)
정하기 체력 = 기억(체력, 최소=0, 최대=10, 처음=10, 정수=참)
정하기 점수 = 기억(점수, 최소=0, 최대=9, 정수=참)
`;
const UPD_SUGAR = UPD_HEAD + `갱신(체력, 리셋 -> 10, 맞음 -> 빼기(체력, 1), 회복 -> 더하기(체력, 2))
갱신(점수, 리셋 -> 0, 맞음 -> 더하기(점수, 1), 점수)
출력 체력 = 체력
출력 점수 = 점수
`;
const UPD_LONG = UPD_HEAD + `기억(체력, 최소=0, 최대=10, 처음=10, 정수=참, 조건=리셋, 다음=10)
기억(체력, 최소=0, 최대=10, 처음=10, 정수=참, 조건=맞음, 다음=빼기(체력, 1))
기억(체력, 최소=0, 최대=10, 처음=10, 정수=참, 조건=회복, 다음=더하기(체력, 2))
기억(점수, 최소=0, 최대=9, 정수=참, 조건=리셋, 다음=0)
기억(점수, 최소=0, 최대=9, 정수=참, 조건=맞음, 다음=더하기(점수, 1))
기억(점수, 최소=0, 최대=9, 정수=참, 다음=점수)
출력 체력 = 체력
출력 점수 = 점수
`;
const UPD_OLD = UPD_HEAD + `기억(체력, 최소=0, 최대=10, 처음=10, 정수=참, 다음=고르기(리셋, 10, 고르기(맞음, 빼기(체력, 1), 고르기(회복, 더하기(체력, 2), 체력))))
기억(점수, 최소=0, 최대=9, 정수=참, 다음=고르기(리셋, 0, 고르기(맞음, 더하기(점수, 1), 점수)))
출력 체력 = 체력
출력 점수 = 점수
`;
// 독립 기준: if 문으로 쓴 같은 상태 기계(점수는 범위 0..9 에서 맞음이 올 때 9 를 넘으면 자름, 체력은 0..10 으로 자름)
const updRef = ticks => { let hp = 10, sc = 0; return ticks.map(([hit, heal, reset]) => { const o = {체력: hp, 점수: sc}; hp = Math.max(0, Math.min(10, reset ? 10 : hit ? hp - 1 : heal ? hp + 2 : hp)); sc = Math.max(0, Math.min(9, reset ? 0 : hit ? sc + 1 : sc)); return o; }); };
ok('5 갱신: 겹친 고르기로 쓴 옛 방식과 회로가 같고, 긴 쓰기(조건=)·줄임(갱신) 모두 독립 기준과 4000틱 같음', () => {
  let seed = 11; const rnd = m => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % m; };
  const ticks = Array.from({length: 4000}, () => [+(rnd(100) < 40), +(rnd(100) < 25), +(rnd(100) < 3)]);
  const want = updRef(ticks), old = compileText(UPD_OLD);
  for (const [name, text] of [['갱신', UPD_SUGAR], ['조건=', UPD_LONG]]) {
    const c = compileText(text);
    assert.equal(stripBlock(c), stripBlock(old), name + ' 회로가 옛 방식과 다름');
    assert.deepEqual(outputsOf(c, ticks), want, name);
  }
  assert.deepEqual(outputsOf(old, ticks), want, '옛 방식 자체도 같아야 기준이 믿을 만함');
});
ok('5 갱신: 기본 줄을 안 쓰면 값 유지, .hwt -> 블록 JSON -> .hwt 왕복(조건= 줄로 풀려 나옴)에서 회로가 같음, 파이썬 비트 같음', () => {
  const f = write('upd.hwt', UPD_SUGAR + '틱 [0, 0, 0]\n틱 [1, 0, 0]\n틱 [1, 1, 0]\n틱 [0, 1, 0]\n틱 [0, 0, 1]\n'), j = path.join(tmp, 'upd.blocks.json'), t2 = path.join(tmp, 'upd2.hwt');
  assert.equal(hw('convert', f, '-o', j).rc, 0); assert.equal(hw('convert', j, '-o', t2).rc, 0);
  const text2 = fs.readFileSync(t2, 'utf8');
  assert.ok(/조건=리셋, 다음=10/.test(text2) && !/갱신\(/.test(text2), text2);
  assert.equal(stripBlock(L.compile(L.load(t2))), stripBlock(L.compile(L.load(f))));
  assert.equal(stripBlock(L.compile(L.load(j))), stripBlock(L.compile(L.load(f))));
  const r = hw('export', f, '-o', path.join(tmp, 'upd.hwc'));
  if (r.json && r.json.python && r.json.python.mismatches !== null) assert.equal(r.json.python.mismatches, 0, r.out);
});
ok('5 갱신: 오류 문구(선언 없음, 조건 없는 줄이 끝이 아님, 조건만 있고 다음값 없음, 조건 없는 줄 둘, 선언 불일치, 식 안에서 쓴 조건=)', () => {
  const bad = text => hw('check', write('u' + (seq++) + '.hwt', text)).json.error.message;
  const cell = '정하기 맞음 = 입력(맞음, 정수=참)\n정하기 칸 = 기억(칸, 최소=0, 최대=5, 정수=참)\n';
  assert.match(bad('정하기 맞음 = 입력(맞음, 정수=참)\n갱신(칸, 맞음 -> 1)\n'), /이 칸의 선언이 없습니다/);
  assert.match(bad(cell + '갱신(칸, 맞음 -> 1, 3)\n기억(칸, 최소=0, 최대=5, 정수=참, 조건=맞음, 다음=2)\n출력 o = 칸\n'), /조건 없는 줄\(기본값\) 뒤에/);
  assert.match(bad(cell + '기억(칸, 최소=0, 최대=5, 정수=참, 조건=맞음)\n'), /'다음=' 이 같이 필요/);
  assert.match(bad(cell + '기억(칸, 최소=0, 최대=5, 정수=참, 조건=맞음, 다음=1)\n기억(칸, 최소=0, 최대=5, 정수=참, 다음=2)\n기억(칸, 최소=0, 최대=5, 정수=참, 다음=3)\n'), /조건 없는 다음값은 한 번만/);
  assert.match(bad(cell + '기억(칸, 최소=0, 최대=5, 정수=참, 조건=맞음, 다음=1)\n기억(칸, 최소=0, 최대=9, 정수=참, 조건=맞음, 다음=2)\n'), /선언이 모두 같아야/);
  assert.match(bad('정하기 맞음 = 입력(맞음, 정수=참)\n출력 o = 더하기(기억(칸, 최소=0, 최대=5, 정수=참, 조건=맞음, 다음=1), 1)\n'), /맨 바깥 문장으로 쓴 기억 줄/);
  // 조건 없는 다음값 두 줄만(조건= 없음)은 예전처럼 한 곳 규칙 오류 그대로
  assert.match(bad(cell + '기억(칸, 최소=0, 최대=5, 정수=참, 다음=1)\n기억(칸, 최소=0, 최대=5, 정수=참, 다음=2)\n'), /다음값은 이름마다 한 곳/);
});

// 6) 틱별 추적: run --trace 파일 [--trace-names a,b]. 기본 꺼짐
ok('6 --trace: 이름 붙은 중간값을 틱마다 jsonl 로, 기준 값과 같고, 켜도 run 출력(trace 키 말고)은 그대로, 안 켜면 파일 없음', () => {
  const f = write('tr.hwt', '정하기 증가 = 입력(증가, 최소=0, 최대=3, 정수=참)\n정하기 횟수 = 기억(횟수, 최소=0, 최대=9, 정수=참)\n정하기 합 = 더하기(횟수, 증가)\n정하기 두배 = 배(합, 곱=2)\n기억(횟수, 최소=0, 최대=9, 정수=참, 다음=합)\n출력 현재 = 횟수\n출력 두배 = 두배\n' + Array.from({length: 6}, (_, i) => '틱 [' + (i % 4) + ']\n').join(''));
  const tf = path.join(tmp, 'tr.jsonl'), plain = hw('run', f), traced = hw('run', f, '--trace', tf);
  assert.equal(plain.json.trace, undefined);
  const {trace, ...rest} = traced.json; assert.equal(JSON.stringify(rest), JSON.stringify(plain.json));
  assert.deepEqual([trace.file, trace.ticks], [tf, 6]);
  const rows = fs.readFileSync(tf, 'utf8').trim().split('\n').map(l => JSON.parse(l));
  let cnt = 0; // 독립 기준: 횟수는 합으로 갱신(범위 0..9 로 자름)
  rows.forEach((r, i) => { const inc = i % 4, sum = cnt + inc; assert.deepEqual(r, {tick: i + 1, input: {증가: inc}, names: {증가: inc, 횟수: cnt, 합: sum, 두배: 2 * sum}, outputs: {현재: cnt, 두배: 2 * sum}, memory: {횟수: cnt}}, 'tick ' + (i + 1)); cnt = Math.min(9, sum); });
  assert.ok(!fs.existsSync(path.join(tmp, 'never.jsonl')));
  // 이름 고르기
  const sel = hw('run', f, '--trace', tf, '--trace-names', '합,현재');
  assert.deepEqual(sel.json.trace.names, ['합']); assert.deepEqual(sel.json.trace.outputs, ['현재']);
  const one = JSON.parse(fs.readFileSync(tf, 'utf8').split('\n')[1]);
  assert.deepEqual(one, {tick: 2, input: {}, names: {합: 1}, outputs: {현재: 0}, memory: {}});
});
ok('6 --trace: 없는 이름과 --trace-names 만 쓴 경우는 쓰는 법 오류(종료 코드 2), 블록 JSON 에서도 이름이 나옴', () => {
  const f = write('tr2.hwt', '정하기 a = 입력(a, 정수=참)\n정하기 b = 더하기(a, a)\n출력 o = b\n틱 [1]\n'), tf = path.join(tmp, 'tr2.jsonl');
  const r1 = hw('run', f, '--trace', tf, '--trace-names', 'nope'); assert.equal(r1.rc, 2); assert.match(r1.json.error.message, /없는 이름: nope.*정하기 2개/);
  const r2 = hw('run', f, '--trace-names', 'b'); assert.equal(r2.rc, 2); assert.match(r2.json.error.message, /--trace <파일> 과 같이/);
  const j = path.join(tmp, 'tr2.blocks.json'); assert.equal(hw('convert', f, '-o', j).rc, 0);
  assert.equal(hw('run', j, '--trace', tf).rc, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(tf, 'utf8')).names, {a: 1, b: 2});
  // 반복으로 만든 번호 이름: 이름[i]
  const g = write('tr3.hwt', '정하기 x = 입력(x, 최소=0, 최대=3, 정수=참)\n반복 i = 0..2\n  정하기 v[i] = 더하기(x, 정수식(i))\n끝\n출력 o = v[2]\n틱 [1]\n');
  assert.equal(hw('run', g, '--trace', tf).rc, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(tf, 'utf8')).names, {x: 1, 'v[0]': 1, 'v[1]': 2, 'v[2]': 3});
});
ok('6 --trace 를 안 켠 회로 JSON 에는 traceNames 가 없다(켠 판만 덧붙음)', () => {
  const f = write('tr4.hwt', '정하기 a = 입력(a, 정수=참)\n출력 o = a\n');
  assert.equal(L.compile(L.load(f)).circuit.traceNames, undefined);
  assert.equal(JSON.stringify(L.compile(L.load(f), {traceNames: true}).circuit.traceNames), JSON.stringify({a: L.compile(L.load(f)).circuit.parts[0].id}));
});

// 7) 내 함수를 이름(값) 으로 바로 부르는 별칭, 식 안 매크로 예제 / 예제 msx_style.hwt
ok('7 내 함수·사용한 라이브러리 부품을 이름(값, ...) 으로 바로 부름: 호출(이름, ...) 과 같은 회로, 기본 식 이름이 이김, 없는 이름 오류는 그대로', () => {
  const body = '정하기 hp = 입력(hp, 최소=0, 최대=100, 정수=참)\n정하기 탄 = 입력(탄, 최소=0, 최대=9, 정수=참)\n';
  const fn = '함수 점수(a, b)\n  정하기 합 = 더하기($a, $b)\n  결과 고르기(크거나같다(합, 5), 합, 0)\n끝\n함수 위험()\n  결과 크거나같다(10, hp)\nend\n'.replace('\nend', '\n끝');
  const alias = compileText(body + fn + '출력 a = 점수(탄, 3)\n출력 b = 위험()\n출력 c = 점수(점수(탄, 1), 4)\n'), full = compileText(body + fn + '출력 a = 호출(점수, 탄, 3)\n출력 b = 호출(위험)\n출력 c = 호출(점수, 호출(점수, 탄, 1), 4)\n');
  assert.equal(JSON.stringify(alias.circuit), JSON.stringify(full.circuit));
  const ticks = [[5, 2], [50, 4], [50, 9], [9, 0]];
  assert.deepEqual(outputsOf(alias, ticks), ticks.map(([hp, t]) => { const f = (a, b) => (a + b >= 5 ? a + b : 0); return {a: f(t, 3), b: +(hp <= 10), c: f(f(t, 1), 4)}; }));
  // 정의가 부르는 줄보다 아래에 있어도 됨, 라이브러리 부품도 사용 뒤 이름으로
  compileText(body + '출력 a = 점수(탄, 3)\n' + fn);
  const lib = compileText('사용 in_range\n정하기 v = 입력(v, 최소=-8, 최대=8, 정수=참)\n출력 o = in_range(v, -2, 3)\n');
  assert.deepEqual(outputsOf(lib, [[-3], [-2], [3], [4]]).map(o => o.o), [0, 1, 1, 0]);
  // 같은 이름의 기본 식이 이김(함수 이름을 최대 로 정해도 기본 최대가 불림), 정의 없는 이름은 예전 오류
  const m = compileText('함수 최대(a, b)\n  결과 $a\n끝\n정하기 x = 입력(x, 최소=0, 최대=9, 정수=참)\n출력 o = 최대(x, 3)\n');
  assert.deepEqual(outputsOf(m, [[1], [7]]).map(o => o.o), [3, 7]);
  assert.match(hw('check', write('ua.hwt', '정하기 x = 입력(x, 정수=참)\n출력 o = 없는함수(x)\n')).json.error.message, /알 수 없는 식 이름 '없는함수'/);
  // 줄로 쓰면 호출(이름, ...) 로 나와 왕복이 같다
  const f = write('ub.hwt', body + fn + '출력 a = 점수(탄, 3)\n'), t2 = path.join(tmp, 'ub2.hwt');
  assert.equal(hw('convert', f, '-o', t2).rc, 0); assert.match(fs.readFileSync(t2, 'utf8'), /호출\(점수, 탄, 3\)/);
});

// 예제 msx_style.hwt: 독립 기준 규칙(if 문)과 4000틱 같음, 옛 방식(고르기 겹침 + 기억 한 줄)으로 기계가 바꾼 글과 회로가 같음, 줄 수·괄호 깊이 비교
const EX = path.join(ROOT, 'examples/msx_style.hwt');
const msxRef = ticks => {
  let ammo = 30, gren = 3, cool = 0, jump = 0, hurt = 0, burst = 0, last = 0;
  return ticks.map(([hp, enemy, dist, hostage, hdist, wall, hit, reset]) => {
    const act = (10 >= hp || (hurt >= 5 && enemy)) ? 5 : (hostage && hdist <= 2) ? 6 : (gren > 0 && cool === 0 && enemy && dist >= 2 && dist <= 5) ? 4 : (enemy && ammo > 0 && dist <= 6) ? 2 : (wall && jump === 0) ? 3 : ammo === 0 ? 0 : 1;
    const o = {행동: act, 탄: ammo, 수류탄: gren, 쿨다운: cool, 점프타이머: jump, 부상: hurt, 연속사격: burst, 직전행동: last};
    ammo = reset ? 30 : act === 2 ? Math.max(ammo - 1, 0) : act === 0 ? 30 : ammo;
    gren = reset ? 3 : act === 4 ? Math.max(gren - 1, 0) : gren;
    cool = act === 4 ? 8 : cool > 0 ? Math.max(cool - 1, 0) : cool;
    jump = act === 3 ? 6 : jump > 0 ? Math.max(jump - 1, 0) : jump;
    hurt = reset ? 0 : hit ? Math.min(hurt + 1, 9) : hurt;
    burst = act === 2 ? Math.min(burst + 1, 9) : 0;
    last = act;
    return o;
  });
};
const toOldStyle = state => {   // 새 문법을 옛 방식으로 기계적으로 푼다: 첫번째참 -> 고르기 겹침, 사이 -> 그리고(크거나같다 둘), 같은 이름 조건 줄들 -> 기억 한 줄의 다음=고르기(...)
  const clone = o => JSON.parse(JSON.stringify(o)), blk = (type, fields, inputs, extraState) => ({type, fields, inputs, ...(extraState ? {extraState} : {})});
  const walk = b => {
    if (!b || typeof b !== 'object') return b;
    for (const io of Object.values(b.inputs || {})) io.block = walk(io.block);
    if (b.next) b.next.block = walk(b.next.block);
    for (const d of b.extraState?.definitions || []) walk(d);
    if (b.extraState?.setup) b.extraState.setup = walk(b.extraState.setup);
    if (b.type === 'hw_many' && b.fields.MODE === 'priority') {
      const c = b.extraState.count, v = Array.from({length: c}, (_, i) => b.inputs['V' + i]);
      let out = v[c - 1];
      for (let k = (c - 1) / 2 - 1; k >= 0; k--) out = {block: blk('hw_decision', {MODE: 'select', EPSILON: ''}, {C: v[2 * k], A: v[2 * k + 1], B: out}, {mode: 'select'})};
      return out.block;
    }
    if (b.type === 'hw_decision' && b.fields.MODE === 'between') {
      const ge = (a, c) => ({block: blk('hw_decision', {MODE: '>=', EPSILON: ''}, {A: a, B: c}, {mode: '>='})});
      return blk('hw_decision', {MODE: 'and', EPSILON: ''}, {A: ge(b.inputs.A, b.inputs.B), B: ge(b.inputs.C, clone(b.inputs.A))}, {mode: 'and'});
    }
    return b;
  };
  const tops = state.blocks.blocks.map(walk), out = [], seen = new Map();
  for (const t of tops) {
    if (t.type === 'hw_memory' && (t.inputs.WHEN || t.inputs.NEXT)) {
      const name = t.fields.NAME;
      if (!seen.has(name)) { seen.set(name, tops.filter(x => x.type === 'hw_memory' && x.fields.NAME === name && (x.inputs.WHEN || x.inputs.NEXT))); }
      const g = seen.get(name);
      if (t !== g[0]) continue;
      if (g.length === 1 && !t.inputs.WHEN) { out.push(t); continue; }
      const plain = g.find(x => !x.inputs.WHEN);
      let nx = plain ? plain.inputs.NEXT : {block: blk('hw_memory', {...clone(t.fields)}, {})};
      for (let i = g.length - 1; i >= 0; i--) if (g[i].inputs.WHEN) nx = {block: blk('hw_decision', {MODE: 'select', EPSILON: ''}, {C: g[i].inputs.WHEN, A: g[i].inputs.NEXT, B: nx}, {mode: 'select'})};
      out.push({...t, inputs: {NEXT: nx}});
      continue;
    }
    out.push(t);
  }
  return {...state, blocks: {...state.blocks, blocks: out}};
};
const measure = text => {   // 줄 수 = 틱·주석·제목 빼고 비지 않은 줄 · 문장 수 = 들여쓰지 않고 시작한 줄(함수 끝 제외) · 가장 긴 문장 = 그 문장이 차지한 줄 수 · 괄호 깊이 = 파일 전체 최대
  const lines = text.split('\n').filter(l => l.trim() && !l.trim().startsWith('#') && !/^(틱|제목)\b/.test(l.trim()));
  let depth = 0, max = 0, statements = 0, longest = 0, cur = 0;
  for (const l of lines) {
    if (!/^[\s)]/.test(l) && l.trim() !== '끝') { statements++; cur = 1; } else cur++;
    longest = Math.max(longest, cur);
    for (const ch of l.replace(/"[^"]*"/g, '')) { if (ch === '(') { depth++; max = Math.max(max, depth); } else if (ch === ')') depth--; }
  }
  return {lines: lines.length, statements, longest, depth: max};
};
ok('7 예제 msx_style.hwt: 컴파일·검사·리뷰 오류 0, 독립 기준 규칙과 4000틱 같음', () => {
  const c = L.compile(L.load(EX)), ex = L.load(EX);
  let seed = 3; const rnd = m => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % m; };
  let hp = 99;
  const ticks = Array.from({length: 4000}, () => { hp = rnd(100) < 5 ? (rnd(100) < 30 ? rnd(11) : 11 + rnd(89)) : hp; return [hp, +(rnd(100) < 80), rnd(10), +(rnd(100) < 3), rnd(10), +(rnd(100) < 20), +(rnd(1000) < 4), +(rnd(1000) < 1)]; });
  const out = outputsOf(c, ticks), want = msxRef(ticks);
  assert.deepEqual(out, want);
  const seen = new Set(out.map(o => o.행동)); assert.equal(seen.size, 7, '일곱 행동이 모두 나와야 시험이 의미 있음: ' + [...seen]);
  const rv = hw('review', EX).json; assert.equal(rv.counts.오류, 0, JSON.stringify(rv.findings.filter(f => f.severity === '오류')));
  // 파일 안의 틱 20개
  assert.equal(hw('check', EX).rc, 0);
  assert.equal(ex.state.inputs.length, 20);
});
ok('7 예제 msx_style.hwt: 옛 방식(고르기 겹침 + 기억 한 줄)으로 기계가 바꾼 글과 회로가 같고, 줄 수·괄호 깊이를 센다', () => {
  const loaded = L.load(EX), oldState = toOldStyle(HWT.clean(loaded.state));
  const oldText = HWT.write(oldState, {collapse: false}).text, oldFile = write('msx_old.hwt', oldText);
  assert.equal(stripBlock(L.compile(L.load(oldFile))), stripBlock(L.compile(loaded)), '옛 방식과 회로가 다름');
  assert.ok(!/첫번째참|사이\(|조건=|갱신/.test(oldText));
  const longText = HWT.write(HWT.clean(loaded.state), {collapse: false}).text;   // 새 방식의 긴 쓰기(갱신 줄이 조건= 기억 줄로 풀림)
  const m = {새손글씨: measure(fs.readFileSync(EX, 'utf8')), 새긴쓰기: measure(longText), 옛방식: measure(oldText)};
  console.log('  줄 수·괄호 깊이(틱·주석·제목 줄 빼고): ' + JSON.stringify(m));
  assert.ok(m.옛방식.depth > m.새손글씨.depth, '괄호 깊이가 줄어야 함');
  fs.writeFileSync(path.join(tmp, 'measure.json'), JSON.stringify(m));
  if (process.env.MSX_MEASURE_OUT) fs.writeFileSync(process.env.MSX_MEASURE_OUT, JSON.stringify(m) + '\n' + oldText);
});

// ---------------------------------------------------------------- 2차(오퍼스 선수): 사이미만 · 그리고/또는 여럿 · 넓은 상태 부품 · 의도된 포화 무경고
let rs = 20261210; const rn = m => { rs = (rs * 1103515245 + 12345) % 2147483648; return Math.floor(rs / 7) % m; };
ok('8 사이미만(x, 아래, 위): 아래 <= x < 위, 기준 규칙과 무작위 3000틱 같음, 경계 값, 기존 사이 그대로, .hwt 왕복', () => {
  const src = '정하기 x = 입력(x, 최소=-50, 최대=400)\n정하기 lo = 입력(lo, 최소=-50, 최대=400)\n정하기 hi = 입력(hi, 최소=-50, 최대=400)\n출력 m = 사이미만(x, lo, hi)\n출력 c = 사이(x, lo, hi)\n';
  const c = compileText(src);
  const rows = Array.from({length: 3000}, () => { const lo = rn(451) - 50, hi = Math.max(-50, Math.min(400, rn(4) === 0 ? lo : lo + rn(60) - 5)); return [rn(4) === 0 ? lo : rn(4) === 0 ? hi : rn(451) - 50, lo, hi]; });
  const out = outputsOf(c, rows);
  rows.forEach(([x, lo, hi], t) => { assert.equal(out[t].m, +(lo <= x && x < hi), `사이미만 ${[x, lo, hi]}`); assert.equal(out[t].c, +(lo <= x && x <= hi), `사이 ${[x, lo, hi]}`); });
  assert.ok(out.some(o => o.m === 1) && out.some(o => o.m === 0) && out.some((o, t) => o.c === 1 && o.m === 0), '경계(위 값 자체)가 시험에 안 들어감');
  const st = HWT.clean(L.load(write('lt.hwt', src)).state), text = HWT.write(st, {collapse: false}).text;
  assert.ok(/사이미만\(/.test(text), text);
  assert.equal(stripBlock(L.compile(L.load(write('lt2.hwt', text)))), stripBlock(L.compile(L.load(write('lt3.hwt', src)))));
});
ok('8 사이미만 블록: hw_decision between_lt 가 컴파일되고 .hwt 와 같은 회로', () => {
  const lt = compileText('정하기 x = 입력(x, 최소=0, 최대=9, 정수=참)\n출력 o = 사이미만(x, 2, 5)\n');
  const state = L.load(write('ltb.hwt', '정하기 x = 입력(x, 최소=0, 최대=9, 정수=참)\n출력 o = 사이미만(x, 2, 5)\n')).state;
  const json = JSON.stringify(state);
  assert.ok(/"MODE":"between_lt"/.test(json), '블록 상태에 between_lt 가 없음');
  const again = B.compileState(JSON.parse(json));
  assert.equal(JSON.stringify(outputsOf({circuit: again}, [[1], [2], [4], [5], [6]]).map(o => o.o)), '[0,1,1,0,0]');
  assert.equal(JSON.stringify(outputsOf(lt, [[1], [2], [4], [5], [6]]).map(o => o.o)), '[0,1,1,0,0]');
});
ok('9 그리고·또는 여럿(2~7개): 기준 규칙과 무작위 3000틱, 둘이면 예전 그대로, 하나·0개는 오류, .hwt 왕복', () => {
  for (const [name, f] of [['그리고', v => +v.every(Boolean)], ['또는', v => +v.some(Boolean)]]) {
    for (const k of [2, 3, 4, 5, 6, 7]) {
      const ins = Array.from({length: k}, (_, i) => `정하기 b${i} = 입력(b${i}, 최소=0, 최대=1, 정수=참)`).join('\n');
      const src = ins + `\n출력 y = ${name}(${Array.from({length: k}, (_, i) => 'b' + i).join(', ')})\n`;
      const c = compileText(src), rows = Array.from({length: 3000}, () => Array.from({length: k}, () => +(rn(100) < (name === '그리고' ? 80 : 20)))), out = outputsOf(c, rows);
      rows.forEach((r, t) => assert.equal(out[t].y, f(r), `${name} ${k}개 틱 ${t} ${r}`));
      const text = HWT.write(HWT.clean(L.load(write('and.hwt', src)).state), {collapse: false}).text;
      assert.equal(stripBlock(L.compile(L.load(write('and2.hwt', text)))), stripBlock(c));
      const kinds = JSON.stringify(L.load(write('and3.hwt', src)).state);
      assert.equal(/"MODE":"(and|or)"/.test(kinds) && !/hw_many/.test(kinds), k === 2, `${name} ${k}개 블록 종류`);
    }
  }
  const two = '정하기 a = 입력(a, 최소=0, 최대=1, 정수=참)\n정하기 b = 입력(b, 최소=0, 최대=1, 정수=참)\n';
  assert.equal(stripBlock(compileText(two + '출력 y = 그리고(a, b)\n')), stripBlock(compileText(two + '출력 y = 그리고(a, b)\n')));
  assert.equal(hw('check', write('one.hwt', two + '출력 y = 그리고(a)\n')).rc, 1);
  assert.equal(hw('check', write('zero.hwt', two + '출력 y = 또는()\n')).rc, 1);
  // 셋 이상 = 여럿그리고 와 같은 회로
  assert.equal(stripBlock(compileText(two + '정하기 c = 입력(c, 최소=0, 최대=1, 정수=참)\n출력 y = 그리고(a, b, c)\n')), stripBlock(compileText(two + '정하기 c = 입력(c, 최소=0, 최대=1, 정수=참)\n출력 y = 여럿그리고(a, b, c)\n')));
});
const WIDE_IDS = MSX_IDS.map(i => i + '_w');
ok('10 넓은 부품 5개(_w): 값 -1024..1023 · 세기 0..1023 · N 1..1023, 기준 규칙과 무작위 3000틱 같음, 예전 부품 파일 그대로', () => {
  const rules = require('./msx_rules.js'), store = require('./lib_store.js'), table = [];
  for (const id of WIDE_IDS) {
    const item = store.item(id), specs = item.ports.inputs;
    assert.ok(specs.some(sp => sp.kind === 'bool' || sp.max >= 1023), id);
    for (const sp of specs) if (sp.kind !== 'bool') assert.ok(sp.max === 1023 && (sp.min === -1024 || sp.min === 0 || sp.min === 1), id + JSON.stringify(sp));
    const rows = Array.from({length: 3000}, () => specs.map((sp, k) => sp.kind === 'bool' ? (rnd01(id === 'every_n_w' && k === 0 ? 6 : 45)) : (rn(5) === 0 ? (rn(2) ? sp.max : sp.min) : sp.min + rn(sp.max - sp.min + 1))));
    const c = compileText(`사용 ${id}\n${declare(specs)}\n출력 y = 호출(${id}, ${specs.map((_, i) => 'x' + i).join(', ')})\n`);
    const out = outputsOf(c, rows), st = {};
    rows.forEach((r, t) => assert.equal(out[t].y, rules.rule(id, r, st), `${id} 틱 ${t} 입력 ${r}`));
    const nar = store.item(id.slice(0, -2)).network;
    table.push(`${id}: 층 ${item.network.layers} 가중치 ${item.network.weights} (좁은 판 층 ${nar.layers} 가중치 ${nar.weights})`);
  }
  console.log('  ' + table.join(' | '));
  // 게임 숫자로 실제 쓰임: 90칸 세기, 수백 픽셀 값
  const t = (id, ticks) => { const sp = store.item(id).ports.inputs; return outputsOf(compileText(`사용 ${id}\n${declare(sp)}\n출력 y = 호출(${id}, ${sp.map((_, i) => 'x' + i).join(', ')})\n`), ticks).map(o => o.y); };
  assert.deepEqual(t('counter_reset_w', [...Array.from({length: 95}, () => [1, 0, 90]), [1, 1, 90], [1, 0, 90]]).slice(88), [89, 90, 90, 90, 90, 90, 90, 0, 1]);
  assert.deepEqual(t('prev_value_w', [[300], [-700], [1023], [-1024]]), [0, 300, -700, 1023]);
  assert.deepEqual(t('increased_w', [[300], [301], [250], [1000]]), [1, 1, 0, 1]);
  assert.deepEqual(t('every_n_w', [[0, 200], ...Array.from({length: 199}, () => [0, 200]), [0, 200]]).filter(Boolean).length, 1);
  for (const id of MSX_IDS) assert.equal(store.item(id).ports.inputs.filter(sp => sp.kind !== 'bool').every(sp => sp.max === 16), true, id + ' 예전 부품 범위가 바뀜');
});
function rnd01(pct) { return rn(100) < pct ? 1 : 0; }
ok('11 의도된 포화는 경고 안 함(지키는 조건이 있으면), 진짜 넘침은 그대로 경고', () => {
  const body = next => `정하기 a = 입력(a, 최소=0, 최대=1, 정수=참)\n정하기 n = 기억(n, 최소=0, 최대=90, 정수=참)\n기억(n, 최소=0, 최대=90, 정수=참, 다음=고르기(a, ${next}, 0))\n출력 y = n\n틱 [1] * 120\n`;
  const warnCount = t => hw('check', write('w' + (seq++) + '.hwt', t)).json.warnings.length, reviewCount = t => hw('review', write('r' + (seq++) + '.hwt', t)).json.findings.filter(f => f.kind === '범위 자르기').length;
  const safe = ['고르기(작다(n, 90), 더하기(n, 1), n)', '고르기(크다(90, n), 더하기(n, 1), n)', '고르기(크거나같다(n, 90), n, 더하기(n, 1))', '고르기(작거나같다(n, 89), 더하기(n, 1), n)', '고르기(작다(n, 80), 더하기(n, 10), n)'];
  for (const nx of safe) { assert.equal(warnCount(body(nx)), 0, 'check 경고: ' + nx); assert.equal(reviewCount(body(nx)), 0, 'review 경고: ' + nx); }
  const unsafe = ['고르기(작다(n, 91), 더하기(n, 1), n)', '더하기(n, 1)', '고르기(작다(n, 90), 더하기(n, 2), n)', '고르기(작다(n, 80), 더하기(n, 12), n)', '고르기(작다(n, 90), 더하기(n, 1), 더하기(n, 1))'];
  for (const nx of unsafe) { assert.equal(warnCount(body(nx)), 1, 'check 경고가 있어야 함: ' + nx); assert.equal(reviewCount(body(nx)), 1, 'review 경고가 있어야 함: ' + nx); }
  // 포화 동작 자체: 기준 규칙(min(n+1, 90)) 과 2000틱 같음, 진짜 넘침은 --clip-warn 이 그대로 잡음
  const c = compileText(body(safe[0]).replace(/틱 .*\n$/, '')), rows = Array.from({length: 2000}, () => [rn(100) < 99 ? 1 : 0]), out = outputsOf(c, rows);
  let m = 0; rows.forEach(([a], t) => { assert.equal(out[t].y, m); m = a ? Math.min(m + 1, 90) : 0; });
  assert.ok(out.some(o => o.y === 90));
  const over = hw('run', write('over.hwt', body('더하기(n, 1)')), '--clip-warn');
  assert.ok(/틱 91 /.test(over.err) && over.json.clips[0].count > 0, over.err);
});

console.log(`\nmsx 피드백 검사 통과 ${n}건`);
fs.rmSync(tmp, {recursive: true, force: true});
