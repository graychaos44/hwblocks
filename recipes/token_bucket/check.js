'use strict';
const path = require('node:path');
const L = require('../_lib');
const ref = require('./ref');
const file = path.join(__dirname, 'circuit.hwt');
const rng = L.makeRng(20261209);
const streams = [
  [0, 1, 1, 1, 1, 1],
  Array(40).fill(1),
  Array.from({ length: 8000 }, () => (rng.int(100) < 30 ? 1 : 0)),
  Array.from({ length: 8000 }, () => (rng.int(100) < 80 ? 1 : 0)),
];
function compare(f, tally) {
  for (const s of streams) {
    const res = L.runCircuit(f, s.map(r => ({ 요청: r })));
    const want = ref.expected(s);
    res.ticks.forEach((t, i) => { tally.eq(`승인${i + 1}`, t.outputs['승인'], want[i].승인); tally.eq(`버킷${i + 1}`, t.outputs['버킷'], want[i].버킷); });
  }
  return tally.bad;
}
const tally = L.makeTally();
compare(file, tally);
L.expectCaught('비용 3 을 2 로', f => compare(f, L.makeTally()), file, '빼기(리필됨, 3)', '빼기(리필됨, 2)');
L.finish('token_bucket', tally, '결함 1종 잡힘');
