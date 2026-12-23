'use strict';
// 기준 구현(회로와 독립): 지금 틱 직전의 두 입력이 모두 1 이면 찾음.
function expected(bits) {
  return bits.map((_, t) => (t >= 2 && bits[t - 1] === 1 && bits[t - 2] === 1 ? 1 : 0));
}
module.exports = { expected };
