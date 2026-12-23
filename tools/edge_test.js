#!/usr/bin/env node
'use strict';
process.env.OMP_NUM_THREADS = '2';
const assert = require('node:assert/strict'), path = require('node:path');
const H = require('../web/hwcore.js');
const blockEdges = require('./block_edge_test.js');
const fs = require('node:fs');
const directory = process.env.HW_EDGE_OUT;
if (directory) fs.mkdirSync(directory, {recursive: true});
let fixture = 0;
const baseline = require(path.resolve(process.argv[2] || 'out/hwcore_before.cjs'));
let pairs = 0, bits = 0, shortPaths = 0, fallbackPaths = 0;
let seed = 0x4157341;
function random() { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return seed >>> 0; }
function compare(data, inputs, expectedShort, ambiguous = () => false) {
  // JSON 왕복은 -0을 +0으로 바꾸므로 기준 사본은 구조 복제로 만든다(-0 상수가 기준에서도 같은 회로여야 한다).
  const reference = structuredClone(data);
  for (const c of reference.cells) if (c.grid !== undefined && c.grid !== 1) delete c.grid;
  for (const p of reference.parts) delete p.epsilon;
  const program = H.compile(data), old = baseline.createRunner(baseline.compile(H.lower(reference))), now = H.createRunner(program);
  const paths = program.ops.filter(o => o.shortCompare !== undefined);
  if (expectedShort !== undefined) for (const p of paths) assert.equal(p.shortCompare, expectedShort);
  shortPaths += paths.filter(p => p.shortCompare).length;
  fallbackPaths += paths.filter(p => !p.shortCompare).length;
  const ticks = [];
  for (const input of inputs) {
    const a = old.step(input), b = now.step(input);
    for (const group of ['cells', 'nextCells', 'outputs']) for (const name of Object.keys(a[group])) {
      if (group === 'outputs' && ambiguous(input, name, b[group][name])) { bits++; continue; }
      assert.equal(H.hex(b[group][name]), H.hex(a[group][name]), `${group}.${name} input=${input.map(H.hex)}`);
      bits++;
    }
    if (directory) {
      const hex = {};
      for (const group of ['cells', 'nextCells', 'outputs']) hex[group] = Object.fromEntries(Object.entries(b[group]).map(([k, v]) => [k, H.hex(v)]));
      ticks.push({...b, bits: hex});
    }
    pairs++;
  }
  if (directory) {
    const stem = path.join(directory, String(++fixture).padStart(2, '0'));
    const json = JSON.stringify({...data, inputs}, (_, v) => Object.is(v, -0) ? '__hw_negative_zero__' : v).replace(/"__hw_negative_zero__"/g, '-0.0');
    fs.writeFileSync(stem + '.circuit.json', json);
    fs.writeFileSync(stem + '.node.json', JSON.stringify({ticks, network: require('./run_node.js').network(program)}));
  }
  return program;
}
function circuit(limit, scale = 1, grid = true) {
  return {version: 1, cells: ['a', 'b'].map(id => ({id, name: id, policy: 1, min: -limit, max: limit, initial: 0, ...(grid ? {grid: 1} : {})})),
    parts: [{id: 'a', op: 'source'}, {id: 'b', op: 'source'},
      ...['a', 'b'].map(id => ({id: id + 's', op: 'affine', terms: [[id, scale]], bias: 0})),
      ...['>', '>=', '=='].map((relation, i) => ({id: 'c' + i, op: 'compare', a: 'as', b: 'bs', relation}))],
    outputs: ['>', '>=', '=='].map((name, i) => ({name, value: 'c' + i}))};
}
// 서로 반대인 끝값의 차가 정확히 2^24 걸음이다. 각 격자는 입력 정수에서 유도한다.
for (const scale of [1, 2, 0.5, 2 ** -100, 2 ** 100]) {
  const limit = 2 ** 23, end = [-limit, -limit + 1, -1, -0, 0, 1, limit - 1, limit];
  const inputs = end.flatMap(a => end.map(b => [a, b]));
  for (let i = 0; i < 1600; i++) {
    const a = (random() % (2 * limit + 1)) - limit;
    inputs.push([a, i % 3 === 0 ? a : i % 3 === 1 ? Math.min(limit, a + 1) : (random() % (2 * limit + 1)) - limit]);
  }
  compare(circuit(limit, scale), inputs, true);
}
// 전체 f32, 비정규수, 격자 없음, 크기/역수 한계 초과는 원래 긴 사슬을 유지한다.
const tiny = 2 ** -149;
compare(circuit(1, 1, false), [[-0, 0], [tiny, 0], [0, tiny], [-tiny, 0], [tiny * 2, tiny], [1, 1], [-1, 1]], false);
compare(circuit(2 ** 24), [[2 ** 24, -(2 ** 24)], [1, 1], [0, -0]], false);
compare(circuit(1, 2 ** -149), [[1, 0], [0, 1], [-1, 0], [0, -0]], false);
// 큰 계수와 소거, -0, 상수 뒤의 변수, 여러 단계의 항등 가중합 합치기.
const forms = {version: 1, cells: [{id: 'x', name: 'x', policy: 1, min: -10, max: 10, initial: 0}],
  parts: [{id: 'x', op: 'source'}, {id: 'k', op: 'constant', value: 0.1}, {id: 'z', op: 'constant', value: -0},
    {id: 'a', op: 'affine', terms: [['x', 16777216], ['k', 1], ['x', -16777216]], bias: 0},
    {id: 'b', op: 'affine', terms: [['a', 1], ['x', 0.1], ['k', 1]], bias: 0},
    {id: 'c', op: 'affine', terms: [['b', 1]], bias: 0},
    {id: 'd', op: 'affine', terms: [['z', 1], ['k', 0.1], ['x', 2]], bias: -0}],
  outputs: ['a', 'b', 'c', 'd', 'z'].map(value => ({name: value, value}))};
