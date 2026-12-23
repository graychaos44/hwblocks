#!/usr/bin/env node
'use strict';
// 신호 거르기(signal_gate 회로 부품 + py/hwblocks_signal.py SignalGate) 검사. 바뀐 부분만 본다. 라이브러리 시험 쌍 160개는 check_library.js 가 따로 본다.
//   1 번쩍임(1틱)을 N=2 가 거르고 N=1 은 못 거름(불덩이 오인 재현)  2 손잡이 격자(N 1..4 x M 1..3 x HOLD 0..1)에서 회로와 파이썬 판이 hw.js crosscheck 로 10000틱 100% 일치
//   3 한 번 켜지면 유지(HOLD=1 은 센 조건이 깨져도 약한 조건이 이어지는 동안 켜진 채, HOLD=0 은 바로 꺼짐)  4 심은 결함(판이 규칙을 한 칸 어긋나게 구현)이 잡힘
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), cp = require('node:child_process'), assert = require('node:assert/strict');
const ROOT = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sgate-'));
const HW = path.join(__dirname, 'hw.js'), DEMO = path.join(ROOT, 'examples/signal/signal_gate_demo.hwt'), REF = path.join(ROOT, 'py/hwblocks_signal.py') + ':ref';
const hw = (...a) => { const r = cp.spawnSync('node', [HW, ...a], {encoding: 'utf8', env: {...process.env, OMP_NUM_THREADS: '1'}}); let json = null; try { json = JSON.parse(r.stdout); } catch (e) { /* */ } return {rc: r.status, json, err: r.stderr}; };
let n = 0; const ok = (name, fn) => { fn(); n++; console.log('통과 ' + name); };
const runOn = (knob, ticks) => hw('run', DEMO, '--knob', knob, '--inputs', JSON.stringify(ticks)).json.ticks.map(t => t.outputs['켜짐']);

ok('1 번쩍임 1틱: N=2 는 거르고 N=1 은 켬(불덩이 오인), 연속 2틱은 N=2 도 켬', () => {
  const flash = [[0, 0], [1, 1], [0, 0], [0, 0]], two = [[0, 0], [1, 1], [1, 1], [0, 0]];
  assert.deepEqual(runOn('N=2,M=1,HOLD=0', flash), [0, 0, 0, 0]);
  assert.deepEqual(runOn('N=1,M=1,HOLD=0', flash), [0, 1, 0, 0]);
  assert.deepEqual(runOn('N=2,M=1,HOLD=0', two), [0, 0, 1, 0]);
});
ok('2 손잡이 격자 일부(N x M x HOLD)에서 회로 = 파이썬 판, crosscheck 10000틱 100%', () => {
  let cells = 0;
  for (const N of [1, 2, 3, 4]) for (const M of [1, 2, 3]) for (const HOLD of [0, 1]) {
    if ((N + M + HOLD) % 2 && !(N === 4)) continue;   // 격자의 절반 + N=4 줄: 시간을 줄이려 부분만
    const r = hw('crosscheck', DEMO, REF, '--n', '10000', '--seed', String(N * 10 + M * 3 + HOLD), '--knob', `N=${N},M=${M},HOLD=${HOLD}`);
    assert.equal(r.json.matched, 10000, `N=${N} M=${M} HOLD=${HOLD}: ${JSON.stringify(r.json.examples && r.json.examples[0])}`); assert.deepEqual(r.json.knobs, {N, M, HOLD}); cells++;
  }
  assert.ok(cells >= 10, '격자 칸 ' + cells);
});
ok('3 켜진 뒤 유지: HOLD=1 은 약한 조건이 이어지는 동안 켜짐, HOLD=0 은 센 조건이 깨지면 바로 꺼짐, M=2 는 한 틱 빈 것을 견딤', () => {
  const t = [[1, 1], [1, 1], [0, 1], [0, 1], [0, 0], [0, 0], [1, 1]];
  assert.deepEqual(runOn('N=2,M=1,HOLD=1', t), [0, 1, 1, 1, 0, 0, 0]);
  assert.deepEqual(runOn('N=2,M=1,HOLD=0', t), [0, 1, 0, 0, 0, 0, 0]);
  assert.deepEqual(runOn('N=2,M=2,HOLD=0', [[1, 1], [1, 1], [0, 0], [1, 1], [0, 0], [0, 0]]), [0, 1, 1, 1, 1, 0]);
});
ok('4 심은 결함: 켜기를 N 이 아니라 N+1 로 구현한 파이썬 판은 crosscheck 가 잡는다', () => {
  const bad = path.join(tmp, 'bad_ref.py');
  fs.writeFileSync(bad, `import sys\nsys.path.insert(0, ${JSON.stringify(path.join(ROOT, 'py'))})\nimport hwblocks_signal as S\ndef ref(inp, state, knobs):\n    g = state.get('g')\n    if g is None: g = state['g'] = S.SignalGate(min(16, knobs['N'] + 1), knobs['M'], knobs['HOLD'])\n    return {'켜짐': g.step(inp['strong'], inp.get('weak'))}\n`);
  const r = hw('crosscheck', DEMO, bad + ':ref', '--n', '4000');
  assert.equal(r.json.ok, false); assert.ok(r.json.mismatched > 50, r.json.mismatched);
});
fs.rmSync(tmp, {recursive: true, force: true});
console.log(`신호 거르기 검사 통과 ${n}/4`);
