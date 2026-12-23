'use strict';
const path = require('node:path');
const L = require('../_lib');
const ref = require('./ref');
const file = path.join(__dirname, 'circuit.hwt');
const rng = L.makeRng(20261209);
const mk = (n, pw, pr) => Array.from({ length: n }, () => ({ 씀: rng.int(100) < pw ? 1 : 0, 읽음: rng.int(100) < pr ? 1 : 0, 값: rng.int(256) }));
const streams = [mk(6000, 50, 50), mk(6000, 80, 20), mk(6000, 20, 80), mk(6000, 70, 70)];
const K = ['개수', '가득', '빔', '머리'];
function compare(f, tally) {
  for (const s of streams) {
    const res = L.runCircuit(f, s);
    const want = ref.expected(s);
    res.ticks.forEach((t, i) => K.forEach(k => tally.eq(`${k}${i + 1}`, t.outputs[k], want[i][k])));
  }
  return tally.bad;
}
const tally = L.makeTally();
compare(file, tally);
L.expectCaught('읽음성공 빼기 누락', f => compare(f, L.makeTally()), file, '같다(빼기(채움, 읽음성공), 정수식(i))', '같다(채움, 정수식(i))');
L.finish('fifo4', tally, '결함 1종 잡힘');
