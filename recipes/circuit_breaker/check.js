'use strict';
// 회로 차단기 회로와 기준 구현을 매 틱 대조한다(임계 3, 쿨다운 5).
const path = require('node:path');
const L = require('../_lib');
const { makeBreaker } = require('./ref');

const file = path.join(__dirname, 'circuit.hwt');
const tally = L.makeTally();
const rng = L.makeRng(20261208);
const ticks = [];
// 장면 여러 개를 이어 붙인다: 계속 실패, 계속 성공, 실패율이 바뀌는 무작위.
for (let i = 0; i < 40; i++) ticks.push([1, 0]);
for (let i = 0; i < 40; i++) ticks.push([1, 1]);
for (const failRate of [10, 40, 70, 95, 50]) {
  for (let i = 0; i < 4000; i++) {
    const req = rng.int(100) < 80 ? 1 : 0;
    const ok = req === 1 && rng.int(100) >= failRate ? 1 : 0; // 요청 없으면 성공 0
    ticks.push([req, ok]);
  }
}
const res = L.runCircuit(file, ticks.map(([요청, 성공]) => ({ 요청, 성공 })));
const b = makeBreaker(3, 5);
const seen = { 0: 0, 1: 0, 2: 0 };
res.ticks.forEach((t, i) => {
  const want = b.tick(ticks[i][0], ticks[i][1]);
  seen[want.상태]++;
  for (const k of ['허용', '상태', '실패남음', '쿨다운']) tally.eq(`틱${i + 1} ${k}`, t.outputs[k], want[k]);
});
// 세 상태를 모두 지나갔는지 확인한다(안 지났으면 검사가 약한 것이다).
tally.eq('상태 0 지남', seen[0] > 0, true);
tally.eq('상태 1 지남', seen[1] > 0, true);
tally.eq('상태 2 지남', seen[2] > 0, true);
L.finish('circuit_breaker', tally, `틱 ${ticks.length}, 닫힘 ${seen[0]} 열림 ${seen[1]} 반열림 ${seen[2]}`);
