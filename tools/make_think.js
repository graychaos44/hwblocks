#!/usr/bin/env node
'use strict';
// 사목 "두 수 앞보기" 회로 생성기. 기준 규칙은 tools/think_rules.js (망과 무관).
//  A: 한 틱에 다 펼친 회로  -> examples/think/think_flat.json
//  B: 기억 칸으로 한 틱에 열 하나씩 검사하는 회로 -> examples/think/think_ticks.json (K = 7틱)
// 기존 연산(source, constant, compare, not, and, or, select, affine)만 쓴다. 새 연산 없음. 만드는 방식은 tools/make_connect4.js 와 같다.
// 판 표현은 connect4_move 와 같다: 내 돌 -1, 상대 돌 1, 빈칸 0, 42칸(행x7+열).
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const R = 6, C = 7, K = C;

const windows = [];
for (let r = 0; r < R; r++) for (let c = 0; c <= C - 4; c++) windows.push([[r, c], [r, c + 1], [r, c + 2], [r, c + 3]]);
for (let r = 0; r <= R - 4; r++) for (let c = 0; c < C; c++) windows.push([[r, c], [r + 1, c], [r + 2, c], [r + 3, c]]);
for (let r = 0; r <= R - 4; r++) for (let c = 0; c <= C - 4; c++) windows.push([[r, c], [r + 1, c + 1], [r + 2, c + 2], [r + 3, c + 3]]);
for (let r = 3; r < R; r++) for (let c = 0; c <= C - 4; c++) windows.push([[r, c], [r - 1, c + 1], [r - 2, c + 2], [r - 3, c + 3]]);

function builder() {
  const parts = [], cells = [];
  let serial = 0;
  const add = (op, rest) => { const id = `t${serial++}`; parts.push({id, op, ...rest}); return id; };
  const named = (id, op, rest = {}) => { parts.push({id, op, ...rest}); return id; };
  const reduceTree = (ids, op) => {
    let level = ids;
    while (level.length > 1) {
      const next = [];
      for (let i = 0; i < level.length; i += 2) next.push(i + 1 < level.length ? add(op, {a: level[i], b: level[i + 1]}) : level[i]);
      level = next;
    }
    return level[0];
  };
  return {parts, cells, add, named, andAll: ids => reduceTree(ids, 'and'), orAll: ids => reduceTree(ids, 'or')};
}

// 공통: 판 입력에서 칸 판정, 착지 칸, 칸별 "여기 두면 바로 네 줄" 표시(내 것/상대 것)
function base(g, cellName) {
  const {add, named, andAll, orAll, cells} = g;
  const id = (r, c) => `b${r}${c}`;
  for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
    cells.push({id: id(r, c), name: cellName(r, c), policy: 1, min: -1, max: 1, grid: 1, initial: 0});
    named(id(r, c), 'source');
  }
  const k = {zero: named('k0', 'constant', {value: 0}), one: named('k1', 'constant', {value: 1}),
    minusOne: named('km1', 'constant', {value: -1}), two: named('k2', 'constant', {value: 2})};
  k.col = Array.from({length: C}, (_, c) => named(`kcol${c}`, 'constant', {value: c}));
  const E = [], NE = [], P = {me: [], opp: []};
  for (let r = 0; r < R; r++) {
    E.push([]); NE.push([]); P.me.push([]); P.opp.push([]);
    for (let c = 0; c < C; c++) {
      E[r][c] = add('compare', {a: id(r, c), b: k.zero, relation: '=='});
      NE[r][c] = add('not', {a: E[r][c]});
      P.opp[r][c] = add('compare', {a: id(r, c), b: k.one, relation: '=='});
      P.me[r][c] = add('compare', {a: id(r, c), b: k.minusOne, relation: '=='});
    }
  }
  // 착지 칸 = 비어 있고 그 아래가 모두 찬 칸. 열이 합법 = 맨 위 칸이 빔.
  const Land = [], Valid = [];
  for (let r = 0; r < R; r++) Land.push([]);
  for (let c = 0; c < C; c++) {
    Valid[c] = E[0][c];
    let below = null;
    for (let r = R - 1; r >= 0; r--) {
      Land[r][c] = below === null ? E[r][c] : add('and', {a: E[r][c], b: below});
      if (r > 0) below = below === null ? NE[r][c] : add('and', {a: below, b: NE[r][c]});
    }
  }
  // 칸 (r,c) 에 p 를 놓으면 그 칸을 지나는 네 줄이 완성되는지(나머지 세 칸이 모두 p)
  const lineFlag = Pp => {
    const W = [];
    for (let r = 0; r < R; r++) { W.push([]); for (let c = 0; c < C; c++) {
      const terms = [];
      windows.forEach(w => {
        const idx = w.findIndex(([wr, wc]) => wr === r && wc === c);
        if (idx < 0) return;
        terms.push(andAll(w.filter((_, j) => j !== idx).map(([wr, wc]) => Pp[wr][wc])));
      });
      W[r][c] = orAll(terms);
    } }
    return W;
  };
  const Wme = lineFlag(P.me), Wopp = lineFlag(P.opp);
  return {id, k, E, NE, P, Land, Valid, lineFlag, Wme, Wopp};
}

