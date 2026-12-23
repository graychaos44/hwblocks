#!/usr/bin/env node
'use strict';
// 반사 + 추론 + 심판 한 통 회로 생성기 (12-06, 작업자). 기준 규칙 = tools/judge_rules.js 의 play().
//  구역은 따로 만들어 이름 앞글자로 가르고(R_ 반사 · T_ 추론 · S_ 심판 · J_ 이음), 조립만 한 통으로 한다.
//  판 입력 42칸은 반사 쪽 한 벌(R_b..)을 세 구역이 읽기만 한다. 쓰는 칸(기억)은 구역마다 따로다.
//  구역 사이 신호는 받은편지함(X_in_*)으로만, 상대가 밝힌 포트(ports)만, 한 틱 늦게 들어온다.
//   틱 t   : 추론이 판을 보고 열마다 안전·겹수 표시를 낸다(포트 T_safe*, T_dbl*)
//   틱 t+1 : 심판 받은편지함에 표시가 들어온다. 심판이 열마다 점수를 매겨 1등 열(S_port_pick)과 믿을만함(S_port_ok)을 낸다
//   틱 t+2 : 반사 받은편지함에 들어온다. 반사는 급한 수(이기기·막기)가 있으면 그것, 아니면 판이 그대로일 때 심판 1등 열을 둔다
//  심판 점수(한 틱, 7열 나란히): 안전 2048 + 안전한 겹수 1024 + (둔 뒤 판 평가 - 지금 판 평가) + 256, 같으면 가운데·작은 열.
//   판 평가 차이는 내 돌이 들어갈 착지 칸을 지나는 네 칸 창만 보면 된다: 창마다 3[내2·상0] + 2[내1·상0] - 5[내3·상0] + 4[상3·내0], 가운데 열이면 +3.
// 출력: examples/think/think_trio.json
const fs = require('node:fs'), path = require('node:path');
const root = path.resolve(__dirname, '..');
const {buildFlat, windows} = require('./make_think.js');
const {prefixed} = require('./make_pair.js');
const R = 6, C = 7;
const load = f => JSON.parse(fs.readFileSync(path.join(root, f), 'utf8'));

