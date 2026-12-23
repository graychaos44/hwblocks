#!/usr/bin/env node
'use strict';
// 실력: "망"이 두는 사목 대국. 상대 = 무작위 / 한 수 규칙(connect4_move 망 = examples/connect4.json, 없으면 무작위 합법 수).
// 1000판 x 씨앗 3, 선후 번갈아, 시작 2수는 무작위. 기준 규칙(think_rules.js)으로 두는 줄도 대조용으로 같이 잰다.
const fs = require('node:fs'), path = require('node:path');
const H = require('../web/hwcore.js');
const {think} = require('./think_rules.js');
const S = require('./think_states.js');
const root = path.resolve(__dirname, '..'), out = path.join(root, 'out/think');
const load = f => JSON.parse(fs.readFileSync(path.join(root, f), 'utf8'));
const K = 7, GAMES = 1000, SEEDS = [11, 22, 33];
const mk = () => ({tick: 0, cells: Object.create(null), nextCells: Object.create(null), outputs: Object.create(null)});
const rA = H.createRunner(H.compile(load('examples/think/think_flat.json'))), rB = H.createRunner(H.compile(load('examples/think/think_ticks.json')));
const rOne = H.createRunner(H.compile(load('examples/connect4.json')));
const o1 = mk(), o2 = mk(), o3 = mk();
const netA = v => { rA.reset(); return rA.step(v, o1).outputs['열']; };
const netB = v => { rB.reset(); let r; for (let t = 0; t < K; t++) r = rB.step(v, o2); if (r.outputs['준비됨'] !== 1) throw new Error('준비 안 됨'); return r.outputs['열']; };
const oneNet = (v, rand) => { rOne.reset(); const c = rOne.step(v, o3).outputs['열']; return c >= 0 ? c : S.pick(rand, require('./think_rules.js').legal(v)); };
const rnd = (v, rand) => S.pick(rand, require('./think_rules.js').legal(v));
const thinkers = {'규칙(기준)': v => think(v), 'A 한 틱 망': netA, 'B 기억 칸 망': netB};
const opps = {'무작위': rnd, '한 수 규칙': oneNet};
const result = {};
for (const [pn, pf] of Object.entries(thinkers)) for (const [on, of] of Object.entries(opps)) {
  const perSeed = [];
  const t0 = Date.now();
  for (const seed of SEEDS) {
    const rand = S.xorshift(20261210 + seed * 7919 + (on === '무작위' ? 0 : 1));
    let w = 0, d = 0, l = 0;
    for (let g = 0; g < GAMES; g++) {
      const first = g % 2 ? 1 : -1; // 앞 수를 두는 쪽을 번갈아. 생각하는 쪽 = 1
      const res = S.playGame({1: pf, [-1]: of}, first, rand, null, 2);
      if (res === 1) w++; else if (res === -1) l++; else d++;
    }
    perSeed.push({seed, win: w, draw: d, loss: l});
  }
  const tot = perSeed.reduce((a, s) => ({win: a.win + s.win, draw: a.draw + s.draw, loss: a.loss + s.loss}), {win: 0, draw: 0, loss: 0}), n = GAMES * SEEDS.length;
  result[pn + ' vs ' + on] = {games: n, win_pct: +(100 * tot.win / n).toFixed(2), draw_pct: +(100 * tot.draw / n).toFixed(2), loss_pct: +(100 * tot.loss / n).toFixed(2), perSeed, seconds: (Date.now() - t0) / 1000};
}
fs.writeFileSync(path.join(out, 'play.json'), JSON.stringify(result, null, 1));
console.log(JSON.stringify(result));
