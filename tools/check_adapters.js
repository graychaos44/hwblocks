'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{spawnSync}=require('node:child_process'),HW=require('./hw_env.js'),B=require('./block_state.js'),H=require('../web/hwcore.js'),{run}=require('./run_node.js');
// --out-dir <폴더> (기본 꺼짐: 저장소 루트의 out/): 결과 파일을 그 폴더에 쓴다. 상대 경로는 실행한 곳 기준이고, 검사는 저장소 루트에서 돈다.
const OUT_DIR=(()=>{const i=process.argv.indexOf('--out-dir');const o=i>=0?process.argv[i+1]:process.env.HW_OUT_DIR;if(!o)return 'out';const abs=path.resolve(o);process.chdir(path.join(__dirname,'..'));return abs;})();
const b=(type,fields={},kids={},extraState)=>({type,fields,inputs:Object.fromEntries(Object.entries(kids).map(([k,v])=>[k,{block:v}])),...(extraState?{extraState}:{})});
const cases=[
 ['onehot_index',{kind:'onehot',n:4},{kind:'index',n:4},Array.from({length:24},(_,i)=>Array.from({length:4},(_,j)=>+(j===i%4))),x=>[x.indexOf(1)]],
 ['index_onehot',{kind:'index',n:4},{kind:'onehot',n:4},Array.from({length:24},(_,i)=>[i%4]),x=>Array.from({length:4},(_,i)=>+(i===x[0]))],
 ['integer_bool',{kind:'int',min:-10,max:10},{kind:'bool'},Array.from({length:24},(_,i)=>[i%21-10]),x=>[+(x[0]>=1)]],
 ['range_scale',{kind:'int',min:-8,max:8},{kind:'int',min:0,max:32,map:true},Array.from({length:24},(_,i)=>[i%17-8]),x=>[x[0]*2+16]],
 ['range_clip',{kind:'int',min:-10,max:10},{kind:'int',min:-3,max:4},Array.from({length:24},(_,i)=>[i%21-10]),x=>[Math.max(-3,Math.min(4,x[0]))]]
];
function state(from,to){let input;if(from.kind==='onehot')input=b('hw_vector',{},Object.fromEntries(Array.from({length:from.n},(_,i)=>['V'+i,b('hw_direction',{NAME:'방향',N:from.n,INDEX:i})])),{count:from.n});else {from=require('../web/ports').normalize(from);input=b('hw_input',{NAME:'입력',MIN:from.min,MAX:from.max,INITIAL:Math.max(0,from.min),INTEGER:from.kind==='real'?'FALSE':'TRUE',GRID:''});}
 return {blocks:{blocks:[b('hw_output',{NAME:'결과'},{VALUE:{...b('hw_port',{SPEC:JSON.stringify(to)},{VALUE:input}),id:'original-adapter'}})]}};
}
fs.mkdirSync('adapters',{recursive:true});fs.mkdirSync(path.join(OUT_DIR,'adapters'),{recursive:true});
for(const [id,from,to,inputs,rule]of cases){const file='adapters/'+id+'.test.json';if(process.argv.includes('--generate'))fs.writeFileSync(file,JSON.stringify({from,to,pairs:inputs.map(input=>({input,expected:rule(input)}))},null,2)+'\n');const test=JSON.parse(fs.readFileSync(file));assert(test.pairs.length>=20);assert.deepEqual(test.from,from);assert.deepEqual(test.to,to);
 const c=B.compileState(state(from,to));c.inputs=test.pairs.map(p=>p.input);assert.equal(c.adapters.length,1,id);const result=run(c);test.pairs.forEach((pair,i)=>{assert.deepEqual(pair.expected,rule(pair.input));assert.deepEqual(Object.values(result.ticks[i].outputs).map(H.hex),pair.expected.map(H.hex));});
 B.autoConnect=false;assert.throws(()=>B.compileState(state(from,to)),/꺼져/);B.autoConnect=true;
 const stem=path.join(OUT_DIR,'adapters')+'/'+id;fs.writeFileSync(stem+'.circuit.json',JSON.stringify(c));fs.writeFileSync(stem+'.node.json',JSON.stringify(result));const py=spawnSync(HW.python(),['py/hwblocks_load.py',stem+'.circuit.json',stem+'.node.json','--check-network'],{stdio: ['ignore', 'pipe', 'pipe'], encoding:'utf8'});HW.failIfNoPython(py,'check_adapters');fs.writeFileSync(stem+'.python.log',py.stdout+py.stderr);assert.equal(py.status,0,py.stdout+py.stderr);console.log(id+' '+test.pairs.length+'쌍 어긋남 0');
}
assert.throws(()=>B.compileState(state({kind:'real',min:0,max:3},{kind:'onehot',n:4})),e=>/정확히/.test(e.message)&&e.blockId==='original-adapter');
assert.throws(()=>B.compileState(state({kind:'int',min:0,max:3},{kind:'int',min:0,max:10,map:true})),/정확히 증명/);
assert.throws(()=>B.compileState(state({kind:'real',min:0,max:1},{kind:'real',min:0,max:2,map:true})),/정확히 증명/);
// 범위 자르기 경고: 기본은 자르되 통계에 개수가 남고, 엄격 모드에서는 오류다.
{const st=state({kind:'int',min:-10,max:10},{kind:'int',min:-3,max:4});const c=B.compileState(st);assert.equal(H.statistics(H.compile(c)).clippedConnections,1,'잘림 개수가 통계에 없습니다.');
 const ok=B.compileState(state({kind:'int',min:-3,max:4},{kind:'int',min:-8,max:8}));assert.equal(H.statistics(H.compile(ok)).clippedConnections,undefined,'잘림이 없는데 통계에 있습니다.');
 B.strictRange=true;assert.throws(()=>B.compileState(st),/조용히 잘립니다/);B.strictRange=false;console.log('범위 자르기 경고: 통계 1개, 잘림 없으면 표시 없음, 엄격 모드 오류 통과');}
assert.equal(B.compileState(state({kind:'int',min:0,max:3},{kind:'int',min:0,max:3})).adapters.length,0);
console.log('변환 거부, 원래 블록 위치, 자동 연결 끄기, 호환 규격 통과');
