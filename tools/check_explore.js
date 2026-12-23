#!/usr/bin/env node
'use strict';
// 탐험 부품(explore_*) 검사. 바뀐 부분만 본다. 결과 파일은 만들지 않는다.
// 1 부품마다 기준 규칙(tools/explore_rules.js, 망을 안 부름)과 무작위 3000틱 비트 대조  2 흔들기 0 이면 흔들기 없는 조립(점수·횟수·가산점·고르기 부품 낱개)과 합친 부품 출력 같음
// 3 같은 씨앗이면 같은 결과, 다른 씨앗이면 달라짐  4 p=1/4 일 때 바뀐 비율 25% +-3%(그 밖 p 도)  5 값 흔듦·시작 늦춤 범위  6 심은 결함 잡힘  7 예제: 확률이 바뀐 뒤 흔들기가 적응
// 실행: node tools/check_explore.js
const assert = require('node:assert/strict');
const store = require('./lib_store.js'), H = require('../web/hwcore.js'), B = require('./block_state.js'), L = require('./hw_lib.js'), {workspace} = require('./make_library.js'), {run} = require('./run_node.js');
const {rule} = require('./library_rules.js'), R = require('./explore_rules.js');
const path = require('node:path'), fs = require('node:fs'), os = require('node:os');
let count = 0; const ok = (name, fn) => { fn(); count++; console.log('통과 ' + name); };
let sd = 777; const rnd = m => { sd = (sd * 1103515245 + 12345) % 2147483648; return (sd >>> 8) % m; };
const ids = store.listing().items.map(e => e.id).filter(i => i.startsWith('explore_'));
const outsOf = (id, rows) => { const item = store.item(id), c = B.compileState(workspace(item)); c.inputs = rows; return run(c).ticks.map(t => Object.values(t.outputs)[0]); };
const sample = (p, i) => p.kind === 'bool' ? rnd(2) : p.kind === 'real' ? p.min + rnd(Math.round((p.max - p.min) * 4) + 1) / 4 : p.min + rnd(p.max - p.min + 1);
// 입력 만들기: 상태가 있는 부품은 일부 칸을 자주 되풀이해 같은 칸이 여러 번 갱신되게 한다
const rowsFor = (id, len) => { const ports = store.item(id).ports.inputs; return Array.from({length: len}, () => ports.map((p, i) => sample(p, i))); };
ok('0 부품 목록: explore_* 부품 모두 시험 쌍 20 이상, 기준 규칙이 아는 id', () => {
  assert.ok(ids.length >= 13, ids.join());
  for (const id of ['explore_score_4x4', 'explore_count_4x4', 'explore_bonus', 'explore_pick_4', 'explore_shake_pick_4', 'explore_shake_jitter', 'explore_shake_delay', 'explore_agent_4x4']) assert.ok(ids.includes(id), id);
  for (const id of ids) { const t = JSON.parse(fs.readFileSync('library/state/' + id + '.test.json', 'utf8')); assert.ok(t.pairs.length >= 20, id); assert.notEqual(rule(id, store.item(id).ports.inputs.map(p => p.kind === 'bool' ? 0 : p.min), {}), undefined); }
});
const TICKS = 3000;
for (const id of ids) {
  ok('1 ' + id + ' 기준 규칙과 ' + TICKS + '틱 비트 대조', () => {
    const rows = rowsFor(id, TICKS), st = {}, outs = outsOf(id, rows);
    let moved = new Set();
    rows.forEach((r, j) => { const e = rule(id, r, st)[0]; assert.equal(H.hex(outs[j]), H.hex(e), id + ' 틱 ' + j + ' ' + JSON.stringify(r)); moved.add(e); });
    assert.ok(moved.size >= 2, id + ' 출력이 한 값뿐입니다(판별력 없음)');
  });
}
// 2 흔들기 0 이면 흔들기 없는 조립과 같음. 조립 = 점수 낱개 K 개 + 횟수 낱개 K 개 + 가산점 K 개 + 고르기 (낱개마다 같은 갱신을 받아 칸을 따로 들고 있음)
ok('2 흔들기 pn=0: 합친 부품(explore_agent_4x4) = 낱개 부품 조립(점수 4 + 횟수 4 + 가산점 4 + 고르기), 3000틱', () => {
  const K = 4, lines = ['사용 explore_score_4x4', '사용 explore_count_4x4', '사용 explore_bonus', '사용 explore_pick_4', '사용 explore_agent_4x4',
    '정하기 u = 입력(u, 최소=0, 최대=1, 정수=참)', '정하기 ls = 입력(ls, 최소=0, 최대=3, 정수=참)', '정하기 lk = 입력(lk, 최소=0, 최대=3, 정수=참)', '정하기 r = 입력(r, 최소=-128, 최대=127, 정수=참)',
    '정하기 s = 입력(s, 최소=0, 최대=3, 정수=참)', '정하기 c = 입력(c, 최소=0, 최대=64, 정수=참)'];
  for (let k = 0; k < K; k++) { lines.push(`정하기 q${k} = explore_score_4x4(u, ls, lk, r, s, ${k})`); lines.push(`정하기 m${k} = explore_count_4x4(u, ls, lk, s, ${k})`); lines.push(`정하기 b${k} = explore_bonus(m${k}, c)`); }
  lines.push(`출력 조립 = explore_pick_4(${[0, 1, 2, 3].map(k => 'q' + k).join(', ')}, ${[0, 1, 2, 3].map(k => 'b' + k).join(', ')})`, '출력 합친 = explore_agent_4x4(u, ls, lk, r, s, c, 0, 5)');
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'explore-')), 'compose.hwt'); fs.writeFileSync(f, lines.join('\n') + '\n');
  const circuit = L.compile(L.load(f)).circuit;
  const rows = Array.from({length: TICKS}, (_, i) => [+(i > 0), rnd(4), rnd(4), [0, 100, 100, 100, 60][rnd(5)] * (rnd(8) === 0 ? -1 : 1), rnd(4), [0, 4, 16, 40][(i >> 9) % 4]]);
  const res = run({...circuit, inputs: rows}); const diff = res.ticks.filter(t => t.outputs['조립'] !== t.outputs['합친']).length;
  assert.equal(diff, 0, '조립과 합친 부품이 ' + diff + '틱에서 다름'); assert.ok(new Set(res.ticks.map(t => t.outputs['합친'])).size === 4, '네 기술 다 골라야 의미 있음');
});
ok('2 흔들기 없는 낱개: shake_pick pn=0 은 입력 그대로, jitter j=0 은 입력 그대로, delay d=0 은 시작과 같은 틱', () => {
  const ks = Array.from({length: TICKS}, () => [rnd(4), 0, 1 + rnd(96)]);
  assert.deepEqual(outsOf('explore_shake_pick_4', ks), ks.map(r => r[0]));
  const vs = Array.from({length: TICKS}, () => [rnd(2048) - 1024, 0, 7]);
  assert.deepEqual(outsOf('explore_shake_jitter', vs), vs.map(r => r[0]));
  const ds = Array.from({length: TICKS}, () => [rnd(2), 0, 9]);
  assert.deepEqual(outsOf('explore_shake_delay', ds), ds.map(r => r[0]));
});
ok('3 같은 씨앗이면 같은 결과(합친 부품 3000틱 두 번), 다른 씨앗이면 흔들림이 다름', () => {
  const mk = seed => Array.from({length: TICKS}, (_, i) => [+(i > 0), i % 4, i % 3, 50, (i * 7) % 4, 8, 2, seed]);
  const a = outsOf('explore_agent_4x4', mk(11)), b = outsOf('explore_agent_4x4', mk(11)), c = outsOf('explore_agent_4x4', mk(12));
  assert.deepEqual(a, b); assert.ok(a.filter((v, i) => v !== c[i]).length > 100, '씨앗이 달라도 같음');
  const fixedK = seed => Array.from({length: 600}, () => [1, 2, seed]);
  assert.deepEqual(outsOf('explore_shake_pick_8', fixedK(5)), outsOf('explore_shake_pick_8', fixedK(5)));
  assert.notDeepEqual(outsOf('explore_shake_pick_8', fixedK(5)), outsOf('explore_shake_pick_8', fixedK(6)));
});
ok('4 흔들기 확률: p=1/4 일 때 바뀐 비율 25% +-3%, p=1/8·1/2·0·1 도 맞음, 바뀐 기술은 항상 원래와 다름, 모든 다른 기술이 나옴', () => {
  for (const [pn, want] of [[2, .25], [1, .125], [4, .5], [0, 0], [8, 1]]) {
    const ks = Array.from({length: TICKS}, (_, i) => [i % 8, pn, 3]), o = outsOf('explore_shake_pick_8', ks);
    const changed = o.filter((v, i) => v !== ks[i][0]).length / TICKS;
    assert.ok(Math.abs(changed - want) <= 0.03, 'pn=' + pn + ' 바뀐 비율 ' + changed);
    if (pn === 2) { const seen = new Set(o.filter((v, i) => v !== ks[i][0])); assert.equal(seen.size, 8, '바뀐 기술 종류 ' + [...seen]); }
  }
});
ok('5 값 흔듦: 차이가 -j..j 안에서 양쪽 다 나옴 · 평균 0 근처, 시작 늦춤: 0..d 틱 안, 늦춤 종류 모두 나옴', () => {
  for (const j of [1, 3, 8]) {
    const o = outsOf('explore_shake_jitter', Array.from({length: TICKS}, () => [0, j, 4])), seen = new Set(o);
    assert.ok([...seen].every(v => v >= -j && v <= j) && seen.size === 2 * j + 1, 'j=' + j + ' ' + [...seen].sort()); assert.ok(Math.abs(o.reduce((a, v) => a + v, 0) / TICKS) < 0.3 * j + 0.2);
  }
  assert.equal(outsOf('explore_shake_jitter', [[1023, 8, 3], [1023, 8, 3], [-1024, 8, 3]]).every(v => v >= -1024 && v <= 1023), true);
  for (const d of [2, 5, 8]) {
    const rows = Array.from({length: 4000}, (_, i) => [+(i % 12 === 0), d, 3]), o = outsOf('explore_shake_delay', rows), lags = [];
    rows.forEach((r, i) => { if (r[0]) { let k = 0; while (!o[i + k]) k++; lags.push(k); } });
    assert.ok(Math.max(...lags) <= d && new Set(lags).size === d + 1, 'd=' + d + ' ' + [...new Set(lags)].sort());
  }
});
ok('6 심은 결함: 호기심 표를 바꾼 기준 규칙, 흔들기 확률을 한 칸 올린 기준 규칙은 회로와 어긋남이 잡힘', () => {
  const rows = rowsFor('explore_agent_4x4', 1000).map((r, i) => { r[4] = i % 4; r[0] = +(i > 0); return r; }), outs = outsOf('explore_agent_4x4', rows);
  const mism = fn => { const st = {}; return rows.filter((r, j) => H.hex(fn(r, st)) !== H.hex(outs[j])).length; };
  assert.equal(mism((r, st) => rule('explore_agent_4x4', r, st)[0]), 0);
  const saveV = R.VAL.slice(); R.VAL[0] = 0.5; assert.ok(mism((r, st) => rule('explore_agent_4x4', r, st)[0]) > 0, '표 결함 못 잡음'); R.VAL.splice(0, R.VAL.length, ...saveV);
  const wrongP = rows.map(r => { const q = [...r]; q[6] = Math.min(8, q[6] + 1); return q; }), s2 = {};
  assert.ok(wrongP.filter((r, j) => H.hex(rule('explore_agent_4x4', r, s2)[0]) !== H.hex(outs[j])).length > 0, '확률 결함 못 잡음');
});
ok('7 예제 bandit_demo: 확률이 바뀐 뒤 흔들기 있는 쪽만 최선을 되찾음(매크로 0%, 흔들기 없는 쪽 30% 미만, 흔들기 있는 쪽 50% 이상)', () => {
  const D = require('./explore_demo.js'), by = Object.fromEntries(D.results.map(r => [r.name, r]));
  assert.equal(by['매크로(고정)'].curve[3], 0); assert.ok(by['평균만'].curve[3] < 0.3 && by['평균+호기심'].curve[3] < 0.3, JSON.stringify([by['평균만'].curve, by['평균+호기심'].curve]));
  assert.ok(by['평균+호기심+흔들기'].curve[3] >= 0.5, by['평균+호기심+흔들기'].curve.join());
  assert.ok(by['평균+호기심+흔들기'].total > by['매크로(고정)'].total && by['평균+호기심+흔들기'].total > by['평균만'].total);
});
console.log('check_explore 통과 ' + count + '건');
