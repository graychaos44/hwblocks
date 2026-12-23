#!/usr/bin/env node
/* v15b 모델 고리기 고리: 모델 서버 모델(Qwen/Qwen3.8-Flash-Next)이 진단/점수를 보고
   수정 명령(JSON 배열 1~3개)을 내고, repair_lib.apply 로만 적용한 뒤 채점해서
   점수가 오르지 않으면 되돌린다. 모델 출력은 자료로만 쓴다(eval/Function 실행 금지).

 사용:
   node tools/repair_model.js run                 -> 사례 30개를 8갈래로 나눠 돌리고 합침
   node tools/repair_model.js run --cases=1-4 [--out=파일] [--cond=diag|score] [--seeds=1,2]
                                                  -> 갈래 하나를 이 프로세스에서 직접 실행
   node tools/repair_model.js summary             -> model_results.jsonl 로 요약 다시 만들기

 기록:
   한 고리 한 줄   connections/repair/model_results.jsonl
   바퀴 원문       connections/repair/model_trials/<번호>_<조건>_s<씨앗>.jsonl (마지막 줄 end:true = 끝난 고리)
   요약            connections/repair/model_summary.json
 정답_복구_명령/망가뜨린_명령/종류는 프롬프트에 넣지 않는다(기록에만 쓴다). */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {spawn}=require('node:child_process');
const L=require('./repair_lib.js');
const H=require('../web/hwcore.js');
const B=globalThis.HWBlocks;

const ROOT=path.join(__dirname,'..');
const OUT=path.join(ROOT,'connections','repair');
const CASES_DIR=path.join(OUT,'broken');
const TRIALS_DIR=path.join(OUT,'model_trials');
const RESULTS=path.join(OUT,'model_results.jsonl');
const SUMMARY=path.join(OUT,'model_summary.json');

const SERVER=process.env.HW_MODEL_URL||'http://127.0.0.1:9000/v1/chat/completions'; // OpenAI 호환 서버(HW_MODEL_URL)
const MODEL='Qwen/Qwen3.8-Flash-Next';
const PROVIDER='m205';
const CONDS=['diag','score'];
const SEEDS=[1,2,3];
const MAX_ROUNDS=8;
const REQ_TIMEOUT_MS=300000;     // 요청 하나 제한 300초
const MAX_PROMPT_TOKENS=100000;  // 넘으면 블록 JSON 에서 x,y 좌표만 뺀다
const N_WORKERS=8;

function readJSON(p){return JSON.parse(fs.readFileSync(p,'utf8'));}
function trialsFile(번호,cond,seed){return path.join(TRIALS_DIR,`${번호}_${cond}_s${seed}.jsonl`);}
function estTokens(s){return Math.ceil(s.length/3);} // 대략치(기록용). 실제값은 서버 usage 를 쓴다.
function hexToFloat(h){const v=new DataView(new ArrayBuffer(4));v.setUint32(0,parseInt(String(h).replace(/^0x/,''),16),false);return v.getFloat32(0,false);}
function r3(x){return Math.round(x*1000)/1000;}
function loadCase(번호){return readJSON(path.join(CASES_DIR,번호+'.json'));}
function caseNumbers(){
  return fs.readdirSync(CASES_DIR).filter(x=>/^\d+\.json$/.test(x)).map(x=>Number(x.replace('.json',''))).sort((a,b)=>a-b);
}
function readTrials(fp){
  if(!fs.existsSync(fp))return [];
  return fs.readFileSync(fp,'utf8').split('\n').filter(x=>x.trim()).map(x=>{try{return JSON.parse(x);}catch(e){return null;}}).filter(Boolean);
}
function stripXY(x){ // 블록 JSON 에서 x,y 좌표만 뺀다(10만 토큰 넘을 때만).
  if(Array.isArray(x))return x.map(stripXY);
  if(x&&typeof x==='object'){const o={};for(const k of Object.keys(x)){if(k==='x'||k==='y')continue;o[k]=stripXY(x[k]);}return o;}
  return x;
}

