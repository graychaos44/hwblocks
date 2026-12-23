'use strict';
const assert=require('node:assert/strict'), HW=require('../web/hwcore.js'),B=require('./block_state.js');
const num=VALUE=>({type:'hw_number',fields:{VALUE}});
const node=(key,fields={},children={})=>({type:'hw_'+key,fields,
  inputs:Object.fromEntries(Object.entries(children).map(([k,v])=>[k,typeof v==='number'?{shadow:num(v)}:{block:v}]))});
function chain(...items){
  for(let i=0;i<items.length-1;i++)items[i].next={block:items[i+1]};
  return items[0];
}
const value=node('var',{NAME:'점수'}),sensor=node('sensor',{NAME:'신호'});
const emit=VALUE=>node('emit',{NAME:'결과'},{VALUE});
const set=VALUE=>node('set',{NAME:'점수'},{VALUE});
const change=VALUE=>node('change',{NAME:'점수'},{VALUE});
const repeat=(TIMES,DO)=>node('repeat',{TIMES},{DO});
const op=(name,A,B)=>node(name,{},B===undefined?{A}:{A,B});
const build=(...blocks)=>B.compileState({blocks:{blocks:[chain(node('start'),...blocks)]}});
const execute=(...blocks)=>{
 const circuit=build(...blocks);
 const program=HW.compile(circuit);
 return input=>HW.createRunner(program).step(input||[]).outputs['결과'];
};
assert.equal(execute(set(0),repeat(3,change(2)),emit(value))(),6);
assert.equal(execute(set(4),repeat(0,change(30)),emit(value))(),4);
assert.equal(execute(set(1),repeat(3,change(value)),emit(value))(),8);
const branch=node('ifelse',{},{
 COND:op('gt',sensor,50), DO:chain(set(3),change(1)), ELSE:set(7)
});
const split=execute(branch,emit(value));
assert.equal(split([51]),4);assert.equal(split([50]),7);
const pick=execute(set(8),node('if',{},{COND:op('lt',sensor,10),DO:change(5)}),emit(value));
assert.equal(pick([9]),13);assert.equal(pick([10]),8);
const labels=execute(node('ifelse',{},{COND:op('eq',sensor,5), DO:emit(1), ELSE:emit(-1)}));
assert.equal(labels([5]),1);assert.equal(labels([4]),-1);
assert.equal(execute(emit(op('plus',1,op('times',4,2))))(),9);
assert.equal(execute(emit(node('divide',{DIVISOR:3},{A:9})))(),3);
assert.equal(execute(emit(op('both',op('eq',1,1),op('invert',op('lt',2,1)))))(),1);
assert.throws(()=>build(node('if',{},{})),/조건/);
assert.throws(()=>build(repeat(1001,change(1))),/반복/);
assert.throws(()=>build(emit(node('divide',{DIVISOR:0},{A:9}))),/상수/);
const runState=(...blocks)=>HW.createRunner(HW.compile(B.compileState({blocks:{blocks}}))).step([]).outputs;
assert.deepEqual({...runState(op('minus',7,5))},{결과:2});
assert.throws(()=>runState(node('start'),emit(4)),/깃발/);
assert.equal(runState(emit(3))['결과'],3);
assert.equal(execute(emit(op('either',op('gt',4,3),op('lt',8,7))))(),1);
assert.equal(execute(set(2),emit(value),change(3))(),2);
assert.equal(execute(emit(2),emit(3))(),3);
assert.equal(execute(repeat(2,repeat(3,change(4))),emit(value))(),24);
assert.throws(()=>build(repeat(800,repeat(800,undefined))),/반복/);
console.log('Script tests passed');
