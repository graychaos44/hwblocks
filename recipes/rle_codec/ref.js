'use strict';
// 기준 구현(회로와 독립): 문자 목록 <-> [문자, 길이] 목록.
function encode(chars) {
  const runs = [];
  for (const c of chars) {
    if (runs.length && runs[runs.length - 1][0] === c) runs[runs.length - 1][1]++;
    else runs.push([c, 1]);
  }
  return runs;
}
function decode(runs) {
  const out = [];
  for (const [c, n] of runs) for (let i = 0; i < n; i++) out.push(c);
  return out;
}
module.exports = { encode, decode };
