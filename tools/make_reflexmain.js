#!/usr/bin/env node
'use strict';
// 반사 메인 + 추론 보조 + 배우는 심판 회로 생성기 (12-08). 기존 think_trio 는 그대로 두고 따로 만든다.
//  구역: R_ 반사(메인) · T_ 추론(보조, think_ticks 재사용) · S_ 심판(배움) · J_ 이음(행동 출력). 구역 사이는 받은편지함(X_in_*)만, 밝힌 포트만, 한 틱 늦게.
//  틱 c   : 판이 바뀜. 반사가 급한 수(이기기·막기)를 찾으면 바로 그 수. 못 찾으면 '모름' R_port_ask = 1.
//  틱 c+1 : 추론 받은편지함 T_in_ask 에 들어옴. 0(묻지 않음)이고 판이 그대로면 생각을 끝낸다(k=7). 1 이면 7틱 생각한다(think_ticks).
//  틱 c+6 : 생각 끝. 추론이 제안 열 T_port_sugg(끝났을 때만, 아니면 -1)와 그 단계 T_port_grade 를 밝힌다.
//  틱 c+7 : 심판 받은편지함 S_in_sugg·S_in_grade 에 들어옴. 심판이 판 특징(합법 열 수, 돌 수, 제안 단계 겹수/안전, 제안의 가운데 거리,
//           상대 위협 창 수, 내 두 개 창 수)의 가중합 > 0 이면 S_port_trust = 1 (판이 그대로이고 제안이 있을 때).
//           반사 받은편지함 R_in_sugg 에도 제안이 들어온다.
//  틱 c+8 : 반사 받은편지함 R_in_trust 에 심판 결정이 들어옴. trust = 1 이면 제안 열, 아니면 반사 자기 수(-1 = 합법 열 무작위는 대국 쪽이 고름).
//  가중치는 손으로 정하지 않는다: examples/think/reflex_main_weights.json (tools/judge_learn.js 가 배움). 없으면 '항상 받음'.
// 출력: examples/think/reflex_main.json
const fs = require('node:fs'), path = require('node:path');
const root = path.resolve(__dirname, '..');
const {prefixed} = require('./make_pair.js');
const {windows} = require('./make_think.js');
const M = require('./reflexmain_rules.js');
const R = 6, C = 7;
const TICKS = 9; // 판이 바뀐 틱부터 행동이 확정되기까지 (틱 0 ~ 8)
const load = f => JSON.parse(fs.readFileSync(path.join(root, f), 'utf8'));

function loadWeights(file = 'examples/think/reflex_main_weights.json') {
  const p = path.join(root, file);
  if (!fs.existsSync(p)) return alwaysWeights();
  const j = JSON.parse(fs.readFileSync(p, 'utf8'));
  return {w: j.w, bias: j.bias};
}
const alwaysWeights = () => ({w: M.FEATURES.map(() => 0), bias: 1}); // 점수 늘 1 > 0 = 제안 항상 받음

