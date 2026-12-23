'use strict';
// 기준 구현(회로와 독립): 8명령어 초소형 기계. 프로그램은 [[op, arg] x 8].
// 0 LOAD 1 STORE 2 ADD(위 255) 3 SUB(아래 0) 4 JMP 5 JZ 6 HLT 7 NOP. pc 는 7 을 넘지 않는다.
function makeMachine(prog) {
  let pc = 0, acc = 0;
  const m = new Array(8).fill(0);
  return {
    tick() {
      const out = { 누적: acc, 명령번호: pc };
      m.forEach((v, i) => { out[`기억${i}`] = v; });
      const [op, a] = prog[pc];
      for (let k = 0; k < 8; k++) out[`명령디코드[${k}]`] = op === k ? 1 : 0;
      const seq = Math.min(pc + 1, 7);
      let nextPc = seq;
      switch (op) {
        case 0: acc = m[a]; break;
        case 1: m[a] = acc; break;
        case 2: acc = Math.min(acc + a, 255); break;
        case 3: acc = Math.max(acc - a, 0); break;
        case 4: nextPc = a; break;
        case 5: nextPc = acc === 0 ? a : seq; break;
        case 6: nextPc = pc; break;
        default: break;
      }
      pc = nextPc;
      return out;
    },
  };
}
module.exports = { makeMachine };
