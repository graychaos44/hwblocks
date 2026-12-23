#!/usr/bin/env node
'use strict';
/* v15a 기계 부분: 수정 명령 다섯 가지 + 채점·진단 + 망가뜨리기/되돌리기. 모델을 부르지 않는다.
   - 명령: insert / delete / replace / rewire / import. apply(state, cmd) -> {ok:true,state} | {ok:false,reason}. 원본 state는 바꾸지 않는다.
   - path 꼴: [최상위 번호, 'inputs', 입력 이름, 'block', ...] 또는 [...,'next','block'] 또는 [...,'extraState','definitions',번호]. expand()의 출처 지도 path와 같다.
   - score(state, scene): 컴파일 -> 정답 규칙과 대조 -> {compiled, error, full_match_pct, wrong_boards(<=20), smallest_wrong, suspects(<=5)}.
   - 정답 규칙: 고치지 않은 원본 블록 프로그램을 컴파일한 회로의 출력 비트. 사목 판은 connect4_check.py random_legal과 같은 모양, 씨앗 고정 1000판.
   - 값 비교는 f32 비트 그대로(H.hex). 원본과 구조가 달라지는 명령(라이브러리 넣기, 최상위 이동)은 golden과 부품 대응이 안 잡혀 진단이 약해진다. */
const fs=require('node:fs'),path=require('node:path');
const H=require('../web/hwcore.js'),store=require('./lib_store.js');
const ROOT=path.join(__dirname,'..');

/* blocks.js(UMD, globalThis 사용)를 메인 realm에 로드한다. vm 모의(block_state)보다
   생성 함수의 실행이 빠르고 object identity가 같은 realm이라 진단에 좋다. */
if(!globalThis.HWCore)globalThis.HWCore=H;
if(!globalThis.HWPorts)globalThis.HWPorts=require('../web/ports.js');
if(!globalThis.Blockly)globalThis.Blockly={Blocks:{},serialization:{workspaces:{save:w=>w.state,load:(s,w)=>{w.state=s;}}}};
require('../web/blocks.js');   // UMD: exports가 없고 globalThis.HWBlocks에 걸린다
const B=globalThis.HWBlocks;
const SEED_BOARDS=20261027,N_BOARDS=1000;

function deep(x){return JSON.parse(JSON.stringify(x));}
function readJSON(rel){return JSON.parse(fs.readFileSync(path.join(ROOT,rel),'utf8'));}
function isBlock(x){return !!x&&typeof x==='object'&&typeof x.type==='string';}

/* 판 생성: 두 편이 번갈아 무작위, 네 줄이 나면 버림, 홀수 수(상대 차례)만. tools/connect4_check.py random_legal과 같은 모양, 씨앗 고정. */
function mulberry32(a){return function(){a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};}
function win7(board){
  for(let r=0;r<6;r++)for(let c=0;c<7;c++){const v=board[r][c];if(!v)continue;
    for(const[dr,dc]of[[0,1],[1,0],[1,1],[1,-1]]){let ok=true;
      for(let k=1;k<4;k++){const rr=r+dr*k,cc=c+dc*k;if(rr<0||rr>5||cc<0||cc>6||board[rr][cc]!==v){ok=false;break;}}
      if(ok)return true;}}
  return false;
}
function randBoard(rng){
  const board=Array.from({length:6},()=>Array(7).fill(0));
  const plies=2*Math.floor(rng()*21)+1;
  for(let i=0;i<plies;i++){
    const piece=i%2===0?1:2;
    const valid=[];for(let c=0;c<7;c++)if(!board[0][c])valid.push(c);
    if(!valid.length)return null;
    const c=valid[Math.floor(rng()*valid.length)];
    let r=5;while(r>=0&&board[r][c])r--;if(r<0)return null;
    board[r][c]=piece;
    if(win7(board))return null;
  }
  const flat=[];for(let r=0;r<6;r++)for(let c=0;c<7;c++)flat.push(board[r][c]===2?-1:board[r][c]);
  return flat;
}
function connect4Boards(seed=SEED_BOARDS,n=N_BOARDS){
  const rng=mulberry32(seed>>>0),out=[];let guard=0;
  while(out.length<n&&guard++<10000000){const b=randBoard(rng);if(b)out.push(b);}
  if(out.length<n)throw new Error('사목 판 '+n+'개를 못 뽑았습니다.');
  return out;
}

/* 원본 블록 프로그램과 시험 장면. */
function connect4Original(){const s=readJSON('examples/connect4_blocks.json');return {state:s,inputs:s.inputs};}
function counterOriginalCircuit(){return readJSON('examples/counter_full.json');}
function counterOriginal(){
  const circuit=counterOriginalCircuit();
  const w={};B.fromCircuit(w,circuit);
  return {state:{title:'카운터와 비교와 고르기 블록판',blocks:w.state.blocks,inputs:circuit.inputs},inputs:circuit.inputs,circuit};
}
function originalOf(scene){return scene==='connect4'?connect4Original():counterOriginal();}
const SCENES={connect4:{board:{name:'판',rows:6,cols:7}},counter:{board:null}};
function sceneBoard(scene){return SCENES[scene]?.board||null;}
function sceneInputsFor(scene){ // compileState에 넣는 inputs 틱 목록.
  return scene==='connect4'?connect4Boards():deep(originalOf(scene).inputs);
}
function goldenCircuitFor(scene){
  return scene==='connect4'?B.compileState(connect4Original().state,connect4Original().inputs):counterOriginal().circuit;
}

