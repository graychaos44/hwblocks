#!/usr/bin/env node
'use strict';
// 공유 LCG 예시(JS): 호스트 프로그램과 대조 하네스가 같은 씨앗·같은 식으로 입력열을 만들면
// 서로의 입력을 파일로 주고받지 않고도 틱마다 같은 입력을 넣고 같은 출력을 기대할 수 있다.
//   x[n+1] = (x[n] * 1664525 + 1013904223) mod 2^32   (32비트 부호 없는 정수, 밖으로 새는 비트 없음)
//   입력 비트 = 상위 비트 하나: (x >>> 31). 하위 비트는 주기가 짧아 쓰지 않는다.
// 같은 일을 하는 파이썬판은 lcg.py, 러스트 조각은 docs/EMBED.md. 셋의 첫 값 5개와 합이 같아야 한다.
// 실행: node examples/embed_lcg/lcg.js [씨앗] [틱 수]     출력 마지막 줄: 씨앗 틱수 입력합 출력합 토글출력(다음 켜짐 열)
const path = require('node:path'), fs = require('node:fs');
const {run} = require('../../tools/run_node.js');
const seed = Number(process.argv[2] ?? 20261209), n = Number(process.argv[3] ?? 64);
let x = seed >>> 0; const next = () => (x = (Math.imul(x, 1664525) + 1013904223) >>> 0);
const bits = Array.from({length: n}, () => next() >>> 31);
const circuit = JSON.parse(fs.readFileSync(path.join(__dirname, '../toggle.json'), 'utf8')); circuit.inputs = bits.map(b => [b]);
const outs = run(circuit).ticks.map(t => t.outputs['다음 켜짐']);
const first = (() => { let y = seed >>> 0; return Array.from({length: 5}, () => (y = (Math.imul(y, 1664525) + 1013904223) >>> 0)); })();
console.log('첫 값 5개 ' + first.join(' '));
console.log(`${seed} ${n} ${bits.reduce((a, b) => a + b, 0)} ${outs.reduce((a, b) => a + b, 0)} ${outs.join('')}`);
