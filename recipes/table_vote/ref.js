'use strict';
// 3센서 투표 기준: 과반 = 1 이 2개 이상, 전일치 = 셋이 모두 같음.
function expected([a, b, c]) {
  return { 과반: a + b + c >= 2 ? 1 : 0, 전일치: a === b && b === c ? 1 : 0 };
}
module.exports = { expected };
