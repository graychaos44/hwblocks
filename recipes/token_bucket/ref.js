'use strict';
// 토큰 버킷 기준: 매 틱 1개 충전(상한 8), 요청이 있고 3개 이상이면 승인하고 3개 쓴다. 처음 8.
function expected(requests) {
  let bucket = 8;
  return requests.map(r => {
    bucket = Math.min(bucket + 1, 8);
    const ok = r === 1 && bucket >= 3;
    if (ok) bucket -= 3;
    return { 승인: ok ? 1 : 0, 버킷: bucket };
  });
}
module.exports = { expected };
