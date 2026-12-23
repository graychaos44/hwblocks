'use strict';
// 1,1 연속 감지(밀리) 기준: 지금 비트와 직전 비트가 모두 1 이면 같은 틱에 1. 처음 직전은 0.
function expected(bits) {
  let prev = 0;
  return bits.map(b => { const r = b === 1 && prev === 1 ? 1 : 0; prev = b; return r; });
}
module.exports = { expected };
