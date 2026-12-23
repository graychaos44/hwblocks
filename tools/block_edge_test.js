'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),H=require('../web/hwcore.js'),B=require('./block_state.js');
const b=(type,fields={},children={},extraState)=>({type,fields,inputs:Object.fromEntries(Object.entries(children).map(([k,v])=>[k,{block:v}])),...(extraState?{extraState}:{})});
const n=x=>b('hw_number',{VALUE:x}),get=(NAME,I,J)=>b('hw_get',{NAME,DIM:J!==undefined?'2':I!==undefined?'1':'0',I:String(I??0),J:String(J??0)});
const put=(NAME,v,I,J)=>b('hw_let',{NAME,DIM:J!==undefined?'2':I!==undefined?'1':'0',I:String(I??0),J:String(J??0)},{VALUE:v});
const int=EXPR=>b('hw_integer',{EXPR}),out=v=>b('hw_output',{NAME:'값'},{VALUE:v});
const calc=(A,B)=>b('hw_arithmetic',{MODE:'add'},{A,B},{mode:'add'});
const many=(MODE,vs)=>b('hw_many',{MODE},Object.fromEntries(vs.map((v,i)=>['V'+i,v])),{count:vs.length});
const state=xs=>({blocks:{blocks:xs.map((v,i)=>({...v,y:i*260}))}});
const compile=xs=>JSON.parse(JSON.stringify(B.compileState(state(xs))));
const val=xs=>H.createRunner(H.compile(compile(xs))).step([]).outputs['값'];
const strip=d=>JSON.parse(JSON.stringify(d,(k,v)=>k==='blockId'?undefined:v));
let checks=0;const check=f=>{f();checks++;};
check(()=>{const shared=compile([put('x',calc(n(2),n(3))),out(calc(get('x'),get('x')))]);assert.equal(shared.parts.length,4);assert.equal(shared.parts.at(-1).terms[0][0],shared.parts.at(-1).terms[1][0]);assert.equal(val([out(calc(calc(n(2),n(3)),calc(n(2),n(3))))]),10);assert.equal(H.createRunner(H.compile(shared)).step([]).outputs['값'],10);});
check(()=>assert.throws(()=>compile([out(get('x')),put('x',n(1))]),/먼저/));
check(()=>assert.throws(()=>compile([put('x',n(1)),put('x',n(2))]),/두 번/));
const loop=b('hw_loop',{VAR:'i',A:0,B:3},{DO:put('칸',int('i*2+1'),'i')});
check(()=>assert.deepEqual(strip(compile([loop,out(get('칸','3'))])),strip(compile([0,1,2,3].map(i=>put('칸',n(i*2+1),String(i))).concat(out(get('칸','3')))))));
check(()=>assert.equal(val([b('hw_loop',{VAR:'r',A:0,B:1},{DO:b('hw_loop',{VAR:'c',A:0,B:2},{DO:put('칸',int('r*3+c'),'r','c')})}),out(get('칸','1','2'))]),5));
check(()=>assert.equal(val([b('hw_loop',{VAR:'i',A:2,B:0},{DO:put('칸',int('i'),'i')}),out(get('칸','0'))]),0));
for(const expr of ['i/2','i-1','0.5','unknown','9007199254740992','1;2'])check(()=>assert.throws(()=>compile([put('x',int(expr))])));
check(()=>assert.throws(()=>compile([b('hw_loop',{VAR:'i',A:0.5,B:2},{DO:put('x',n(1))})]),/정수/));
check(()=>assert.equal(val([b('hw_loop',{VAR:'i',A:0,B:1},{DO:put('x',int('i'))}),out(n(7))]),7));
const group=b('hw_group',{NAME:'판',ROWS:2,COLS:2,MIN:-1,MAX:1,INITIAL:0,INTEGER:'TRUE'});
check(()=>{const d=compile([group,out(b('hw_cell',{NAME:'판',I:'1',J:'0'}))]);assert.equal(d.cells.length,4);assert.equal(H.createRunner(H.compile(d)).step([0,0,-1,1]).outputs['값'],-1);});
check(()=>assert.throws(()=>compile([group,out(b('hw_cell',{NAME:'판',I:'2',J:'0'}))]),/범위/));
const call=(NAME,vs)=>b('hw_call',{NAME},Object.fromEntries(vs.map((v,i)=>['V'+i,v])),{count:vs.length});
const arg=NAME=>b('hw_arg',{NAME});
const fn=b('hw_function',{NAME:'합',PARAMS:'a,b'},{VALUE:calc(arg('a'),arg('b'))});
check(()=>assert.equal(val([fn,out(call('합',[n(4),n(5)]))]),9));
check(()=>assert.throws(()=>compile([fn,out(call('합',[n(4)]))]),/개수/));
check(()=>assert.throws(()=>compile([b('hw_function',{NAME:'자기',PARAMS:''},{VALUE:call('자기',[])}),out(call('자기',[]))]),/자기 자신/));
check(()=>assert.throws(()=>compile([b('hw_function',{NAME:'가',PARAMS:''},{VALUE:call('나',[])}),b('hw_function',{NAME:'나',PARAMS:''},{VALUE:call('가',[])}),out(call('가',[]))]),/자기 자신/));
check(()=>assert.throws(()=>compile([b('hw_function',{NAME:'자기',PARAMS:''},{VALUE:call('자기',[])})]),/자기 자신/));
for(const mode of ['and','or','first'])for(const vs of [[],[0],[1],[0,0,0],[0,1,1],[1,1,0]])check(()=>assert.equal(val([out(many(mode,vs.map(n)))]),mode==='and'?Number(vs.every(Boolean)):mode==='or'?Number(vs.some(Boolean)):vs.findIndex(Boolean)));
check(()=>assert.equal(val([out(b('hw_fold',{VAR:'i',A:'3',B:'5',MODE:'first'},{VALUE:b('hw_decision',{MODE:'=='},{A:int('i'),B:n(4)},{mode:'=='})}))]),4));
check(()=>assert.equal(val([out(b('hw_fold',{VAR:'i',A:'3',B:'2',MODE:'first'},{VALUE:n(1)}))]),3));
check(()=>assert.throws(()=>compile([put('x',null)]),/비어/));
check(()=>{const missing=get('없음');missing.id='missing-name';assert.throws(()=>compile([out(missing)]),e=>e.blockId==='missing-name'&&/먼저/.test(e.message));});
check(()=>assert.equal(val([{...put('x',n(1)),enabled:false},put('x',n(2)),out(get('x'))]),2));
check(()=>assert.throws(()=>compile([
 b('hw_function',{NAME:'좌표',PARAMS:'r'},{VALUE:int('r')}),
 b('hw_loop',{VAR:'r',A:0,B:0},{DO:out(call('좌표',[b('hw_input',{NAME:'동적',MIN:0,MAX:1,INITIAL:0,INTEGER:'TRUE',GRID:''})]))})
]),/번호 식/));
check(()=>assert.equal(compile([b('hw_input',{NAME:'비트',MIN:0,MAX:1,INITIAL:0,INTEGER:true})]).cells[0].grid,1));
// 공유 회로 불러오기: 원본의 모든 40틱 출력과 비트가 같아야 한다.
for(const name of ['toggle','counter','table','duel','duel_approx','connect4'])check(()=>{
 const data=JSON.parse(fs.readFileSync('examples/'+name+'.json','utf8')),w={};B.fromCircuit(w,data);const round=B.compileState(w.state,data.inputs);
 let count=0;function visit(x){count++;for(const v of Object.values(x.inputs||{}))visit(v.block);if(x.next)visit(x.next.block);}w.state.blocks.blocks.forEach(visit);assert(count<10000,name+' '+count);
 const a=H.createRunner(H.compile(data)),c=H.createRunner(H.compile(round));for(const row of data.inputs){const mapped=Array.isArray(row)?Object.fromEntries(data.cells.filter(c=>c.policy===1).map((c,i)=>[c.name,row[i]])):row;const x=a.step(mapped),y=c.step(mapped);for(const k of Object.keys(x.outputs))assert.equal(H.hex(x.outputs[k]),H.hex(y.outputs[k]),name);}
});
module.exports={checks};if(require.main===module)console.log(JSON.stringify({block_edge_checks:checks}));