/* 정답 규칙(캐시): 원본의 출력 비트 표와 판마다의 전체 wire 값 표. */
const GOLDEN={};
function goldenFor(scene){
  if(GOLDEN[scene])return GOLDEN[scene];
  const orig=originalOf(scene);
  const circuit=B.compileState(orig.state,orig.inputs);
  if(scene==='counter'){ // 카운터는 블록판 원본이 counter_full.json 원본과 출력 비트가 같은지 확인한다.
    const a=H.createRunner(H.compile(circuit)),b=H.createRunner(H.compile(counterOriginalCircuit()));
    for(const inp of orig.inputs){const x=a.step(inp),y=b.step(inp);
      for(const k of Object.keys(y.outputs))if(H.hex(x.outputs[k])!==H.hex(y.outputs[k]))throw new Error('카운터 블록판 원본이 counter_full.json 원본과 출력 비트가 다릅니다: '+k);}
  }
  const program=H.compile(circuit),boards=sceneInputsFor(scene);
  const sm=B.compileState(orig.state,orig.inputs,{sourceMap:true}).sourceMap;
  const runner=H.createRunner(program),bits=[],values=[];
  for(const bd of boards){const r=runner.step(bd);bits.push(Object.fromEntries(program.outputs.map(o=>[o.name,H.hex(r.outputs[o.name])])));values.push(Float32Array.from(runner.values));}
  GOLDEN[scene]={scene,circuit,program,sm,boards,bits,values};
  return GOLDEN[scene];
}

/* path 이동: 명령이 state 안의 자리를 집게 찾는다. 부모 슬롯(parent,key)과 그 블록을 돌려준다. */
function navigate(state,pathArr){
  if(!Array.isArray(pathArr)||!pathArr.length)return {ok:false,reason:'path가 비었습니다'};
  const tops=state?.blocks?.blocks;
  if(!Array.isArray(tops))return {ok:false,reason:'블록판이 없습니다'};
  const i=Number(pathArr[0]);
  if(!Number.isInteger(i)||i<0||i>=tops.length)return {ok:false,reason:'최상위 블록 번호가 없습니다: '+pathArr[0]};
  let parent={inputs:{'':{block:tops[i]}}},key='',block=tops[i];
  if(pathArr.length===1)return {ok:true,parent:tops,key:i,block,top:true};
  for(let k=1;k<pathArr.length;){
    const what=pathArr[k];
    if(what==='inputs'){
      const name=pathArr[k+1];
      if(pathArr[k+2]!=='block')return {ok:false,reason:"path의 inputs 다음이 'block'이 아닙니다"};
      if(!isBlock(block?.inputs?.[name]?.block))return {ok:false,reason:'블록에 그 입력 자식이 없습니다: '+name};
      parent=block.inputs[name];key='block';block=block.inputs[name].block;k+=3;
    } else if(what==='next'){
      if(pathArr[k+1]!=='block')return {ok:false,reason:"path의 next 다음이 'block'이 아닙니다"};
      if(!isBlock(block?.next?.block))return {ok:false,reason:'블록에 다음 문장이 연결되지 않았습니다'};
      parent=block.next;key='block';block=block.next.block;k+=2;
    } else if(what==='extraState'){
      const which=pathArr[k+1];
      if(which==='setup'){ // 내 블록의 준비 문장은 목록이 아니라 블록 하나(next 로 이어짐)다.
        if(!isBlock(block?.extraState?.setup))return {ok:false,reason:'내 블록에 준비 문장이 없습니다'};
        parent=block.extraState;key='setup';block=block.extraState.setup;k+=2;continue;
      }
      const j=Number(pathArr[k+2]);
      if(!['definitions','setup'].includes(which)||!Number.isInteger(j))return {ok:false,reason:'path의 extraState 목록을 확인하세요'};
      const list=block?.extraState?.[which];
      if(!Array.isArray(list)||j<0||j>=list.length||!isBlock(list[j]))return {ok:false,reason:'extraState 목록에 그 번호의 블록이 없습니다: '+which+' '+pathArr[k+2]};
      parent=list;key=j;block=list[j];k+=3;
    } else return {ok:false,reason:'path의 알 수 없는 칸: '+what};
  }
  return {ok:true,parent,key,block};
}
function sameState(a,b){return JSON.stringify(a)===JSON.stringify(b);}

