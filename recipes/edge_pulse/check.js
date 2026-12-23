'use strict';
const path = require('node:path');
const L = require('../_lib');
const ref = require('./ref');
const file = path.join(__dirname, 'circuit.hwt');
const rng = L.makeRng(20261209);
const streams = [
  [0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],   // 재트리거
  Array(30).fill(1),
  Array.from({ length: 8000 }, () => (rng.int(100) < 20 ? 1 : 0)),
  Array.from({ length: 8000 }, () => (rng.int(100) < 70 ? 1 : 0)),
];
function compare(f, tally) {
  for (const s of streams) {
    const res = L.runCircuit(f, s.map(b => ({ 누름: b })));
    const want = ref.expected(s);
    res.ticks.forEach((t, i) => { tally.eq(`펄스${i + 1}`, t.outputs['펄스'], want[i].펄스); tally.eq(`바쁨${i + 1}`, t.outputs['바쁨'], want[i].바쁨); });
  }
  return tally.bad;
}
const tally = L.makeTally();
compare(file, tally);
L.expectCaught('리로드 7 을 6 으로', f => compare(f, L.makeTally()), file, '고르기(상승, 7,', '고르기(상승, 6,');
L.finish('edge_pulse', tally, '결함 1종 잡힘');