compare(forms, [[-0], [0], [-10], [10], [2 ** -149], ...Array.from({length: 1200}, () => [Math.fround((random() / 2 ** 32 - 0.5) * 20)])]);
// 0/1 선언의 비트반올림은 -0도 +0으로 정규화한다.
const boolean = circuit(1); boolean.cells.forEach(c => {c.min = 0; c.max = 1;});
boolean.parts.push({id: 'bool', op: 'boolean', value: 'a'}); boolean.outputs.push({name: 'bool', value: 'bool'});
compare(boolean, [[-0, 0], [0, -0], [1, 0], [1, 1]], true);
// 다음값의 범위나 격자를 증명하지 못하는 기억은 다시 컴파일해 긴 경로로 복귀한다.
const memory = circuit(1);
memory.cells[0] = {id: 'a', name: 'a', policy: 3, min: 0, max: 1, grid: 1, initial: 0, next: 'sum'};
memory.parts.push({id: 'sum', op: 'affine', terms: [['a', 1], ['b', 1]], bias: 0});
const rejected = H.compile(memory); assert.deepEqual(rejected.disabled, ['a']);
assert(rejected.ops.filter(o => o.shortCompare !== undefined).every(o => !o.shortCompare));
for (const name of ['toggle', 'counter', 'table', 'counter_full', 'duel', 'duel_env', 'duel_approx', 'connect4']) {
  const data = require('../examples/' + name + '.json');
  const ambiguous = name === 'duel_approx' ? input => (input[0] < .25 && input[0] > .25-1e-6) || (input[7]>0 && input[7]<1e-6) : undefined;
  compare(data, data.inputs, undefined, ambiguous);
  // 반복 실행에서도 상태와 모든 출력 비트를 비교한다.
  compare(data, Array.from({length: 2000}, (_, i) => data.inputs[i % data.inputs.length]), undefined, ambiguous);
}
// 비트로 선언되지 않은 boolean은 원래 f32 반올림을 유지한다.
const rounded = {version: 1, cells: [{id: 'x', name: 'x', policy: 1, min: -100, max: 100, initial: 0}],
  parts: [{id: 'x', op: 'source'}, {id: 'b', op: 'boolean', value: 'x'}], outputs: [{name: 'b', value: 'b'}]};
compare(rounded, [[-100], [-0], [0], [0.49], [0.5], [0.51], [100]]);
// 두 표읽기가 같은 주소와 후보를 쓰면 양쪽 빌더가 같은 wire를 공유한다.
const indexed = {version: 1, cells: [{id: 'x', name: 'x', policy: 1, min: -1, max: 2, initial: 0}],
  parts: [{id: 'x', op: 'source'}, {id: 'a', op: 'constant', value: -0}, {id: 'b', op: 'constant', value: 1},
    {id: 'i', op: 'index', index: 'x', candidates: ['a', 'b']}, {id: 'j', op: 'index', index: 'x', candidates: ['a', 'b']}],
  outputs: ['i', 'j'].map(value => ({name: value, value}))};
compare(indexed, [[-1], [-0], [0], [1], [2]]);
// 새 블록은 같은 기존 부품으로 펼친 이전 실행기와도 대조한다.
const added = {version:1,cells:[
  {id:'a',name:'a',policy:1,min:-10,max:10,initial:0},
  {id:'b',name:'b',policy:1,min:-10,max:10,initial:0},
  ...['u','v'].map(id=>({id,name:id,policy:1,min:0,max:1,grid:1,initial:0}))],
  parts:[...['a','b','u','v'].map(id=>({id,op:'source'})),
    ...['min','max'].map(op=>({id:op,op,a:'a',b:'b'})),
    {id:'abs',op:'abs',value:'a'},{id:'clamp',op:'clamp',value:'a',low:-1,high:2},
    ...[2,.5,2**100,2**-100].map((divisor,i)=>({id:'div'+i,op:'divide',value:'a',divisor})),
    {id:'and',op:'and',a:'u',b:'v'},{id:'or',op:'or',a:'u',b:'v'},
    {id:'not',op:'not',a:'u'},{id:'chain',op:'and',a:'or',b:'not'}],outputs:[]};
