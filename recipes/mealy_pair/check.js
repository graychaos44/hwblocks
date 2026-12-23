'use strict';
const path = require('node:path');
const L = require('../_lib');
const ref = require('./ref');
const file = path.join(__dirname, 'circuit.hwt');
const rng = L.makeRng(20261209);
const streams = [
  [1, 1, 1, 1, 1, 1, 0, 0, 0, 1, 1, 0, 1, 1, 1, 0],
  Array(10).fill(1),
  Array.from({ length: 20000 }, () => (rng.int(100) < 60 ? 1 : 0)),
];
function compare(f, tally) {
  for (const s of streams) {
    const res = L.runCircuit(f, s.map(b => ({ 누름: b })));
    const want = ref.expected(s);
    res.ticks.forEach((t, i) => tally.eq(`찾음${i + 1}`, t.outputs['찾음'], want[i]));
  }
  return tally.bad;
}
const tally = L.makeTally();
compare(file, tally);
L.expectCaught('직전이 밀리지 않음', f => compare(f, L.makeTally()), file, '다음=누름)', '다음=직전)');
L.finish('mealy_pair', tally, '결함 1종 잡힘');
