'use strict';
// 반사 메인 + 추론 보조 + 배우는 심판의 기준 규칙 (망·회로를 부르지 않는 일반 코드).
//  반사: 이기는 열, 없으면 막는 열. 둘 다 없으면 '모름'(묻기). 모름이 아닌 한 반사가 바로 둔다.
//  추론: 물었을 때만 두 수 앞보기(think_rules.think)로 제안 열을 만든다.
//  심판: 판 특징 몇 개의 가중합 > 0 이면 '제안을 받는다'. 가중치는 tools/judge_learn.js 가 배운다.
//  받지 않으면(또는 제안이 없으면) 반사가 자기 방식으로 둔다 = 합법 열 중 무작위(한 수 규칙과 같음).
const Rl = require('./think_rules.js');
const {winning} = require('./library_rules.js');
const {windows} = require('./make_think.js');

const FEATURES = ['legal', 'stones', 'fork', 'safe', 'center_dist', 'opp_threat', 'my_pairs'];
const GRID = 1024; // 가중치는 1/1024 칸으로 맞춘다(회로 f32 에서 합이 정확히 같도록)

// 급한 수(이기기, 막기). 없으면 -1.
function urgent(v) { const w = winning(v, -1); return w >= 0 ? w : winning(v, 1); }

// 물은 판(급한 수 없음)의 심판 특징. 회로 S_ 가 판과 추론 받은편지함에서 만드는 것과 같은 값.
function features(v, sugg, grade) {
  let empties = 0, legal = 0, opp3 = 0, me2 = 0;
  for (let c = 0; c < 7; c++) if (v[c] === 0) legal++;
  for (const x of v) if (x === 0) empties++;
  for (const w of windows) {
    let me = 0, op = 0;
    for (const [r, c] of w) { const x = v[r * 7 + c]; if (x === -1) me++; else if (x === 1) op++; }
    if (op === 3 && me === 0) opp3++;
    if (me === 2 && op === 0) me2++;
  }
  return [legal, 42 - empties, grade === 3 ? 1 : 0, grade === 4 ? 1 : 0, Math.abs(sugg - 3), opp3, me2];
}
const score = (wt, f) => f.reduce((s, x, i) => s + wt.w[i] * x, wt.bias);
const trusts = (wt, f) => score(wt, f) > 0;

// 한 수의 동작. mode: 'reflex'(반사 단독) | 'always'(제안 항상 받음) | 'judge'(배운 심판). 열 또는 -1(=반사가 무작위로 둠).
// stat 이 있으면 asked/accepted/moves 를 센다.
function act(v, mode, wt, stat) {
  if (stat) stat.moves++;
  const u = urgent(v); if (u >= 0) return u;
  if (stat) stat.asked++;
  if (mode === 'reflex') return -1;
  const sugg = Rl.think(v); if (sugg < 0) return -1;
  const ok = mode === 'always' || trusts(wt, features(v, sugg, Rl.tier(v)));
  if (ok) { if (stat) stat.accepted++; return sugg; }
  return -1;
}

// 롤아웃: 물은 판 v(내 눈, 내 돌 -1)에서 내가 첫 수 first 를 둔 뒤 양쪽 한 수 규칙(반사 단독)으로 끝까지. 내 점수 1 / 0.5 / 0.
function rollout(v, first, rand) {
  let abs = v.map(x => -x), side = 1; // 나 = 1
  abs = Rl.drop(abs, first, 1);
  if (Rl.hasLine(abs, 1)) return 1;
  side = -1;
  for (let ply = 0; ply < 42; ply++) {
    const view = abs.map(x => -side * x), l = Rl.legal(view);
    if (!l.length) return 0.5;
    let c = urgent(view); if (c < 0) c = l[Math.floor(rand() * l.length)];
    abs = Rl.drop(abs, c, side);
    if (Rl.hasLine(abs, side)) return side === 1 ? 1 : 0;
    side = -side;
  }
  return 0.5;
}
module.exports = {FEATURES, GRID, urgent, features, score, trusts, act, rollout};
