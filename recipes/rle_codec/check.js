'use strict';
// 인코더 방출 == 기준 encode, 디코더 복원 == 원문, 두 회로를 이은 왕복 == 원문.
const path = require('node:path');
const L = require('../_lib');
const ref = require('./ref');

const enc = path.join(__dirname, 'encode.hwt');
const dec = path.join(__dirname, 'decode.hwt');
const tally = L.makeTally();
const rng = L.makeRng(20261208);

// 문자열 여럿을 한 번의 실행에 담는다(문자열 끝마다 끝=1 틱 하나, 문자 0 을 넣는 관례).
const strings = [[], [0], [255], [3, 3, 3, 7, 1], [4, 4, 4, 5], [7, 9, 7, 9], new Array(300).fill(1)];
for (let i = 0; i < 300; i++) {
  const n = rng.int(60);
  const alpha = 1 + rng.int(4); // 작은 알파벳일수록 긴 런이 생긴다
  strings.push(Array.from({ length: n }, () => rng.int(alpha) * (i % 2 ? 85 : 1)));
}

const encTicks = [];
for (const s of strings) {
  for (const c of s) encTicks.push({ 문자: c, 끝: 0 });
  encTicks.push({ 문자: 0, 끝: 1 });
}
const encRes = L.runCircuit(enc, encTicks);
// 방출=1 인 틱의 (방출문자, 방출길이) 를 문자열 단위로 모은다.
const gotRuns = [];
let cur = [];
encRes.ticks.forEach((t, i) => {
  if (t.outputs['방출'] === 1) cur.push([t.outputs['방출문자'], t.outputs['방출길이']]);
  if (encTicks[i].끝 === 1) { gotRuns.push(cur); cur = []; }
});
strings.forEach((s, i) => tally.same(`인코드#${i}`, gotRuns[i], ref.encode(s)));

// 디코더: 쌍 하나를 유효=1 틱으로 넣고, 길이-1 개의 빈 틱을 이어 붙인다.
const decTicks = [];
const owner = []; // 틱이 속한 문자열 번호
strings.forEach((s, i) => {
  for (const [c, n] of ref.encode(s)) {
    decTicks.push({ 문자: c, 길이: n, 유효: 1 }); owner.push(i);
    for (let k = 1; k < n; k++) { decTicks.push({ 문자: 0, 길이: 0, 유효: 0 }); owner.push(i); }
  }
  // 문자열 사이에 빈 틱 하나를 둬서 앞 문자열이 다 나오도록 한다.
  decTicks.push({ 문자: 0, 길이: 0, 유효: 0 }); owner.push(-1);
});
const decRes = L.runCircuit(dec, decTicks);
const gotText = strings.map(() => []);
decRes.ticks.forEach((t, i) => { if (t.outputs['방출'] === 1 && owner[i] >= 0) gotText[owner[i]].push(t.outputs['평문문자']); });
strings.forEach((s, i) => tally.same(`디코드#${i}`, gotText[i], s));

// 왕복: 인코더가 낸 쌍(회로 출력)을 그대로 디코더에 넣어 원문이 돌아오는지.
const rtTicks = [];
const rtOwner = [];
gotRuns.forEach((runs, i) => {
  for (const [c, n] of runs) {
    rtTicks.push({ 문자: c, 길이: n, 유효: 1 }); rtOwner.push(i);
    for (let k = 1; k < n; k++) { rtTicks.push({ 문자: 0, 길이: 0, 유효: 0 }); rtOwner.push(i); }
  }
  rtTicks.push({ 문자: 0, 길이: 0, 유효: 0 }); rtOwner.push(-1);
});
const rtRes = L.runCircuit(dec, rtTicks);
const rt = strings.map(() => []);
rtRes.ticks.forEach((t, i) => { if (t.outputs['방출'] === 1 && rtOwner[i] >= 0) rt[rtOwner[i]].push(t.outputs['평문문자']); });
strings.forEach((s, i) => tally.same(`왕복#${i}`, rt[i], s));

L.finish('rle_codec', tally, `문자열 ${strings.length}개, 인코드 틱 ${encTicks.length}`);