/* 넣기/import가 겨냥하는 슬롯(빈 자리여도 됨). path의 마지막 칸이 슬롯 이름. */
function slotOf(state,path){
  const bad=r=>({ok:false,reason:r});
  if(!Array.isArray(path)||!path.length)return bad('path가 비었습니다');
  const tops=state?.blocks?.blocks;
  if(!Array.isArray(tops))return bad('블록판이 없습니다');
  const i=Number(path[0]);
  if(!Number.isInteger(i)||i<0)return bad('최상위 블록 번호가 없습니다: '+path[0]);
  if(path.length===1){if(i>tops.length)return bad('최상위 넣을 번호를 확인하세요: '+path[0]);return {ok:true,parent:tops,key:i,top:true};} // 끝 다음 자리도 넣기 자리로 valid(insert/import만 씀).
  if(i>=tops.length)return bad('최상위 블록 번호가 없습니다: '+path[0]);
  let block=tops[i];
  for(let k=1;k<path.length;){
    const what=path[k];
    if(what==='inputs'){
      const name=path[k+1];
      if(typeof name!=='string'||!block.inputs||!Object.hasOwn(block.inputs,name)||typeof block.inputs[name]!=='object'||block.inputs[name]===null)return bad('블록에 그 입력이 없습니다: '+name);
      if(k+2===path.length)return {ok:true,parent:block.inputs[name],key:'block'};
      if(path[k+2]==='block'){
        if(k+3===path.length)return {ok:true,parent:block.inputs[name],key:'block'};
        if(!isBlock(block.inputs[name].block))return bad('그 입력은 비어 있습니다: '+name);
        block=block.inputs[name].block;k+=3;continue;
      }
      return bad("path의 inputs 다음이 'block'이 아닙니다");
    }
    if(what==='next'){
      if(!block.next||typeof block.next!=='object')return bad('블록에 next가 없습니다');
      if(k+1===path.length)return {ok:true,parent:block.next,key:'block'};
      if(path[k+1]==='block'){
        if(k+2===path.length)return {ok:true,parent:block.next,key:'block'};
        if(!isBlock(block.next.block))return bad('next가 비어 있습니다');
        block=block.next.block;k+=2;continue;
      }
      return bad("path의 next 다음이 'block'이 아닙니다");
    }
    if(what==='extraState'){
      const which=path[k+1],j=Number(path[k+2]);
      if(!['definitions','setup'].includes(which))return bad('extraState 목록은 definitions/setup만 됩니다');
      const list=block?.extraState?.[which];
      if(!Array.isArray(list))return bad('extraState에 그 목록이 없습니다: '+which);
      if(k+2===path.length){if(!Number.isInteger(j)||j<0||j>list.length)return bad('넣을 목록 번호를 확인하세요: '+path[k+2]);return {ok:true,parent:list,key:j};}
      if(!Number.isInteger(j)||j<0||j>=list.length||!isBlock(list[j]))return bad('extraState 목록에 그 번호의 블록이 없습니다');
      block=list[j];k+=3;continue;
    }
    return bad('path의 알 수 없는 칸: '+what);
  }
  return bad('path를 끝까지 해석할 수 없습니다');
}
function placeIn(nav,blockJSON){
  if(Array.isArray(nav.parent))nav.parent.splice(Number(nav.key),0,blockJSON);
  else if(nav.top)nav.parent.splice(Number(nav.key),0,blockJSON);
  else nav.parent[nav.key]=blockJSON;
}

/* 라이브러리 목록(import 후보). */
let CATALOG=null;
/* 되채움 사례는 v17 라이브러리 14개로 만들었다. 라이브러리가 늘어도 같은 씨앗이 같은 망가짐을 내도록 뽑는 목록을 고정한다. */
const REPAIR_POOL=new Set(["in_range","count_equal","first_true","argmax","toggle","counter","cooldown","rising","bottom_empty","window_three","connect4_move","distance","direction_index","index_direction"]);
function poolItems(){return [...catalog().values()].filter(it=>REPAIR_POOL.has(it.id));}
function catalog(){
  if(!CATALOG){CATALOG=new Map();for(const item of store.listing().items)CATALOG.set(item.id,item);   /* 목록에는 몸체가 없다. 몸체는 쓸 때 store.part(item) 로 그 부품 파일만 읽는다 */}
  return CATALOG;
}
function validBlock(b){return isBlock(b)&&B.types.includes(b.type);}

