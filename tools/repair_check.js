#!/usr/bin/env node
/* v15a 되채움 검사(바이트 단위):
   1) 같은 씨앗으로 망가진 프로그램을 다시 만들어 저장 파일과 바이트가 같음을 확인,
   2) 정답 복구 명령이 원본을 바이트 그대로 되돌리고 점수 100%로 복귀함을 확인,
   3) 옵션 없는 컴파일 출력이 변경 이전(HEAD)과 바이트 그대로 같음을 확인(출력 지문 대조),
   4) 결과 기록(results.jsonl)의 줄과 값이 온전함을 확인.
   문제가 하나라도 있으면 0이 아닌 코드로 끝난다. 사용: node tools/repair_check.js */
'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),os=require('node:os');
const {spawnSync}=require('node:child_process');
const L=require('./repair_lib.js');
const ROOT=path.join(__dirname,'..');
const CASES_DIR=path.join(ROOT,'connections','repair','broken');
const RESULTS=path.join(ROOT,'connections','repair','results.jsonl');
const fails=[];
function check(name,ok,detail){console.log((ok?'ok   ':'FAIL ')+name+(detail?'  ('+detail+')':''));if(!ok)fails.push(name+(detail?': '+detail:''));}
function digest(s){return crypto.createHash('sha256').update(s).digest('hex');}

/* --- 1) 같은 망가짐이 다시 만들어지는가(바이트). --- */
const plan=L.makePlan();
let regenOk=0,regenBad=[];
for(const p of plan){
  const file=path.join(CASES_DIR,p.번호+'.json');
  if(!fs.existsSync(file)){regenBad.push(p.번호+': 파일 없음');continue;}
  const saved=fs.readFileSync(file,'utf8');
  const res=L.makeBroken({scene:p.장면,kind:p.종류,rng:L.makeRng(p.번호),maxTries:400});
  if(!res.state){regenBad.push(p.번호+': 재생산 실패');continue;}
  const rec={번호:p.번호,장면:p.장면,종류:L.KIND_KO[p.종류],프로그램:res.state,망가뜨린_명령:res.cmds,정답_복구_명령:res.fixes,폐기_시도:res.discarded};
  if(JSON.stringify(rec,null,1)+'\n'===saved)regenOk++;else regenBad.push(p.번호+': 바이트 다름');
}
check('재현: 같은 씨앗의 망가짐 30개가 저장 파일과 바이트 일치',regenOk===30,`${regenOk}/30`+(regenBad.length?' 문제: '+regenBad.join(', '):''));

/* --- 2) 정답 복구: 원본 바이트 복귀 + 100%. --- */
let fixOk=0,fixBad=[];
for(const p of plan){
  const file=path.join(CASES_DIR,p.번호+'.json');
  if(!fs.existsSync(file)){continue;}
  const cas=JSON.parse(fs.readFileSync(file,'utf8'));
  const orig=L.originalOf(p.장면).state;
  let s=cas.프로그램,restored=true;
  for(const c of cas.정답_복구_명령){const r=L.apply(s,c);if(!r.ok){restored=false;fixBad.push(p.번호+': '+r.reason);break;}s=r.state;}
  if(!restored)continue;
  if(!L.sameState(s,orig)){fixBad.push(p.번호+': 원본과 바이트 다름');continue;}
  const sc=L.score(s,p.장면);
  if(sc.full_match_pct>=100)fixOk++;else fixBad.push(p.번호+': 점수 '+sc.full_match_pct+'%');
}
check('정답 복구: 30개가 원본 바이트 복귀 후 100%',fixOk===30,`${fixOk}/30`+(fixBad.length?' 문제: '+fixBad.join(', '):''));

