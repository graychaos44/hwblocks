'use strict';
// 기준 구현(회로와 독립): 16칸 고리 도로(Rule 184) + 입구 게이트.
// 차는 앞칸(i+1)이 비면 한 칸 간다. 입구(0번 칸)는 입구와 15번 칸이 모두 비었을 때만 도입=1 이 차를 한 대 넣는다.
const N = 16;
function makeRing() {
  let cars = new Array(N).fill(0);
  return {
    tick(intro) {
      const out = {
        cars: cars.slice(),
        pass: cars[N - 1] === 1 && cars[0] === 0 ? 1 : 0, // 한 바퀴를 막 돈 차
        count: cars.reduce((a, b) => a + b, 0),
      };
      const next = new Array(N).fill(0);
      for (let i = 0; i < N; i++) {
        const ahead = cars[(i + 1) % N], behind = cars[(i + N - 1) % N];
        next[i] = cars[i] ? ahead : behind; // 차가 있으면 앞이 막혔을 때만 남고, 없으면 뒤 차가 들어온다
      }
      if (intro === 1 && cars[0] === 0 && cars[N - 1] === 0) next[0] = 1;
      cars = next;
      return out;
    },
  };
}
module.exports = { N, makeRing };
