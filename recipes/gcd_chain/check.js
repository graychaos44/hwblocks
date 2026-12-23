'use strict';
// a, b 가 1..15 인 225쌍 전부를 한 번의 실행에 넣어 대조한다(회로에 기억 칸이 없어 틱마다 독립).
const path = require('node:path');
const L = require('../_lib');
const ref = require('./ref');

const file = path.join(__dirname, 'circuit.hwt');
const tally = L.makeTally();
const pairs = [];
for (let a = 1; a <= 15; a++) for (let b = 1; b <= 15; b++) pairs.push([a, b]);
const res = L.runCircuit(file, pairs.map(([a, b]) => ({ a, b })));
res.ticks.forEach((t, i) => tally.eq(`gcd(${pairs[i]})`, t.outputs['gcd'], ref.gcd(...pairs[i])));
L.finish('gcd_chain', tally, `쌍 ${pairs.length}개 전수`);
