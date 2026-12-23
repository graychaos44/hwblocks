'use strict';
// 회로를 한 번 컴파일해 두고 표준입력 한 줄(JSON 입력 객체) -> 표준출력 한 줄(출력 객체)을 되풀이한다(기억 칸 값은 줄 사이로 이어짐).
// 쓰는 곳: tools/algo2hwt.py 의 섞기 시험. 쓰는 법: node tools/hw_serve.js 회로.hwt  (첫 줄 READY)
process.env.OMP_NUM_THREADS = '1';
const H = require('../web/hwcore.js'), L = require('./hw_lib.js');
const c = L.compile(L.load(process.argv[2]), {ids: false});
const runner = H.createRunner(H.compile({...c.circuit, inputs: [{}]}));
const rl = require('node:readline').createInterface({input: process.stdin});
console.log('READY');
rl.on('line', line => { if (line.trim()) console.log(JSON.stringify(runner.step(JSON.parse(line)).outputs)); });
