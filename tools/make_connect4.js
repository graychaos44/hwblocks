#!/usr/bin/env node
'use strict';
// 사목(Connect Four) "한 수 이기기 / 한 수 막기" 회로 생성기.
// 원본: <내부 저장소>/oss_games/connect_four_env.py 의 _macro_opponent_move 중
//   "1. Win in 1" 과 "2. Block in 1" 부분 (+ _check_win, _drop_piece, _get_valid_cols).
// 출력: examples/connect4.json (42칸 입력 -> 상대(piece 2) 차례에 고를 열, 없으면 -1)
//       web/index.html 의 예제 사본과 버튼도 갱신한다.
// 지금 블록(source, constant, compare, not, and, or, select)만 쓴다. 우회한 곳은 docs/CONNECT4.md 에 적는다.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const R = 6, C = 7;
const cellId = (r, c) => `b${r}${c}`;

// 4줄 창문 69개. 원본 _check_win 의 가로 24, 세로 21, 우하향 12, 우상향 12 와 같은 순서다.
const windows = [];
for (let r = 0; r < R; r++) for (let c = 0; c <= C - 4; c++) windows.push([[r, c], [r, c + 1], [r, c + 2], [r, c + 3]]);
for (let r = 0; r <= R - 4; r++) for (let c = 0; c < C; c++) windows.push([[r, c], [r + 1, c], [r + 2, c], [r + 3, c]]);
for (let r = 0; r <= R - 4; r++) for (let c = 0; c <= C - 4; c++) windows.push([[r, c], [r + 1, c + 1], [r + 2, c + 2], [r + 3, c + 3]]);
for (let r = 3; r < R; r++) for (let c = 0; c <= C - 4; c++) windows.push([[r, c], [r - 1, c + 1], [r - 2, c + 2], [r - 3, c + 3]]);

const parts = [], cells = [];
let serial = 0;
const add = (op, rest) => { const id = `t${serial++}`; parts.push({id, op, ...rest}); return id; };
const named = (id, op, rest = {}) => { parts.push({id, op, ...rest}); return id; };

// 입력 칸 42개. 순서는 관측 b_flat 과 같다(r 0..5 위에서 아래, c 0..6).
for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
  cells.push({id: cellId(r, c), name: `r${r}c${c}`, policy: 1, min: -1, max: 1, grid: 1, initial: 0});
  named(cellId(r, c), 'source');
}
const zero = named('k0', 'constant', {value: 0});
const one = named('k1', 'constant', {value: 1});
const minusOne = named('km1', 'constant', {value: -1});
const none = named('knone', 'constant', {value: -1});
const colConst = Array.from({length: C}, (_, c) => named(`kcol${c}`, 'constant', {value: c}));

// 여러 입력의 그리고/또는은 두 입력짜리 블록을 가운데서 둘씩 짝지어 묶는다(균형 트리). 깊이를 줄이려고 이렇게 한다.
const reduceTree = (ids, op) => {
  let level = ids;
  while (level.length > 1) {
    const next = [];
    for (let i = 0; i < level.length; i += 2) next.push(i + 1 < level.length ? add(op, {a: level[i], b: level[i + 1]}) : level[i]);
    level = next;
  }
  return level[0];
};
const andAll = ids => reduceTree(ids, 'and');
const orAll = ids => reduceTree(ids, 'or');

// 칸마다 "빔", "상대 돌(-1)", "내 돌(1)" 판정 비트.
const E = [], NE = [], P = {1: [], 2: []};
for (let r = 0; r < R; r++) {
  E.push([]); NE.push([]); P[1].push([]); P[2].push([]);
  for (let c = 0; c < C; c++) {
    const cell = cellId(r, c);
    E[r][c] = add('compare', {a: cell, b: zero, relation: '=='});
    NE[r][c] = add('not', {a: E[r][c]});
    P[1][r][c] = add('compare', {a: cell, b: one, relation: '=='});
    P[2][r][c] = add('compare', {a: cell, b: minusOne, relation: '=='});
  }
}

// 착지 칸: 원본 _drop_piece 는 열에서 가장 아래 빈칸을 고른다.
// Land[r][c] = (r 칸이 비어 있음) AND (그 아래가 모두 차 있음). 열 유효성 Valid[c] = 맨 위 칸이 빔.
const Land = [], Valid = [];
for (let r = 0; r < R; r++) Land.push([]);
for (let c = 0; c < C; c++) {
  Valid[c] = E[0][c];
  let below = one;
  for (let r = R - 1; r >= 0; r--) {
    Land[r][c] = add('and', {a: E[r][c], b: below});
    if (r > 0) below = add('and', {a: below, b: NE[r][c]});
  }
}
// 열 유효 조건을 착지 칸에 건다(맨 아래 칸 r=5 는 Land 가 이미 맨 위 빔을 포함하지 않으므로 r>0 에만 건다).
const LandValid = [];
for (let r = 0; r < R; r++) { LandValid.push([]); for (let c = 0; c < C; c++) {
  LandValid[r][c] = r === 0 ? Land[r][c] : add('and', {a: Land[r][c], b: Valid[c]});
} }

