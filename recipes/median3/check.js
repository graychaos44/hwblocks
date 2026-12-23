'use strict';
const path = require('node:path');
const L = require('../_lib');
const ref = require('./ref');
const file = path.join(__dirname, 'circuit.hwt');
const rng = L.makeRng(20261209);
const edge = [0, 1, 127, 128, 129, 254, 255];
const streams = [
  [5, 9, 2, 200, 3, 128, 128, 0, 255, 7],
  Array.from({ length: 6000 }, () => rng.int(256)),
  Array.from({ length: 6000 }, () => edge[rng.int(edge.length)]),
  Array.from({ length: 6000 }, () => (rng.int(10) === 0 ? 255 : 100 + rng.int(3))), // 튀는 값
];
function compare(f, tally) {
  for (const s of streams) {
    const res = L.runCircuit(f, s.map(v => ({ 값: v })));
    const want = ref.expected(s);
    res.ticks.forEach((t, i) => { tally.eq(`중앙값${i + 1}`, t.outputs['중앙값'], want[i].중앙값); tally.eq(`현재값${i + 1}`, t.outputs['현재값'], want[i].현재값); });
  }
  return tally.bad;
}
const tally = L.makeTally();
compare(file, tally);
L.expectCaught('최소 대신 최대', f => compare(f, L.makeTally()), file, '정하기 중앙값 = 최소(큰값', '정하기 중앙값 = 최대(큰값');
L.finish('median3', tally, '결함 1종 잡힘');
