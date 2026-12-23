#!/usr/bin/env node
'use strict';
// examples/explore/bandit_demo.hwt 를 장난감 환경(숨은 확률로 보상 주는 기술 4개 x 상황 4구간)에서 돌려 4가지를 비교한다.
//   매크로 = 처음 확률표에서 상황마다 가장 좋은 기술 하나로 고정(손으로 짠 규칙)
//   평균만 = 점수 칸만(c=0, 흔들기 0)   평균+호기심 = c=16, 흔들기 0   평균+호기심+흔들기 = c=16, 흔들기 8분의 1
// 중간(1000걸음)에 숨은 확률을 바꾼다(가장 좋던 기술이 나빠지고 다른 기술이 가장 좋아짐). 환경 무작위는 회로 밖(씨앗 3개), 회로 씨앗도 3개.
// 실행: node tools/explore_demo.js [--steps 2000] [--seeds 3] [--json]
const path = require('node:path'), H = require('../web/hwcore.js'), L = require('./hw_lib.js');
const ROOT = path.join(__dirname, '..');
const P1 = [[.8, .5, .3, .2], [.3, .8, .5, .2], [.2, .3, .8, .5], [.5, .2, .3, .8]];                       // 처음 확률(대각선이 최선)
const P2 = [[.4, .3, .5, .9], [.9, .4, .3, .5], [.5, .9, .4, .3], [.3, .5, .9, .4]];                       // 바뀐 확률(최선 = (s+3)%4 -> 처음 최선은 .4 로 하락)
const bestOf = P => P.map(row => row.indexOf(Math.max(...row)));
function rng(seed) { let s = seed >>> 0 || 1; return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296; }
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? +process.argv[i + 1] : d; };
const STEPS = arg('steps', 2000), SEEDS = arg('seeds', 3), SWITCH = STEPS / 2;
const circuit = L.compile(L.load(path.join(ROOT, 'examples/explore/bandit_demo.hwt'))).circuit;
const program = H.compile({...circuit, inputs: []});
const VARIANTS = [
  {name: '매크로(고정)', fixed: true},
  {name: '평균만', c: 0, pn: 0},
  {name: '평균+호기심', c: 16, pn: 0},
  {name: '평균+호기심+흔들기', c: 16, pn: 1},
];
function play(v, envSeed, circSeed) {
  const rand = rng(envSeed * 7919 + 13), runner = v.fixed ? null : H.createRunner(program), b1 = bestOf(P1);
  let ls = 0, lk = 0, rew = 0, total = 0;
  const seg = [0, 0, 0, 0], segBest = [0, 0, 0, 0], use = Array.from({length: 4}, (_, j) => Array(4).fill(0)), phaseUse = [use, Array.from({length: 4}, () => Array(4).fill(0))];
  for (let t = 0; t < STEPS; t++) {
    const P = t < SWITCH ? P1 : P2, s = Math.floor(rand() * 4);
    const k = v.fixed ? b1[s] : Math.round(runner.step([t > 0 ? 1 : 0, ls, lk, rew, s, v.c, v.pn, circSeed])['outputs']['기술']);
    rew = rand() < P[s][k] ? 100 : 0; total += rew / 100; ls = s; lk = k;
    const q = Math.floor(t * 4 / STEPS); seg[q]++; segBest[q] += +(k === bestOf(P)[s]);
    phaseUse[t < SWITCH ? 0 : 1][s][k]++;
  }
  const stick = u => u.reduce((a, row) => a + Math.max(...row), 0) / u.reduce((a, row) => a + row.reduce((x, y) => x + y, 0), 0);
  return {total, curve: segBest.map((x, i) => x / seg[i]), stick1: stick(phaseUse[0]), stick2: stick(phaseUse[1])};
}
const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
const results = VARIANTS.map(v => { const rs = Array.from({length: SEEDS}, (_, i) => play(v, i + 1, 1 + i * 30)); return {name: v.name, total: mean(rs.map(r => r.total)), curve: [0, 1, 2, 3].map(q => mean(rs.map(r => r.curve[q]))), stick1: mean(rs.map(r => r.stick1)), stick2: mean(rs.map(r => r.stick2)), perSeed: rs.map(r => r.total)}; });
if (require.main === module) {
  if (process.argv.includes('--json')) console.log(JSON.stringify(results));
  else {
    console.log('| 방식 | 누적 보상(승수) | 최선 기술 비율 0~25% | 25~50% | 50~75%(바뀐 뒤) | 75~100% | 한 기술 고집 앞 | 고집 뒤 |\n|---|---:|---:|---:|---:|---:|---:|---:|');
    for (const r of results) console.log(`| ${r.name} | ${r.total.toFixed(0)} | ${r.curve.map(x => (100 * x).toFixed(1) + '%').join(' | ')} | ${(100 * r.stick1).toFixed(1)}% | ${(100 * r.stick2).toFixed(1)}% |`);
    console.log(`(걸음 ${STEPS}, 환경 씨앗 ${SEEDS}개 평균, ${SWITCH} 걸음에 확률 바뀜. 한 기술 고집 = 상황마다 가장 많이 쓴 기술이 차지한 비율, 앞 = 바뀌기 전 구간 · 뒤 = 바뀐 뒤 구간)`);
  }
}
module.exports = {results, play, VARIANTS};
