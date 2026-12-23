'use strict';
// 최근 8개 합 기준: 틱 t 의 출력은 t-1 까지 도착한 비트 중 최근 8개(빈 칸 0)의 합.
function expected(bits, N = 8) {
  return bits.map((_, t) => {
    let sum = 0;
    for (let k = Math.max(0, t - N); k < t; k++) sum += bits[k];
    return { 과반수: sum >= 5 ? 1 : 0, 절대과반: sum >= 7 ? 1 : 0, '창 합': sum };
  });
}
module.exports = { expected };
