'use strict';
// 3칸 중앙값 기준: 최근 값 세 개를 정렬해 가운데를 고른다(회로의 최소/최대 식을 보지 않는다).
function expected(values) {
  const out = [];
  let p1 = 0, p2 = 0; // 직전 값, 그 전 값(처음 0, 0)
  for (const v of values) {
    out.push({ 중앙값: [p2, p1, v].sort((a, b) => a - b)[1], 현재값: v });
    p2 = p1; p1 = v;
  }
  return out;
}
module.exports = { expected };
