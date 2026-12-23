#!/usr/bin/env node
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{spawnSync}=require('node:child_process'),HW=require('./hw_env.js');
// --out-dir <폴더> (기본 꺼짐: 저장소 루트의 out/): 결과 파일을 그 폴더에 쓴다. 상대 경로는 실행한 곳 기준이고, 검사는 저장소 루트에서 돈다.
const OUT_DIR=(()=>{const i=process.argv.indexOf('--out-dir');const o=i>=0?process.argv[i+1]:process.env.HW_OUT_DIR;if(!o)return 'out';const abs=path.resolve(o);process.chdir(path.join(__dirname,'..'));return abs;})();
const store=require('./lib_store.js'),H=require('../web/hwcore.js'),B=require('./block_state.js'),{workspace}=require('./make_library.js'),{rule}=require('./library_rules.js'),{run}=require('./run_node.js');
fs.mkdirSync(path.join(OUT_DIR,'library'),{recursive:true});
const listing=JSON.parse(fs.readFileSync('library/index.json')),rows=[];
function files(dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(d=>d.isDirectory()?files(path.join(dir,d.name)):[path.join(dir,d.name)]);}
const actual=files('library').filter(f=>f!=='library/index.json'&&f.endsWith('.json')&&!f.endsWith('.test.json'));
assert.deepEqual(actual.sort(),[...listing.items,...(listing.circuitItems||[])].map(i=>'library/'+i.path).sort(),'라이브러리 목록과 파일이 다릅니다.');
for(const entry of listing.circuitItems||[]){
 const circuit=JSON.parse(fs.readFileSync('library/'+entry.path));
 assert.equal(entry.format,'circuit-v1');H.compile(circuit);
 const test=JSON.parse(fs.readFileSync('library/'+entry.test));assert(test.pairs.length>=20);
}
for(const entry of listing.items){
 const file='library/'+entry.path,item=store.readPart(entry.path),test=JSON.parse(fs.readFileSync(file.replace('.json','.test.json')));
 assert.deepEqual(item.ports,item.definition.extraState.ports,file+' 포트 선언 사본');
 assert.deepEqual(entry,store.entryFromItem({...item,path:entry.path}),'목록 항목이 부품 파일과 다릅니다.');assert(test.pairs.length>=20,file+' 시험은 20쌍 이상 필요합니다.');
 const circuit=B.compileState(workspace(item));circuit.inputs=test.pairs.map(p=>p.input);const result=run(circuit),state={};
 for(let j=0;j<test.pairs.length;j++){
  const pair=test.pairs[j],expected=rule(item.id,pair.input,state);assert.deepEqual(pair.expected,expected,file+' 기준 규칙과 시험이 다릅니다.');
  assert.deepEqual(Object.values(result.ticks[j].outputs).map(H.hex),expected.map(H.hex),file+' 틱 '+j);
 }
 assert.deepEqual(result.statistics,item.network,file+' 망 크기');
 const stem=path.join(OUT_DIR,'library')+'/'+item.id;fs.writeFileSync(stem+'.circuit.json',JSON.stringify(circuit));fs.writeFileSync(stem+'.node.json',JSON.stringify(result));
 const py=spawnSync(HW.python(),['py/hwblocks_load.py',stem+'.circuit.json',stem+'.node.json','--check-network'],{stdio: ['ignore', 'pipe', 'pipe'], encoding:'utf8',env:{...process.env,OMP_NUM_THREADS:'2'}});
 HW.failIfNoPython(py,'check_library');fs.writeFileSync(stem+'.python.log',py.stdout+py.stderr);assert.equal(py.status,0,file+' Python '+py.stdout+py.stderr);
 rows.push({category:item.category,name:item.name,layers:item.network.layers,weights:item.network.weights,pairs:test.pairs.length,js:0,python:0});console.log(item.id+' '+test.pairs.length+'쌍 어긋남 0');
}
fs.writeFileSync(path.join(OUT_DIR,'library.summary.json'),JSON.stringify(rows,null,2)+'\n');
