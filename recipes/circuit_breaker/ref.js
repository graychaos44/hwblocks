'use strict';
// 기준 구현(회로와 독립): 회로 차단기. 상태 0 닫힘, 1 열림, 2 반열림.
//  - 닫힘에서 연속 실패가 (임계)번째면 열림이 되고 쿨다운을 채운다.
//  - 열림은 틱마다 쿨다운이 줄고, 쿨다운이 1 이하가 되면 다음 틱에 반열림.
//  - 반열림에서 요청이 성공하면 닫힘, 실패하면 다시 열림, 요청이 없으면 그대로.
// 출력(허용, 상태, 실패남음, 쿨다운)은 그 틱 시작 시점의 값이다.
function makeBreaker(threshold = 3, cooldown = 5) {
  let state = 0, left = threshold - 1, cool = 0;
  return {
    tick(req, ok) {
      const out = { 허용: state === 1 ? 0 : 1, 상태: state, 실패남음: left, 쿨다운: cool };
      const fail = req === 1 && ok === 0;
      if (state === 0) {
        if (fail && left === 0) { state = 1; cool = cooldown; left = threshold - 1; }
        else if (fail) left -= 1;
        else if (req === 1) left = threshold - 1;
      } else if (state === 1) {
        left = threshold - 1;
        if (cool > 1) cool -= 1; else { state = 2; cool = 0; }
      } else {
        left = threshold - 1;
        if (fail) { state = 1; cool = cooldown; }
        else if (req === 1) { state = 0; cool = 0; }
        else cool = 0;
      }
      return out;
    },
  };
}
module.exports = { makeBreaker };
