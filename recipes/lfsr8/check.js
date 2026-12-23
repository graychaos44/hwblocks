'use strict';
const path = require('node:path');
const L = require('../_lib');
const ref = require('./ref');
const file = path.join(__dirname, 'circuit.hwt');
const rng = L.makeRng(20261209);
const streams = [
  Array(600).fill(1),                                              // 주기 255 를 두 바퀴 넘게
  Array.from({ length: 8000 }, () => rng.int(2)),                  // 걸음 켜고 끄기
  Array.from({ length: 3000 }, () => (rng.int(10) < 8 ? 1 : 0)),
];
function compare(f, tally) {
  for (const s of streams) {
    const res = L.runCircuit(f, s.map(g => ({ 걸음: g })));
    const want = ref.expected(s);
    res.ticks.forEach((t, i) => tally.eq(`상태${i + 1}`, t.outputs['상태'], want[i]));
  }
  return tally.bad;
}
const tally = L.makeTally();
compare(file, tally);
// 주기 검사: 255 걸음 뒤 시드로 돌아오고 그 사이 상태가 모두 다르다
const seq = ref.expected(Array(256).fill(1));
tally.eq('주기 255 복귀', seq[255], seq[0]);
tally.eq('서로 다른 상태 255개', new Set(seq.slice(0, 255)).size, 255);
L.expectCaught('XOR 마지막을 또는으로', f => compare(f, L.makeTally()), file, '정하기 fb = 그리고(o3', '정하기 fb = 또는(o3');
L.finish('lfsr8', tally, '결함 1종 잡힘');
