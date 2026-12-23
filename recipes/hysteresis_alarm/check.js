'use strict';
const path = require('node:path');
const L = require('../_lib');
const ref = require('./ref');
const file = path.join(__dirname, 'circuit.hwt');
const rng = L.makeRng(20261209);
const streams = [
  [59, 60, 79, 80, 81, 60, 59, 80, 79, 80],
  Array.from({ length: 6000 }, () => rng.int(101)),
  Array.from({ length: 6000 }, () => 55 + rng.int(30)),             // 문턱 근처 흔들림
  Array.from({ length: 2000 }, (_, i) => (i % 2 ? 85 : 40)),        // 255 상한을 넘기는 되풀이
];
function compare(f, tally) {
  for (const s of streams) {
    const res = L.runCircuit(f, s.map(t => ({ 온도: t })));
    const want = ref.expected(s);
    res.ticks.forEach((t, i) => { tally.eq(`경보${i + 1}`, t.outputs['경보'], want[i].경보); tally.eq(`횟수${i + 1}`, t.outputs['오른 횟수'], want[i]['오른 횟수']); });
  }
  return tally.bad;
}
const tally = L.makeTally();
compare(file, tally);
L.expectCaught('올림 문턱 80 을 79 로', f => compare(f, L.makeTally()), file, '크거나같다(온도, 80)', '크거나같다(온도, 79)');
L.finish('hysteresis_alarm', tally, '결함 1종 잡힘');