/* ---------- 프롬프트 ---------- */
const SCENE_DESC={
  connect4:'사목: 6줄 x 7열 판을 보고 어느 열(0~6)에 말을 둘지 내놓는 규칙 망입니다. 입력은 판 42칸을 평평하게 편 값들(1=내 말, -1=상대 말, 0=빈칸)이고, 출력은 열 번호입니다(이길 수 있는 열이나 상대를 막는 열 같은 둘 중 하나를 고르는 규칙). 시험은 씨앗으로 고정한 합법적인 판 1000개에 대해 출력 값이 정답과 비트까지 같은지로 채점합니다.',
  counter:'카운터: 기억 칸(hw_memory)이 있는 수 세기 망입니다. 매 틱 입력(신호 여러 개)에 따라 세는 값과 기억한 값을 바꾸고, 현재 횟수·다음 횟수·크기 비교 같은 여러 출력을 내놓습니다. 시험은 씨앗으로 고정한 틱 입력 40개 묶음을 처음부터 차례로 넣어 출력을 정답과 비트까지 대조합니다.'
};
function catalogLines(){
  return [...L.catalog().values()].map(it=>`${it.id} | ${it.name} | 입력 ${it.ports.inputs.length}개 | ${it.description||''}`);
}
const CMD_SPEC=`수정 명령 다섯 가지(이 형식 그대로만 받아들여집니다. path 는 위치 칸 배열: ["2"]=최상위 3번째 블록, "inputs","이름","block"=그 입력의 블록, "next","block"=다음 문장, "extraState","definitions","0"=내 블록 정의 0번):
1) 넣기: {"op":"insert","path":["1","inputs","A","block"],"block":{"type":"hw_number","fields":{"VALUE":1},"inputs":{}}}  (빈 슬롯·목록 자리·최상위 끝 다음 번호도 넣기 자리)
2) 빼기: {"op":"delete","path":["2","extraState","definitions","1"]}
3) 바꾸기: 블록 통째로 {"op":"replace","path":["1","inputs","A","block"],"block":{"type":"hw_decision","fields":{"MODE":">","EPSILON":""},"inputs":{"A":{"block":{"type":"hw_number","fields":{"VALUE":0},"inputs":{}}},"B":{"block":{"type":"hw_number","fields":{"VALUE":3},"inputs":{}}}},"extraState":{"mode":">"}}
   칸(숫자) 하나만 {"op":"replace","path":["4","inputs","VALUE","block"],"field":"VALUE","value":2}
4) 다시 잇기: {"op":"rewire","path":["3","inputs","VALUE","block"],"input":"A","to":"board"}  — to 는 "board"(시험 판 0번 칸 읽기), null(해제), 또는 블록 JSON
5) 가져오기: {"op":"import","libraryId":"argmax","path":["5","inputs","VALUE","block"],"edge":{"sourcePath":["3"],"sourceInput":"V0"}}  — 라이브러리 정의를 심고 부름(hw_call)을 path 자리에 연결. sourceInput 은 "V0","V1",...`;