/* --- 3) 옵션 없는 컴파일: 지금 코드와 HEAD(변경 이전)의 출력 지문 비교. --- */
const digestsNow={};
for(const scene of ['connect4','counter']){
  const orig=L.originalOf(scene).state;
  digestsNow[scene]=digest(JSON.stringify(L.compileNoOption(orig,orig.inputs)));
}
/* git으로 HEAD(변경 이전)의 blocks.js/hwcore.js를 꺼내 별도 프로세스에서 컴파일한 지문과도 비교. */
function headDigests(){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'v15a-head-'));
  try{
    for(const f of ['web/blocks.js','web/hwcore.js']){
      const r=spawnSync('git',['show','HEAD:'+f],{cwd:ROOT,maxBuffer:64*1024*1024});
      if(r.status!==0)return {error:'git show HEAD:'+f+' 실패'};
      fs.writeFileSync(path.join(dir,path.basename(f)),r.stdout);
    }
    /* blocks.js는 UMD(수출 없음, globalThis.HWBlocks): repair_lib가 준비하는 전역을 그대로 만들어 로드한다.
       카운터 원본 프로그램은 counter_full.json 회로에서 fromCircuit으로 다시 조립한 블록판이므로 그 조립도 HEAD 코드로 한다. */
    const script=`globalThis.HWCore=require(process.argv[1]);
      globalThis.HWPorts=require(process.argv[2]);
      globalThis.Blockly={Blocks:{},serialization:{workspaces:{save:w=>w.state,load:(s,w)=>{w.state=s;}}}};
      require(process.argv[3]);
      const B=globalThis.HWBlocks;const fs=require('node:fs');
      const c4=JSON.parse(fs.readFileSync(process.argv[4],'utf8'));
      const cc=JSON.parse(fs.readFileSync(process.argv[5],'utf8'));
      const w={};B.fromCircuit(w,cc);
      const states={connect4:[c4,c4.inputs],counter:[{title:'카운터와 비교와 고르기 블록판',blocks:w.state.blocks,inputs:cc.inputs},cc.inputs]};
      const out={};for(const scene of ['connect4','counter'])
        out[scene]=require('node:crypto').createHash('sha256').update(JSON.stringify(B.compileState(states[scene][0],states[scene][1]))).digest('hex');
      console.log(JSON.stringify(out));`;
    const r=spawnSync(process.execPath,['-e',script,
      path.join(dir,'hwcore.js'),path.join(ROOT,'web','ports.js'),path.join(dir,'blocks.js'),
      path.join(ROOT,'examples','connect4_blocks.json'),path.join(ROOT,'examples','counter_full.json')],{maxBuffer:16*1024*1024});
    if(r.status!==0)return {error:'HEAD 코드 컴파일 실패: '+(r.stderr||'').toString().slice(0,200)};
    return JSON.parse(r.stdout.toString());
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
}
const head=headDigests();
if(head.error)check('HEAD(변경 이전) 코드 지문 계산',false,head.error);
else for(const scene of ['connect4','counter'])
  check('옵션 없는 컴파일은 변경 이전과 바이트 동일: '+scene,digestsNow[scene]===head[scene],'HEAD 지문 '+String(head[scene]).slice(0,12)+'…');

/* --- sourceMap은 추가 정보일 뿐: 같은 컴파일에서 옵션을 켜도 회로 바이트는 그대로. --- */
const B=globalThis.HWBlocks; // repair_lib가 로드한 블록 모듈(수출은 전역에 걸린다).
for(const scene of ['connect4','counter']){
  const orig=L.originalOf(scene).state;
  const plain=JSON.stringify(L.compileNoOption(orig,orig.inputs));
  const m=B.compileState(orig,orig.inputs,{sourceMap:true});
  const copy=JSON.parse(JSON.stringify(m));delete copy.sourceMap;
  check('sourceMap을 켜도 회로 바이트는 그대로: '+scene,JSON.stringify(copy)===plain,Object.keys(m.sourceMap||{}).length+'개 부품 지도');
}

/* --- 4) 결과 기록: 줄 수와 정답 줄의 100% 확인. --- */
if(!fs.existsSync(RESULTS))check('results.jsonl 존재',false,'먼저 baseline을 실행하세요: node tools/repair_run.js baseline');
else{
  const lines=fs.readFileSync(RESULTS,'utf8').split('\n').filter(x=>x.trim());
  let parsed=0,exactBad=[];
  for(const ln of lines){
    let j=null;try{j=JSON.parse(ln);}catch(e){continue;}
    parsed++;
    if(j.방법==='정답-명령-재컴파일'&&!(j.고쳐짐&&j.마지막_일치율===100))exactBad.push(j.번호);
  }
  check('results.jsonl: 모든 줄이 읽히고 정답 재컴파일 줄은 100%',parsed===lines.length&&exactBad.length===0,`${lines.length}줄`+(exactBad.length?' 문제 사례: '+exactBad.join(','):''));
}

if(fails.length){console.log('\n되채움 검사 실패 '+fails.length+'개:');for(const f of fails)console.log(' - '+f);process.exit(1);}
console.log('\n되채움 검사 통과: 사례 30개 재현 바이트 일치, 정답 명령 모두 100%, 옵션 없는 컴파일 지문 일치');
