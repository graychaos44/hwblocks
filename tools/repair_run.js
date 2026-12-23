#!/usr/bin/env node
/* v15a 되채움 실행기: 망가진 프로그램 만들기(make)와 무모델 기준선 측정(baseline).
   사용: node tools/repair_run.js make | node tools/repair_run.js baseline [--tries=N]
   결과는 connections/repair/ 아래에 저장한다(같은 명령을 다시 실행하면 같은 결과). */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const L=require('./repair_lib.js');

const OUT=path.join(__dirname,'..','connections','repair');
const CASES_DIR=path.join(OUT,'broken');
const RESULTS=path.join(OUT,'results.jsonl');
const METHODS=['diag','blind'];
const METHOD_KO={diag:'진단-유도-무작위',blind:'blind-무작위'};

function saveJSON(p,x){fs.writeFileSync(p,JSON.stringify(x,null,1)+'\n');}
function brokenFile(idx){return path.join(CASES_DIR,String(idx)+'.json');}
function shortJSON(b){return b?(b.type||'?'):String(b);}

/* ---- make: 30개 사례. 모두 다섯 명령의 조합으로만 망가뜨린다. ---- */
function make(){
  fs.mkdirSync(CASES_DIR,{recursive:true});
  const plan=L.makePlan();
  const records=[];const fails=[];
  for(const p of plan){
    const t0=Date.now();
    const res=L.makeBroken({scene:p.장면,kind:p.종류,rng:L.makeRng(p.번호),maxTries:400});
    if(!res.state){
      fails.push({번호:p.번호,사유:'조건에 맞는 망가짐을 찾지 못함(시도 '+res.discarded+'회)'});
      console.log(`사례 ${p.번호} (${p.장면}/${L.KIND_KO[p.종류]}): 실패 - 조건에 맞는 망가짐을 찾지 못함`);
      continue;
    }
    const rec={
      번호:p.번호,장면:p.장면,종류:L.KIND_KO[p.종류],
      프로그램:res.state,
      망가뜨린_명령:res.cmds,
      정답_복구_명령:res.fixes,
      폐기_시도:res.discarded,
    };
    saveJSON(brokenFile(p.번호),rec);
    records.push({번호:p.번호,장면:p.장면,종류:L.KIND_KO[p.종류],
      망가뜨린_명령:res.cmds.map(c=>c.op+':'+(c.path?c.path.join('/'):JSON.stringify(c.targetPath))),
      명령_개수:res.cmds.length,정답_복구_개수:res.fixes.length,폐기_시도:res.discarded,걸린_초:+((Date.now()-t0)/1000).toFixed(1)});
    console.log(`사례 ${p.번호} (${p.장면}/${L.KIND_KO[p.종류]}): 명령 ${res.cmds.length}개 [${rec.망가뜨린_명령.map(c=>c.op).join(',')}] 폐기 ${res.discarded}회 ${records.at(-1).걸린_초}초`);
  }
  saveJSON(path.join(CASES_DIR,'summary.json'),{설명:'v15a 되채움 사례: 다섯 명령(넣기/빼기/갈아끼우기/이어 붙이기/가져오기)으로만 망가뜨렸다. 정답_복구_명령을 차례로 적용하면 원본과 같은 프로그램이 되고 점수가 100%로 돌아온다.',
    사례:records,실패:fails,저장_개수:records.length,버림_개수:fails.length});
  console.log(`make 끝: ${records.length}개 저장, ${fails.length}개 버림`);
  if(records.length<30)process.exitCode=1;
}

function loadCases(){
  const out=[];
  for(const f of fs.readdirSync(CASES_DIR).filter(x=>/^\d+\.json$/.test(x)).sort((a,b)=>Number(a.replace('.json',''))-Number(b.replace('.json',''))))
    out.push(L.readJSON(path.relative(path.join(__dirname,'..'),brokenFile(Number(f.replace('.json',''))))));
  return out;
}