function blockAt(state,pathArr){
  for(const e of L.entriesOf(state,{setup:true})) if(L.pathKey(e.path)===L.pathKey(pathArr))return e.block;
  return null;
}
/* smallest_wrong 판(또는 틱) 하나의 정답 출력/지금 출력(f32 값). */
function boardPair(state,scene,bi){
  const g=L.goldenFor(scene);
  const out={현재:{},정답:{}};
  try{
    const program=H.compile(B.compileState(state,g.boards));
    const r=H.createRunner(program).step(g.boards[bi]);
    for(const o of program.outputs)out.현재[o.name]=r3(hexToFloat(H.hex(r.outputs[o.name])));
  }catch(e){return null;}
  for(const [k,h] of Object.entries(g.bits[bi]))out.정답[k]=r3(hexToFloat(h));
  return out;
}
function buildPrompt({cas,state,sc,cond,history}){
  const parts=[];
  parts.push('당신은 블록 프로그램 수리 도구입니다. 아래 블록 프로그램이 어딘가 망가져 채점 점수가 100%가 아닙니다. 주어진 정보만 보고 고칠 자리를 찾아 수정 명령을 내십시오.');
  parts.push('## 장면\n'+SCENE_DESC[cas.장면]);
  const blocks=JSON.stringify({title:state.title||'',blocks:state.blocks});
  parts.push('## 지금 블록 프로그램 (전체 JSON)');
  parts.push('```json\n'+blocks+'\n```');
  parts.push('## 수정 명령 다섯 가지의 정확한 형식\n'+CMD_SPEC);
  parts.push('## 라이브러리 목록 (가져오기 후보: libraryId | 이름 | 입력 수 | 설명)\n'+catalogLines().join('\n'));
  const pct=sc.compiled?sc.full_match_pct:0;
  if(cond==='score'){
    parts.push('## 지금 채점\n일치율 '+r3(pct)+'% (1000개 판/틱 중 출력까지 같은 판의 비율)'
      +(sc.compiled?'':' / 컴파일 실패: '+sc.error));
  }else{
    const d=['## 지금 채점과 진단','일치율 '+r3(pct)+'%'+(sc.compiled?'':' / 컴파일 실패: '+sc.error)];
    if(sc.compiled){
      d.push('틀린 판 개수: '+(1000-Math.round(pct*10))+'개 / 1000개');
      if(sc.smallest_wrong){
        const bi=sc.smallest_wrong.board;
        const pair=boardPair(state,cas.장면,bi);
        d.push('틀린 판 중 켜진 칸이 가장 적은 판(번호 '+bi+', 켜진 칸 '+sc.smallest_wrong.lit+'개)의 입력: '+JSON.stringify(sc.smallest_wrong.input));
        if(pair)d.push('그 판의 정답 출력: '+JSON.stringify(pair.정답)+' / 지금 출력: '+JSON.stringify(pair.현재));
      }
      if(sc.suspects.length){
        d.push('어색한 곳(suspects, 많이 갈린 순)과 그 path 의 지금 블록:');
        for(const s of sc.suspects){
          const b=blockAt(state,s.path);
          d.push('- path '+JSON.stringify(s.path)+' 종류 '+s.blockType+' 갈림 무게 '+s.diffs+(b?' 블록: '+JSON.stringify(b):''));
        }
      }else d.push('어색한 곳(suspects): 없음');
    }
    parts.push(d.join('\n'));
  }
  if(history&&history.length){
    parts.push('## 직전 바퀴들 (최근 '+Math.min(history.length,5)+'개, 순서대로)');
    for(const h of history.slice(-5))parts.push('- '+h);
  }
  parts.push('## 답\n수정 명령 1~3개를 담은 JSON 배열 하나만 쓰십시오(그 외 글 금지). 시도할 것이 없으면 빈 배열 []. 이미 받아들여진 고치는 위 프로그램에 반영되어 있고, 되돌려진 명령을 그대로 다시 내지 마십시오.');
  let prompt=parts.join('\n\n');
  let stripped=false;
  if(estTokens(prompt)>MAX_PROMPT_TOKENS){ // 10만 토큰 초과: x,y 좌표만 빼서 다시 만들기
    stripped=true;
    const blocks2=JSON.stringify(stripXY({title:state.title||'',blocks:state.blocks}));
    prompt=prompt.replace('```json\n'+blocks+'\n```','```json\n'+blocks2+'\n```(x,y 좌표는 뺐습니다)');
  }
  return {prompt,blocksBytes:blocks.length,stripped};
}

/* ---------- 답에서 명령 배열 꺼내기 ---------- */
function extractCommands(text){
  if(typeof text!=='string'||!text.trim())return {ok:false,reason:'답이 비었습니다'};
  const cands=[];
  for(const m of text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g))cands.push(m[1]);
  cands.push(text);
  for(const c of cands){
    for(let s=c.indexOf('[');s>=0;s=c.indexOf('[',s+1)){
      let depth=0,inStr=false,esc=false;
      for(let i=s;i<c.length;i++){
        const ch=c[i];
        if(inStr){if(esc)esc=false;else if(ch==='\\')esc=true;else if(ch==='"')inStr=false;continue;}
        if(ch==='"')inStr=true;
        else if(ch==='[')depth++;
        else if(ch===']'){depth--;
          if(depth===0){
            let v=null;try{v=JSON.parse(c.slice(s,i+1));}catch(e){break;}
            if(!Array.isArray(v))break;
            if(v.length>3)return {ok:false,reason:'명령이 3개를 넘습니다: '+v.length};
            if(!v.length)return {ok:true,value:[]};
            if(!v.every(o=>o&&typeof o==='object'&&!Array.isArray(o)&&typeof o.op==='string'))return {ok:false,reason:'배열 항목이 명령 형식이 아닙니다'};
            return {ok:true,value:v};
          }
        }
      }
    }
  }
  return {ok:false,reason:'답에서 JSON 배열을 찾지 못했습니다'};
}

