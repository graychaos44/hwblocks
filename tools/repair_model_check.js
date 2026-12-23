#!/usr/bin/env node
/* v15b 모델 고리 검사(모델을 부르지 않는다):
   1) model_trials 의 모든 끝난 고리를 기록된 명령만으로 다시 적용·채점해서
      기록된 받아들임/되돌림 판단과 매 바퀴 점수, 마지막 일치율이 그대로 나오는지 대조.
   2) model_results.jsonl 줄(180개 기대)이 trials 재계산과 맞는지.
   3) 모든 프롬프트에 정답이 새지 않았는지: 각 바퀴 시점의 프로그램에 없는
      정답_복구_명령 조각(블록 JSON·rewire to·명령 전체 JSON)과 '정답_복구' '망가뜨린_명령' 글자가 없는지.
      (같은 블록 JSON 이 그 바퀴 프로그램에 이미 있으면—모델이 스스로 되찾은 것—누수로 보지 않는다.)
   model_trials 가 하나도 없으면 "아직 실행 안 함" 을 찍고 0 으로 끝난다. */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const L=require('./repair_lib.js');
const ROOT=path.join(__dirname,'..');
const OUT=path.join(ROOT,'connections','repair');
const TRIALS_DIR=path.join(OUT,'model_trials');
const RESULTS=path.join(OUT,'model_results.jsonl');
const CONDS=['diag','score'],SEEDS=[1,2,3];
const fails=[];let checks=0;
function check(name,ok,detail){checks++;console.log((ok?'ok   ':'FAIL ')+name+(detail?'  ('+detail+')':''));if(!ok)fails.push(name+(detail?': '+detail:''));}
function r3(x){return Math.round(x*1000)/1000;}
function readJSONL(p){if(!fs.existsSync(p))return [];return fs.readFileSync(p,'utf8').split('\n').filter(x=>x.trim()).map(x=>{try{return JSON.parse(x);}catch(e){return null;}});}

/* --- model_trials 가 없으면 아직 실행 전: 통과로 끝난다. --- */
const files=fs.existsSync(TRIALS_DIR)?fs.readdirSync(TRIALS_DIR).filter(x=>/^\d+_(diag|score)_s\d\.jsonl$/.test(x)):[];
if(!files.length){console.log('아직 실행 안 함: connections/repair/model_trials 에 기록이 없습니다. (node tools/repair_model.js run)');process.exit(0);}

const caseNumbers=fs.readdirSync(path.join(OUT,'broken')).filter(x=>/^\d+\.json$/.test(x)).map(x=>Number(x.replace('.json',''))).sort((a,b)=>a-b);
const expected=caseNumbers.flatMap(번호=>CONDS.flatMap(조건=>SEEDS.map(씨앗=>({번호,조건,씨앗}))));

const resultsRows=readJSONL(RESULTS);const badRow=resultsRows.findIndex(x=>x===null);
if(badRow>=0)check('model_results.jsonl JSON 로 읽힘',false,(badRow+1)+'번째 줄');
const rowByKey=new Map(resultsRows.filter(x=>x&&x.번호).map(x=>[x.번호+'|'+x.조건+'|'+x.씨앗,x]));