// 우선순위 고르기: 단계 1(가장 높음)..5. conds[t][c] = 단계 t+1 에 열 c 가 해당하는지. 작은 단계, 같으면 작은 열.
function pickChain(g, k, conds) {
  let out = k.minusOne;
  for (let t = conds.length - 1; t >= 0; t--) for (let c = C - 1; c >= 0; c--) out = g.add('select', {condition: conds[t][c], yes: k.col[c], no: out});
  return out;
}

function buildFlat() {
  const g = builder(), {add, andAll, orAll} = g;
  const B = base(g, (r, c) => `r${r}c${c}`);
  const {k, Land, Valid, Wme, Wopp, P} = B;
  const m1 = [], o1 = [], safe = [], dbl = [], unsafeF = [];
  for (let c = 0; c < C; c++) {
    m1[c] = orAll(Array.from({length: R}, (_, r) => add('and', {a: Land[r][c], b: Wme[r][c]})));
    o1[c] = orAll(Array.from({length: R}, (_, r) => add('and', {a: Land[r][c], b: Wopp[r][c]})));
    // 내가 둔 칸 바로 위에 상대가 두면 이기는가 (다른 열의 상대 이김은 단계 2 가 먼저 잡는다)
    const unsafe = orAll(Array.from({length: R - 1}, (_, i) => add('and', {a: Land[i + 1][c], b: Wopp[i][c]})));
    unsafeF[c] = unsafe;
    safe[c] = add('and', {a: Valid[c], b: add('not', {a: unsafe})});
  }
  // 겹수: 내가 열 c 에 두면(돌 Y) 열 d 의 착지 칸 X 에서 Y 를 낀 네 줄을 내가 완성할 수 있는 d 가 2개 이상
  for (let c = 0; c < C; c++) {
    const wins = [];
    for (let d = 0; d < C; d++) {
      const terms = [];
      windows.forEach(w => {
        for (let jy = 0; jy < 4; jy++) for (let jx = 0; jx < 4; jx++) {
          if (jx === jy) continue;
          const [ry, cy] = w[jy], [rx, cx] = w[jx];
          if (cy !== c || cx !== d) continue;
          if (cx === cy) continue; // 같은 열은 아래에서 따로 센다
          const others = w.filter((_, j) => j !== jx && j !== jy).map(([r, cc]) => P.me[r][cc]);
          terms.push(andAll([Land[ry][cy], Land[rx][cx], ...others]));
        }
      });
      if (d === c) {
        // 같은 열: 내 돌 Y=(r,c) 바로 위 칸 X=(r-1,c) 가 새 착지 칸이 된다. X 를 지나는 모든 네 줄(Y 를 안 지나도)을 본다.
        for (let rx = 0; rx < R - 1; rx++) windows.forEach(w => {
          if (!w.some(([r, cc]) => r === rx && cc === c)) return;
          const others = w.filter(([r, cc]) => !(r === rx && cc === c) && !(r === rx + 1 && cc === c)).map(([r, cc]) => P.me[r][cc]);
          terms.push(andAll([Land[rx + 1][c], ...others]));
        });
      }
      if (terms.length) wins.push(orAll(terms));
    }
    const count = add('affine', {terms: wins.map(v => [v, 1]), bias: 0});
    dbl[c] = add('compare', {a: count, b: k.two, relation: '>='});
  }
  const out = pickChain(g, k, [m1, o1, Valid.map((_, c) => add('and', {a: safe[c], b: dbl[c]})), safe, Valid]);
  const res = {version: 1, title: '사목 두 수 앞보기 (한 틱에 다 펼침)', parts: g.parts, cells: g.cells, outputs: [{name: '열', value: out}]};
  // 열마다 안전·겹수 표시(심판 쪽에 포트로 내보낼 때 쓴다, make_trio.js). JSON 에는 안 나가게 숨긴 속성.
  Object.defineProperty(res, 'flags', {value: {safe, dbl, valid: Valid, o1, unsafe: unsafeF}, enumerable: false});
  return res;
}