/* ---------- 205 요청 ---------- */
/* 주의(편차 기록): 이 서버는 기본이 사고(thinking) 모드인데, 사고가 max_tokens 4096 을
   다 써서 답 본문(content)이 빈 채로 끝나는 일이 파일럿에서 8/8 바퀴 나왔다(명령 추출 0건).
   그래서 chat_template_kwargs.enable_thinking=false 를 넣어 답 본문이 나오게 한다.
   temperature 0.7 / max_tokens 4096 / seed / 300초 제한은 지시 그대로. */
async function askModel(prompt,seed){
  const body={model:MODEL,temperature:0.7,max_tokens:4096,seed,chat_template_kwargs:{enable_thinking:false},messages:[{role:'user',content:prompt}]};
  let lastErr=null;
  for(let attempt=1;attempt<=2;attempt++){
    const t0=Date.now();
    try{
      const res=await fetch(SERVER,{method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify(body),signal:AbortSignal.timeout(REQ_TIMEOUT_MS)});
      if(!res.ok){lastErr='HTTP '+res.status+' '+String(await res.text()).slice(0,200);continue;}
      const j=await res.json();
      const ch=j&&j.choices&&j.choices[0];
      const content=ch&&ch.message&&typeof ch.message.content==='string'?ch.message.content:'';
      const reasoning=ch&&ch.message&&typeof ch.message.reasoning_content==='string'?ch.message.reasoning_content:'';
      const usage=j&&j.usage?{prompt_tokens:j.usage.prompt_tokens??null,completion_tokens:j.usage.completion_tokens??null}:{prompt_tokens:null,completion_tokens:null};
      return {ok:true,content,reasoning,usage,ms:Date.now()-t0,attempts:attempt,finish:ch?ch.finish_reason:null};
    }catch(e){lastErr=(e&&e.name==='TimeoutError'?'요청 300초 초과':String((e&&e.message)||e));}
  }
  return {ok:false,error:lastErr||'요청 실패'};
}

/* ---------- 정답 자리를 건드렸나 (기록용, 채점 뒤에만 계산) ---------- */
function pathInside(cmdPath,fixPath){ // cmdPath 가 fixPath 와 같거나 그 안쪽
  const a=(cmdPath||[]).map(String),b=(fixPath||[]).map(String);
  if(!b.length||a.length<b.length)return false;
  return b.every((v,i)=>a[i]===v);
}
function touchedGolden(acceptedCmds,cas){
  const fixes=cas.정답_복구_명령||[];
  return acceptedCmds.some(c=>fixes.some(f=>pathInside(c.path,f.path)));
}
/* ---------- 결과 줄 만들기 (trials 원문에서 재계산: 이어 하기· 건너뛰기·합치기에서 쓴다) ---------- */
function summarizeTrials(cas,cond,seed,lines){
  let rounds=0,accepted=0,reverted=0,tokReq=0,tokAns=0,걸린초=0;
  const reasons={},acceptedCmds=[],errors=[];
  let state=L.deep(cas.프로그램),pct=null,startPct=null;
  for(const ln of lines){
    if(ln.end===true)continue;
    rounds=Math.max(rounds,ln.round||0);
    tokReq+=ln.usage&&ln.usage.prompt_tokens||0;tokAns+=ln.usage&&ln.usage.completion_tokens||0;
    if(typeof ln.걸린_초==='number')걸린초+=ln.걸린_초;
    if(ln.오류)errors.push(ln.오류);
    if(ln.decided==='받아들임'){
      let s=state,okAll=true;
      for(const c of (ln.commands||[])){const r=L.apply(s,c);if(!r.ok){okAll=false;break;}s=r.state;}
      if(okAll){state=s;const sc=L.score(state,cas.장면);pct=sc.compiled?sc.full_match_pct:0;accepted++;acceptedCmds.push(...(ln.commands||[]));}
    }else if(ln.decided==='되돌림'){reverted++;const k=ln.reason_kind||'기타';reasons[k]=(reasons[k]||0)+1;}
  }
  const fin=lines.find(l=>l.end===true)||{};
  if(startPct===null&&typeof fin.시작_일치율==='number')startPct=fin.시작_일치율;
  return {rounds,accepted,reverted,reasons,tokReq,tokAns,걸린초,errors,acceptedCmds,
    startPct:typeof fin.시작_일치율==='number'?fin.시작_일치율:(startPct===null?null:startPct),
    lastPct:typeof fin.마지막_일치율==='number'?fin.마지막_일치율:null,
    고쳐짐:typeof fin.고쳐짐==='boolean'?fin.고쳐짐:null};
}
function resultLine({cas,cond,seed,done}){
  const s=summarizeTrials(cas,cond,seed,done);
  return {번호:cas.번호,장면:cas.장면,종류:cas.종류,공급자:PROVIDER,조건:cond,씨앗:seed,
    고쳐짐:s.고쳐짐===null?false:s.고쳐짐,바퀴수:s.rounds,받아들임수:s.accepted,되돌림수:s.reverted,
    되돌림_이유별:s.reasons,시작_일치율:s.startPct,마지막_일치율:s.lastPct,
    고친_명령이_정답_자리를_건드림:touchedGolden(s.acceptedCmds,cas),
    걸린_초:r3(s.걸린초),요청_토큰_합:s.tokReq,답_토큰_합:s.tokAns,
    오류:s.errors.length?s.errors[s.errors.length-1]:null};
}

