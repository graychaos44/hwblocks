'use strict';
// 8비트 LFSR 기준: 정수 한 개로 시프트. 다항식 x^8+x^6+x^5+x^4+1, 시드 93.
// 출력 상태는 틱 시작 때의 값이고, 걸음=1 이면 다음 상태로 간다.
function expected(steps) {
  let s = 93;
  return steps.map(g => {
    const out = s;
    if (g) {
      const bit = n => (s >> n) & 1;
      const fb = bit(7) ^ bit(5) ^ bit(4) ^ bit(3);
      s = ((s << 1) & 255) | fb;
    }
    return out;
  });
}
module.exports = { expected };
