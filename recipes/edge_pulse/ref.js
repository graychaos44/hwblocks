'use strict';
// 일발 펄스 기준: 0->1 상승 가장자리마다 그 틱부터 정확히 8틱 펄스. 펄스 중 새 가장자리는 처음부터 다시(재트리거). 바쁨 = 틱 시작 때 앞 펄스가 남아 있음.
function expected(bits, N = 8) {
  let prev = 0, left = 0; // left = 앞으로 더 켜 둘 틱 수
  return bits.map(b => {
    const rise = b === 1 && prev === 0;
    const busy = left > 0 ? 1 : 0;          // 틱 시작 때 아직 남아 있는가(이전 가장자리의 펄스 진행 중)
    const pulse = rise || busy ? 1 : 0;
    if (rise) left = N - 1;                 // 이 틱을 빼고 N-1틱 더
    else if (left > 0) left--;
    prev = b;
    return { 펄스: pulse, 바쁨: busy };
  });
}
module.exports = { expected };