/* ---------- 한 고리 ---------- */
async function runLoop({cas,cond,seed,tell}){
  const fp=trialsFile(cas.번호,cond,seed);
  fs.mkdirSync(TRIALS_DIR,{recursive:true});
  const done=readTrials(fp);
  if(done.length&&done[done.length-1].end===true)
    return {line:resultLine({cas,cond,seed,done}),skipped:true};

  let state=L.deep(cas.프로그램);
  let sc=L.score(state,cas.장면);
  let pct=sc.compiled?sc.full_match_pct:0;
  const startPct=r3(pct);
  let rounds=0,accepted=0,reverted=0,tokReq=0,tokAns=0;
  const reasons={},history=[],acceptedCmds=[],errors=[];
  const t0=Date.now();

  if(done.length){ // 중간에 끊긴 고리: 받아들인 명령을 다시 적용해 상태를 복원하고 이어 가기
    for(const ln of readTrials(fp)){
      if(ln.end===true)continue;
      rounds=Math.max(rounds,ln.round||0);
      tokReq+=ln.usage&&ln.usage.prompt_tokens||0;tokAns+=ln.usage&&ln.usage.completion_tokens||0;
      if(ln.오류)errors.push(ln.오류);
      if(ln.decided==='받아들임'){
        let s=state,okAll=true;
        for(const c of (ln.commands||[])){const r=L.apply(s,c);if(!r.ok){okAll=false;break;}s=r.state;}
        if(okAll){state=s;sc=L.score(state,cas.장면);pct=sc.compiled?sc.full_match_pct:0;accepted++;acceptedCmds.push(...(ln.commands||[]));}
      }else if(ln.decided==='되돌림'){reverted++;const k=ln.reason_kind||'기타';reasons[k]=(reasons[k]||0)+1;}
      history.push(ln.history_line||('바퀴 '+ln.round+' '+(ln.decided||'?')));
    }
  }

  const fpw=fs.openSync(fp,'a');
  const wline=o=>fs.writeSync(fpw,JSON.stringify(o)+'\n');
  try{
    for(;rounds<MAX_ROUNDS&&pct<100;){
      const rn=rounds+1;
      const {prompt,blocksBytes,stripped}=buildPrompt({cas,state,sc,cond,history});
      const tRound=Date.now();
      const ans=await askModel(prompt,seed);
      const line={round:rn,end:false,번호:cas.번호,조건:cond,씨앗:seed,공급자:PROVIDER,
        요청:{temperature:0.7,max_tokens:4096,seed,thinking:false},
        프롬프트:prompt,프롬프트_추정_토큰:estTokens(prompt),프롬프트_바이트:prompt.length,블록_바이트:blocksBytes,x좌표_제거:stripped||null,
        답:null,usage:null,commands:null,적용:[],score_before:r3(pct),score_after:null,
        decided:null,reason_kind:null,reason_detail:null,history_line:null,걸린_초:null,오류:null};
      const closeRound=()=>{
        line.걸린_초=r3((Date.now()-tRound)/1000);
        rounds=rn;history.push(line.history_line);wline(line);
        tell(`사례 ${cas.번호} ${cond} 씨앗${seed} 바퀴 ${rn}: ${line.decided}${line.reason_detail?' ('+String(line.reason_detail).slice(0,80)+')':''} ${line.score_after===null?line.score_before:line.score_after}% ${line.걸린_초}초`);
      };
      if(!ans.ok){
        line.오류=ans.error;line.decided='되돌림';line.reason_kind='요청 실패';line.reason_detail=ans.error;
        reverted++;reasons['요청 실패']=(reasons['요청 실패']||0)+1;errors.push(ans.error);
        line.history_line=`바퀴 ${rn}: 모델 요청 실패(${ans.error})`;
        closeRound();continue;
      }
      line.답=ans.content;line.답_사유=ans.reasoning||null;line.usage=ans.usage;line.finish=ans.finish;
      tokReq+=ans.usage.prompt_tokens??estTokens(prompt);
      tokAns+=ans.usage.completion_tokens??estTokens(ans.content);
      const ex=extractCommands(ans.content);
      if(!ex.ok||!ex.value.length){
        line.commands=ex.ok?ex.value:null;
        line.decided='되돌림';line.reason_kind='추출 실패';
        line.reason_detail=ex.ok?'빈 배열(시도 없음)':ex.reason;
        reverted++;reasons['추출 실패']=(reasons['추출 실패']||0)+1;
        line.history_line=`바퀴 ${rn}: ${line.reason_detail} - 답 앞조각 ${JSON.stringify(String(ans.content).slice(0,120))}`;
        closeRound();continue;
      }
      line.commands=ex.value;
      let cur=state,applyOk=true,failReason=null,sc2=null,pct2=null;
      for(const c of ex.value){
        const r=L.apply(cur,c);
        line.적용.push({명령:c,ok:r.ok,이유:r.ok?null:r.reason});
        if(!r.ok){applyOk=false;failReason='적용 실패: '+r.reason;break;}
        cur=r.state;
      }
      if(applyOk){
        sc2=L.score(cur,cas.장면);
        pct2=sc2.compiled?sc2.full_match_pct:0;
        line.score_after=r3(pct2);line.compiled_after=sc2.compiled;
        if(!sc2.compiled){applyOk=false;failReason='컴파일 실패: '+sc2.error;}
      }
      if(applyOk&&pct2>pct){
        state=cur;sc=sc2;pct=pct2;accepted++;acceptedCmds.push(...ex.value);
        line.decided='받아들임';line.reason_detail='일치율 '+r3(line.score_before)+' -> '+r3(pct);
        line.history_line=`바퀴 ${rn}: [${ex.value.map(c=>c.op+':'+(c.path||[]).join('/')).join(' , ')}] 받아들임 ${line.score_before}->${r3(pct)}%`;
      }else{
        const kind=failReason&&failReason.startsWith('적용')?'적용 실패':failReason&&failReason.startsWith('컴파일')?'컴파일 실패':'점수 안 오름';
        line.decided='되돌림';line.reason_kind=kind;
        line.reason_detail=failReason||('일치율 그대로/하락 '+r3(line.score_before)+' -> '+r3(pct2===null?line.score_before:pct2));
        reverted++;reasons[kind]=(reasons[kind]||0)+1;
        line.history_line=`바퀴 ${rn}: [${ex.value.map(c=>c.op+':'+(c.path||[]).join('/')).join(' , ')}] 되돌림(${kind}) ${line.reason_detail.length>140?line.reason_detail.slice(0,140)+'…':line.reason_detail}`;
      }
      closeRound();
    }
  } finally{
    fs.closeSync(fpw);
  }
  { // 고리가 끝났을 때(100% 또는 최대 바퀴)만 끝 표시를 찍는다. 예외로 죽으면 끝 표시 없이 남아 이어 받는다.
    const fin={end:true,번호:cas.번호,조건:cond,씨앗:seed,공급자:PROVIDER,
      고쳐짐:pct>=100,바퀴수:rounds,받아들임수:accepted,되돌림수:reverted,되돌림_이유별:reasons,
      시작_일치율:startPct,마지막_일치율:r3(pct),
      걸린_초:r3((Date.now()-t0)/1000),요청_토큰_합:tokReq,답_토큰_합:tokAns,
      오류:errors.length?errors[errors.length-1]:null};
    fs.appendFileSync(fp,JSON.stringify(fin)+'\n');
  }
  return {line:{번호:cas.번호,장면:cas.장면,종류:cas.종류,공급자:PROVIDER,조건:cond,씨앗:seed,
    고쳐짐:pct>=100,바퀴수:rounds,받아들임수:accepted,되돌림수:reverted,되돌림_이유별:reasons,
    시작_일치율:startPct,마지막_일치율:r3(pct),
    고친_명령이_정답_자리를_건드림:touchedGolden(acceptedCmds,cas),
    걸린_초:r3((Date.now()-t0)/1000),요청_토큰_합:tokReq,답_토큰_합:tokAns,
    오류:errors.length?errors[errors.length-1]:null}};
}
/* ---------- 갈래 실행 (--cases 범위: 이 프로세스에서 직접) ---------- */
async function runShard({numbers,conds,seeds,out}){
  fs.mkdirSync(path.dirname(out),{recursive:true});
  const prev=new Map(); // 이미 끝난 고리의 기존 결과 줄(같은 out 파일에 있으면 살린다)
  if(fs.existsSync(out))for(const x of readTrials(out))if(x&&x.번호)prev.set(`${x.번호}|${x.조건}|${x.씨앗}`,x);
  const rows=new Map(prev);
  const tell=s=>console.log(s);
  for(const n of numbers){
    const cas=loadCase(n);
    for(const cond of conds)for(const seed of seeds){
      const r=await runLoop({cas,cond,seed,tell});
      rows.set(`${n}|${cond}|${seed}`,r.line);
      if(r.skipped)tell(`사례 ${n} ${cond} 씨앗${seed}: 이미 끝남 -> 건너뜀 (기록 줄은 trials 에서 다시 만듦)`);
    }
  }
  const key=x=>[x.번호,CONDS.indexOf(x.조건),x.씨앗];
  const lines=[...rows.values()].sort((a,b)=>{const k1=key(a),k2=key(b);return k1[0]-k2[0]||k1[1]-k2[1]||k1[2]-k2[2];});
  fs.writeFileSync(out,lines.map(l=>JSON.stringify(l)).join('\n')+(lines.length?'\n':''));
  console.log(`갈래 끝: ${lines.length}줄 -> ${path.relative(ROOT,out)}`);
}

