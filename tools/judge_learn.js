#!/usr/bin/env node
'use strict';
// 심판 학습 (반사 메인 + 추론 보조 + 배우는 심판). 외부 패키지 없음.
//  자료: 반사 단독(한 수 규칙)이 한 수 규칙 상대와 두는 대국에서 반사가 '모름' 을 낸 판마다
//   A = 반사 수(합법 열 무작위)를 두고 끝까지, B = 추론 제안 수를 두고 끝까지 를 같은 씨앗 롤아웃으로 ROLLS 번씩 굴려
//   B 점수 > A 점수 면 정답 1(제안 받기), < 면 0, 같으면 자료에서 뺀다(몇 개인지 남김).
//  학습: 특징 표준화 + 로지스틱 회귀(뉴턴, 약한 L2). 가중치는 원래 단위로 되돌려 1/1024 칸에 맞춘다(회로 f32 에서 정확).
//  글 출력: examples/think/reflex_main_weights.json(회로가 읽음), out/reflexmain/judge_learn.json(자세한 값).
const fs = require('node:fs'), path = require('node:path');
const S = require('./think_states.js');
const Rl = require('./think_rules.js');
const M = require('./reflexmain_rules.js');
const root = path.resolve(__dirname, '..');
const TRAIN_GAMES = +(process.env.TRAIN_GAMES || 600), TEST_GAMES = +(process.env.TEST_GAMES || 300), ROLLS = +(process.env.ROLLS || 16);

function collect(games, seed) { // 물은 판 모으기 (반사 단독 대 한 수 규칙)
  const rand = S.xorshift(seed), out = [];
  for (let g = 0; g < games; g++) {
    const me = (v, r) => { const u = M.urgent(v); if (u >= 0) return u; const sugg = Rl.think(v); if (sugg >= 0) out.push({v: v.slice(), sugg}); return S.pick(r, Rl.legal(v)); };
    S.playGame({1: me, [-1]: S.oneStep}, g % 2 ? 1 : -1, rand, null, 2);
  }
  return out;
}
function label(pos, seed) {
  const f = M.features(pos.v, pos.sugg, Rl.tier(pos.v));
  let a = 0, b = 0;
  for (let r = 0; r < ROLLS; r++) {
    const ra = S.xorshift(seed * 1000003 + r * 7919 + 1), rb = S.xorshift(seed * 1000003 + r * 7919 + 1);
    const l = Rl.legal(pos.v);
    a += M.rollout(pos.v, l[Math.floor(ra() * l.length)], ra);
    rb(); b += M.rollout(pos.v, pos.sugg, rb);
  }
  return {f, a: a / ROLLS, b: b / ROLLS};
}
function dataset(games, seed) {
  const ps = collect(games, seed), rows = []; let ties = 0;
  ps.forEach((p, i) => { const r = label(p, seed + i); if (r.b === r.a) { ties++; return; } rows.push({f: r.f, y: r.b > r.a ? 1 : 0, gap: r.b - r.a}); });
  return {positions: ps.length, ties, rows};
}
function solve(A, b) { // 가우스 소거
  const n = b.length, M2 = A.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < n; i++) {
    let p = i; for (let k = i + 1; k < n; k++) if (Math.abs(M2[k][i]) > Math.abs(M2[p][i])) p = k;
    [M2[i], M2[p]] = [M2[p], M2[i]];
    for (let k = i + 1; k < n; k++) { const f = M2[k][i] / M2[i][i]; for (let j = i; j <= n; j++) M2[k][j] -= f * M2[i][j]; }
  }
  const x = Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) { let s = M2[i][n]; for (let j = i + 1; j < n; j++) s -= M2[i][j] * x[j]; x[i] = s / M2[i][i]; }
  return x;
}
function fit(rows, lambda = 1e-2) {
  const d = rows[0].f.length, mu = Array(d).fill(0), sd = Array(d).fill(0);
  for (const r of rows) r.f.forEach((x, i) => mu[i] += x / rows.length);
  for (const r of rows) r.f.forEach((x, i) => sd[i] += (x - mu[i]) ** 2 / rows.length);
  sd.forEach((s, i) => sd[i] = Math.sqrt(s) || 1);
  const X = rows.map(r => [1, ...r.f.map((x, i) => (x - mu[i]) / sd[i])]), n = d + 1;
  let w = Array(n).fill(0);
  for (let it = 0; it < 50; it++) {
    const g = Array(n).fill(0), H = Array.from({length: n}, () => Array(n).fill(0));
    X.forEach((x, k) => {
      const p = 1 / (1 + Math.exp(-x.reduce((s, v, i) => s + v * w[i], 0))), e = p - rows[k].y;
      for (let i = 0; i < n; i++) { g[i] += e * x[i]; for (let j = 0; j < n; j++) H[i][j] += p * (1 - p) * x[i] * x[j]; }
    });
    for (let i = 1; i < n; i++) { g[i] += lambda * rows.length * 0.01 * w[i]; H[i][i] += lambda * rows.length * 0.01; }
    for (let i = 0; i < n; i++) H[i][i] += 1e-9;
    const step = solve(H, g); let mx = 0;
    w = w.map((v, i) => { mx = Math.max(mx, Math.abs(step[i])); return v - step[i]; });
    if (mx < 1e-8) break;
  }
  const raw = w.slice(1).map((v, i) => v / sd[i]);
  const bias = w[0] - raw.reduce((s, v, i) => s + v * mu[i], 0);
  const q = x => Math.round(x * M.GRID) / M.GRID;
  return {w: raw.map(q), bias: q(bias)};
}
const acc = (wt, rows) => rows.length ? rows.filter(r => M.trusts(wt, r.f) === (r.y === 1)).length / rows.length : null;

const t0 = Date.now();
const train = dataset(TRAIN_GAMES, 20261401), test = dataset(TEST_GAMES, 20261901);
const wt = fit(train.rows);
const base = rows => Math.max(rows.filter(r => r.y).length, rows.filter(r => !r.y).length) / rows.length;
const res = {features: M.FEATURES, w: wt.w, bias: wt.bias, grid: M.GRID, rolls: ROLLS,
  train: {games: TRAIN_GAMES, asked_positions: train.positions, ties_dropped: train.ties, samples: train.rows.length, accept_label_pct: +(100 * train.rows.filter(r => r.y).length / train.rows.length).toFixed(2), acc_pct: +(100 * acc(wt, train.rows)).toFixed(2), majority_pct: +(100 * base(train.rows)).toFixed(2)},
  test: {games: TEST_GAMES, asked_positions: test.positions, ties_dropped: test.ties, samples: test.rows.length, accept_label_pct: +(100 * test.rows.filter(r => r.y).length / test.rows.length).toFixed(2), acc_pct: +(100 * acc(wt, test.rows)).toFixed(2), majority_pct: +(100 * base(test.rows)).toFixed(2)},
  seconds: (Date.now() - t0) / 1000};
fs.mkdirSync(path.join(root, 'out/reflexmain'), {recursive: true});
fs.writeFileSync(path.join(root, 'out/reflexmain/judge_learn.json'), JSON.stringify(res, null, 1));
fs.writeFileSync(path.join(root, 'examples/think/reflex_main_weights.json'), JSON.stringify({features: M.FEATURES, w: wt.w, bias: wt.bias, grid: M.GRID, train_samples: train.rows.length, test_acc_pct: res.test.acc_pct}, null, 1));
console.log(JSON.stringify(res));