function buildReflexMain({weights = loadWeights()} = {}) {
  const Rs = prefixed(load('examples/connect4.json'), 'R_', null);
  const Ts = prefixed(load('examples/think/think_ticks.json'), 'T_', id => 'R_' + id);
  const b = (r, c) => `R_b${r}${c}`;
  const parts = [...Rs.parts, ...Ts.parts], cells = [...Rs.cells, ...Ts.cells];
  const ports = {R: [], T: [], S: []};
  const sidePart = pre => { let n = 0; return (op, rest) => { const id = `${pre}x${n++}`; parts.push({id, op, ...rest}); return id; }; };
  const named = (id, op, rest = {}) => { parts.push({id, op, ...rest}); return id; };
  const mem = (id, next, min, max, initial = 0) => { cells.push({id, name: id, policy: 3, min, max, grid: 1, initial, next}); named(id, 'source'); return id; };
  const tree = (add, ids, op) => { let l = ids; while (l.length > 1) { const n = []; for (let i = 0; i < l.length; i += 2) n.push(i + 1 < l.length ? add(op, {a: l[i], b: l[i + 1]}) : l[i]); l = n; } return l[0]; };
  const rCol = Rs.out['열'];

  // ---- 반사: 모름 신호 ----
  named('R_port_zero', 'constant', {value: 0});
  const rUrg = named('R_port_urgent', 'compare', {a: rCol, b: 'R_port_zero', relation: '>='});
  const ask = named('R_port_ask', 'not', {a: rUrg}); // 급한 수 없음 = 모름
  ports.R.push(ask);

  // ---- 추론: 묻지 않으면 생각하지 않는다 (think_ticks 에 받은편지함 하나를 더함) ----
  const mk = cells.find(x => x.id === 'T_mk'), mbc = cells.find(x => x.id === 'T_mbc'), mbg = cells.find(x => x.id === 'T_mbg');
  const kNext = mk.next, bcNext = mbc.next, bgNext = mbg.next;
  const kk = parts.find(p => p.op === 'select' && p.no === 'T_mk');
  const changed = kk.condition;
  const thinkReady = Ts.out['준비됨'];
  mem('T_in_ask', ask, 0, 1, 1); // 처음엔 물은 것으로 둔다(안 그러면 판이 처음 값과 같을 때 편지가 오기 전에 생각을 접는다)
  named('T_noask', 'not', {a: 'T_in_ask'});
  named('T_same', 'not', {a: changed});
  named('T_skip', 'and', {a: 'T_noask', b: 'T_same'});
  named('T_kNext2', 'select', {condition: 'T_skip', yes: 'T_k7', no: kNext});
  named('T_bcNext2', 'select', {condition: 'T_skip', yes: 'T_km1', no: bcNext});
  mk.next = 'T_kNext2'; mbc.next = 'T_bcNext2';
  parts.find(p => p.id === thinkReady).a = 'T_kNext2';
  named('T_busy', 'not', {a: thinkReady}); // 이 틱에 생각 중(끝나지 않음)
  const sugg = named('T_port_sugg', 'select', {condition: thinkReady, yes: 'T_bcNext2', no: 'T_km1'});
  const grade = named('T_port_grade', 'affine', {terms: [[bgNext, 1]], bias: 0});
  ports.T.push(sugg, grade);

  // ---- 심판 S_: 판 특징 + 추론 받은편지함 -> 제안을 받을까 ----
  const s = sidePart('S_');
  const k = {zero: named('S_k0', 'constant', {value: 0}), one: named('S_k1', 'constant', {value: 1}), m1: named('S_km1', 'constant', {value: -1}),
    two: named('S_k2', 'constant', {value: 2}), three: named('S_k3', 'constant', {value: 3}), four: named('S_k4', 'constant', {value: 4})};
  const col = Array.from({length: C}, (_, c) => named(`S_kcol${c}`, 'constant', {value: c}));
  const inSugg = mem('S_in_sugg', sugg, -1, 6, -1), inGrade = mem('S_in_grade', grade, 1, 6, 6);
  const same = [];
  for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) same.push(s('compare', {a: b(r, c), b: mem(`S_prev${r}${c}`, b(r, c), -1, 1), relation: '=='}));
  const fresh = tree(s, same, 'and');
  const E = [], ME = [], OP = [];
  for (let r = 0; r < R; r++) { E.push([]); ME.push([]); OP.push([]); for (let c = 0; c < C; c++) {
    E[r][c] = s('compare', {a: b(r, c), b: k.zero, relation: '=='});
    ME[r][c] = s('compare', {a: b(r, c), b: k.m1, relation: '=='});
    OP[r][c] = s('compare', {a: b(r, c), b: k.one, relation: '=='});
  } }
  const legal = s('affine', {terms: E[0].map(x => [x, 1]), bias: 0});
  const stones = s('affine', {terms: E.flat().map(x => [x, -1]), bias: 42});
  const g3 = s('compare', {a: inGrade, b: k.three, relation: '=='}), g4 = s('compare', {a: inGrade, b: k.four, relation: '=='});
  const cd = s('affine', {terms: col.map((cc, c) => [s('compare', {a: inSugg, b: cc, relation: '=='}), Math.abs(c - 3)]), bias: 0});
  const opp3 = [], me2 = [];
  for (const w of windows) {
    const me = s('affine', {terms: w.map(([r, c]) => [ME[r][c], 1]), bias: 0}), op = s('affine', {terms: w.map(([r, c]) => [OP[r][c], 1]), bias: 0});
    const is = (x, v) => s('compare', {a: x, b: v, relation: '=='});
    opp3.push(s('and', {a: is(op, k.three), b: is(me, k.zero)}));
    me2.push(s('and', {a: is(me, k.two), b: is(op, k.zero)}));
  }
  const nOpp3 = s('affine', {terms: opp3.map(x => [x, 1]), bias: 0}), nMe2 = s('affine', {terms: me2.map(x => [x, 1]), bias: 0});
  const feats = [legal, stones, g3, g4, cd, nOpp3, nMe2];
  const sc = s('affine', {terms: feats.map((f, i) => [f, weights.w[i]]), bias: weights.bias});
  const has = s('compare', {a: inSugg, b: k.zero, relation: '>='});
  const trust = named('S_port_trust', 'and', {a: s('and', {a: s('compare', {a: sc, b: k.zero, relation: '>'}), b: has}), b: fresh});
  ports.S.push(trust);

  // ---- 반사: 받은편지함 + 실행 ----
  const rs = sidePart('R_');
  const rSugg = mem('R_in_sugg', sugg, -1, 6, -1), rTrust = mem('R_in_trust', trust, 0, 1);
  const rj = {zero: named('R_j0', 'constant', {value: 0}), m1: named('R_jm1', 'constant', {value: -1})};
  const rSame = [];
  for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) rSame.push(rs('compare', {a: b(r, c), b: mem(`R_prev${r}${c}`, b(r, c), -1, 1), relation: '=='}));
  const rFresh = tree(rs, rSame, 'and');
  const urgent = rs('compare', {a: rCol, b: rj.zero, relation: '>='});
  const use = rs('and', {a: rs('and', {a: rTrust, b: rs('compare', {a: rSugg, b: rj.zero, relation: '>='})}), b: rFresh});
  const act = named('R_act', 'select', {condition: urgent, yes: rCol, no: rs('select', {condition: use, yes: rSugg, no: rj.m1})});
  const J = named('J_act', 'affine', {terms: [[act, 1]], bias: 0});
  return {
    version: 1, title: '사목 반사 메인 + 추론 보조 + 배우는 심판 (반사가 모름을 내면 추론이 생각, 심판이 제안을 받을지 정함)',
    sides: {R: 'R_', T: 'T_', S: 'S_', J: 'J_'}, ports, parts, cells,
    outputs: [{name: '행동', value: J}, {name: '반사', value: rCol}, {name: '제안', value: rSugg}, {name: '신뢰', value: rTrust},
      {name: '물음', value: ask}, {name: '생각중', value: 'T_busy'}],
  };
}
module.exports = {buildReflexMain, loadWeights, alwaysWeights, TICKS};
if (require.main === module) {
  const c = buildReflexMain(); c.inputs = [Array(42).fill(0)];
  const file = path.join(root, 'examples/think/reflex_main.json');
  fs.writeFileSync(file, JSON.stringify(c));
  console.log(JSON.stringify({file: path.relative(root, file), parts: c.parts.length, cells: c.cells.length,
    memory: c.cells.filter(x => x.policy === 3).length, ports: Object.fromEntries(Object.entries(c.ports).map(([k, v]) => [k, v.length]))}));
}