/* ---------- 몰아 돌리기: 30개를 8갈래로 나눠 각 프로세스(OMP_NUM_THREADS=1, HW_PIN_CMD)로 돌리고 합친다 ---------- */
function spawnShard(a,b,i){
  return new Promise(res=>{
    const part=path.join(OUT,`model_results.shard${i}.jsonl`);
    const args=['--cases='+a+'-'+b,'--out='+part];
    const log=fs.createWriteStream(path.join(OUT,`model_run_shard${i}.log`));
    const [cmd,...cmdArgs]=[...require('./hw_env.js').pin(),process.execPath,__filename,'run',...args];
    const child=spawn(cmd,cmdArgs,{cwd:ROOT,env:{...process.env,OMP_NUM_THREADS:'1'}});
    child.stdout.pipe(log);child.stderr.pipe(log);
    child.on('exit',code=>{log.end();res({i,a,b,part,code});});
    child.on('error',e=>{log.write(String(e));log.end();res({i,a,b,part,code:'spawn 실패: '+e.message});});
  });
}
async function runAll(){
  const nums=caseNumbers();
  if(nums.length!==30)console.log('경고: 사례 파일이 '+nums.length+'개입니다(기대 30개).');
  fs.mkdirSync(TRIALS_DIR,{recursive:true});
  const jobs=[];
  for(let i=0;i<N_WORKERS;i++){
    const a=Math.floor(i*nums.length/N_WORKERS),b=Math.floor((i+1)*nums.length/N_WORKERS);
    if(a>=b)continue;
    const slice=nums.slice(a,b);
    jobs.push(spawnShard(slice[0],slice[slice.length-1],i+1));
    console.log(`갈래 ${i+1}: 사례 ${slice[0]}-${slice[slice.length-1]} (${slice.length}개) -> model_results.shard${i+1}.jsonl`);
  }
  const doneJobs=await Promise.all(jobs);
  let bad=0;
  for(const j of doneJobs){console.log(`갈래 ${j.i} (${j.a}-${j.b}) 끝: 종료코드 ${j.code}`);if(j.code!==0)bad++;}
  // 합치기: 갈래 줄 + 끝난 trials 에서 결과 줄을 재계산해 (번호, 조건, 씨앗) 순으로 쓴다.
  const rows=new Map();
  for(const j of doneJobs)for(const x of readTrials(j.part))if(x&&x.번호)rows.set(`${x.번호}|${x.조건}|${x.씨앗}`,x);
  for(const n of nums){
    const cas=loadCase(n);
    for(const cond of CONDS)for(const seed of SEEDS){
      const k=`${n}|${cond}|${seed}`;
      const lines=readTrials(trialsFile(n,cond,seed));
      if(lines.length&&lines[lines.length-1].end===true&&!rows.has(k))
        rows.set(k,resultLine({cas,cond,seed,done:lines}));
    }
  }
  const key=x=>[x.번호,CONDS.indexOf(x.조건),x.씨앗];
  const lines=[...rows.values()].sort((a,b)=>{const k1=key(a),k2=key(b);return k1[0]-k2[0]||k1[1]-k2[1]||k1[2]-k2[2];});
  fs.writeFileSync(RESULTS,lines.map(l=>JSON.stringify(l)).join('\n')+(lines.length?'\n':''));
  console.log(`합침: ${lines.length}줄 -> ${path.relative(ROOT,RESULTS)} (기대 180줄)`);
  buildSummary();
  if(bad)process.exitCode=1;
}

