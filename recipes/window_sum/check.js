'use strict';
const path = require('node:path');
const L = require('../_lib');
const ref = require('./ref');
const file = path.join(__dirname, 'circuit.hwt');
const rng = L.makeRng(20261209);
const streams = [
  Array(20).fill(1),
  Array.from({ length: 8000 }, () => (rng.int(100) < 50 ? 1 : 0)),
  Array.from({ length: 8000 }, () => (rng.int(100) < 85 ? 1 : 0)),
];
const K = ['과반수', '절대과반', '창 합'];
function compare(f, tally) {
  for (const s of streams) {
    const res = L.runCircuit(f, s.map(b => ({ 비트: b })));
    const want = ref.expected(s);
    res.ticks.forEach((t, i) => K.forEach(k => tally.eq(`${k}${i + 1}`, t.outputs[k], want[i][k])));
  }
  return tally.bad;
}
const tally = L.makeTally();
compare(file, tally);
L.expectCaught('창 끝 칸 빼기', f => compare(f, L.makeTally()), file, '창[6], 창[7])', '창[6])');
L.finish('window_sum', tally, '결함 1종 잡힘');
