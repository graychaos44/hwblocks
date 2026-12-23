'use strict';
const path = require('node:path');
const L = require('../_lib');
const ref = require('./ref');

const file = path.join(__dirname, 'circuit.hwt');
const tally = L.makeTally();
const rng = L.makeRng(20261208);
const streams = [
  [0, 1, 1, 0, 1, 1, 1, 0],       // 설명서 예
  [1, 1, 1, 1, 1, 1, 0, 0],       // 겹치는 연속
  [1, 0, 1, 0, 1, 0, 1, 0],       // 한 번도 없음
  [], // 빈 열은 틱이 없어 건너뜀
  Array.from({ length: 20000 }, () => (rng.int(100) < 60 ? 1 : 0)), // 무작위 20000틱
];
let ticks = 0;
for (const bits of streams) {
  if (bits.length === 0) continue;
  const res = L.runCircuit(file, bits.map(b => ({ 누름: b })));
  const want = ref.expected(bits);
  res.ticks.forEach((t, i) => tally.eq(`틱${i + 1}`, t.outputs['찾음'], want[i]));
  ticks += bits.length;
}
L.finish('seq_detect', tally, `틱 ${ticks}`);