/* ---------- 요약 ---------- */
function buildSummary(){
  if(!fs.existsSync(RESULTS)){console.log('model_results.jsonl 가 아직 없습니다.');return;}
  const rows=readTrials(RESULTS).filter(x=>x&&x.번호);
  const per={};
  for(const cond of CONDS){
    const rs=rows.filter(x=>x.조건===cond);
    const reasons={};
    for(const r of rs)for(const [k,v] of Object.entries(r.되돌림_이유별||{}))reasons[k]=(reasons[k]||0)+v;
    per[cond]={
      고쳐짐_개수:rs.filter(r=>r.고쳐짐).length,고쳐짐_분모:90,고쳐짐_시행:rs.length,
      평균_마지막_일치율:rs.length?r3(rs.reduce((s,r)=>s+(r.마지막_일치율||0),0)/rs.length):null,
      평균_바퀴수:rs.length?r3(rs.reduce((s,r)=>s+(r.바퀴수||0),0)/rs.length):null,
      되돌림_이유별_합계:reasons,
    };
  }
  const kinds={};
  for(const x of rows){
    kinds[x.종류]=kinds[x.종류]||{};
    kinds[x.종류][x.조건]=kinds[x.종류][x.조건]||{고쳐짐:0,시행:0};
    kinds[x.종류][x.조건].시행++;
    if(x.고쳐짐)kinds[x.종류][x.조건].고쳐짐++;
  }
  const sum={설명:'v15b 모델 고리기 고리 결과 요약. 기준선(v15a): 진단 이용 무작위 20/90, 진단 없는 무작위 1/90, 정답 명령 30/30. 공급자 m205 = 모델 서버의 '+MODEL,
    공급자:PROVIDER,모델:MODEL,조건:CONDS,씨앗:SEEDS,기록_줄:rows.length,조건별:per,종류별_고쳐짐:kinds};
  fs.writeFileSync(SUMMARY,JSON.stringify(sum,null,1)+'\n');
  console.log(`요약: ${path.relative(ROOT,SUMMARY)} (기록 ${rows.length}줄)`);
}

/* ---------- 시작 ---------- */
const argv=process.argv.slice(2);
const opt=p=>argv.find(a=>a.startsWith(p));
(async()=>{
  const cmd=argv[0];
  if(cmd==='summary'){buildSummary();return;}
  if(cmd!=='run'){console.log('사용법: node tools/repair_model.js run [--cases=1-4] [--cond=diag|score] [--seeds=1,2] [--out=파일] | summary');return;}
  const ca=opt('--cases='),oa=opt('--out='),co=opt('--cond='),se=opt('--seeds=');
  if(!ca&&!oa&&!co&&!se){await runAll();return;}
  let numbers=caseNumbers();
  if(ca){const [a,b]=ca.slice(8).split('-').map(Number);const set=new Set();for(let i=a;i<=(b||a);i++)set.add(i);numbers=numbers.filter(n=>set.has(n));}
  const conds=co?[co.slice(7)]:CONDS;
  const seeds=se?se.slice(8).split(',').map(Number):SEEDS;
  await runShard({numbers,conds,seeds,out:oa?path.resolve(oa.slice(6)):RESULTS});
})().catch(e=>{console.error('실행 오류:',e&&(e.stack||e.message)||e);process.exit(1);});

