'use strict';
// 틱마다 서명값(레지스터)과 정상 신호를 기준 CRC-8 과 대조하고, 프레임 끝 정상=1 을 확인한다.
const path = require('node:path');
const L = require('../_lib');
const ref = require('./ref');

const file = path.join(__dirname, 'circuit.hwt');
const tally = L.makeTally();
const rng = L.makeRng(20261208);
const ticks = []; // {리셋, 비트}
const frameEnds = []; // [틱 번호, 기대 정상]

function frame(msg, tag) {
  ticks.push({ 리셋: 1, 비트: 0 });
  for (const b of msg) ticks.push({ 리셋: 0, 비트: b });
  for (const b of ref.toBits(tag)) ticks.push({ 리셋: 0, 비트: b });
  const good = tag === ref.crcBits(msg) ? 1 : 0;
  frameEnds.push([ticks.length - 1, good]);
}
// 올바른 태그 프레임, 한 비트 깨진 태그 프레임, 길이가 다양한 무작위 프레임.
frame(ref.toBits(0x41), 0xc0);
for (let i = 0; i < 400; i++) {
  const msg = Array.from({ length: rng.int(40) }, () => rng.int(2));
  const tag = ref.crcBits(msg);
  frame(msg, i % 3 === 0 ? tag ^ (1 << rng.int(8)) : tag);
}
// 리셋 없이 비트만 흘리는 구간도 둔다.
for (let i = 0; i < 2000; i++) ticks.push({ 리셋: rng.int(50) === 0 ? 1 : 0, 비트: rng.int(2) });

const res = L.runCircuit(file, ticks);
let reg = 0;
res.ticks.forEach((t, i) => {
  const next = ticks[i].리셋 ? 0 : ref.step(reg, ticks[i].비트);
  tally.eq(`틱${i + 1} 서명값`, t.outputs['서명값'], reg);
  tally.eq(`틱${i + 1} 정상`, t.outputs['정상'], next === 0 ? 1 : 0);
  reg = next;
});
let goodFrames = 0;
for (const [i, good] of frameEnds) {
  tally.eq(`프레임끝 틱${i + 1}`, res.ticks[i].outputs['정상'], good);
  goodFrames += good;
}
L.finish('crc8_serial', tally, `틱 ${ticks.length}, 프레임 ${frameEnds.length}개(정상 ${goodFrames})`);
