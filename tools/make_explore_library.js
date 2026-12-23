'use strict';
// 탐험(자기학습 + 호기심 + 흔들기) 부품을 표준 라이브러리 부품으로 만든다(분류 state 에 덧붙임, 기존 부품은 건드리지 않음).
// 목적: 손으로 짠 규칙 회로가 같은 행동만 되풀이하는 것을 막는다. 회로 가중치는 실행 중 안 바뀌므로 배움은 기억 칸 값에 쌓는다.
//   1 explore_score_SxK   기술 평균 점수: 칸[s][k] += (보상 - 칸)/8 (갱신 신호가 올 때). 출력 = 물어본 칸(qs, qk) 의 갱신 전 값
//   2 explore_count_SxK   써 본 횟수: 칸[s][k] 를 1 씩 세고 1023 에서 멈춤(의도된 포화)
//   3 explore_bonus       호기심 가산점: c x 표(1/sqrt(n+1) 근사, 1/256 칸)
//   4 explore_pick_K      점수 + 가산점 이 가장 큰 기술 번호(같으면 작은 번호)
//   5 explore_shake_pick_K · explore_shake_jitter · explore_shake_delay   흔들기 (a)기술 바꿔치기 (b)손잡이 값 흔듦 (c)시작 늦춤. 씨앗 있는 무작위(곱셈 수열 두 개)
//   + explore_agent_SxK   1~4 와 5(a) 를 한 부품에 묶음(칸을 K 개 기술이 같이 읽어야 해서 따로 부르면 칸을 못 나눈다). 쓰는 곳 = 예제 examples/explore/bandit_demo.hwt
// 부품 정의는 기존 블록(계산·판단·표·기억)만 쓴다. 코어는 바꾸지 않는다. 기준 규칙은 tools/explore_rules.js (망을 부르지 않는 일반 수식).
// S 는 최대 32, K 는 최대 8. 기본으로 만드는 크기는 4x4 와 8x8. 다른 크기: node tools/make_explore_library.js --sizes 4x4,16x8
// 실행: node tools/make_explore_library.js   (library/state/ 의 explore_* 부품·시험 파일과 library/index.json 의 새 항목만 다시 쓴다)
const store = require('./lib_store.js'), fs = require('node:fs'), H = require('../web/hwcore.js'), B = require('./block_state.js');
const {b, n, workspace} = require('./make_library.js');
const {helpers: h} = require('./make_scratch_library.js');
const R = require('./explore_rules.js');
const {S: sel, ge, gt, eq, and, or, not, add, sub, mn, mx, clampv, x, seq, int, bool, ar} = h;
const real = (min, max) => ({kind: 'real', min, max});
const table = (idx, vals) => b('hw_table', {}, {INDEX: idx, ...Object.fromEntries(vals.map((v, i) => ['V' + i, typeof v === 'number' ? n(v) : v]))}, {count: vals.length});
const table2 = (a, bb, aMin, aCount, bMin, bCount, f) => table(sub(bb, n(bMin)), Array.from({length: bCount}, (_, j) => table(sub(a, n(aMin)), Array.from({length: aCount}, (_, i) => f(aMin + i, bMin + j)))));
const mul = (a, c) => ar('multiply', a, c), scale = (v, k) => ar('scale', v, null, {SCALE: k});
const mem = (NAME, MIN, MAX, INITIAL, INTEGER, NEXT) => b('hw_memory', {NAME, MIN, MAX, INITIAL, INTEGER: INTEGER ? 'TRUE' : 'FALSE', GRID: ''}, NEXT ? {NEXT} : {});
const sum = vs => { let l = vs.slice(); if (!l.length) return n(0); while (l.length > 1) { const nx = []; for (let i = 0; i < l.length; i += 2) nx.push(i + 1 < l.length ? add(l[i], l[i + 1]) : l[i]); l = nx; } return l[0]; };
// 상태 부품(make_scratch_library 의 stateful 과 같음). 칸 = [최소, 최대, 처음, 정수여부(기본 참)]. 실수 칸은 점수.
const memc = (nm, c, NEXT) => b('hw_memory', {NAME: nm, MIN: c[0], MAX: c[1], INITIAL: c[2], INTEGER: c[3] === false ? 'FALSE' : 'TRUE', GRID: ''}, NEXT ? {NEXT} : {});
function stateful(cells, nexts, out) {
  const nx = nexts(nm => memc(nm, cells[nm])), seen = new Set();
  const value = JSON.parse(JSON.stringify(out(nm => memc(nm, cells[nm], nx[nm]))));
  (function walk(blk) {
    if (!blk || typeof blk !== 'object') return;
    if (blk.type === 'hw_memory') { const nm = blk.fields.NAME; if (seen.has(nm)) delete blk.inputs.NEXT; else if (blk.inputs.NEXT) seen.add(nm); }
    for (const io of Object.values(blk.inputs || {})) walk(io.block);
  })(value);
  for (const nm of Object.keys(cells)) if (!seen.has(nm)) throw Error('다음값을 붙일 자리가 없는 기억 칸: ' + nm);
  return value;
}
const items = [];
function add_(id, name, description, inputs, output, value, rows) {
  const params = inputs.map((_, i) => 'x' + i);
  const definition = b('hw_function', {NAME: name, PARAMS: params.join(',')}, {VALUE: value}, {libraryId: id, ports: {inputs, output}});
  items.push({id, category: 'state', name, description, ports: {inputs, output}, definition, rows});
}
const range = (a, c) => Array.from({length: c - a + 1}, (_, i) => a + i);
let sd = 20261210; const rnd = m => { sd = (sd * 1103515245 + 12345) % 2147483648; return (sd >>> 8) % m; };
const REW = [-128, 127];
// ---------------------------------------------------------------- 식 조각
const bucket = cnt => sum(R.TH.map(t => ge(cnt, n(t))));                       // 횟수가 넘은 문턱 개수
const bonusExpr = (cnt, c) => mul(c, table(bucket(cnt), R.VAL));
const best = vs => { let bv = vs[0], pos = n(0); for (let i = 1; i < vs.length; i++) { pos = sel(gt(vs[i], bv), n(i), pos); bv = mx(bv, vs[i]); } return pos; };
// 씨앗 있는 무작위 수열 두 개. 칸 0 = 아직 씨앗 안 받음. 이번 틱 값은 cur, 다음 값은 칸에 붙는다.
const curA = (r, seed) => sel(eq(r('수열A'), n(0)), seed, r('수열A'));
const curB = (r, seed) => sel(eq(r('수열B'), n(0)), table(sub(seed, n(1)), range(1, 96).map(R.seedB)), r('수열B'));
const nextA = c => table(sub(c, n(1)), range(1, 96).map(R.stepA).map(v => v));
const nextB = c => table(sub(c, n(1)), range(1, 88).map(R.stepB));
const genCells = {'수열A': [0, 96, 0], '수열B': [0, 88, 0]};
const SEED = {...int(1, 96), default: 1};
// 흔들기 (a): 확률 pn/8 로 고른 기술을 다른 기술로 바꿈(바뀐 것은 항상 원래와 다름)
const shakeExpr = (k, pn, K, ca, cb) => {
  const u = table(sub(ca, n(1)), range(1, 96).map(v => (v - 1) / 12 | 0));
  const off = table(sub(cb, n(1)), range(1, 88).map(v => R.offTab(v, K)));
  const rep = add(add(k, n(1)), off);
  return clampv(sel(gt(pn, u), sel(ge(rep, n(K)), sub(rep, n(K)), rep), k), 0, K - 1);
};
// ---------------------------------------------------------------- 크기별 부품
function build(Sn, K) {
  if (Sn > 32 || K > 8 || Sn < 1 || K < 2) throw Error('S 는 1..32, K 는 2..8');
  const sz = Sn + 'x' + K, tag = ' ' + Sn + '상황 x ' + K + '기술';
  const sI = int(0, Sn - 1), kI = int(0, K - 1);
  const hit = (i, j) => and(x(0), and(eq(x(1), n(i)), eq(x(2), n(j))));       // 갱신이고 지난 상황·기술이 (i, j)
  const cellsQ = {}, cellsN = {};
  for (let i = 0; i < Sn; i++) for (let j = 0; j < K; j++) { cellsQ[`점수${i}_${j}`] = [-128, 127, 0, false]; cellsN[`횟수${i}_${j}`] = [0, R.CAP, 0]; }
  const readQ = (r, s, k) => table(k, range(0, K - 1).map(j => table(s, range(0, Sn - 1).map(i => r(`점수${i}_${j}`)))));
  const readN = (r, s, k) => table(k, range(0, K - 1).map(j => table(s, range(0, Sn - 1).map(i => r(`횟수${i}_${j}`)))));
  const nextQ = (r, hitf, rew) => Object.fromEntries(Object.keys(cellsQ).map(nm => { const [i, j] = nm.slice(2).split('_').map(Number); return [nm, sel(hitf(i, j), add(scale(r(nm), 0.875), scale(rew, 0.125)), r(nm))]; }));
  const nextN = (r, hitf) => Object.fromEntries(Object.keys(cellsN).map(nm => { const [i, j] = nm.slice(2).split('_').map(Number); return [nm, sel(hitf(i, j), mn(add(r(nm), n(1)), n(R.CAP)), r(nm))]; }));
  // 시험 입력
  const hitRows = (len, extra) => seq(len, i => { const upd = +(i % 3 !== 2), ls = rnd(Sn), lk = rnd(K); return [upd, ls, lk, rnd(256) - 128, ...extra(i, ls, lk)]; });
  add_('explore_score_' + sz, '기술 평균 점수' + tag, '상황 구간 s 와 기술 k 마다 점수 칸 하나(처음 0). 갱신(첫 입력)이 오면 지난 상황·기술(두 번째·세 번째 입력) 칸에 (보상 - 칸)/8 을 더합니다. 출력은 물어본 칸(다섯·여섯 번째 입력)의 갱신 전 값이고 이번 갱신은 다음 틱부터 보입니다. 보상 범위 -128..127.',
    [bool, sI, kI, int(REW[0], REW[1]), sI, kI], real(-128, 127), stateful(cellsQ, r => nextQ(r, hit, x(3)), r => readQ(r, x(4), x(5))),
    hitRows(96, (i, ls, lk) => i % 4 === 0 ? [ls, lk] : [rnd(Sn), rnd(K)]));
  add_('explore_count_' + sz, '써 본 횟수' + tag, '상황 s 와 기술 k 마다 횟수 칸 하나(처음 0). 갱신(첫 입력)이 오면 지난 상황·기술 칸을 1 늘리고 1023 에서 멈춥니다(의도된 포화). 출력은 물어본 칸(네·다섯 번째 입력)의 갱신 전 값입니다.',
    [bool, sI, kI, sI, kI], int(0, R.CAP), stateful(cellsN, r => nextN(r, hit), r => readN(r, x(3), x(4))),
    seq(96, i => { const ls = rnd(Sn), lk = rnd(K); return [+(i % 5 !== 4), i % 2 ? 0 : ls, i % 2 ? 0 : lk, i % 4 === 0 ? ls : rnd(Sn), i % 4 === 0 ? lk : rnd(K)]; }));
  add_('explore_pick_' + K, '점수 + 호기심 고르기 ' + K + '기술', '앞 ' + K + '개 입력은 기술별 점수, 뒤 ' + K + '개는 기술별 호기심 가산점입니다. 합이 가장 큰 기술 번호를 냅니다(같으면 작은 번호).',
    [...Array(K).fill(real(-128, 127)), ...Array(K).fill(real(0, 64))], int(0, K - 1), best(range(0, K - 1).map(k => add(x(k), x(K + k)))),
    [...seq(24, i => [...Array(K).fill(0).map(() => rnd(256) - 128), ...Array(K).fill(0).map(() => rnd(65))]),
     ...seq(12, i => [...Array(K).fill(5), ...Array(K).fill(3)]), ...seq(12, i => [...Array(K).fill(0).map((_, k) => (k === i % K ? 7 : 5) - (i % 3 === 0 ? 0 : 1)), ...Array(K).fill(0).map((_, k) => k === (i + 1) % K ? 2 : 0)])]);
  // 합쳐진 부품: 입력 = [갱신, 지난 상황, 지난 기술, 보상, 지금 상황, c, pn, 씨앗]
  const cellsAll = {...cellsQ, ...cellsN, ...genCells}, hitA = (i, j) => and(x(0), and(eq(x(1), n(i)), eq(x(2), n(j))));
  const rowQ = (r, k) => table(x(4), range(0, Sn - 1).map(i => r(`점수${i}_${k}`)));
  const rowN2 = (r, k) => table(x(4), range(0, Sn - 1).map(i => r(`횟수${i}_${k}`)));
  const agentExpr = r => {
    const vs = range(0, K - 1).map(k => add(rowQ(r, k), bonusExpr(rowN2(r, k), x(5))));
    return shakeExpr(best(vs), x(6), K, curA(r, x(7)), curB(r, x(7)));
  };
  const agentNext = r => ({...nextQ(r, hitA, x(3)), ...nextN(r, hitA), '수열A': nextA(curA(r, x(7))), '수열B': nextB(curB(r, x(7)))});
  add_('explore_agent_' + sz, '탐험 고르기' + tag, '점수·횟수·호기심·흔들기를 한 부품에 묶었습니다. 입력: 갱신, 지난 상황, 지난 기술, 보상, 지금 상황, 호기심 크기 c(0..64), 흔들기 확률 pn(8분의 pn, 0 이면 흔들기 없음), 씨앗(1..96). 출력: 지금 상황에서 점수 + c x 호기심표 가 가장 큰 기술(같으면 작은 번호), 흔들기가 걸리면 다른 기술. 점수·횟수 칸은 갱신 신호가 올 때 바뀌고 고르기는 갱신 전 값을 봅니다. 같은 씨앗이면 같은 결과입니다.',
    [bool, sI, kI, int(REW[0], REW[1]), sI, {...int(0, 64), default: 4}, {...int(0, 8), default: 0}, SEED], int(0, K - 1),
    stateful(cellsAll, agentNext, agentExpr),
    seq(128, i => { const ls = rnd(Sn), lk = rnd(K); return [+(i % 3 !== 2), ls, lk, i % 7 === 0 ? 127 : rnd(256) - 128, rnd(Sn), [0, 4, 16, 64][(i >> 4) % 4], [0, 2, 8, 1][(i >> 5) % 4], 1 + (i >> 6) * 40]; }));
  // 흔들기 (a) 단독 부품은 K 별로
  add_('explore_shake_pick_' + K, '흔들기 기술 바꿔치기 ' + K + '기술', '고른 기술(첫 입력)을 확률 pn/8(두 번째 입력, 0 이면 그대로)로 다른 기술로 바꿉니다. 바뀐 기술은 항상 원래와 다릅니다. 씨앗(세 번째 입력, 1..96)이 같으면 같은 순서로 바꿉니다. 매 틱 수열이 한 칸씩 나아갑니다.',
    [kI, {...int(0, 8), default: 2}, SEED], int(0, K - 1), stateful(genCells, r => ({'수열A': nextA(curA(r, x(2))), '수열B': nextB(curB(r, x(2)))}), r => shakeExpr(x(0), x(1), K, curA(r, x(2)), curB(r, x(2)))),
    seq(128, i => [i % K, [2, 0, 8, 4][(i >> 5) % 4], 1 + (i >> 6) * 17]));
}
const sizes = (() => { const i = process.argv.indexOf('--sizes'); return (i > 0 ? process.argv[i + 1] : '4x4,8x8').split(',').map(s => s.split('x').map(Number)); })();
const doneK = new Set();
for (const [Sn, K] of sizes) {
  build(Sn, K);
  if (doneK.has(K)) { for (const id of ['explore_pick_' + K, 'explore_shake_pick_' + K]) items.splice(items.findIndex(it => it.id === id), 1); }   // K 가 같은 크기는 K 별 부품을 한 번만
  doneK.add(K);
}
// 크기와 상관없는 부품
add_('explore_bonus', '호기심 가산점', '써 본 횟수 n(0..1023, 첫 입력) 에 대해 c(두 번째 입력, 0..64) x 표값을 냅니다. 표 = 1/sqrt(n+1) 의 근사(n 이 클수록 문턱 간격이 넓어지는 38칸, 값은 1/256 칸). n = 0 이면 c 그대로, n 이 커지면 0 쪽으로 줄어듭니다.',
  [int(0, R.CAP), {...int(0, 64), default: 4}], real(0, 64), bonusExpr(x(0), x(1)),
  [...R.TH.flatMap(t => [[t - 1, 4], [t, 8]]).slice(0, 52), [0, 0], [0, 64], [1023, 64], [1000, 1], [5, 16], [100, 32], [300, 7], [700, 64]]);