function buildTrio({W = {me2: 3, me1: 2, me3: -5, opp3: 4, center: 3}, request: request_on = true} = {}) {
  const Rs = prefixed(load('examples/connect4.json'), 'R_', null);
  const flat = buildFlat();
  const Ts = prefixed(flat, 'T_', id => 'R_' + id);
  const b = (r, c) => `R_b${r}${c}`;
  const parts = [...Rs.parts, ...Ts.parts], cells = [...Rs.cells, ...Ts.cells];
  const ports = {R: [], T: [], S: []};
  const sidePart = pre => { let n = 0; return (op, rest) => { const id = `${pre}x${n++}`; parts.push({id, op, ...rest}); return id; }; };
  const named = (id, op, rest = {}) => { parts.push({id, op, ...rest}); return id; };
  const mem = (id, next, min, max, initial = 0) => { cells.push({id, name: id, policy: 3, min, max, grid: 1, initial, next}); named(id, 'source'); return id; };
  const tree = (add, ids, op) => { let l = ids; while (l.length > 1) { const n = []; for (let i = 0; i < l.length; i += 2) n.push(i + 1 < l.length ? add(op, {a: l[i], b: l[i + 1]}) : l[i]); l = n; } return l[0]; };

  // ---- 추론: 밝힌 포트 = 열마다 안전·겹수 표시 ----
  for (let c = 0; c < C; c++) { ports.T.push('T_' + flat.flags.safe[c], 'T_' + flat.flags.dbl[c]); }

  // ---- 심판 S_ ----
  const s = sidePart('S_');
  const t = sidePart('T_q');
  const k = {zero: named('S_k0', 'constant', {value: 0}), one: named('S_k1', 'constant', {value: 1}), m1: named('S_km1', 'constant', {value: -1}),
    two: named('S_k2', 'constant', {value: 2}), three: named('S_k3', 'constant', {value: 3})};
  const col = Array.from({length: C}, (_, c) => named(`S_kcol${c}`, 'constant', {value: c}));
  // 받은편지함: 추론 표시(한 틱 늦게) + 지난 틱 판(받은 표시가 지금 판 것인지 보려고)
  const inSafe = [], inDbl = [];
  for (let c = 0; c < C; c++) {
    inSafe[c] = mem(`S_in_safe${c}`, 'T_' + flat.flags.safe[c], 0, 1);
    inDbl[c] = mem(`S_in_dbl${c}`, 'T_' + flat.flags.dbl[c], 0, 1);
  }
  const same = [];
  for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) same.push(s('compare', {a: b(r, c), b: mem(`S_prev${r}${c}`, b(r, c), -1, 1), relation: '=='}));
  const fresh = tree(s, same, 'and');
  const request = named('S_request', 'not', {a: tree(s, inSafe, 'or')}); // 안전한 선택지가 없음 = 추론에 새 선택지 요청
  // 칸 판정과 착지 칸(심판 자기 벌)
  const E = [], ME = [], OP = [], Land = [];
  for (let r = 0; r < R; r++) { E.push([]); ME.push([]); OP.push([]); Land.push([]); for (let c = 0; c < C; c++) {
    E[r][c] = s('compare', {a: b(r, c), b: k.zero, relation: '=='});
    ME[r][c] = s('compare', {a: b(r, c), b: k.m1, relation: '=='});
    OP[r][c] = s('compare', {a: b(r, c), b: k.one, relation: '=='});
  } }
  for (let c = 0; c < C; c++) {
    let below = null;
    for (let r = R - 1; r >= 0; r--) {
      Land[r][c] = below === null ? E[r][c] : s('and', {a: E[r][c], b: below});
      const ne = s('not', {a: E[r][c]});
      below = below === null ? ne : s('and', {a: below, b: ne});
    }
  }
  // 창마다 평가 차이 d_w (착지 칸이 이 창 안에 있을 때)
  const dw = windows.map(w => {
    const me = s('affine', {terms: w.map(([r, c]) => [ME[r][c], 1]), bias: 0});
    const op = s('affine', {terms: w.map(([r, c]) => [OP[r][c], 1]), bias: 0});
    const op0 = s('compare', {a: op, b: k.zero, relation: '=='}), me0 = s('compare', {a: me, b: k.zero, relation: '=='});
    const is = (x, v) => s('compare', {a: x, b: v, relation: '=='});
    const t2 = s('and', {a: is(me, k.two), b: op0}), t1 = s('and', {a: is(me, k.one), b: op0});
    const t3 = s('and', {a: is(me, k.three), b: op0}), o3 = s('and', {a: is(op, k.three), b: me0});
    return s('affine', {terms: [[t2, W.me2], [t1, W.me1], [t3, W.me3], [o3, W.opp3]], bias: 0});
  });
  // 열마다 점수
  const val = [];
  for (let c = 0; c < C; c++) {
    const per = [];
    for (let r = 0; r < R; r++) {
      const ws = windows.map((w, i) => w.some(([wr, wc]) => wr === r && wc === c) ? i : -1).filter(i => i >= 0);
      const D = s('affine', {terms: ws.map(i => [dw[i], 1]), bias: 0});
      per.push(s('select', {condition: Land[r][c], yes: D, no: k.zero}));
    }
    const fs2 = s('and', {a: inSafe[c], b: inDbl[c]});
    const tie = (3 - Math.abs(c - 3)) * 8 + (7 - c);
    // 열 점수 = ((안전 2048 + 안전겹수 1024 + 차이 + 가운데 + 256) x 64) + 같을 때 순서
    const score = s('affine', {terms: [[inSafe[c], 2048 * 64], [fs2, 1024 * 64], ...per.map(p => [p, 64])], bias: (256 + (c === 3 ? W.center : 0)) * 64 + tie});
    val[c] = s('select', {condition: E[0][c], yes: score, no: k.m1});
  }
  // 1등 고르기(나란히 비교 나무)
  let items = val.map((v, c) => [v, col[c]]);
  while (items.length > 1) {
    const n = [];
    for (let i = 0; i < items.length; i += 2) {
      if (i + 1 >= items.length) { n.push(items[i]); continue; }
      const [va, ia] = items[i], [vb, ib] = items[i + 1];
      const ge = s('compare', {a: va, b: vb, relation: '>='});
      n.push([s('select', {condition: ge, yes: va, no: vb}), s('select', {condition: ge, yes: ia, no: ib})]);
    }
    items = n;
  }
  const [best, bestCol] = items[0];
  const anyLegal = s('compare', {a: best, b: k.zero, relation: '>='});
  let pick, ok;
  if (!request_on) {
    pick = named('S_port_pick', 'select', {condition: anyLegal, yes: bestCol, no: k.m1});
    ok = named('S_port_ok', 'and', {a: fresh, b: anyLegal});
  } else {
    // 추론이 요청에 답해 새 선택지를 받은편지함(S_in_new)으로 보낸다. 요청 중이면 그것을 고른다(아직 안 왔으면 믿음 0).
    const inNew = mem('S_in_new', 'T_' + 'qnew', -1, 6, -1);
    const newOk = s('compare', {a: inNew, b: k.zero, relation: '>='});
    const normal = s('select', {condition: anyLegal, yes: bestCol, no: k.m1});
    pick = named('S_port_pick', 'select', {condition: request, yes: s('select', {condition: newOk, yes: inNew, no: k.m1}), no: normal});
    const good = s('or', {a: s('not', {a: request}), b: newOk});
    ok = named('S_port_ok', 'and', {a: s('and', {a: fresh, b: anyLegal}), b: good});
  }
  ports.S.push(pick, ok);
  if (request_on) ports.S.push(request);

  // ---- 추론: 심판 요청 받은편지함 + 새 선택지(요청 켬일 때만) ----
  if (request_on) {
    const inReq = mem('T_in_request', request, 0, 1);
    const same = [];
    for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) same.push(t('compare', {a: b(r, c), b: mem(`T_prev${r}${c}`, b(r, c), -1, 1), relation: '=='}));
    const go = t('and', {a: inReq, b: tree(t, same, 'and')});
    const o1 = flat.flags.o1.map(x => 'T_' + x), uns = flat.flags.unsafe.map(x => 'T_' + x), valid = flat.flags.valid.map(x => 'T_' + x);
    // 열마다 점수 = (8 - 두고 나서 상대가 바로 이길 자리 수) x 64 + 같을 때 순서(가운데 가까운 열, 작은 열)
    //  두고 나서 상대 이길 자리 수 = (지금 상대 이길 열 중 c 가 아닌 것) + (c 바로 위 칸에서 상대가 이김)
    let items = [];
    for (let c = 0; c < C; c++) {
      const tie = (3 - Math.abs(c - 3)) * 8 + (7 - c);
      const terms = [[uns[c], -64]];
      for (let d = 0; d < C; d++) if (d !== c) terms.push([o1[d], -64]);
      const sc = t('affine', {terms, bias: 8 * 64 + tie});
      items.push([t('select', {condition: valid[c], yes: sc, no: 'T_km1'}), 'T_kcol' + c]);
    }
    while (items.length > 1) {
      const n = [];
      for (let i = 0; i < items.length; i += 2) {
        if (i + 1 >= items.length) { n.push(items[i]); continue; }
        const [va, ia] = items[i], [vb, ib] = items[i + 1];
        const ge = t('compare', {a: va, b: vb, relation: '>='});
        n.push([t('select', {condition: ge, yes: va, no: vb}), t('select', {condition: ge, yes: ia, no: ib})]);
      }
      items = n;
    }
    const any = t('compare', {a: items[0][0], b: 'T_k0', relation: '>='});
    named('T_qnew', 'select', {condition: go, yes: t('select', {condition: any, yes: items[0][1], no: 'T_km1'}), no: 'T_km1'});
    ports.T.push('T_qnew');
  }

  // ---- 반사: 받은편지함 + 실행 ----
  const rPick = mem('R_in_pick', pick, -1, 6, -1), rOk = mem('R_in_ok', ok, 0, 1);
  const rs = sidePart('R_');
  const rk = {zero: named('R_j0', 'constant', {value: 0}), m1: named('R_jm1', 'constant', {value: -1})};
  const rSame = [];
  for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) rSame.push(rs('compare', {a: b(r, c), b: mem(`R_prev${r}${c}`, b(r, c), -1, 1), relation: '=='}));
  const rFresh = tree(rs, rSame, 'and');
  const urgent = rs('compare', {a: Rs.out['열'], b: rk.zero, relation: '>='});
  const ready = rs('and', {a: rOk, b: rFresh});
  const act = named('R_act', 'select', {condition: urgent, yes: Rs.out['열'], no: rs('select', {condition: ready, yes: rPick, no: rk.m1})});
  const J = named('J_act', 'affine', {terms: [[act, 1]], bias: 0});
  return {
    version: 1, title: '사목 반사+추론+심판 한 통 (구역 따로, 받은편지함 한 틱 늦게' + (request_on ? ', 심판 요청에 추론이 답함)' : ')'),
    sides: {R: 'R_', T: 'T_', S: 'S_', J: 'J_'}, ports, parts, cells,
    outputs: [{name: '행동', value: J}, {name: '반사', value: Rs.out['열']}, {name: '심판', value: pick},
      {name: '심판믿음', value: ok}, {name: '요청', value: request}, {name: '준비됨', value: ready}],
  };
}
module.exports = {buildTrio};
if (require.main === module) {
  const c = buildTrio(); c.inputs = [Array(42).fill(0)];
  const file = path.join(root, 'examples/think/think_trio.json');
  fs.writeFileSync(file, JSON.stringify(c));
  console.log(JSON.stringify({file: path.relative(root, file), parts: c.parts.length, cells: c.cells.length,
    memory: c.cells.filter(x => x.policy === 3).length, ports: Object.fromEntries(Object.entries(c.ports).map(([k, v]) => [k, v.length]))}));
}
