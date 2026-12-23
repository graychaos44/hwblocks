'use strict';
const path = require('node:path');
const L = require('../_lib');
const ref = require('./ref');

const file = path.join(__dirname, 'circuit.hwt');
const tally = L.makeTally();
const rng = L.makeRng(20261208);
const codes = [0, 1, 2, 3, 2, 0, 1, 3, 1, 2, 3, 2]; // HWABAHWBWABA
for (let i = 0; i < 12000; i++) codes.push(rng.int(4));
for (let i = 0; i < 40; i++) codes.push(2, 3, 2, 3, 2, 0, 1, 2); // ABABA 겹침, HWA 가 몰린 구간

const res = L.runCircuit(file, codes.map(c => ({ 문자: c })));
const want = ref.scan(codes);
res.ticks.forEach((t, i) => {
  for (const k of Object.keys(want[i])) tally.eq(`틱${i + 1} ${k}`, t.outputs[k], want[i][k]);
});
const last = want[want.length - 1];
tally.eq('발견총수가 0 이 아님', last.발견총수 > 0, true);
L.finish('string_scan', tally, `틱 ${codes.length}, 발견 ${last.발견총수}`);