add_('explore_shake_jitter', '흔들기 값 흔듦', '손잡이 값(첫 입력, -1024..1023)에 -j..+j(두 번째 입력, 0..8, 0 이면 그대로) 사이 무작위 정수를 더합니다. 결과는 -1024..1023 으로 자릅니다. 씨앗(세 번째 입력, 1..96)이 같으면 같은 순서입니다.',
  [int(-1024, 1023), {...int(0, 8), default: 2}, SEED], int(-1024, 1023), stateful({'수열B': genCells['수열B']}, r => ({'수열B': nextB(curB(r, x(2)))}),
    r => clampv(add(x(0), table2(curB(r, x(2)), x(1), 1, 88, 0, 9, (u, j) => Math.floor((u - 1) * (2 * j + 1) / 88) - j)), -1024, 1023)),
  seq(96, i => [i % 5 === 0 ? 1023 : i % 7 === 0 ? -1024 : rnd(2048) - 1024, [2, 0, 8, 1][(i >> 4) % 4], 1 + (i >> 5) * 30]));
add_('explore_shake_delay', '흔들기 시작 늦춤', '시작 신호(첫 입력)가 오면 0..d(두 번째 입력, 0..8, 0 이면 늦춤 없음) 틱 무작위로 늦춰 1 을 한 번 냅니다. 기다리는 동안 온 시작 신호는 무시합니다. 씨앗(세 번째 입력, 1..96)이 같으면 같은 순서입니다.',
  [bool, {...int(0, 8), default: 3}, SEED], bool, stateful({'수열B': genCells['수열B'], '기다림': [0, 8, 0]},
    r => { const w = table2(curB(r, x(2)), x(1), 1, 88, 0, 9, (u, d) => Math.floor((u - 1) * (d + 1) / 88)), idle = eq(r('기다림'), n(0));
      return {'수열B': nextB(curB(r, x(2))), '기다림': sel(idle, sel(x(0), w, n(0)), sub(r('기다림'), n(1)))}; },
    r => { const w = table2(curB(r, x(2)), x(1), 1, 88, 0, 9, (u, d) => Math.floor((u - 1) * (d + 1) / 88)), idle = eq(r('기다림'), n(0));
      return or(and(x(0), and(idle, eq(w, n(0)))), eq(r('기다림'), n(1))); }),
  seq(96, i => [+(i % 4 === 0), [3, 0, 8, 1][(i >> 5) % 4], 1 + (i >> 5) * 20]));
