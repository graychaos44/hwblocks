'use strict';
// 이중 문턱 경보 기준: 80 이상이면 켬, 60 미만이면 끔, 60..79 는 직전 값 유지. 켜지는 순간 횟수 +1(상한 255).
// 출력은 틱 시작 때 기억 값(한 틱 늦음).
function expected(temps) {
  let alarm = 0, count = 0;
  return temps.map(t => {
    const out = { 경보: alarm, '오른 횟수': count };
    const next = t >= 80 ? 1 : t < 60 ? 0 : alarm;
    if (next === 1 && alarm === 0) count = Math.min(count + 1, 255);
    alarm = next;
    return out;
  });
}
module.exports = { expected };