/* 명령을 한 개 적용한다. 원본은 바꾸지 않는다. 잘못된 명령은 {ok:false,reason}. */
function apply(state,cmd){
  if(!cmd||typeof cmd!=='object')return {ok:false,reason:'명령이 아닙니다'};
  const s=deep(state);
  const bad=r=>({ok:false,reason:r});
  const block=cmd.block===undefined?undefined:cmd.block;
  if(['insert','replace'].includes(cmd.op)&&cmd.block!==undefined&&!validBlock(cmd.block))return bad('블록 종류가 알 수 없습니다: '+(cmd.block?.type));
  if(cmd.op==='insert'){
    if(block===undefined)return bad('insert에는 block이 필요합니다');
    if(!validBlock(cmd.block))return bad('블록 종류가 알 수 없습니다: '+cmd.block?.type);
    const nav=slotOf(s,cmd.path);if(!nav.ok)return nav;
    placeIn(nav,deep(block));
    return {ok:true,state:s};
  }
  if(cmd.op==='delete'){
    const nav=navigate(s,cmd.path);if(!nav.ok)return nav;
    if(nav.top)nav.parent.splice(Number(nav.key),1);
    else if(Array.isArray(nav.parent))nav.parent.splice(Number(nav.key),1);
    else delete nav.parent[nav.key];
    return {ok:true,state:s};
  }
  if(cmd.op==='replace'){
    const nav=navigate(s,cmd.path);if(!nav.ok)return nav;
    if(cmd.block!==undefined){
      if(!validBlock(cmd.block))return bad('블록 종류가 알 수 없습니다: '+cmd.block?.type);
      const v=deep(cmd.block);
      if(nav.top||Array.isArray(nav.parent))nav.parent[Number(nav.key)]=v;else nav.parent[nav.key]=v;
      return {ok:true,state:s};
    }
    if(typeof cmd.field!=='string')return bad('replace에는 block 또는 field가 필요합니다');
    if(!nav.block.fields||!Object.hasOwn(nav.block.fields,cmd.field))return bad('블록에 그 칸이 없습니다: '+cmd.field);
    nav.block.fields[cmd.field]=deep(cmd.value);
    return {ok:true,state:s};
  }
  if(cmd.op==='rewire'){
    const nav=navigate(s,cmd.path);if(!nav.ok)return nav;
    const input=cmd.input;
    if(typeof input!=='string'||!nav.block.inputs||!Object.hasOwn(nav.block.inputs,input))return bad('블록에 그 입력이 없습니다: '+input);
    let v;
    if(cmd.to==='board'){ // 시험 판 묶음(hw_group)의 0번 칸을 읽는 블록.
      const g=(s.blocks?.blocks||[]).find(b=>b.type==='hw_group');
      if(!g)return bad('이 블록판에는 입력 묶음(hw_group)이 없습니다');
      v={block:{type:'hw_cell',fields:{NAME:g.fields?.NAME||'',I:'0',J:'0'},inputs:{}}};
    }
    else if(cmd.to===null||cmd.to==='clear')v={};
    else if(isBlock(cmd.to)){if(!validBlock(cmd.to))return bad('연결할 블록 종류가 알 수 없습니다: '+cmd.to.type);v={block:deep(cmd.to)};}
    else return bad('rewire의 to는 "board", null, 또는 블록이어야 합니다');
    nav.block.inputs[input]=v;
    return {ok:true,state:s};
  }
  if(cmd.op==='import'){
    const item=catalog().get(cmd.libraryId);
    if(!item)return bad('라이브러리 목록에 없습니다: '+cmd.libraryId);
    const nav=slotOf(s,cmd.path);if(!nav.ok)return nav;
    if(!cmd.edge||!Array.isArray(cmd.edge.sourcePath)||typeof cmd.edge.sourceInput!=='string')return bad('import에는 edge:{sourcePath(배열),sourceInput}이 필요합니다');
    if(!/^V\d+$/.test(cmd.edge.sourceInput))return bad('import의 sourceInput은 부름 입력 자리(V0, V1, ...)여야 합니다');
    const src=navigate(s,cmd.edge.sourcePath);
    if(!src.ok)return {ok:false,reason:'가져올 블록 자리가 없습니다: '+JSON.stringify(cmd.edge)};
    const count=(item.ports.inputs||[]).length;
    if(!Number.isInteger(count)||count<1)return bad(' 목록 항목의 입력을 셀 수 없습니다: '+cmd.libraryId);
    const vi=Number(cmd.edge.sourceInput.slice(1));
    if(vi<0||vi>=count)return bad('부름 입력 자리가 목록 항목보다 큽니다: '+cmd.edge.sourceInput);
    const def=deep(store.part(item).definition);
    const tops=(s.blocks&&Array.isArray(s.blocks.blocks)?s.blocks.blocks:(Array.isArray(s.blocks)?s.blocks:null));
    if(!tops)return bad('블록판 최상위 목록이 없습니다');
    tops.push(def);
    const inputs={};
    for(let i=0;i<count;i++)inputs['V'+i]={block:i===vi?deep(src.block):{type:'hw_number',fields:{VALUE:0},inputs:{}}};
    placeIn(nav,{type:'hw_call',fields:{NAME:item.name},inputs,extraState:{count}});
    return {ok:true,state:s};
  }
  return bad('알 수 없는 명령입니다: '+cmd.op);
}

/* golden과 망가진 회로의 부품 대응: 출처 지도 path + 같은 path 안의 순서. 부품 종류(op)가 다르면 대응하지 않는다. */
function pathKey(p){return JSON.stringify(p||[]);}
function seqOf(circuit,sm){
  const seq=new Map(),byId=new Map();
  for(const p of circuit.parts){byId.set(p.id,p);const k=pathKey(sm[p.id]?.path);(seq.get(k)||seq.set(k,[]).get(k)).push(p.id);}
  // 같은 path 안의 순서는 회로 부품 순서(연결을 따라가는 순서라 망가뜨리면 바뀐다)가 아니라 펼친 순서(blockId 의 번호)로 맞춘다.
  const ser=id=>{const m=/^expanded(\d+)$/.exec(sm[id]?.blockId||'');return m?Number(m[1]):Infinity;};
  const at=new Map(circuit.parts.map((p,i)=>[p.id,i]));
  for(const list of seq.values())list.sort((a,b)=>(ser(a)-ser(b))||(at.get(a)-at.get(b)));
  return {seq,byId};
}
function alignPairs(g,circuit){
  const {seq:gs,byId:gById}=seqOf(g.circuit,g.sm);
  const {seq:bs,byId:bById}=seqOf(circuit,circuit.sourceMap||{});
  const gCell=new Map(g.circuit.cells.map(c=>[c.id,c.name]));
  const bCell=new Map(circuit.cells.map(c=>[c.id,c.name]));
  const pairs=[];
  for(const [k,gList] of gs){
    const bList=bs.get(k)||[];
    if(bList.length!==gList.length)continue; // 개수가 다르면(안 쓰인 블록이 잘려 나가는 등) 순서로 맞출 수 없어 짝을 짓지 않는다.
    for(let j=0;j<gList.length;j++){
      const gp=gById.get(gList[j]),bp=bById.get(bList[j]);
      if(!gp||!bp||gp.op!==bp.op)continue;
      if(gp.op==='source'&&gCell.get(gp.id)!==bCell.get(bp.id))continue;
      pairs.push({gPartId:gp.id,bPartId:bp.id,gWire:null,bWire:null});
    }
  }
  return pairs;
}
function wireOf(program,id){return program.wire.get(id);}

