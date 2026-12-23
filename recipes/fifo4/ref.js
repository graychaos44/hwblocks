'use strict';
// 용량 4 FIFO 기준(배열 큐). 출력은 틱 시작 때의 상태. 가득이면 쓰기 버림, 비면 읽기 무시, 동시면 앞 하나 빼고 뒤에 하나 넣는다.
function expected(ops, C = 4) {
  const q = [];
  return ops.map(({ 씀, 읽음, 값 }) => {
    const out = { 개수: q.length, 가득: q.length >= C ? 1 : 0, 빔: q.length === 0 ? 1 : 0, 머리: q.length ? q[0] : 0 };
    const doRead = 읽음 === 1 && q.length > 0;
    const doWrite = 씀 === 1 && q.length < C;
    if (doRead) q.shift();
    if (doWrite) q.push(값);
    return out;
  });
}
module.exports = { expected };