/* ---- 무모델 기준선: 정답 명령 재컴파일 / 진단-유도 무작위 / blind 무작위 ---- */
function runRandomRepair({cas,mode,seed,maxTries}){
  const rng=L.baselineRng(cas.번호,seed,mode);
  let cur=cas.프로그램,sc=L.score(cur,cas.장면);
  let pct=sc.compiled?sc.full_match_pct:0;
  let tried=0,reverted=0;
  while(tried<maxTries&&pct<100){
    const cands=L.repairCandidates({state:cur,scene:cas.장면,mode,rng,suspects:mode==='diag'?sc.suspects:null,max:12});
    if(!cands.length)break;
    const cmd=cands[Math.floor(rng()*cands.length)];
    const r=L.apply(cur,cmd);
    tried++;
    if(!r.ok){reverted++;continue;} // 적용 자체가 실패하면 그 명령을 버린다(상태 유지).
    const s2=L.score(r.state,cas.장면);
    const p2=s2.compiled?s2.full_match_pct:0;
    if(p2>pct){cur=r.state;sc=s2;pct=p2;} // 나아지지 않으면 그 명령을 되돌린다(현재 상태를 유지).
    else reverted++;
  }
  return {시도한_횟수:tried,되돌림:reverted,고쳐짐:pct>=100,마지막_일치율:Math.round(pct*1000)/1000,오류:sc.error||null};
}

function baseline(maxTries,only=null,outFile=RESULTS){
  if(!fs.existsSync(CASES_DIR)){console.error('사례가 없습니다. 먼저: node tools/repair_run.js make');process.exit(1);}
  const cases=loadCases().filter(c=>!only||only.has(c.번호)); // --cases=1-5 로 나눠 여러 프로세스에 돌리고 합칠 수 있다.
  const lines=[];
  for(const cas of cases){
    const base={번호:cas.번호,장면:cas.장면,종류:cas.종류};
    // (1) 정답 명령을 차례로 적용하고 다시 컴파일: 반드시 100%로 돌아와야 한다.
    let t0=Date.now(),ok=true,pct=0,err=null;
    let s=cas.프로그램;
    for(const c of cas.정답_복구_명령){const r=L.apply(s,c);if(!r.ok){ok=false;err='복구 명령 실패: '+r.reason;break;}s=r.state;}
    if(ok){const sc=L.score(s,cas.장면);pct=sc.compiled?sc.full_match_pct:0;err=sc.error||null;}
    lines.push({...base,방법:'정답-명령-재컴파일',씨앗:0,시도한_횟수:cas.정답_복구_명령.length,되돌림:ok?0:null,고쳐짐:pct>=100,마지막_일치율:Math.round(pct*1000)/1000,걸린_초:+((Date.now()-t0)/1000).toFixed(2),오류:err});
    console.log(`사례 ${cas.번호} 정답-재컴파일: ${pct}% ${ok?'원본 복귀':'원본 복귀 실패'}`);
    // (2)(3) 무작위 고치기: 진단-유도와 blind를 같은 씨앗 1,2,3으로.
    for(const mode of METHODS)for(const seed of [1,2,3]){
      t0=Date.now();
      const r=runRandomRepair({cas,mode,seed,maxTries});
      lines.push({...base,방법:METHOD_KO[mode],씨앗:seed,시도한_횟수:r.시도한_횟수,되돌림:r.되돌림,고쳐짐:r.고쳐짐,마지막_일치율:r.마지막_일치율,걸린_초:+((Date.now()-t0)/1000).toFixed(2),오류:r.오류});
      console.log(`사례 ${cas.번호} ${METHOD_KO[mode]} 씨앗${seed}: ${r.고쳐짐?'고쳐짐':'안 고쳐짐'} 마지막 ${r.마지막_일치율}% 시도 ${r.시도한_횟수}회`);
    }
  }
  fs.mkdirSync(OUT,{recursive:true});
  fs.writeFileSync(outFile,lines.map(l=>JSON.stringify(l)).join('\n')+(lines.length?'\n':''));
  console.log(`baseline 끝: 이번 기록 ${lines.length}줄 -> ${path.relative(process.cwd(),outFile)}`);
}

const argv=process.argv.slice(2);
const cmd=argv[0];
const triesArg=argv.find(a=>a.startsWith('--tries='));
if(cmd==='make')make();
else if(cmd==='baseline'){
  const ca=argv.find(a=>a.startsWith('--cases=')),oa=argv.find(a=>a.startsWith('--out='));
  let only=null;if(ca){const [a,b]=ca.slice(8).split('-').map(Number);only=new Set();for(let i=a;i<=(b||a);i++)only.add(i);}
  baseline(triesArg?Number(triesArg.slice(8)):50,only,oa?path.resolve(oa.slice(6)):RESULTS);
}
else console.log('사용법: node tools/repair_run.js make | baseline [--tries=N] [--cases=1-5] [--out=파일]');