// 창문 한 개가 전부 p 인지(이미 있는 네 줄). 원본은 판 전체를 보므로 이 항이 필요하다.
function existsLine(p) {
  const terms = windows.map(w => andAll(w.map(([r, c]) => P[p][r][c])));
  return orAll(terms);
}
// 착지 칸 (r,c) 에 p 를 놓았을 때 그 칸을 지나는 네 줄. 다른 세 칸이 모두 p 여야 한다.
function landingLine(p) {
  const W = [];
  for (let r = 0; r < R; r++) { W.push([]); for (let c = 0; c < C; c++) {
    const terms = [];
    windows.forEach(w => {
      const idx = w.findIndex(([wr, wc]) => wr === r && wc === c);
      if (idx < 0) return;
      const others = w.filter((_, k) => k !== idx).map(([wr, wc]) => P[p][wr][wc]);
      terms.push(andAll(others));
    });
    W[r][c] = orAll(terms);
  } }
  return W;
}
// p 가 열 c 에 한 수로 네 줄을 완성하는지. 원본 "Win in 1"(p=2) / "Block in 1"(p=1) 과 같은 판정.
function winInOne(p, W, exists) {
  const per = [];
  for (let c = 0; c < C; c++) {
    const local = orAll(Array.from({length: R}, (_, r) => add('and', {a: LandValid[r][c], b: W[r][c]})));
    const hit = add('or', {a: exists, b: local});
    per.push(add('and', {a: Valid[c], b: hit}));
  }
  return per;
}

const exists1 = existsLine(1), exists2 = existsLine(2);
const W1 = landingLine(1), W2 = landingLine(2);
const block1 = winInOne(1, W1, exists1); // 막는 수: 내 돌(1)이 이길 열
const win2 = winInOne(2, W2, exists2); // 이기는 수: 상대(2)가 이길 열

// 우선순위: 이기는 열 중 작은 번호 > 막는 열 중 작은 번호 > -1.
let out = none;
for (let c = C - 1; c >= 0; c--) out = add('select', {condition: block1[c], yes: colConst[c], no: out});
for (let c = C - 1; c >= 0; c--) out = add('select', {condition: win2[c], yes: colConst[c], no: out});
const outputId = out;

// 예제 입력열 40틱. 앞 2개는 손으로 만든 판(이기는 수, 막는 수), 나머지는 고정 씨앗의 무작위 합법 판.
function xorshift(seed) { let s = seed >>> 0; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
const rand = xorshift(20261027);
const at = (b, r, c) => b[r * C + c];
function hasLine(b, v) {
  return windows.some(w => w.every(([r, c]) => at(b, r, c) === v));
}
function randomLegal() {
  for (;;) {
    const b = Array(42).fill(0);
    const plies = 2 * Math.floor(rand() * 21) + 1; // 홀수 번 두면 상대(2) 차례다
    let ok = true;
    for (let i = 0; i < plies && ok; i++) {
      const piece = i % 2 === 0 ? 1 : -1;
      const valid = Array.from({length: C}, (_, c) => c).filter(c => b[c] === 0);
      if (!valid.length) { ok = false; break; }
      const c = valid[Math.floor(rand() * valid.length)];
      let r = R - 1; while (b[r * C + c] !== 0) r--;
      b[r * C + c] = piece;
      if (hasLine(b, piece)) ok = false;
    }
    if (ok) return b;
  }
}
// 손으로 만든 두 판. 좌표 (행, 열, 값) 목록. 값 1 = 내 돌, -1 = 상대 돌.
// 이기는 수: 상대가 맨 아랫줄 0..2 에 있고 3 이 비었다 -> 답 3.
// 막는 수: 내 돌이 맨 아랫줄 4..6 에 있고 3 이 비었다 -> 답 3(막기).
const boardFromCells = list => { const b = Array(42).fill(0); for (const [r, c, v] of list) b[r * C + c] = v; return b; };
const winBoard = boardFromCells([[5, 0, -1], [5, 1, -1], [5, 2, -1], [5, 4, 1], [5, 5, 1], [4, 4, 1], [4, 5, 1]]);
const blockBoard = boardFromCells([[5, 4, 1], [5, 5, 1], [5, 6, 1], [3, 6, 1], [4, 0, -1], [4, 1, -1], [4, 2, -1]]);
const inputs = [winBoard, blockBoard];
while (inputs.length < 40) inputs.push(randomLegal());

// 손으로 만든 두 판은 규칙에 맞는지 생성 때 바로 확인한다.
if (hasLine(winBoard, 1) || hasLine(winBoard, -1) || hasLine(blockBoard, 1) || hasLine(blockBoard, -1)) throw new Error('손 판에 이미 네 줄이 있다');

const data = {
  version: 1,
  title: '사목 한 수 이기기 막기',
  parts,
  cells,
  outputs: [{name: '열', value: outputId}],
  inputs,
};
const file = path.join(root, 'examples/connect4.json');
fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');

// file:// 페이지의 예제 사본과 버튼을 갱신한다. 예제 목록은 make_duel.js 와 같아야 한다.
const names = ['toggle', 'counter', 'table', 'duel', 'duel_approx', 'connect4'];
const htmlPath = path.join(root, 'web/index.html');
let html = fs.readFileSync(htmlPath, 'utf8');
const examples = Object.fromEntries(names.map(name => [name, JSON.parse(fs.readFileSync(path.join(root, 'examples', name + '.json'), 'utf8'))]));
html = html.replace(/const EXAMPLES = .*?;\n/, 'const EXAMPLES = ' + JSON.stringify(examples) + ';\n');
const duelApproxButton = '<button data-example="duel_approx">듀얼 근사</button>';
const connectButton = '<button data-example="connect4">사목 한 수 이기기 막기</button>';
if (!html.includes(connectButton)) {
  if (!html.includes(duelApproxButton)) throw new Error('index.html 에서 듀얼 근사 버튼을 찾지 못했다');
  html = html.replace(duelApproxButton, duelApproxButton + connectButton);
}
fs.writeFileSync(htmlPath, html);
console.log(JSON.stringify({parts: parts.length, cells: cells.length, windows: windows.length, ticks: inputs.length, output: outputId, file}));

// 편집기용 반복, 이름, 내 블록 판도 함께 재생성한다.
require('./make_connect4_blocks.js');