/* 채점과 진단. */
function score(state,scene){
  const g=goldenFor(scene);
  const N=g.boards.length;
  const out={compiled:false,error:null,full_match_pct:0,wrong_boards:[],smallest_wrong:null,suspects:[]};
  let circuit;
  try{circuit=B.compileState(state,g.boards,{sourceMap:true});}
  catch(e){out.error=(e&&e.message||String(e))+(e&&e.blockId?' (블록 '+e.blockId+')':'');return out;}
  let program,runner;
  try{program=H.compile(circuit);runner=H.createRunner(program);}
  catch(e){out.error='회로 컴파일: '+(e&&e.message||String(e));return out;}
  out.compiled=true;
  const oNames=g.program.outputs.map(o=>o.name);
  const bNames=new Set(program.outputs.map(o=>o.name));
  const pairs=alignPairs(g,circuit).map(pr=>({...pr,gWire:wireOf(g.program,pr.gPartId),bWire:wireOf(program,pr.bPartId)}))
    .filter(pr=>pr.gWire!==undefined&&pr.bWire!==undefined);
  // 진단: 정답과 값이 갈리는 부품 중 "처음 갈린 곳"만 센다 - 입력이 모두 정답과 같은데 자기만 다르거나,
  // 정답에 짝이 없는(구조가 바뀐) 부품을 입력으로 받는 부품. 그 뒤로 번진 부품은 세지 않는다.
  const bWire2g=new Map(pairs.map(pr=>[pr.bPartId,pr.gWire]));
  const refs=p=>{const r=[];for(const [k,v] of Object.entries(p)){if(k==='id'||k==='blockId')continue;
    if(typeof v==='string'&&program.wire.has(v))r.push(v);
    else if(Array.isArray(v))for(const x of v){if(typeof x==='string'&&program.wire.has(x))r.push(x);else if(Array.isArray(x)&&typeof x[0]==='string'&&program.wire.has(x[0]))r.push(x[0]);}}
    return r;};
  const partIns=new Map(circuit.parts.map(p=>[p.id,refs(p)]));
  const memSrc=new Set(circuit.cells.filter(c=>c.next).map(c=>c.id));
  const outIds=[...new Set(circuit.outputs.map(o=>o.value))];
  const rootHits=new Map(),addRoot=(id,w)=>rootHits.set(id,(rootHits.get(id)||0)+w);
  const wrong=[];let match=0,stopped=-1,diverged=false;
  for(let bi=0;bi<N;bi++){
    let r;
    try{r=runner.step(g.boards[bi]);}
    catch(e){stopped=bi;out.error=(out.error?out.error+' / ':'')+'실행 오류 '+bi+'번째 판: '+(e&&e.message||String(e));break;}
    const bits=Object.fromEntries(program.outputs.map(o=>[o.name,H.hex(r.outputs[o.name])]));
    const ok=oNames.every(n=>bNames.has(n)&&bits[n]===g.bits[bi][n]);
    if(ok)match++;else wrong.push(bi);
    if(ok&&!diverged)continue;
    const differs=id=>{const gw=bWire2g.get(id);return gw===undefined?null:!Object.is(g.values[bi][gw],runner.values[program.wire.get(id)]);};
    const w=ok?1:4; // 틀린 판에서 찾은 시작점에 무게를 더 준다.
    let any=false;
    const look=id=>{const d=differs(id);if(d===null||!d)return;any=true;
      if(memSrc.has(id)){if(!diverged)addRoot(id,w);return;} // 기억 칸은 지난 판에서 이미 갈렸으면 시작점이 아니다.
      const ins=partIns.get(id)||[];let root=true;
      for(const x of ins){const dx=differs(x);if(dx===null){addRoot(x,w);}else if(dx)root=false;}
      if(root)addRoot(id,w);};
    for(const pr of pairs)look(pr.bPartId);
    if(!ok)for(const id of outIds)if(differs(id)===null)addRoot(id,w); // 출력 자리 자체가 바뀐 경우.
    if(any)diverged=true;
  }
  if(stopped>=0){for(let bi=stopped;bi<N&&wrong.length<20;bi++)if(!wrong.includes(bi))wrong.push(bi);out.note='실행 오류로 '+stopped+'번째 판 이후는 검사하지 못했습니다.';}
  out.full_match_pct=match/N*100;
  out.wrong_boards=wrong.slice(0,20);
  let best=null;
  for(const bi of wrong){
    if(stopped>=0&&bi>=stopped)continue; // 실행 오류로 멈춘 뒤의 판은 값을 재지 못해 smallest_wrong 후보에서 뺀다.
    const lit=g.boards[bi].filter(v=>v!==0).length;
    if(!best||lit<best.lit)best={board:bi,lit,input:g.boards[bi]};
  }
  if(!best&&stopped>=0)best={board:stopped,lit:g.boards[stopped].filter(v=>v!==0).length,input:g.boards[stopped]};
  out.smallest_wrong=best;
  const byPath=new Map();
  for(const [bPartId,cnt] of rootHits){
    const m=(circuit.sourceMap||{})[bPartId];if(!m||!m.path||!m.path.length)continue;
    const k=pathKey(m.path);
    const cur=byPath.get(k);
    if(cur)cur.diffs+=cnt;else byPath.set(k,{blockId:m.blockId,blockType:m.blockType,path:m.path,diffs:cnt});
  }
  out.suspects=[...byPath.values()].sort((a,b)=>(b.diffs-a.diffs)||(JSON.stringify(a.path)<JSON.stringify(b.path)?-1:1)).slice(0,5);
  return out;
}

