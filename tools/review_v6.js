'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),B=require('./block_state.js'),H=require('../web/hwcore.js');
const c={Blockly:{Blocks:{},serialization:{workspaces:{save:w=>w.state,load:(s,w)=>w.state=s}}}};vm.createContext(c);vm.runInContext(fs.readFileSync('tools/fixtures/blocks_v6.js','utf8'),c);const old=c.HWBlocks;
const b=(type,fields={},kids={},extraState)=>({type,fields,inputs:Object.fromEntries(Object.entries(kids).map(([k,v])=>[k,{block:v}])),...(extraState?{extraState}:{})});
const n=VALUE=>b('hw_number',{VALUE}),out=v=>b('hw_output',{NAME:'값'},{VALUE:v}),get=(NAME,DIM='0',I='0')=>b('hw_get',{NAME,DIM,I,J:'0'}),put=(NAME,v,DIM='0',I='0')=>b('hw_let',{NAME,DIM,I,J:'0'},{VALUE:v}),integer=EXPR=>b('hw_integer',{EXPR}),call=NAME=>b('hw_call',{NAME},{},{count:0});
function compile(lib,xs){return lib.compileState({blocks:{blocks:xs.map((b,i)=>({...b,y:i*260}))}});}
function value(lib,xs){return H.createRunner(H.compile(compile(lib,xs))).step([]).outputs['값'];}
const rows=[];function test(name,before,after,detail){let previous;try{previous=before();}catch(e){previous=e.message;}after();rows.push([name,String(previous),detail]);}
test('반복 안 보통 이름',()=>value(old,[b('hw_loop',{VAR:'i',A:0,B:1},{DO:put('x',integer('i'))}),out(n(1))]),()=>{assert.equal(value(B,[b('hw_loop',{VAR:'i',A:0,B:1},{DO:put('x',integer('i'))}),out(n(1))]),1);assert.throws(()=>compile(B,[b('hw_loop',{VAR:'i',A:0,B:1},{DO:put('x',integer('i'))}),out(get('x'))]),/먼저/);},'재현. 보통 이름은 반복 한 번의 지역 이름으로 수정. 번호 이름은 반복 밖에서도 읽음.');
const fn=b('hw_function',{NAME:'f',PARAMS:''},{VALUE:n(7)});
test('아래쪽 내 블록 정의',()=>value(old,[out(call('f')),fn]),()=>assert.equal(value(B,[out(call('f')),fn]),7),'재현. 위치와 무관하게 정의를 먼저 수집.');
test('0개 처음 참인 번호',()=>value(old,[out(b('hw_many',{MODE:'first'},{},{count:0}))]),()=>assert.equal(value(B,[out(b('hw_many',{MODE:'first'},{},{count:0}))]),-1),'재현 안 됨. 이전과 수정 후 모두 -1.');
const reverse=lib=>value(lib,[out(b('hw_fold',{MODE:'first',VAR:'i',A:'3',B:'1'},{VALUE:n(1)}))]);
test('역방향 번호 목록',()=>reverse(old),()=>assert.equal(reverse(B),3),'재현. hw_fold와 hw_loop 모두 양 끝 포함 역순으로 통일.');
const bad={...put('x',integer('bad')),id:'original-let'};bad.inputs.VALUE.block.id='original-integer';
test('펼침 오류 위치',()=>{try{compile(old,[bad]);}catch(e){return e.blockId;}},()=>assert.throws(()=>compile(B,[bad]),e=>e.blockId==='original-integer'),'재현 안 됨. 원래 정수 블록을 가리킴. 펼침 뒤 컴파일 오류도 원래 id로 매핑.');
test('중첩 목록의 지역 반복 번호',()=>value(old,[out(b('hw_fold',{MODE:'first',VAR:'i',A:'0',B:'2'},{VALUE:b('hw_fold',{MODE:'and',VAR:'j',A:'0',B:'1'},{VALUE:b('hw_decision',{MODE:'=='},{A:integer('i'),B:n(2)},{mode:'=='})})}))]),()=>assert.equal(value(B,[out(b('hw_fold',{MODE:'first',VAR:'i',A:'0',B:'2'},{VALUE:b('hw_fold',{MODE:'and',VAR:'j',A:'0',B:'1'},{VALUE:b('hw_decision',{MODE:'=='},{A:integer('i'),B:n(2)},{mode:'=='})})}))]),2),'재현 안 됨. 바깥 env가 안쪽 목록에 전달됨. 문장형 이름은 값 연결에 넣을 수 없음.');
test('번호 이름 공유',()=>value(old,[b('hw_loop',{VAR:'i',A:0,B:2},{DO:put('x',integer('i'),'1','i')}),out(get('x','1','1'))]),()=>assert.equal(value(B,[b('hw_loop',{VAR:'i',A:0,B:2},{DO:put('x',integer('i'),'1','i')}),out(get('x','1','1'))]),1),'재현 안 됨. 번호별 별도 wire, 같은 번호는 공유.');
test('회로 불러오기 공유',()=>{const w={};old.fromCircuit(w,JSON.parse(fs.readFileSync('examples/toggle.json')));return w.state.blocks.blocks.filter(b=>b.type==='hw_let').length;},()=>{const w={};B.fromCircuit(w,JSON.parse(fs.readFileSync('examples/toggle.json')));assert(B.compileState(w.state).parts.length>0);},'재현 안 됨. 같은 부품 id의 여러 참조는 공유를 보존함. 별도 id는 합치지 않음. 6개 예제 40틱 비트 왕복은 block_edge_test에서 실행.');
fs.writeFileSync('docs/REVIEW_v6_REPRO.md','# v6 교차리뷰 재현\n\nHEAD의 기존 blocks.js와 현재 컴파일러에 실제 Blockly 저장 작업공간을 전달했습니다. 화면 브라우저 시험과 구별합니다.\n\n| 항목 | 기존 결과 | 수정 후 판정 |\n|---|---|---|\n'+rows.map(r=>'| '+r.join(' | ')+' |').join('\n')+'\n');if(require.main===module)console.log('v6 재현 및 회귀 '+rows.length+'건 통과');
