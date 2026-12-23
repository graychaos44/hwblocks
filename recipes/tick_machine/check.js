'use strict';
// op 조합 전수(8x8) + 무작위 프로그램 + 이름 붙은 프로그램을 매 틱 기준과 대조한다.
// 프로그램은 매 틱 같은 값으로 입력 묶음(명령어[행,열])에 넣는다. 기억은 실행마다 새로 시작하므로
// 프로그램 하나당 회로를 한 번 돌린다.
const path = require('node:path');
const L = require('../_lib');
const ref = require('./ref');

const file = path.join(__dirname, 'circuit.hwt');
const tally = L.makeTally();
const rng = L.makeRng(20261208);

function inputs(prog) {
  const o = {};
  prog.forEach(([op, a], r) => { o[`명령어[${r},0]`] = op; o[`명령어[${r},1]`] = a; });
  return o;
}
function compare(label, prog, ticks) {
  const res = L.runCircuit(file, Array.from({ length: ticks }, () => inputs(prog)));
  const mach = ref.makeMachine(prog);
  res.ticks.forEach((t, i) => {
    const want = mach.tick();
    for (const k of Object.keys(want)) tally.eq(`${label} 틱${i + 1} ${k}`, t.outputs[k], want[k]);
  });
}

const NOP = [7, 0];
const pad = (head) => head.concat(Array.from({ length: 8 - head.length }, () => NOP));
// 이름 붙은 프로그램: 카운트다운 루프, 합계, 포화, 언더플로, 끝에서 NOP 반복.
compare('카운트다운', pad([[2, 5], [3, 1], [5, 4], [4, 1], [6, 0]]), 40);
compare('합계', pad([[2, 7], [1, 0], [2, 7], [2, 5], [1, 1], [0, 0], [6, 0]]), 20);
compare('포화', pad([[2, 7], [4, 0]]), 80);
compare('언더플로', pad([[3, 7], [1, 3], [0, 3], [6, 0]]), 10);
compare('끝에서 NOP 반복', pad([]), 20);
// 앞 두 명령어의 op 조합 64개 전부(인자는 무작위, 뒤는 무작위 명령어).
let n = 0;
for (let a = 0; a < 8; a++) {
  for (let b = 0; b < 8; b++) {
    const prog = [[a, rng.int(8)], [b, rng.int(8)]];
    while (prog.length < 8) prog.push([rng.int(8), rng.int(8)]);
    compare(`조합${a}_${b}`, prog, 12);
    n++;
  }
}
for (let i = 0; i < 30; i++) {
  const prog = Array.from({ length: 8 }, () => [rng.int(8), rng.int(8)]);
  compare(`무작위${i}`, prog, 30);
}
L.finish('tick_machine', tally, `op 조합 ${n}개 + 무작위 30개 + 이름 붙은 5개`);
