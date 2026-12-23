#!/usr/bin/env node
'use strict';
// 심판이 실력을 올리는가(12-06). think_play.js 와 같은 조건: 1000판 x 씨앗 3, 선후 번갈아, 시작 2수 무작위.
// 비교: 추론만(think_rules, 지금 회로와 같은 규칙) vs 반사+추론+심판(judge_rules). 상대 = 무작위 / 한 수 규칙 / 서로.
const fs = require('node:fs'), path = require('node:path');
const H = require('../web/hwcore.js');
const Rl = require('./think_rules.js');
const J = require('./judge_rules.js');
const S = require('./think_states.js');
const root = path.resolve(__dirname, '..'), out = path.join(root, 'out/judge');
const GAMES = +(process.env.GAMES || 1000), SEEDS = [11, 22, 33];
const mk = () => ({tick: 0, cells: Object.create(null), nextCells: Object.create(null), outputs: Object.create(null)});
const rOne = H.createRunner(H.compile(JSON.parse(fs.readFileSync(path.join(root, 'examples/connect4.json'), 'utf8')))), o3 = mk();
const oneNet = (v, rand) => { rOne.reset(); const c = rOne.step(v, o3).outputs['열']; return c >= 0 ? c : S.pick(rand, Rl.legal(v)); };
const rnd = (v, rand) => S.pick(rand, Rl.legal(v));
const stat = {fired: 0, games: 0, cur: false};
const players = {'추론만': v => Rl.think(v), '반사+추론+심판': v => J.play(v),
  '반사+추론+심판(요청 켬)': v => { const f = stat.fired; const r = J.play(v, {request: true, stat}); if (stat.fired > f) stat.cur = true; return r; }};
const opps = {'무작위': rnd, '한 수 규칙': oneNet, '추론만': v => Rl.think(v)};
const result = {};
for (const [pn, pf] of Object.entries(players)) for (const [on, of] of Object.entries(opps)) {
  if (pn === on) continue;
  const perSeed = [], t0 = Date.now(); stat.fired = 0; stat.games = 0;
  for (const seed of SEEDS) {
    const rand = S.xorshift(20261210 + seed * 7919 + Object.keys(opps).indexOf(on));
    let w = 0, d = 0, l = 0;
    for (let g = 0; g < GAMES; g++) {
      stat.cur = false;
      const res = S.playGame({1: pf, [-1]: of}, g % 2 ? 1 : -1, rand, null, 2);
      if (stat.cur) stat.games++;
      if (res === 1) w++; else if (res === -1) l++; else d++;
    }
    perSeed.push({seed, win: w, draw: d, loss: l});
  }
  const n = GAMES * SEEDS.length, t = perSeed.reduce((a, s) => ({w: a.w + s.win, d: a.d + s.draw, l: a.l + s.loss}), {w: 0, d: 0, l: 0});
  result[pn + ' vs ' + on] = {games: n, win_pct: +(100 * t.w / n).toFixed(2), draw_pct: +(100 * t.d / n).toFixed(2), loss_pct: +(100 * t.l / n).toFixed(2),
    seed_win_pct: perSeed.map(s => +(100 * s.win / GAMES).toFixed(1)), seconds: (Date.now() - t0) / 1000};
  if (pn.includes('요청 켬')) result[pn + ' vs ' + on].request_fired = {moves: stat.fired, games: stat.games};
}
fs.mkdirSync(out, {recursive: true});
fs.writeFileSync(path.join(out, 'play.json'), JSON.stringify(result, null, 1));
console.log(JSON.stringify(result, null, 1));