/* 되돌리는 명령 목록: 방금 apply 직전의 state를 받아 원복 명령들을 만든다(0~2개). 못 만들면 null. */
function invert(before,cmd){
  if(cmd.op==='insert')return [{op:'delete',path:deep(cmd.path)}];
  if(cmd.op==='import'){
    if(cmd.path.length===1)return null; // 최상위 자리에 넣는 import는 되돌림 순서가 어긋나 쓰지 않는다.
    const nav=slotOf(before,cmd.path);if(!nav.ok)return null;
    const old=Array.isArray(nav.parent)?nav.parent[Number(nav.key)]:nav.parent[nav.key];
    if(!isBlock(old))return null; // 빈 자리에 심은 것은 되돌릴 원래 블록이 없다.
    const tops=(before.blocks&&Array.isArray(before.blocks.blocks)?before.blocks.blocks:(Array.isArray(before.blocks)?before.blocks:null));
    if(!tops||tops.length<1)return null;
    return [{op:'replace',path:deep(cmd.path),block:deep(old)},{op:'delete',path:[String(tops.length)]}]; // 심긴 정의는 그 시점 최상위 끝 자리다.
  }
  if(cmd.op==='delete'||cmd.op==='replace'){
    const nav=navigate(before,cmd.path);if(!nav.ok)return null;
    if(cmd.op==='delete')return [{op:'insert',path:deep(cmd.path),block:deep(nav.block)}];
    if(cmd.block!==undefined)return [{op:'replace',path:deep(cmd.path),block:deep(nav.block)}];
    if(!nav.block.fields||!Object.hasOwn(nav.block.fields,cmd.field))return null;
    return [{op:'replace',path:deep(cmd.path),field:cmd.field,value:deep(nav.block.fields[cmd.field])}];
  }
  if(cmd.op==='rewire'){
    const nav=navigate(before,cmd.path);if(!nav.ok)return null;
    const old=nav.block.inputs?.[cmd.input]?.block;
    if(old===undefined)return null;
    return [{op:'rewire',path:deep(cmd.path),input:cmd.input,to:deep(old)}];
  }
  return null;
}

/* 블록판 칸 목록: navigate/slotOf가 쓰는 path 그대로. */
const KINDS=['missing','number','rewire','other','mixed'];
const KIND_KO={missing:'블록 빠짐',number:'숫자 틀림',rewire:'입력 잘못 이음',other:'다른 종류',mixed:'섞임'};

