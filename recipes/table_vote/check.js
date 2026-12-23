'use strict';
const path = require('node:path');
const L = require('../_lib');
const ref = require('./ref');
const file = path.join(__dirname, 'circuit.hwt');
const rng = L.makeRng(20261209);
const all = [];
for (let m = 0; m < 8; m++) all.push([m >> 2 & 1, m >> 1 & 1, m & 1]);
const rnd = Array.from({ length: 5000 }, () => [rng.int(2), rng.int(2), rng.int(2)]);
const rows = all.concat(rnd);
function compare(f, tally) {
  const res = L.runCircuit(f, rows.map(([s0, s1, s2]) => ({ s0, s1, s2 })));
  res.ticks.forEach((t, i) => { const w = ref.expected(rows[i]); tally.eq(`과반${i}`, t.outputs['과반'], w.과반); tally.eq(`전일치${i}`, t.outputs['전일치'], w.전일치); });
  return tally.bad;
}
const tally = L.makeTally();
compare(file, tally);
L.expectCaught('과반 표 한 칸 뒤집기', f => compare(f, L.makeTally()), file, '표(합, 영, 영, 일, 일)', '표(합, 영, 일, 일, 일)');
L.finish('table_vote', tally, '8가지 전수 + 결함 1종 잡힘');