let finished=0,unfinished=[],missing=[];
let replayBad=[];
function replay(cas,cond,seed,lines,fpath){
  const rounds=lines.filter(l=>l.end!==true&&typeof l.round==='number');
  let state=L.deep(cas.프로그램);
  let sc=L.score(state,cas.장면),pct=sc.compiled?sc.full_match_pct:0;
  const startPct=r3(pct);
  let accepted=0,reverted=0,maxRound=0;
  const reasons={},acceptedCmds=[];
  const bad=m=>replayBad.push(fpath+': '+m);
  for(const ln of rounds){
    maxRound=Math.max(maxRound,ln.round);
    const stateJSON=JSON.stringify(state);
    // 정답 누수 검사(그 바퀴 시점의 프로그램 기준)
    const pr=ln.프롬프트||'';
    if(pr.includes('정답_복구')||pr.includes('망가뜨린_명령'))bad('바퀴 '+ln.round+' 프롬프트에 금지어가 있음');
    for(const f of (cas.정답_복구_명령||[])){
      if(pr.includes(JSON.stringify(f)))bad('바퀴 '+ln.round+' 프롬프트에 복구 명령 전체 JSON 이 있음');
      for(const frag of [f.block,f.to].filter(x=>x&&typeof x==='object')){
        const s=JSON.stringify(frag);
        if(pr.includes(s)&&!stateJSON.includes(s))bad('바퀴 '+ln.round+' 프롬프트에 정답 블록 조각이 새어 있음(그 바퀴 프로그램에 없는 것): '+s.slice(0,80));
      }
    }
    // 기록된 판단·점수 재현
    if(r3(ln.score_before)!==r3(pct))bad('바퀴 '+ln.round+' score_before 재계산 불일치: 기록 '+ln.score_before+' 재계산 '+r3(pct));
    const noAction=ln.reason_kind==='요청 실패'||(ln.commands===null||ln.commands===undefined);
    if(noAction){
      if(ln.decided!=='되돌림')bad('바퀴 '+ln.round+' 행동 없음인데 decided='+ln.decided);
      reverted++;reasons[ln.reason_kind||'기타']=(reasons[ln.reason_kind||'기타']||0)+1;
      continue;
    }
    const cmds=ln.commands;
    if(!Array.isArray(cmds)||!cmds.length){ // 빈 배열도 되돌림(추출 실패)으로 기록되어야 한다
      if(ln.decided!=='되돌림'||ln.reason_kind!=='추출 실패')bad('바퀴 '+ln.round+' 빈 명령 목록인데 decided/reason 이 다름');
      reverted++;reasons['추출 실패']=(reasons['추출 실패']||0)+1;
      continue;
    }
    let cur=state,okAll=true;
    for(let i=0;i<cmds.length;i++){
      const r=L.apply(cur,cmds[i]);
      const rec=(ln.적용||[])[i];
      if(rec&&typeof rec.ok==='boolean'&&rec.ok!==r.ok)bad('바퀴 '+ln.round+' 명령 '+(i+1)+' 적용 성공 여부 불일치');
      if(!r.ok){okAll=false;break;}
      cur=r.state;
    }
    let expDecided,expAfter=null,expKind=null;
    if(!okAll){expDecided='되돌림';expKind='적용 실패';}
    else{
      const s2=L.score(cur,cas.장면);const p2=s2.compiled?s2.full_match_pct:0;
      expAfter=r3(p2);
      if(!s2.compiled){expDecided='되돌림';expKind='컴파일 실패';}
      else if(p2>pct){expDecided='받아들임';state=cur;sc=s2;pct=p2;}
      else{expDecided='되돌림';expKind='점수 안 오름';}
    }
    if((ln.decided||null)!==expDecided)bad('바퀴 '+ln.round+' 판단 불일치: 기록 '+ln.decided+' 재계산 '+expDecided);
    if(expAfter!==null&&ln.score_after!==null&&ln.score_after!==undefined&&r3(ln.score_after)!==expAfter)bad('바퀴 '+ln.round+' score_after 불일치: 기록 '+ln.score_after+' 재계산 '+expAfter);
    if(expKind&&ln.reason_kind&&ln.reason_kind!==expKind&&!(expDecided==='받아들임'))bad('바퀴 '+ln.round+' 되돌림 이유 불일치: 기록 '+ln.reason_kind+' 재계산 '+expKind);
    if(expDecided==='받아들임'){accepted++;acceptedCmds.push(...cmds);}
    else{reverted++;reasons[expKind]=(reasons[expKind]||0)+1;}
  }
  return {maxRound,accepted,reverted,reasons,lastPct:r3(pct),startPct,고쳐짐:pct>=100,acceptedCmds};
}