/* 사례 계획과 씨앗: make와 검사가 같은 값을 쓴다(같은 망가짐이 다시 만들어지도록). */
const MAKE_SEED=20261028;
function makePlan(){
  const plan=[];let idx=1;
  for(let round=0;round<4;round++)for(const kind of KINDS)plan.push({번호:idx++,장면:'connect4',종류:kind});
  for(let round=0;round<2;round++)for(const kind of KINDS)plan.push({번호:idx++,장면:'counter',종류:kind});
  return plan;
}
function makeRng(idx){return mulberry32(MAKE_SEED+idx*1000003);}
function baselineRng(번호,seed,mode){return mulberry32(seed*1000003+번호*7919+(mode==='diag'?11:mode==='blind'?29:5));}
const SKIP_KIND=new Set(['hw_function','hw_group']);
function entriesOf(state,opts={}){ // opts.setup: 내 블록 준비 문장까지 본다(고치기 후보용, 망가뜨리기 목록은 v15a 그대로).
  const out=[];
  const walk=(b,path,defName)=>{
    if(!isBlock(b))return;
    const inputs=b.inputs?Object.keys(b.inputs):[];
    out.push({block:b,path,depth:path.length,inputs,defName});
    for(const n of Object.keys(b.inputs||{}))walk(b.inputs[n]?.block,[...path,'inputs',n,'block'],b.type==='hw_function'?String(b.fields?.NAME||''):defName);
    walk(b.next?.block,[...path,'next','block'],defName);
    (b.extraState?.definitions||[]).forEach((d,k)=>walk(d,[...path,'extraState','definitions',String(k)],defName));
    if(opts.setup)walk(b.extraState?.setup,[...path,'extraState','setup'],b.type==='hw_function'?String(b.fields?.NAME||''):defName);
  };
  (state.blocks?.blocks||[]).forEach((b,i)=>walk(b,[String(i)],null));
  return out;
}
function pick(rng,arr){return arr[Math.floor(rng()*arr.length)];}
function numericFields(b){
  if(b.type==='hw_number')return ['VALUE'];
  if(b.type==='hw_arithmetic')return Object.keys(b.fields||{}).filter(k=>k==='BIAS'||k==='GATE_BIAS'||k==='SCALE'||k==='DIVISOR'||k==='LOW'||k==='HIGH'||/^W\d+$/.test(k)||/^GW\d+$/.test(k));
  return [];
}
function candidateSubtree(scene,rng,defName){
  const n=v=>({type:'hw_number',fields:{VALUE:v},inputs:{}});
  const n1=()=>n(pick(rng,[0,1,-1,2,-2,0.5]));
  const t=pick(rng,['decision','arith','affine','table','call','many','number']);
  if(t==='number')return n1();
  if(t==='decision'){
    const mode=pick(rng,['>','>=','==','and','or','select']);
    const inputs={A:{block:['and','or'].includes(mode)?n(pick(rng,[0,1])):n1()},B:{block:['and','or'].includes(mode)?n(pick(rng,[0,1])):n1()}};
    if(mode==='select')inputs.C={block:n(pick(rng,[0,1]))};
    return {type:'hw_decision',fields:{MODE:mode,EPSILON:''},inputs,extraState:{mode}};
  }
  if(t==='arith'){
    const mode=pick(rng,['add','subtract','multiply','scale']);
    const inputs={A:{block:n1()}};
    const fields={MODE:mode};
    if(mode==='scale')fields.SCALE=pick(rng,[2,-1,0.5]);else inputs.B={block:n1()};
    return {type:'hw_arithmetic',fields,inputs,extraState:{mode}};
  }
  if(t==='affine')return {type:'hw_arithmetic',fields:{MODE:'affine',BIAS:0,W0:1,W1:1},inputs:{A0:{block:n1()},A1:{block:n1()}},extraState:{mode:'affine',count:2,gateCount:1}};
  if(t==='table')return {type:'hw_table',fields:{},inputs:{INDEX:{block:n(pick(rng,[0,1,2]))},V0:{block:n1()},V1:{block:n1()},V2:{block:n1()}},extraState:{count:3}};
  if(t==='many')return {type:'hw_many',fields:{MODE:pick(rng,['and','or'])},inputs:{V0:{block:n(1)},V1:{block:n(1)},V2:{block:n(1)}},extraState:{count:3}};
  const items=poolItems().filter(it=>it.name!==defName);
  if(!items.length)return n1();
  const it=pick(rng,items);
  const count=it.ports.inputs.length;
  if(count>42)return n1();
  return {type:'hw_call',fields:{NAME:it.name},inputs:Object.fromEntries(Array.from({length:count},(_,i)=>['V'+i,{block:n(pick(rng,[0,1,-1]))}])),extraState:{count}};
}
function corruptCommands(scene,kind,rng){
  const orig=originalOf(scene).state;
  const ents=entriesOf(orig);
  const pool=ents.filter(e=>e.path.length>1&&!SKIP_KIND.has(e.block.type));
  const numPool=pool.filter(e=>numericFields(e.block).length);
  const rewirePool=pool.filter(e=>e.inputs.length);
  const leafPool=ents.filter(e=>['hw_cell','hw_get','hw_arg','hw_number'].includes(e.block.type));
  if(!pool.length)return null;
  const kindOf=kind||pick(rng,KINDS);
  const cmds=[];
  const one=k=>{
    if(k==='missing'){
      // 이 블록판들은 값 체인이 촘촘해 아무 블록이나 빼면 컴파일이 무너진다. 그래서 '블록 빠짐'은
      // 반드시 쓰는 곳이 한 개뿐인 내 블록 정의를 지우고 그 부름 자리를 상수로 막는 조합으로 만든다.
      // 원본 정의가 없으면 라이브러리 정의를 먼저 심어 그런 자리를 만든다(묶인 명령 다섯 가지로만).
      const findDef=st=>{
        const defs=(st.blocks?.blocks||[]).map((b,i)=>({b,path:[String(i)]})).filter(x=>x.b.type==='hw_function');
        const cls=entriesOf(st).filter(e=>e.block.type==='hw_call');
        const usable=defs.filter(dd=>cls.filter(c=>c.block.fields?.NAME===dd.b.fields?.NAME).length===1);
        if(!usable.length)return null;
        const dd=pick(rng,usable);
        return {d:dd,call:cls.find(c=>c.block.fields?.NAME===dd.b.fields?.NAME)};
      };
      let got2=findDef(orig),pre=[];
      if(!got2){
        const items=poolItems().filter(it=>it.ports.inputs.length>0&&it.ports.inputs.length<=8);
        const leafPool=ents.filter(e=>['hw_cell','hw_get','hw_number'].includes(e.block.type));
        const anchors=pool.filter(e=>e.inputs.length>=2);
        if(!items.length||!leafPool.length||!anchors.length)return null;
        for(let guard=0;guard<25&&!got2;guard++){
          const a=pick(rng,anchors),input=pick(rng,a.inputs),src=pick(rng,leafPool);
          const slot=[...a.path,'inputs',input,'block'];
          const c={op:'import',path:slot,edge:{sourcePath:src.path,sourceInput:'V0'},libraryId:pick(rng,items).id};
          const r=apply(orig,c);
          if(!r.ok)continue;
          const found=findDef(r.state);
          if(!found)continue;
          got2=found;got2.call={path:slot};pre=[c];
          break;
        }
        if(!got2)return null;
      }
      const d=got2.d,call=got2.call;
      if(!call||JSON.stringify(call.path)===JSON.stringify(d.path))return null;
      return [...pre,{op:'replace',path:call.path,block:{type:'hw_number',fields:{VALUE:0},inputs:{}}},{op:'delete',path:d.path}];
    }
    if(k==='number'){
      if(!numPool.length)return null;
      const e=pick(rng,numPool),f=pick(rng,numericFields(e.block));
      const cands=[0,1,-1,2,4,0.5,-2,3,10,-0.5].filter(v=>String(v)!==String(e.block.fields?.[f]));
      if(!cands.length)return null;
      return [{op:'replace',path:e.path,field:f,value:pick(rng,cands)}];
    }
    if(k==='rewire'){
      if(!rewirePool.length||!leafPool.length)return null;
      const e=pick(rng,rewirePool);
      const input=pick(rng,e.inputs);
      const old=e.block.inputs?.[input]?.block;
      let to=null;
      if(scene==='connect4'&&rng()<0.6)to='board';
      else {const l=pick(rng,leafPool);to=deep(l.block);}
      if(JSON.stringify(to)===JSON.stringify(old))return null;
      return [{op:'rewire',path:e.path,input,to}];
    }
    if(k==='other'){const cand=candidateSubtree(scene,rng,pool.length?pick(rng,pool).defName:null);const e=pick(rng,pool);return [{op:'replace',path:e.path,block:cand}];}
    return null;
  };
  if(kindOf==='mixed'){
    const ks=['missing','number','rewire','other'];
    const k1=pick(rng,ks);let k2=pick(rng,ks.filter(k=>k!==k1));
    const c1=one(k1),c2=one(k2);
    if(!c1||!c2)return null;
    if(JSON.stringify(c1[0].path)===JSON.stringify(c2[0].path))return null;
    cmds.push(...c1,...c2);
    return {kind:kindOf,cmds};
  }
  const c=one(kindOf);
  if(!c)return null;
  return {kind:kindOf,cmds:c};
}
/* 망가뜨린 프로그램 하나: 명령으로만 만들고, 컴파일되지만 점수 100%가 아니고 정답 명령으로 원복되는 것만 쓴다. */
function makeBroken({scene,kind=null,rng,maxTries=150}){
  let discarded=0;
  for(let t=0;t<maxTries;t++){
    const got=corruptCommands(scene,kind,rng);
    if(!got)continue;
    let s=deep(originalOf(scene).state),chain=[s],okFlag=true;
    for(const c of got.cmds){const r=apply(s,c);if(!r.ok){okFlag=false;break;}s=r.state;chain.push(s);}
    if(!okFlag){discarded++;continue;}
    let q=null;try{q=outputsDiffer(s,scene);}catch(e){discarded++;continue;} // 먼저 출력 비트만 빠르게 본다.
    if(!q.compiled||!q.differs){discarded++;continue;}
    let sc=null;try{sc=score(s,scene);}catch(e){discarded++;continue;}
    if(!sc.compiled||sc.full_match_pct>=100){discarded++;continue;}
    const fixes=[];
    for(let j=got.cmds.length-1;j>=0;j--){
      const us=invert(chain[j],got.cmds[j]);if(!us){okFlag=false;break;} // 직전(아직 원본 값이 있는) 상태에서 되찾는다.
      let y=chain[j+1];
      for(const u of us){const r=apply(y,u);if(!r.ok){okFlag=false;break;}y=r.state;}
      if(!okFlag)break;
      fixes.push(...us);
    }
    if(!okFlag){discarded++;continue;}
    let x=s;for(const u of fixes)x=apply(x,u).state;
    if(!sameState(x,originalOf(scene).state)){discarded++;continue;}
    let sc2=null;try{sc2=score(x,scene);}catch(e){discarded++;continue;}
    if(sc2.full_match_pct<100){discarded++;continue;}
    return {kind:got.kind,state:s,cmds:got.cmds,fixes,discarded};
  }
  return {kind:kind,state:null,cmds:null,fixes:null,discarded};
}