function buildTicks() {
  const g = builder(), {add, named, andAll, orAll, cells} = g;
  const B = base(g, (r, c) => `r${r}c${c}`);
  const {id, k, Land, Valid, Wme, Wopp, P} = B;
  // 기억 칸: 지난 틱 판 42칸, 센 열 수 k(0..7), 지금까지 최고 단계 bg(1..6, 6=없음), 그 열 bc(-1..6)
  const prev = (r, c) => `p${r}${c}`;
  for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
    cells.push({id: prev(r, c), name: `prev_r${r}c${c}`, policy: 3, min: -1, max: 1, grid: 1, initial: 0, next: id(r, c)});
    named(prev(r, c), 'source');
  }
  cells.push({id: 'mk', name: 'k', policy: 3, min: 0, max: 7, grid: 1, initial: 0, next: null});
  cells.push({id: 'mbg', name: 'bg', policy: 3, min: 1, max: 6, grid: 1, initial: 6, next: null});
  cells.push({id: 'mbc', name: 'bc', policy: 3, min: -1, max: 6, grid: 1, initial: -1, next: null});
  ['mk', 'mbg', 'mbc'].forEach(x => named(x, 'source'));
  const grade = Array.from({length: 6}, (_, i) => named(`kg${i + 1}`, 'constant', {value: i + 1}));
  const seven = named('k7', 'constant', {value: 7}), six = grade[5];
  // 판이 바뀌었나
  const ne = [];
  for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) ne.push(add('not', {a: add('compare', {a: id(r, c), b: prev(r, c), relation: '=='})}));
  const changed = orAll(ne);
  const kk = add('select', {condition: changed, yes: k.zero, no: 'mk'});
  const bge = add('select', {condition: changed, yes: six, no: 'mbg'});
  const bce = add('select', {condition: changed, yes: k.minusOne, no: 'mbc'});
  const active = add('compare', {a: six, b: kk, relation: '>='}); // kk <= 6 이면 이번 틱에 열 kk 를 검사
  // 이번 틱에 검사하는 열 kk 의 착지 칸
  const eqk = Array.from({length: C}, (_, c) => add('compare', {a: kk, b: k.col[c], relation: '=='}));
  const isLand = [];
  for (let r = 0; r < R; r++) { isLand.push([]); for (let c = 0; c < C; c++) isLand[r][c] = add('and', {a: eqk[c], b: Land[r][c]}); }
  const all = (f) => { const v = []; for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) v.push(f(r, c)); return v; };
  const valid = orAll(all((r, c) => isLand[r][c]));
  const g1 = orAll(all((r, c) => add('and', {a: isLand[r][c], b: Wme[r][c]})));
  const g2 = orAll(all((r, c) => add('and', {a: isLand[r][c], b: Wopp[r][c]})));
  const unsafe = orAll(all((r, c) => r === 0 ? null : add('and', {a: isLand[r][c], b: Wopp[r - 1][c]})).filter(v => v));
  const safe = add('and', {a: valid, b: add('not', {a: unsafe})});
  // 겹수: 내가 칸 Y(=착지 칸)에 둔 판에서 내가 이기는 열 수. Q = 내 돌 또는 Y
  const Q = [];
  for (let r = 0; r < R; r++) { Q.push([]); for (let c = 0; c < C; c++) Q[r][c] = add('or', {a: P.me[r][c], b: isLand[r][c]}); }
  const Wq = B.lineFlag(Q);
  const wins = [];
  for (let d = 0; d < C; d++) {
    const per = [];
    for (let r = 0; r < R; r++) {
      const stay = add('and', {a: Land[r][d], b: add('not', {a: isLand[r][d]})});
      const post = r < R - 1 ? add('or', {a: stay, b: isLand[r + 1][d]}) : stay;
      per.push(add('and', {a: post, b: Wq[r][d]}));
    }
    wins.push(orAll(per));
  }
  const dbl = add('compare', {a: add('affine', {terms: wins.map(v => [v, 1]), bias: 0}), b: k.two, relation: '>='});
  const gr = add('select', {condition: g1, yes: grade[0], no:
    add('select', {condition: g2, yes: grade[1], no:
    add('select', {condition: add('and', {a: safe, b: dbl}), yes: grade[2], no:
    add('select', {condition: safe, yes: grade[3], no:
    add('select', {condition: valid, yes: grade[4], no: six})})})})});
  const improved = add('and', {a: active, b: add('compare', {a: bge, b: gr, relation: '>'})});
  const bgNext = add('select', {condition: improved, yes: gr, no: bge});
  const bcNext = add('select', {condition: improved, yes: kk, no: bce});
  const kNext = add('select', {condition: active, yes: add('affine', {terms: [[kk, 1]], bias: 1}), no: kk});
  const ready = add('compare', {a: kNext, b: seven, relation: '=='});
  cells.find(c => c.id === 'mk').next = kNext;
  cells.find(c => c.id === 'mbg').next = bgNext;
  cells.find(c => c.id === 'mbc').next = bcNext;
  return {version: 1, title: '사목 두 수 앞보기 (기억 칸, 한 틱에 열 하나, K=7)', parts: g.parts, cells, outputs: [{name: '열', value: bcNext}, {name: '준비됨', value: ready}]};
}

module.exports = {buildFlat, buildTicks, K, base, builder, windows};
if (require.main === module) {
  const H = require('../web/hwcore.js');
  const dir = path.join(root, 'examples/think');
  fs.mkdirSync(dir, {recursive: true});
  const info = {};
  for (const [name, circuit] of [['think_flat', buildFlat()], ['think_ticks', buildTicks()]]) {
    // 예제 입력열: 빈 판 하나만 둔다(시험 판은 tools/think_check.js 가 만든다). 기억 회로는 K 틱 동안 같은 판을 넣는다.
    const board = Array(42).fill(0); board[35] = 1; board[36] = -1; board[37] = -1; board[38] = 1; board[41] = 1;
    circuit.inputs = name === 'think_flat' ? [board] : Array.from({length: K}, () => board.slice());
    if (name === 'think_ticks') circuit.inputs = circuit.inputs.map(row => row.concat([])); // 기억 칸은 입력 목록에 없음
    fs.writeFileSync(path.join(dir, name + '.json'), JSON.stringify(circuit) + '\n');
    const st = H.statistics(H.compile(circuit));
    info[name] = {parts: circuit.parts.length, layers: st.layers, weights: st.weights};
  }
  console.log(JSON.stringify({K, ...info}));
}
