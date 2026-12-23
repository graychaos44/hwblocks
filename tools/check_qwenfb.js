#!/usr/bin/env node
'use strict';
// 퀜4 피드백(12-17) 검사: (1) 입력 센티널 입력(이름, ..., 없음=, 대신=)  (2) 작성 함정 3종 경고(review)  (3) 기본 꺼짐: 옵션 안 쓴 회로는 그대로.
// 새 기능만 본다(전체 재검사 아님). 사용: node tools/check_qwenfb.js
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const HW = require('./hw.js'), L = require('./hw_lib.js'), R = require('./hw_review.js'), HWT = require('./hwt.js');
const ROOT = path.join(__dirname, '..'), EX = n => path.join(ROOT, 'examples/qwenfb', n);
let fails = 0;
const ok = (name, cond, extra = '') => { console.log(`${cond ? '통과' : '실패'}  ${name}${extra ? '  ' + extra : ''}`); if (!cond) fails++; };
const tryRun = (file, input) => { try { return {out: HW.cmdRun(file, {inputs: JSON.stringify([input])}).ticks[0].outputs}; } catch (e) { return {err: e.message}; } };

// ---- (1) 센티널: 기준 구현(글로 직접 쓴 식)과 값마다 대조
{
  const near = EX('sentinel_near.hwt'), far = EX('sentinel_far.hwt');
  const refNear = x => (x < 0 ? 100 : x), refFar = x => (x > 100 ? 7 : x);   // 없음 쪽 전체(S..범위 사이)가 대신 값
  let n = 0, bad = 0;
  for (const x of [-1, 0, 1, 10, 29, 30, 31, 50, 99, 100]) { const r = tryRun(near, {dx: x}); n++; if (!r.out || r.out['거리'] !== refNear(x) || r.out['가까움'] !== (refNear(x) < 30 ? 1 : 0)) bad++; }
  for (const x of [0, 7, 100, 101, 5000, 1000000000]) { const r = tryRun(far, {t: x}); n++; if (!r.out || r.out.t !== refFar(x)) bad++; }
  ok(`센티널 값 대조 ${n}개 어긋남 ${bad}`, bad === 0);
  const e1 = tryRun(near, {dx: -5}), e2 = tryRun(near, {dx: 101});
  ok('범위 밖(없음 표시도 아닌 값)은 여전히 오류', !!e1.err && !!e2.err && /칸 범위 밖: dx/.test(e1.err));
  ok('오류 메시지가 옵션(없음=, 대신=)과 문서 위치(HWT.md 15절)를 가리킴', /없음=값, 대신=값/.test(e1.err) && /HWT\.md 15절/.test(e1.err), e1.err.slice(0, 40));
  // 연산 수: 대신 값이 끝이면 최대 하나, 아니면 비교+고르기가 더
  const st = f => HW.cmdCheck(f, {}).stats;
  const base = fs.readFileSync(EX('sentinel_near.hwt'), 'utf8');
  ok('센티널 연산 수 기록', true, `near(대신=끝) 연산 ${st(near).ops}/층 ${st(near).layers}, far(대신=7) 연산 ${st(far).ops}/층 ${st(far).layers}`);
  // 같은 .hwt 를 블록 JSON 으로 갔다 와도 회로가 같다
  const tmpf = path.join(require('node:os').tmpdir(), 'qwenfb_rt_' + process.pid + '.hwt');
  { const w = HWT.write(HWT.clean(HWT.parse(base).state)); fs.writeFileSync(tmpf, typeof w === "string" ? w : w.text); }
  const circ = f => JSON.stringify(L.compile(L.load(f)).circuit);
  ok('글 -> 블록 -> 글 왕복 회로 동일', circ(near) === circ(tmpf)); fs.rmSync(tmpf, {force: true});
  // 잘못 쓴 옵션
  const msgs = [['없음=-1 만', "입력(x, 최소=0, 최대=9, 없음=-1)\n"], ['범위 안 없음', "입력(x, 최소=0, 최대=9, 없음=3, 대신=1)\n"], ['대신이 범위 밖', "입력(x, 최소=0, 최대=9, 없음=-1, 대신=20)\n"]];
  for (const [name, body] of msgs) { let m = null; try { HWT.parse('출력 o = ' + body); } catch (e) { m = e.message; } ok('쓰는 법 오류: ' + name, !!m, (m || '').slice(0, 50)); }
}
// ---- (1b) 입력묶음 센티널(12-18, 이슈 #4): 칸마다 기준 식과 대조, 쓰는 법 오류, 키 안 쓰면 예전과 같음
{
  const g = EX('sentinel_group.hwt');
  const refD = x => (x < 0 ? 10000 : x), refG = x => (x > 100 ? 50 : x);
  let n = 0, bad = 0;
  const xs = [-1, -0.5, 0, 0.25, 12.5, 9999.5, 10000], gs = [0, 7, 100, 100.5, 5000, 1000000000];
  for (let i = 0; i < xs.length; i++) for (const k of [0, 1, 2]) {   // k = 거리 돌림 위치
    const d = [xs[(i + k) % xs.length], xs[(i + 2 + k) % xs.length], xs[(i + 4 + 2 * k) % xs.length]], gg = [gs[i % gs.length], gs[(i + 3) % gs.length]];
    const inp = {'목표[0,0]': gg[0], '목표[0,1]': gg[1]}; d.forEach((v, j) => inp[`거리[0,${j}]`] = v);
    const r = tryRun(g, inp); n++;
    if (!r.out || r.out.d0 !== refD(d[0]) || r.out.d1 !== refD(d[1]) || r.out.d2 !== refD(d[2]) || r.out.g0 !== refG(gg[0]) || r.out.g1 !== refG(gg[1])) bad++;
  }
  ok(`묶음 센티널 값 대조 ${n}틱 어긋남 ${bad}`, bad === 0);
  const e = tryRun(g, {'거리[0,0]': -2, '거리[0,1]': 0, '거리[0,2]': 0, '목표[0,0]': 0, '목표[0,1]': 0});
  ok('묶음: 없음 표시도 아닌 범위 밖 값은 여전히 오류', !!e.err, (e.err || '').slice(0, 40));
  const bads = [['묶음 없음= 만', "입력묶음(m, 1, 2, 최소=0, 최대=9, 없음=-1)\n출력 o = 칸읽기(m, 0, 0)\n"], ['묶음 범위 안 없음', "입력묶음(m, 1, 2, 최소=0, 최대=9, 없음=3, 대신=1)\n출력 o = 칸읽기(m, 0, 0)\n"], ['묶음 대신이 범위 밖', "입력묶음(m, 1, 2, 최소=0, 최대=9, 없음=-1, 대신=20)\n출력 o = 칸읽기(m, 0, 0)\n"]];
  for (const [name, body] of bads) { let m = null; try { HWT.parse(body); } catch (er) { m = er.message; } ok('쓰는 법 오류: ' + name, !!m, (m || '').slice(0, 50)); }
  const plain = "입력묶음(m, 1, 2, 최소=0, 최대=9, 정수=거짓)\n출력 o = 더하기(칸읽기(m, 0, 0), 칸읽기(m, 0, 1))\n";
  ok('키 안 쓴 입력묶음은 블록이 예전과 같음(감싸기 없음)', !/hw_decision|"min"|"max"/.test(JSON.stringify(HWT.clean(HWT.parse(plain).state))));
}
// ---- (1c) 행과 열에 맞춰 칸별 대신 값을 고른다.
{
  const text = `입력묶음(거리, 2, 3, 최소=0, 최대=10, 정수=거짓, 없음=-2, 대신=[0, 1.5, 2, 3, 4, 10])
입력묶음(목표, 1, 2, 최소=-5, 최대=5, 없음=9, 대신=[5, -3])
함수 읽기(r, c)
  결과 칸읽기(거리, r, (c+3)%3)
끝
반복 i = 1..0
  반복 j = 0..2
    정하기 d[i][j] = 읽기(정수식(i), 정수식(j))
  끝
끝
출력 d = 값묶음(d[0][0], d[0][1], d[0][2], d[1][0], d[1][1], d[1][2])
출력 g = 값묶음(칸읽기(목표, 0, 0), 칸읽기(목표, 0, 1))
출력 다시 = 칸읽기(거리, 1, 2)`;
  const compile = src => L.compile({kind: 'hwt', state: HWT.parse(src).state}).circuit;
  const circuit = compile(text);
  const inputs = [[-2, -2, -2, -2, -2, -2, 9, 9], [-0.5, -1, 0, 3.5, 7, 10, 6, 8], [10, 1, 4, 2, 0, 0.5, -5, 5]];
  const expected = [[0, 1.5, 2, 3, 4, 10, 5, -3, 10], [0, 1.5, 0, 3.5, 7, 10, 5, -3, 10], [10, 1, 4, 2, 0, 0.5, -5, 5, 0.5]];
  assert.deepEqual(L.runCircuit(circuit, inputs).ticks.map(t => Object.values(t.outputs)), expected);
  assert.throws(() => L.runCircuit(circuit, [[-3, 0, 0, 0, 0, 0, 0, 0]]), /칸 범위 밖/);
  ok('칸별 대신 값, 범위 양쪽과 사이 값, 반복·함수·다시 읽기', true);
  const blocks = JSON.parse(JSON.stringify(HWT.clean(HWT.parse(text).state)));
  assert.deepEqual(L.compile({kind: 'blocks', state: blocks}).circuit, circuit);
  assert.deepEqual(compile(HWT.write(blocks).text), circuit);
  for (const value of [0, 7]) {
    const group = '[0, 1.5, 2, 3, 4, 10]';
    assert.deepEqual(compile(text.replace(group, JSON.stringify(Array(6).fill(value)))), compile(text.replace(group, String(value))));
  }
  blocks.blocks.blocks[0].extraState.sentinel.values.pop();
  assert.throws(() => L.compile({kind: 'blocks', state: blocks}), /칸별 대신/);
  ok('칸별 대신 값 블록 왕복, 같은 값 목록과 묶음 한 값의 회로 일치', true);
  const bad = ['대신=[1,2]', '없음=-1, 대신=[]', '없음=-1, 대신=[1]', '없음=-1, 대신=[1,2,3]',
    '없음=-1, 대신=[1,10]', '없음=-1, 대신=[-1,2]', '없음=3, 대신=[1,2]', '없음=-1, 대신=[1,x]'];
  for (const args of bad) assert.throws(() => HWT.parse(`입력묶음(m, 1, 2, 최소=0, 최대=9, ${args})`), HWT.HwtError);
  assert.throws(() => HWT.parse('출력 x = 입력(x, 없음=-1, 대신=[0])'), HWT.HwtError);
  assert.throws(() => HWT.parse('출력 x = 칸읽기(m, 0, 0)\n입력묶음(m, 1, 1, 없음=-2, 대신=[0])'), /먼저 선언/);
  ok('칸별 대신 목록 길이·범위·문법과 선언 순서 오류', true);
}
// ---- (2) 함정 3종: 재현 예제는 경고, 고친 예제는 경고 없음
{
  const kinds = f => R.review(L.load(f)).findings.filter(x => ['묶음 정수 기본값', '묶음 기본 범위', '입력 칸 순서'].includes(x.kind));
  for (const [file, kind, fixed] of [['trap_real_group.hwt', '묶음 정수 기본값', 'trap_real_group_fixed.hwt'], ['trap_default_range.hwt', '묶음 기본 범위', 'trap_default_range_fixed.hwt'], ['trap_order.hwt', '입력 칸 순서', 'trap_order_fixed.hwt']]) {
    const k = kinds(EX(file)), kf = kinds(EX(fixed));
    ok(`함정 ${kind}: 재현 예제는 경고 1건, 고친 예제는 0건`, k.length === 1 && k[0].kind === kind && k[0].severity === '경고' && !!k[0].fix && kf.length === 0, `고친 것 ${kf.length}건`);
    const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'hwkeys-'));
    try {
      const o = path.join(dir, 'blocks.json');
      for (const source of [file, fixed]) {
        HW.cmdConvert(EX(source), {o});
        const plain = L.compile(L.load(o)).circuit;
        assert.deepEqual(kinds(o), []);
        assert.doesNotMatch(fs.readFileSync(o, 'utf8'), /__kw|__pos/);
        const {opts} = HW.parseArgs(['--keep-input-keys', '-o', o]);
        HW.cmdConvert(EX(source), opts);
        assert.deepEqual(kinds(o), kinds(EX(source)));
        assert.deepEqual(L.compile(L.load(o)).circuit, plain);
        assert.throws(() => HW.cmdConvert(EX(source), {...opts, to: 'circuit'}), /블록 JSON/);
      }
      ok(`입력 키 보존 후 ${kind} 경고·위치와 회로 일치`, true);
    } finally { fs.rmSync(dir, {recursive: true, force: true}); }
  }
  // 재현 예제가 실제로 실행 때 그 오류를 내는지(경고가 진짜 문제를 가리킴)
  const real = (f, re) => { try { HW.cmdRun(EX(f), {}); return false; } catch (e) { return re.test(e.message); } };
  ok('재현 예제 (가) 는 실제로 격자 오류', real('trap_real_group.hwt', /격자/));
  ok('재현 예제 (나) 는 실제로 범위 밖 오류', real('trap_default_range.hwt', /범위 밖/));
  ok('재현 예제 (다) 는 실제로 한 칸 밀려 실행 오류', real('trap_order.hwt', /범위 밖|방향 입력/));
  ok('고친 예제 (다) 는 이름 틱으로 정상 실행', (() => { try { HW.cmdRun(EX('trap_order_fixed.hwt'), {}); return true; } catch (e) { return false; } })());
  // 라이브러리·예제 전체에서 거짓 경고가 안 뜨는지(.hwt 전부) 는 tools/check_qwenfb.js --scan
}
// ---- (3) 기본 꺼짐: 옵션을 안 쓴 예제는 회로 JSON 이 같다(새 꼬리표 __kw 가 안 샌다)
{
  for (const f of ['examples/hwt/connect4_move.hwt', 'examples/hwt/all22.hwt', 'examples/options/indexexpr.hwt']) {
    const loaded = L.load(path.join(ROOT, f)), txt = JSON.stringify(HWT.clean(loaded.state));
    ok(`기본 꺼짐: ${f} 블록 JSON 에 __kw/__pos 없음`, !/__kw|__pos/.test(txt));
  }
}
if (process.argv.includes('--scan')) {   // 저장소 .hwt 전부에 새 경고가 몇 건 뜨는지
  const NEW = ['묶음 정수 기본값', '묶음 기본 범위', '입력 칸 순서'];
  const walk = (d, o = []) => { for (const e of fs.readdirSync(d, {withFileTypes: true})) { if (['node_modules', '.git', 'target', 'out', 'scratch'].includes(e.name)) continue; const p = path.join(d, e.name); e.isDirectory() ? walk(p, o) : o.push(p); } return o; };
  const files = walk(ROOT).filter(f => f.endsWith('.hwt')); let done = 0; const hits = [];
  for (const f of files) { try { const r = R.review(L.load(f)); done++; for (const x of r.findings) if (NEW.includes(x.kind)) hits.push(path.relative(ROOT, f) + ' ' + x.kind); } catch (e) { /* 일부러 틀린 예제(bad/defect) */ } }
  console.log(`.hwt ${files.length}개 중 리뷰된 ${done}개: 새 경고 ${hits.length}건 ${hits.join('; ')}`);
}
console.log(fails ? `실패 ${fails}건` : '전부 통과');
process.exit(fails ? 1 : 0);