/* 고치기 후보 명령: 진단(diag)은 suspects의 path 안에서만, 무진단(blind)은 전체에서. */
const REPAIR_NUMS=[0,1,-1,2,3,4,10,0.5,-0.5,-2];
function repairCandidates({state,scene,mode='blind',rng,suspects=null,max=12}){
  const ents=entriesOf(state,{setup:true}).filter(e=>e.path.length>1&&!SKIP_KIND.has(e.block.type));
  let pool=ents;
  if(mode==='diag'){
    const keys=new Set((suspects||[]).map(s=>pathKey(s.path)));
    pool=ents.filter(e=>keys.has(pathKey(e.path)));
  }
  if(!pool.length)return [];
  const leafs=entriesOf(state,{setup:true}).filter(e=>['hw_cell','hw_get','hw_number','hw_arg'].includes(e.block.type));
  const out=[],seen=new Set();
  let guard=0;
  while(out.length<max&&guard++<300){
    const e=pick(rng,pool);
    const act=pick(rng,['number','block','rewire']);
    let cmd=null;
    if(act==='number'){
      const fs=numericFields(e.block);if(!fs.length)continue;
      const f=pick(rng,fs),v=pick(rng,REPAIR_NUMS);
      if(String(v)===String(e.block.fields?.[f]))continue;
      cmd={op:'replace',path:e.path,field:f,value:v};
    } else if(act==='block'){
      cmd={op:'replace',path:e.path,block:candidateSubtree(scene,rng,e.defName)};
    } else {
      if(!e.inputs.length||!leafs.length)continue;
      const input=pick(rng,e.inputs);
      const to=scene==='connect4'&&rng()<0.5?'board':deep(pick(rng,leafs).block);
      if(JSON.stringify(to)===JSON.stringify(e.block.inputs?.[input]?.block))continue;
      cmd={op:'rewire',path:e.path,input,to};
    }
    const k=JSON.stringify(cmd);
    if(seen.has(k))continue;
    seen.add(k);out.push(cmd);
  }
  return out;
}
/* 빨리 보기: 출력 비트만 대조(100%인지 틀린지). 부품 대조는 하지 않는다. */
function outputsDiffer(state,scene){
  const g=goldenFor(scene);
  let circuit;try{circuit=B.compileState(state,g.boards);}catch(e){return {compiled:false,differs:true};}
  let runner;try{runner=H.createRunner(H.compile(circuit));}catch(e){return {compiled:false,differs:true};}
  for(let bi=0;bi<g.boards.length;bi++){
    let r;try{r=runner.step(g.boards[bi]);}catch(e){return {compiled:true,differs:true};}
    for(const o of g.program.outputs){
      if(!(o.name in r.outputs))return {compiled:true,differs:true};
      if(H.hex(r.outputs[o.name])!==g.bits[bi][o.name])return {compiled:true,differs:true};
    }
  }
  return {compiled:true,differs:false};
}

/* 검사용: 옵션 없는 컴파일을 한 번에 (출력 바이트 지문을 확인할 때 쓴다). */
function compileNoOption(state,inputs){return B.compileState(state,inputs);}

module.exports={KINDS,KIND_KO,MAKE_SEED,makePlan,makeRng,baselineRng,apply,invert,score,makeBroken,corruptCommands,entriesOf,goldenFor,originalOf,connect4Boards,sceneInputsFor,mulberry32,randBoard,catalog,readJSON,deep,SEED_BOARDS,N_BOARDS,repairCandidates,outputsDiffer,numericFields,candidateSubtree,pathKey,compileNoOption,sameState};