if (require.main === module) {
  const prev = store.listing(), ids = new Set(items.map(i => i.id));
  const keep = prev.items.filter(i => !ids.has(i.id)), written = [];
  for (const it of items) {
    const {rows, ...item} = it;
    try { item.network = H.statistics(H.compile(B.compileState(workspace(item)))); } catch (e) { throw Error(item.id + ': ' + e.message); }
    const pairs = [], st = {};
    for (const input of rows) pairs.push({input, expected: require('./library_rules.js').rule(item.id, input, st)});
    if (pairs.length < 20) throw Error(item.id + ' 시험 쌍이 ' + pairs.length + '개입니다');
    const dir = 'library/' + item.category; fs.mkdirSync(dir, {recursive: true});
    store.writePart(item.category + '/' + item.id + '.json', item);
    fs.writeFileSync(dir + '/' + item.id + '.test.json', JSON.stringify({rule: item.id, sequential: true, pairs}, null, 2) + '\n');
    written.push(store.entryFromItem(item));
  }
  store.writeListing({...prev, items: [...keep, ...written]});
  console.log('탐험 부품 ' + written.length + '개 작성: ' + written.map(e => e.id + '(층 ' + e.network.layers + ', 가중치 ' + e.network.weights + ')').join(' '));
}
module.exports = {items, build};