added.outputs=added.parts.filter(p=>p.op!=='source').map(p=>({name:p.id,value:p.id}));
const ends=[-10,-1,-(2**-149),-0,0,2**-149,1,2,10];
const addedInputs=ends.flatMap(a=>ends.flatMap(b=>[0,1].flatMap(u=>[0,1].map(v=>[a,b,u,v]))));
for(let i=0;i<1000;i++)addedInputs.push([Math.fround(random()/2**32*20-10),Math.fround(random()/2**32*20-10),random()%2,random()%2]);
const ap=compare(added,addedInputs), ar=H.createRunner(ap);
for(const input of addedInputs){
  const o=ar.step(input).outputs,[a,b,u,v]=input;
  assert(o.min===Math.min(a,b)); assert(o.max===Math.max(a,b));
  assert.equal(o.abs,Math.abs(a));assert(o.clamp===Math.min(2,Math.max(-1,a)));
  assert.equal(o.and,u&&v);assert.equal(o.or,+(!!(u||v)));assert.equal(o.not,1-u);
  for(const [i,d] of [2,.5,2**100,2**-100].entries()) assert.equal(o['div'+i],Math.fround(a/d));
}
for(const divisor of [0,-2,3,10,Infinity,2**-149]) assert.throws(()=>H.compile({...added,parts:[...added.parts,{id:'bad',op:'divide',value:'a',divisor}]}),/나누기/);
assert.throws(()=>H.compile({...added,parts:[...added.parts,{id:'bad',op:'and',a:'a',b:'u'}]}),/0\/1/);
const hot={version:1,cells:[0,1,2,3].map(i=>({id:'h'+i,name:'h'+i,policy:1,min:0,max:1,grid:1,initial:+(i===0)})),parts:[0,1,2,3].map(i=>({id:'h'+i,op:'source'})),onehot:[{name:'방향',members:['h0','h1','h2','h3']}],outputs:[{name:'방향0',value:'h0'}]};
compare(hot,[[1,0,0,0],[0,1,0,0],[0,0,1,0],[0,0,0,1]]);
for(const input of [[0,0,0,0],[1,1,0,0],[.5,.5,0,0]])assert.throws(()=>H.createRunner(H.compile(hot)).step(input));
// 근사 경로: d의 부호 양쪽, e 경계, 애매 구간, 최소 비정규수와 큰 값.
let approximatePairs = 0;
for (const epsilon of [1e-6, 1e-4, 1e-2, .5]) {
  const data = circuit(10, 1, false);
  for (const p of data.parts) if (p.op === 'compare') p.epsilon = epsilon;
  const e = Math.fround(epsilon);
  const values = [-10, -2*e, -e, -e*.999, -e*.5, -tiny, -0, 0, tiny, e*.25, e*.5, e*.999, e, 2*e, 10].map(Math.fround);
  const inputs = values.flatMap(a => [[a,0],[0,a],[a,a]]);
  const program = compare(data, inputs, false, (input, name, value) => {
    assert(value === 0 || value === 1);
    const d = Math.fround(input[0]-input[1]);
    return name === '>' ? d>0 && d<e : name === '>=' ? d<0 && d>-e : Math.abs(d)>0 && Math.abs(d)<e;
  });
  assert.equal(H.statistics(program).approximateComparisons,3);
  approximatePairs += inputs.length;
}
for (const epsilon of [0,-1,NaN,Infinity,2**-149]) {
  const data=circuit(1,1,false); data.parts.find(p=>p.op==='compare').epsilon=epsilon;
  assert.throws(()=>H.compile(data),/허용 폭|유한/);
}
const fractional=circuit(1); fractional.cells.forEach(c=>c.grid=.5);
compare(fractional,[[-1,.5],[0,-.5],[.5,.5],[1,-1]],true);
assert.throws(()=>H.createRunner(H.compile(fractional)).step([.1,0]),/격자/);
const exactGrid=circuit(1);exactGrid.parts.filter(p=>p.op==='compare').forEach(p=>p.epsilon=.1);
assert.equal(H.statistics(H.compile(exactGrid)).approximateComparisons,0);
console.log(JSON.stringify({approximatePairs,newBlockPairs:addedInputs.length+4,pairs, bits, shortPaths, fallbackPaths, mismatches: 0}));

require("./review_v6.js");
