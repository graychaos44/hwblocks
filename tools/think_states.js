'use strict';
// 두 수 앞보기 시험 판 만들기. 망을 부르지 않는다(기준 규칙과 대국 코드만).
// 판 표현은 connect4_move 와 같다: 둘 차례인 쪽의 돌이 -1, 상대 돌이 1.
const {hasLine, legal, drop, winCols, think} = require('./think_rules.js');
const {winning} = require('./library_rules.js'); // 한 수 규칙(이기는 열, 없으면 막는 열)
function xorshift(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
const pick = (rand, arr) => arr[Math.floor(rand() * arr.length)];
const view = (abs, side) => abs.map(v => -side * v); // side 돌이 -1 이 되게
// 한 수 규칙 상대: 이기는 열, 없으면 막는 열, 없으면 무작위. view 판을 받아 열을 돌려준다.
function oneStep(v, rand) { const w = winning(v, -1); if (w >= 0) return w; const bl = winning(v, 1); if (bl >= 0) return bl; return pick(rand, legal(v)); }
// 대국 한 판. players[side] = view 판 -> 열 (side 는 1 또는 -1). 앞 openRandom 수는 무작위. record 가 있으면 두기 전 판(view)을 넘긴다.
function playGame(players, first, rand, record, openRandom = 2) {
  let abs = Array(42).fill(0), side = first;
  for (let ply = 0; ply < 42; ply++) {
    const v = view(abs, side), l = legal(v);
    if (!l.length) return 0;
    if (record) record(v);
    const c = ply < openRandom ? pick(rand, l) : players[side](v, rand);
    const t = drop(abs, c, side);
    if (!t) throw new Error('불법 열 ' + c);
    abs = t;
    if (hasLine(abs, side)) return side;
    side = -side;
  }
  return 0;
}
function realStates(games, seed) { // 무작위 대 한 수 규칙, 선후 번갈아. 모든 두기 전 판(두는 쪽 눈)을 모은다.
  const rand = xorshift(seed), out = [];
  for (let g = 0; g < games; g++) {
    const players = {1: (v, r) => pick(r, legal(v)), [-1]: oneStep};
    playGame(players, g % 2 ? 1 : -1, rand, v => out.push(v.slice()));
  }
  return out;
}
function randomLegal(n, seed) {
  const rand = xorshift(seed), out = [];
  while (out.length < n) {
    const plies = 1 + Math.floor(rand() * 41);
    let abs = Array(42).fill(0), side = 1, ok = true;
    for (let i = 0; i < plies && ok; i++) {
      const l = legal(abs); if (!l.length) { ok = false; break; }
      abs = drop(abs, pick(rand, l), side);
      if (hasLine(abs, side)) ok = false;
      side = -side;
    }
    if (ok && legal(abs).length) out.push(view(abs, side));
  }
  return out;
}
function thinkStates(games, seed) { // 추가 판: 앞보기 규칙끼리(앞 4수 무작위) 둔 대국의 판. 겹수 단계가 더 자주 나온다.
  const rand = xorshift(seed), out = [];
  for (let g = 0; g < games; g++) playGame({1: v => think(v), [-1]: v => think(v)}, g % 2 ? 1 : -1, rand, v => out.push(v.slice()), 4);
  return out;
}
function fullBoards(n, seed) { // 42수를 다 둔 꽉 찬 판(네 줄 없음). 합법 열이 없으니 답은 -1
  const rand = xorshift(seed), out = [];
  while (out.length < n) {
    let abs = Array(42).fill(0), side = 1, ok = true;
    for (let i = 0; i < 42 && ok; i++) {
      abs = drop(abs, pick(rand, legal(abs)), side);
      if (hasLine(abs, side)) ok = false;
      side = -side;
    }
    if (ok) out.push(view(abs, side));
  }
  return out;
}
module.exports = {fullBoards, xorshift, pick, view, oneStep, playGame, realStates, randomLegal, thinkStates};