for(const c of expected){
  const fpath=path.join(TRIALS_DIR,c.번호+'_'+c.조건+'_s'+c.씨앗+'.jsonl');
  if(!fs.existsSync(fpath)){missing.push(c.번호+'/'+c.조건+'/s'+c.씨앗);continue;}
  const lines=readJSONL(fpath).filter(Boolean);
  if(!lines.length||lines[lines.length-1].end!==true){unfinished.push(c.번호+'/'+c.조건+'/s'+c.씨앗);continue;}
  const badBefore=replayBad.length;
  const cas=JSON.parse(fs.readFileSync(path.join(OUT,'broken',c.번호+'.json'),'utf8'));
  const R=replay(cas,c.조건,c.씨앗,lines,fpath);
  const fin=lines[lines.length-1];
  const finBad=[];
  if(fin.마지막_일치율!==R.lastPct)finBad.push('마지막_일치율 기록 '+fin.마지막_일치율+' 재계산 '+R.lastPct);
  if(!!fin.고쳐짐!==R.고쳐짐)finBad.push('고쳐짐 기록 '+fin.고쳐짐+' 재계산 '+R.고쳐짐);
  if(fin.바퀴수!==R.maxRound)finBad.push('바퀴수 기록 '+fin.바퀴수+' 재계산 '+R.maxRound);
  if(fin.받아들임수!==R.accepted)finBad.push('받아들임수 기록 '+fin.받아들임수+' 재계산 '+R.accepted);
  if(fin.되돌림수!==R.reverted)finBad.push('되돌림수 기록 '+fin.되돌림수+' 재계산 '+R.reverted);
  if(fin.시작_일치율!==R.startPct)finBad.push('시작_일치율 기록 '+fin.시작_일치율+' 재계산 '+R.startPct);
  for(const m of finBad)bad('끝 줄 불일치: '+m);
  // 결과 줄 대조(줄이 있으면)
  const row=rowByKey.get(c.번호+'|'+c.조건+'|'+c.씨앗);
  if(row){
    const cmp=[['바퀴수',row.바퀴수,R.maxRound],['받아들임수',row.받아들임수,R.accepted],['되돌림수',row.되돌림수,R.reverted],
      ['시작_일치율',row.시작_일치율,R.startPct],['마지막_일치율',row.마지막_일치율,R.lastPct],['고쳐짐',!!row.고쳐짐,R.고쳐짐]];
    for(const [k,a,b] of cmp)if(a!==b)bad('results 줄 불일치 '+k+': 기록 '+a+' trials 재계산 '+b);
    if(row.장면!==cas.장면||row.종류!==cas.종류)bad('results 줄 장면/종류 불일치');
    if(row.공급자!=='m205')bad('results 줄 공급자 불일치: '+row.공급자);
  }
  if(replayBad.length>badBefore)continue;
  finished++;
}
const uniqBad=[...new Set(replayBad)];
check('trials 재현: 기록된 명령만으로 다시 적용·채점 + 정답 누수 없음 ('+finished+'/'+expected.length+' 끝난 고리)',uniqBad.length===0,uniqBad.length?uniqBad.slice(0,8).join(' | ')+(uniqBad.length>8?' 밖에도 있음':''):'');
if(missing.length)console.log('note: 기록 없는 고리 '+missing.length+'개'+(missing.length<12?' ('+missing.join(', ')+')':''));
if(unfinished.length)console.log('note: 아직 진행 중인 고리 '+unfinished.length+'개');

if(finished===expected.length){
  check('model_results.jsonl '+expected.length+'줄',resultsRows.length===expected.length&&badRow<0,resultsRows.length+'줄');
  let rowMiss=0;
  for(const c of expected)if(!rowByKey.has(c.번호+'|'+c.조건+'|'+c.씨앗))rowMiss++;
  check('model_results.jsonl 에 끝난 고리 줄이 모두 있음',rowMiss===0,rowMiss+'개 빠짐');
}else{
  console.log('note: 모든 고리가 끝나지 않아 ('+finished+'/'+expected.length+') 결과 줄 180개 검사는 건너뜁니다(진행 중).');
}

if(fails.length){console.log('\n모델 고리 검사 실패 '+fails.length+'개:');for(const f of fails)console.log(' - '+f);process.exit(1);}
console.log('\n모델 고리 검사 통과: 끝난 고리 '+finished+'개 재현 일치, 프롬프트 정답 누수 없음'+(finished===expected.length?', 결과 줄 180개 일치':''));
