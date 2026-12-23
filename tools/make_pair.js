#!/usr/bin/env node
'use strict';
// 반사 + 추론 한 묶음 회로 생성기 (12-06 사용자 결정: 기억 칸을 같이 쓰지 않고 복사해 두 벌을 따로 둔다).
//  반사 = examples/connect4.json (한 수 규칙, 매 틱)        -> 이름 앞에 R_
//  추론 = examples/think/think_ticks.json (두 수 앞보기, 7틱) -> 이름 앞에 T_
//  판 입력 42칸은 읽기만 하므로 한 벌을 두 쪽이 같이 읽는다. 쓰는 칸(기억)은 쪽마다 따로다.
//  추론은 행동을 쓰지 않고 '후보'·'준비됨' 만 낸다. 행동은 반사 쪽 이음(J_)이 고른다:
//    준비됨 = 1 이고 후보 >= 0 이면 후보, 아니면 반사 자기 수.
//  '준비됨' 은 판이 바뀐 틱에 0 으로 돌아가므로(think_ticks 의 changed -> k=0) 지난 판에 대한 후보는 쓰이지 않는다.
// 출력: examples/think/think_pair.json
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const load = f => JSON.parse(fs.readFileSync(path.join(root, f), 'utf8'));

const REF_KEYS = ['a', 'b', 'condition', 'yes', 'no'];
function prefixed(circuit, pre, inputMap) {
  const inputIds = new Set(circuit.cells.filter(c => c.policy === 1).map(c => c.id));
  const ren = id => (inputMap && inputIds.has(id)) ? inputMap(id) : pre + id;
  const parts = [];
  for (const p of circuit.parts) {
    if (inputMap && inputIds.has(p.id)) continue; // 판 입력은 반사 쪽 한 벌을 읽는다
    const q = {...p, id: ren(p.id)};
    for (const k of REF_KEYS) if (typeof q[k] === 'string') q[k] = ren(q[k]);
    if (Array.isArray(q.terms)) q.terms = q.terms.map(([v, w]) => [ren(v), w]);
    parts.push(q);
  }
  const cells = circuit.cells.filter(c => !(inputMap && c.policy === 1)).map(c => {
    const d = {...c, id: ren(c.id)};
    if (c.policy === 3) { d.name = pre + c.name; if (typeof d.next === 'string') d.next = ren(d.next); }
    return d;
  });
  const out = Object.fromEntries(circuit.outputs.map(o => [o.name, ren(o.value)]));
  return {parts, cells, out};
}

function buildPair() {
  const R = prefixed(load('examples/connect4.json'), 'R_', null);
  const T = prefixed(load('examples/think/think_ticks.json'), 'T_', id => 'R_' + id);
  const J = [
    {id: 'J_kzero', op: 'constant', value: 0},
    {id: 'J_hasCand', op: 'compare', a: T.out['열'], b: 'J_kzero', relation: '>='},
    {id: 'J_use', op: 'and', a: T.out['준비됨'], b: 'J_hasCand'},
    {id: 'J_act', op: 'select', condition: 'J_use', yes: T.out['열'], no: R.out['열']},
  ];
  return {
    version: 1,
    title: '사목 반사+추론 한 묶음 (기억 칸 쪽마다 따로, 추론은 후보만)',
    sides: {R: 'R_', T: 'T_', J: 'J_'},
    parts: [...R.parts, ...T.parts, ...J],
    cells: [...R.cells, ...T.cells],
    outputs: [
      {name: '행동', value: 'J_act'},
      {name: '반사', value: R.out['열']},
      {name: '후보', value: T.out['열']},
      {name: '준비됨', value: T.out['준비됨']},
    ],
  };
}


// 순환(docs/DESIGN_cycle.md): 반사 -> 추론 받은편지함 하나를 더한다.
//  반사가 밝힌 포트 R_port_urgent = (반사 열 >= 0) = 이기는 수나 막는 수를 찾았다.
//  추론의 받은편지함 칸 T_in_urgent 가 그 포트를 한 틱 늦게 복사한다.
//  판이 그대로이고 받은편지함이 1 이면 추론은 그 판 생각을 끝낸다(k=7, 후보 -1) -> 행동은 반사 수.
//  block=true 면 받은편지함을 0 상수에 묶는다(닫힌 편지함) -> think_pair 와 비트가 같아야 한다.
function buildCycle({block = false} = {}) {
  const c = buildPair();
  const P = id => c.parts.find(p => p.id === id);
  const mk = c.cells.find(x => x.id === 'T_mk'), mbc = c.cells.find(x => x.id === 'T_mbc');
  const kNext = mk.next, bcNext = mbc.next;
  const kk = c.parts.find(p => p.op === 'select' && p.no === 'T_mk'); // kk = select(changed, 0, mk)
  const changed = kk.condition;
  const readyId = c.outputs.find(o => o.name === '준비됨').value;
  const rCol = c.outputs.find(o => o.name === '반사').value;
  c.parts.push(
    {id: 'R_port_zero', op: 'constant', value: 0},
    {id: 'R_port_urgent', op: 'compare', a: rCol, b: 'R_port_zero', relation: '>='},
    {id: 'T_in_urgent', op: 'source'},
    {id: 'T_same', op: 'not', a: changed},
    {id: 'T_skip', op: 'and', a: 'T_in_urgent', b: 'T_same'},
    {id: 'T_kNext2', op: 'select', condition: 'T_skip', yes: 'T_k7', no: kNext},
    {id: 'T_bcNext2', op: 'select', condition: 'T_skip', yes: 'T_km1', no: bcNext},
  );
  c.cells.push({id: 'T_in_urgent', name: 'T_in_urgent', policy: 3, min: 0, max: 1, grid: 1, initial: 0, next: block ? 'T_k0' : 'R_port_urgent'});
  mk.next = 'T_kNext2'; mbc.next = 'T_bcNext2';
  const ready = P(readyId); ready.a = 'T_kNext2';
  for (const p of c.parts) for (const k of ['a', 'b', 'condition', 'yes', 'no']) if (p.id.startsWith('J_') && p[k] === bcNext) p[k] = 'T_bcNext2';
  c.outputs.find(o => o.name === '후보').value = 'T_bcNext2';
  c.ports = {R: ['R_port_urgent'], T: []};
  c.title = '사목 반사+추론 순환 (반사 -> 추론 받은편지함, 한 틱 늦게)' + (block ? ' [편지함 닫힘]' : '');
  return c;
}

module.exports = {buildPair, buildCycle, prefixed};
if (require.main === module) {
  const c = buildPair();
  c.inputs = [Array(42).fill(0)];
  const file = path.join(root, 'examples/think/think_pair.json');
  fs.writeFileSync(file, JSON.stringify(c));
  const cy = buildCycle(); cy.inputs = c.inputs;
  fs.writeFileSync(path.join(root, 'examples/think/think_cycle.json'), JSON.stringify(cy));
  console.log(JSON.stringify({file: path.relative(root, file), parts: c.parts.length, cells: c.cells.length,
    memory: c.cells.filter(x => x.policy === 3).length}));
}
