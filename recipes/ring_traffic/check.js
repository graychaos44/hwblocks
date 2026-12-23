'use strict';
// 도입 비율을 바꿔 가며 칸 16개, 통과신호, 차량수를 매 틱 기준과 대조한다.
const path = require('node:path');
const L = require('../_lib');
const ref = require('./ref');

const file = path.join(__dirname, 'circuit.hwt');
const tally = L.makeTally();
const rng = L.makeRng(20261208);
const intro = [];
for (const rate of [5, 30, 60, 100]) for (let i = 0; i < 1500; i++) intro.push(rng.int(100) < rate ? 1 : 0);

const res = L.runCircuit(file, intro.map(v => ({ 도입: v })));
const ring = ref.makeRing();
let passes = 0, maxCars = 0;
res.ticks.forEach((t, i) => {
  const want = ring.tick(intro[i]);
  for (let c = 0; c < ref.N; c++) tally.eq(`틱${i + 1} 칸${c}`, t.outputs[`칸[${c}]`], want.cars[c]);
  tally.eq(`틱${i + 1} 통과신호`, t.outputs['통과신호'], want.pass);
  tally.eq(`틱${i + 1} 차량수`, t.outputs['차량수'], want.count);
  passes += want.pass; maxCars = Math.max(maxCars, want.count);
});
tally.eq('차가 한 바퀴 돌았는지', passes > 0, true);
tally.eq('길이 붐볐는지', maxCars >= 8, true);
L.finish('ring_traffic', tally, `틱 ${intro.length}, 통과 ${passes}, 최대 차량 ${maxCars}`);
