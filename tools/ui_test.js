#!/usr/bin/env node
'use strict';
process.env.OMP_NUM_THREADS='2';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {spawn}=require('node:child_process'),H=require('../web/hwcore.js'),{run}=require('./run_node.js');
const HWCore=H;
const root=path.resolve(__dirname,'..'),out=path.join(root,'out');fs.mkdirSync(out,{recursive:true});
const offline = process.argv.includes('--offline');
const page = path.join(root, offline ? 'out/offline/index.html' : 'web/index.html');
const rows=[],errors=[];let chrome,ws,profile,seq=0;const pending=new Map();
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const record=(name,ok,detail='')=>{rows.push({name,ok,detail});console.log((ok===null?'미실행 ':ok?'통과 ':'실패 ')+name+(detail?' '+detail:''));};
function send(method,params={}) {return new Promise((resolve,reject)=>{const id=++seq;const t=setTimeout(()=>{pending.delete(id);reject(Error('CDP 시간 초과: '+method));},30000);pending.set(id,{resolve:v=>{clearTimeout(t);resolve(v);},reject});ws.send(JSON.stringify({id,method,params}));});}
async function evaluate(expression) {const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text+' '+JSON.stringify(r.exceptionDetails.exception));return r.result.value;}
async function afterPaint(){
  await evaluate('new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true))))');
}
async function click(selector){const p=await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.scrollIntoView();const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);await send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...p});await send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...p});}
async function until(expression,timeout=30000){const start=Date.now();while(Date.now()-start<timeout){if(await evaluate(expression))return;await pause(100);}throw Error('화면 준비 시간 초과: '+await evaluate('document.getElementById("status")?.textContent'));}
function bits(r){return Object.fromEntries(['cells','nextCells','outputs'].map(g=>[g,Object.fromEntries(Object.entries(r[g]).map(([k,v])=>[k,HWCore.hex(v)]))]));}
(async()=>{
try{
 if (offline && !fs.existsSync(page)) throw Error('먼저 node tools/prepare_offline.js <Blockly 배포 폴더>로 사본을 만드세요.');
 profile=fs.mkdtempSync(path.join(os.tmpdir(),'hwblocks-ui-'));
 chrome=spawn(findChrome(),['--no-sandbox','--disable-gpu','--remote-debugging-port=0','--user-data-dir='+profile,'--window-size=1600,1000','about:blank'],{stdio:['ignore','ignore','pipe']});
 let log='';const browserURL=await new Promise((resolve,reject)=>{const t=setTimeout(()=>reject(Error('크롬 시작 실패 '+log)),15000);chrome.on('error',reject);chrome.once('exit',(code,signal)=>{clearTimeout(t);reject(Error('크롬 시작 실패 code='+code+' signal='+signal+' '+log));});chrome.stderr.on('data',b=>{log+=b;const m=log.match(/DevTools listening on (ws:\/\/[^\s]+)/);if(m){clearTimeout(t);resolve(m[1]);}});});
 const origin=new URL(browserURL).origin.replace('ws:','http:');const targets=await(await fetch(origin+'/json/list')).json();
 ws=new WebSocket(targets[0].webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j;});
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id&&pending.has(m.id)){const p=pending.get(m.id);pending.delete(m.id);m.error?p.reject(Error(JSON.stringify(m.error))):p.resolve(m.result);}if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails);
   if(m.method==='Page.javascriptDialogOpening'){
     const ok=m.params.type==='confirm' && m.params.message.startsWith('현재 편집 내용을 새 회로로 바꿀까요?');
     if(!ok)errors.push(m.params.message);
     send('Page.handleJavaScriptDialog',{accept:ok}).catch(e=>errors.push(e.message));
   }
 };
 await send('Runtime.enable');await send('Page.enable');await send('Page.navigate',{url:require('node:url').pathToFileURL(page).href});
 await until('!!globalThis.HWApp');record('크롬에서 편집기 시작',true);
 assert.equal(await evaluate('HWApp.workspace.getAllBlocks(false).length===0 && !HWApp.program && document.querySelectorAll(".result:not([hidden])").length===0 && document.getElementById("run").disabled'),true);
 record('첫 화면은 예제 없이 빈 작업공간',true);
 async function dragBlock({x,y,endX,endY}){
   await send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,x,y});
   for(let i=1;i<=16;i++)await send('Input.dispatchMouseEvent',{
     type:'mouseMoved',button:'left',buttons:1,x:x+(endX-x)*i/16,y:y+(endY-y)*i/16
   });
   await send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',x:endX,y:endY});
 }
 const basics=await evaluate(`(()=>{
   const all=HWApp.workspace.getFlyout().getWorkspace().getTopBlocks(false);
   const get=t=>all.find(b=>b.type==='hw_'+t);
   return [!!get('start').nextConnection,!get('start').previousConnection,
     get('plus').getInputTargetBlock('A').isShadow(),get('minus').getInputTargetBlock('B').isShadow(),
     get('ifelse').getInput('COND').connection.getCheck(),!!get('ifelse').getInput('ELSE'),
     get('gt').getOutputShape()===HWApp.workspace.getRenderer().getConstants().SHAPES.HEXAGONAL];
 })()`);
 assert.deepEqual(basics,[true,true,true,true,['Boolean'],true,true]);
 record('깃발과 값 교체, 조건 모양과 두 갈래 명령',true);
 for(const [lesson,value] of [['score',6],['threshold',0],['sum',12]]){
   await click('#examples');
   await click('[data-lesson="'+lesson+'"]');
   await afterPaint();
   await evaluate('HWApp.load(Blockly.serialization.workspaces.save(HWApp.workspace))');
   await afterPaint();
   await until('!document.getElementById("run").disabled');
   await click('#run');
   assert.equal(await evaluate("HWApp.lastResult.outputs['결과']"),value);
   record('조립 예제 '+lesson+' 저장, 복원과 실행',true);
   await click('#back');
   await evaluate('HWApp.blank()');
   await afterPaint();
 }
 await click('#guide');
 await click('[data-guide="threshold"]');
 assert.equal(await evaluate('HWApp.workspace.getAllBlocks(false).length===0 && document.querySelector(".guide-demo svg").getBBox().width>0'),true);
 await click('[data-open-lesson="threshold"]');
 await afterPaint();
 await evaluate("HWApp.workspace.getAllBlocks(false).find(b=>b.type==='hw_gt').dispose(false)");
 await until('!HWApp.compilePending && document.getElementById("tick").disabled && !document.getElementById("run").disabled');
 await click('#run');
 await click('.fix-condition');
 assert.equal(await evaluate('!!document.querySelector("[data-block=gt]") && !document.querySelector("[data-block=plus]")'),true);
 await click('[data-block=gt]');
 await click('#m-close');
 await until('!HWApp.compilePending && !document.getElementById("tick").disabled');
 await click('#run');
 assert.equal(await evaluate("HWApp.lastResult.outputs['결과']"),0);
 await click('#back');
 await evaluate('HWApp.blank()');
 await afterPaint();
 record('사용법 미리보기와 비어 있는 조건 칸에 비교 연결',true);
 await click('#categories .switch-set');
 await afterPaint();
 await click('[data-first="hw_memory"]');
 assert.equal(await evaluate('HWApp.workspace.getFlyout().getWorkspace().getMetrics().viewTop>0 && HWApp.workspace.getAllBlocks(false).length===0'),true);
 await click('#categories .collapse');
 assert.equal(await evaluate('HWApp.workspace.getFlyout().isVisible()'),false);
 await click('[data-first="hw_input"]');
 assert.equal(await evaluate('HWApp.workspace.getFlyout().isVisible()'),true);
 record('분류 이동과 접기, 빈 작업판 유지',true);
 // Measure the actual sockets in the palette, independent of zoom or language.
 const shapes=await evaluate(`(()=>{
   const w=HWApp.workspace, all=w.getFlyout().getWorkspace().getTopBlocks(false);
   const pair=type=>{
     const b=all.find(t=>t.type===type);
     const a=b.getInput('A').connection, z=b.getInput('B').connection;
     return {inLine:a.x<z.x && Math.abs(a.y-z.y)<1,hexagon:b.getOutputShape()===w.getRenderer().getConstants().SHAPES.HEXAGONAL};
   };
   const loop=all.find(t=>t.type==='hw_loop');
   return [pair('hw_arithmetic'),pair('hw_decision'),Boolean(loop.getInput('DO').connection && loop.previousConnection && loop.nextConnection)];
 })()`);
 assert.deepEqual(shapes,[{inLine:true,hexagon:false},{inLine:true,hexagon:true},true]);
 record('계산과 비교의 가로 입력, 비교 육각형과 반복 연결',true);
 const source=await evaluate("(function(){const b=HWApp.workspace.getFlyout().getWorkspace().getTopBlocks(false).find(b=>b.type==='hw_output');const r=b.getSvgRoot().getBoundingClientRect();return {x:r.x+14,y:r.y+16}})()");
 await dragBlock({...source,endX:700,endY:300});
 await until('HWApp.workspace.getAllBlocks(false).length===1 && !HWApp.compilePending && !document.getElementById("compile").disabled');
 await pause(200);
 const drop=await evaluate('HWApp.workspace.getTopBlocks(false)[0].getSvgRoot().getBoundingClientRect().x');
 assert.ok(Math.abs(drop-686)<25,'첫 블록 위치 '+drop);
 assert.equal(await evaluate('document.getElementById("status").hidden'),true);
 await click('#compile');
 assert.equal(await evaluate('!document.getElementById("status").hidden && document.querySelectorAll(".result:not([hidden])").length===0'),true);
 await click('#m-undo');
 await until('HWApp.workspace.getAllBlocks(false).length===0 && !document.getElementById("m-redo").disabled');
 await click('#m-redo');
 await until('HWApp.workspace.getAllBlocks(false).length===1 && !HWApp.compilePending && document.getElementById("tick").disabled');
 await evaluate('HWApp.blank()');
 record('첫 블록 드래그 위치, 연결 안내, 마지막 블록 취소와 복원',true);
 // Round-trip existing workspaces, including fields hidden in the compact layout.
 await evaluate(`(()=>{
   const n=VALUE=>({type:'hw_number',fields:{VALUE}});
   const sum={type:'hw_arithmetic',fields:{MODE:'add'},extraState:{mode:'add'},inputs:{A:{block:n(7)},B:{block:n(5)}}};
   const cond={type:'hw_decision',fields:{MODE:'>',EPSILON:'0.125'},extraState:{mode:'>'},inputs:{A:{block:sum},B:{block:n(10)}}};
   const output={type:'hw_output',fields:{NAME:'검사'},inputs:{VALUE:{block:cond}}};
   HWApp.load({blocks:{languageVersion:0,blocks:[output]}});
   HWApp.load(Blockly.serialization.workspaces.save(HWApp.workspace));
 })()`);
 await afterPaint();
 await until('!HWApp.compilePending && !document.getElementById("run").disabled && !document.getElementById("tick").disabled');
 await click('#run');
 await until('HWApp.position===1 && !!HWApp.lastResult',3000);
 assert.equal(await evaluate('HWApp.lastResult.outputs["검사"]'),1);
 assert.equal(await evaluate('HWApp.workspace.getAllBlocks(false).find(b=>b.type==="hw_decision").getFieldValue("EPSILON")'),'0.125');
 await click('#back');
 await evaluate('HWApp.blank()');
 record('기존 중첩 수식과 비교 허용 폭 저장 및 재실행',true);
 async function example(name){
   await afterPaint();
   await click('#m-project');
   await afterPaint();
   await click('[data-load="'+name+'"]');
   await until('HWApp.workspace.getTopBlocks(false).length>0 && !document.getElementById("compile").disabled');
 }
 for(const name of ['toggle','counter','table','duel','duel_approx','connect4']){
   await example(name);
   assert.equal(await evaluate('document.querySelectorAll(".result:not([hidden])").length'),0);
   await click('#compile');
   assert.equal(await evaluate('!document.getElementById("compiled").hidden && document.getElementById("executed").hidden && HWApp.position===0'),true);
   record(name+' 컴파일 결과만 보기',true);
   const data=name==='connect4'?require('./block_state.js').compileState(JSON.parse(fs.readFileSync(path.join(root,'examples/connect4_blocks.json'),'utf8')),JSON.parse(fs.readFileSync(path.join(root,'examples/connect4.json'),'utf8')).inputs):JSON.parse(fs.readFileSync(path.join(root,'examples',name+'.json'),'utf8')),expected=run(data);
   assert.deepEqual(await evaluate('HWCore.statistics(HWApp.program)'),expected.statistics);record(name+' 예제 버튼과 망 통계',true);if(name==='connect4'){assert.equal(await evaluate('HWApp.workspace.getAllBlocks(false).length'),require('./count_blocks.js')(JSON.parse(fs.readFileSync(path.join(root,'examples/connect4_blocks.json')))));assert.equal(await evaluate('JSON.stringify(HWCore.statistics(HWCore.compile(HWBlocks.toCircuit(HWApp.workspace)))) === JSON.stringify(HWCore.statistics(HWApp.program))'),true);record('사목 블록판 열기 -> 망 통계가 node 결과와 같음',true);}
   await click('#run');assert.deepEqual(await evaluate('('+bits.toString()+')(HWApp.lastResult)'),expected.ticks[0].bits);record(name+' 한 틱 비트',true);
   await evaluate('document.getElementById("n").value=9');await click('#ticks');assert.deepEqual(await evaluate('('+bits.toString()+')(HWApp.lastResult)'),expected.ticks[9].bits);record(name+' N틱 비트',true);
   await click('#reset');assert.equal(await evaluate('HWApp.position'),0);await click('#tick');assert.deepEqual(await evaluate('('+bits.toString()+')(HWApp.lastResult)'),expected.ticks[0].bits);record(name+' 처음으로 후 재실행 비트',true);
   await evaluate('globalThis.uiOriginal=JSON.stringify(HWApp.circuit);globalThis.uiSaved=null;globalThis.uiCreateURL ||= URL.createObjectURL.bind(URL);URL.createObjectURL=blob=>{globalThis.uiSaved=blob;return uiCreateURL(blob);}');
   await click('#m-menu');await click(name==='connect4'?'[data-action="save-blocks"]':'[data-action="save"]');const saved=await evaluate('uiSaved.text()');fs.writeFileSync(path.join(out,'ui.saved.json'),saved);
   const doc=await send('DOM.getDocument');const upload=await send('DOM.querySelector',{nodeId:doc.root.nodeId,selector:'#upload'});await send('DOM.setFileInputFiles',{nodeId:upload.nodeId,files:[path.join(out,'ui.saved.json')]});
   await until('document.getElementById("upload").value === ""');assert.equal(await evaluate('document.getElementById("tick").disabled'),false);if(name==='connect4')assert.deepEqual(await evaluate('HWCore.statistics(HWApp.program)'),expected.statistics);else assert.equal(await evaluate('JSON.stringify(HWApp.circuit)===uiOriginal'),true);record(name+' 저장 Blob과 파일 불러오기 왕복',true);
 }
 const learnedFile=path.join(root,'connections/state_linear_input_11.circuit.json');
 const learnedDoc=await send('DOM.getDocument'),learnedUpload=await send('DOM.querySelector',{nodeId:learnedDoc.root.nodeId,selector:'#upload'});
 await send('DOM.setFileInputFiles',{nodeId:learnedUpload.nodeId,files:[learnedFile]});
 await until('document.getElementById("upload").value === "" && !!document.querySelector(".learned-connection")');
 assert.equal(await evaluate('HWCore.statistics(HWApp.program).learnedConnections'),1);
 assert.equal(await evaluate('document.querySelector(".learned-connection").title.includes("학습으로 맞춘 연결 - 일치율 100.00%")'),true);
 assert.equal(await evaluate('HWApp.workspace.getCanvas().querySelector("[data-auto-connection] rect").getAttribute("stroke")==="#9b4fb0"'),true);
 record('학습 연결 불러오기 -> 근사 통계, 보라 점선, 시험 성적 툴팁',true);
 await evaluate(`(()=>{HWApp.workspace.clear();const category=HWApp.workspace.getToolbox().getToolboxItems().find(i=>i.getName()==='라이브러리 / 논리와 비교');HWApp.workspace.getToolbox().setSelectedItem(category);})()`);
 await until('HWApp.workspace.getAllBlocks(false).length === 0 && HWApp.circuit.parts.length === 0 && !HWApp.compilePending && !document.getElementById("tick").disabled');
 await evaluate('globalThis.uiBeforeLibraryProgram=HWApp.program');
 const drag=await evaluate(`(()=>{const b=HWApp.workspace.getFlyout().getWorkspace().getTopBlocks(false)[0],r=b.getSvgRoot().getBoundingClientRect(),editor=document.getElementById('blockly').getBoundingClientRect();return {x:r.x+35,y:r.y+20,endX:editor.x+600,endY:editor.y+230};})()`);
 await dragBlock(drag);
 await until('HWApp.workspace.getAllBlocks(false).some(b=>b.type==="hw_function") && HWApp.program !== uiBeforeLibraryProgram && !HWApp.compilePending && !document.getElementById("tick").disabled');assert.equal(await evaluate('HWApp.workspace.getAllBlocks(false).filter(b=>b.type==="hw_function").length'),1);assert.deepEqual(await evaluate('HWCore.statistics(HWApp.program)'),await evaluate('HWCore.statistics(HWCore.compile(HWBlocks.toCircuit(HWApp.workspace)))'));record('라이브러리에서 끌어다 놓기 -> 망 통계',true);
 await evaluate('document.getElementById("preset").value="board6x7"');await evaluate('document.getElementById("apply-preset").click()');await until('HWApp.program.cells.filter(c=>c.policy===1).length===42');assert.equal(await evaluate('document.querySelectorAll("#inputs input").length'),42);record('프리셋 고르기 -> 입력 칸 생성',true);
 await evaluate(`(()=>{
 const w=HWApp.workspace;w.clear();
 const number=v=>{const b=w.newBlock('hw_number');b.setFieldValue(v,'VALUE');b.initSvg();b.render();return b;};
 const out=w.newBlock('hw_output');out.setFieldValue('새 계산','NAME');out.initSvg();out.render();
 const calc=w.newBlock('hw_arithmetic');calc.setFieldValue('max','MODE');calc.initSvg();calc.render();
 calc.getInput('A').connection.connect(number(-3).outputConnection);calc.getInput('B').connection.connect(number(2).outputConnection);out.getInput('VALUE').connection.connect(calc.outputConnection);
 globalThis.uiCalc=calc;
 })()`);
 await until('!document.getElementById("tick").disabled && HWApp.circuit?.outputs?.[0]?.name === "새 계산"');await click('#run');assert.equal(await evaluate('HWApp.lastResult.outputs["새 계산"]'),2);record('코드로 만든 새 블록 연결과 망 실행',true);
 await click('#back');
 await evaluate('uiCalc.getInput("B").connection.disconnect()');await until('document.getElementById("tick").disabled && /비어/.test(document.getElementById("status").textContent)');assert.equal(await evaluate('uiCalc.getIcons().some(i=>i instanceof Blockly.icons.WarningIcon)'),true);record('빈 연결의 해당 블록 경고와 상태줄',true);
 await evaluate(`uiCalc.setFieldValue('divide','MODE');uiCalc.getInput('A').connection.connect((()=>{const b=HWApp.workspace.newBlock('hw_number');b.setFieldValue(8,'VALUE');b.initSvg();b.render();return b;})().outputConnection);uiCalc.setFieldValue(3,'DIVISOR')`);
 await until('document.getElementById("status").textContent.includes("거듭제곱")');assert.equal(await evaluate('uiCalc.getIcons().some(i=>i instanceof Blockly.icons.WarningIcon)'),true);record('잘못된 나눗수의 블록 경고와 이유',true);
 await evaluate(`document.querySelector('[data-example="duel"]').click()`);assert.equal(await evaluate('!!document.querySelector("#layers svg rect")'),true);record('층 SVG 그림',true);
 const screenshot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(out,'ui.png'),Buffer.from(screenshot.data,'base64'));
 // 모바일에서 버튼 중심이 캔버스에 가리는 회귀도 실제 터치로 확인한다.
 await example('toggle');
 await send('Emulation.setTouchEmulationEnabled',{enabled:true});
 const viewport=async(width,height)=>{
   await send('Emulation.setDeviceMetricsOverride',{width,height,mobile:true,deviceScaleFactor:1});
   // Viewport metrics change before matchMedia retires the desktop flyout.
   await until('innerWidth==='+width+' && innerHeight==='+height+' && document.getElementById("categories").hidden');
   await afterPaint();
 };
 async function tap(selector) {
   const point=await evaluate(`(()=>{
     const e=document.querySelector(${JSON.stringify(selector)});
     const r=e.getBoundingClientRect(), x=r.x+r.width/2, y=r.y+r.height/2;
     if(!e.contains(document.elementFromPoint(x,y)))throw Error("터치가 가려졌습니다. "+e.id);
     return {x,y};
   })()`);
   await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
   await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
   await pause(100);
 }
 for(const [width,height] of [[320,568],[390,844],[915,412]]) {
   await viewport(width,height);
   if(await evaluate('!document.querySelector("#m-board").hidden'))await tap('#m-board');
   await tap('#mobile-toolbox-btn');
   await until('document.querySelector("#m-sheet[open] input[type=search]") !== null');
   assert.equal(await evaluate('document.querySelectorAll(".quick-blocks .block-sample").length===6 && [...document.querySelectorAll(".quick-blocks .block-sample")].every(e=>e.getBBox().width>0 && e.getBoundingClientRect().width<=e.parentElement.clientWidth+1)'),true);
   await tap('#m-close');
   await tap('#m-list');
   await tap('[data-tab="1"]');
   await tap('[data-tab="2"]');
   assert.equal(await evaluate('HWApp.position'),1);
   await tap('#reset');
   await tap('[data-tab="0"]');
   assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'),true);
   record('모바일 '+width+'×'+height+' 캔버스와 블록 추가, 결과 화면 전환과 실행',true);
 }
 await viewport(390,844);
 const oldCount=await evaluate('HWApp.workspace.getAllBlocks(false).length');
 await until('!!document.querySelector("#m-outline .node")');
 await tap('.node-row');
 await until('document.querySelector("#m-sheet[open] form input") !== null');
 await tap('#m-close');
 await tap('#mobile-toolbox-btn');
 await evaluate("const search = document.querySelector('#m-sheet input[type=search]');search.value='숫자';search.dispatchEvent(new Event('input'))");
 await tap('#m-sheet .choice');
 await until('document.querySelector("#m-sheet form input[type=number]") !== null');
 await tap('#m-close');
 await tap('#m-undo');
 await until('!HWApp.compilePending && HWApp.workspace.getAllBlocks(false).length === '+oldCount);
 record('모바일 속성 편집, 숫자 블록 검색과 추가 취소',true);
 assert.equal(errors.length,0);record('브라우저 미처리 예외',true);
}catch(e){record('화면 자동 시험',/크롬 시작 실패/.test(String(e))?null:false,e.stack||String(e));
 const expected=['학습 연결 불러오기 -> 근사 통계, 보라 점선, 시험 성적 툴팁','라이브러리에서 끌어다 놓기 -> 망 통계','프리셋 고르기 -> 입력 칸 생성','크롬에서 편집기 시작','사목 블록판 열기 -> 망 통계가 node 결과와 같음',...['toggle','counter','table','duel','duel_approx','connect4'].flatMap(n=>[n+' 예제 버튼과 망 통계',n+' 한 틱 비트',n+' N틱 비트',n+' 처음으로 후 재실행 비트',n+' 저장 Blob과 파일 불러오기 왕복']), '코드로 만든 새 블록 연결과 망 실행','빈 연결의 해당 블록 경고와 상태줄','잘못된 나눗수의 블록 경고와 이유','층 SVG 그림','브라우저 미처리 예외'];
 for(const name of expected) if(!rows.some(r=>r.name===name)) rows.push({name,ok:null,detail:'앞 단계 실패로 미실행'});
 process.exitCode=1;}

finally{
 fs.writeFileSync(path.join(out,'ui.summary.json'),JSON.stringify({rows,errors},null,2));
 const safe=s=>s.replace(/\|/g,'/').replace(/\n/g,' ');
 fs.writeFileSync(path.join(root,'docs/UI_TEST.md'),'# 화면 자동 시험\n\nNode 22 내장 WebSocket과 원격 디버깅으로 지정된 화면 없는 크롬을 조작하는 시험입니다. 실제 실행 여부는 아래 표에 적습니다. 패키지 설치 없음.\n\n| 항목 | 결과 | 설명 |\n|---|---|---|\n'+rows.map(r=>`| ${safe(r.name)} | ${r.ok===null?'미실행':r.ok?'통과':'실패'} | ${safe(r.detail)} |`).join('\n')+'\n\n재현: `OMP_NUM_THREADS=2 tools/ui_test.sh' + (offline ? ' --offline' : '') + '`\n\n시험이 실행되면 실제 마우스 이벤트로 버튼을 누르고, 저장 Blob을 파일로 쓴 뒤 실제 파일 입력에 넣습니다. 결과의 현재 칸, 다음 칸, 출력 비트를 Node 실행과 대조합니다. `out/ui.png`와 `out/ui.summary.json`에 화면 및 결과를 남깁니다. 시작 실패 때는 화면 파일이 생기지 않습니다. ' + (offline ? '오프라인 사본을 사용했습니다.' : 'Blockly CDN 접근이 필요합니다.') + '\n');
 if(ws && ws.readyState===WebSocket.OPEN){try{await send('Browser.close');}catch{}ws.close();} if(chrome && chrome.exitCode===null && chrome.signalCode===null)await Promise.race([new Promise(r=>chrome.once('exit',r)),pause(2000)]); if(profile)fs.rmSync(profile,{recursive:true,force:true,maxRetries:3,retryDelay:100});
}
})();

// 크롬 찾기: HW_CHROME > 플레이라이트 받은 헤드리스 셸(리눅스·맥) > 설치된 크롬
function findChrome(){
  const fs=require('fs'),path=require('path'),os=require('os');
  if(process.env.HW_CHROME)return process.env.HW_CHROME;
  const cands=[];
  for(const base of [path.join(os.homedir(),'.cache/ms-playwright'),path.join(os.homedir(),'Library/Caches/ms-playwright')]){
    let ds=[];try{ds=fs.readdirSync(base).filter(d=>d.startsWith('chromium_headless_shell-')).sort().reverse();}catch(e){}
    for(const d of ds)for(const sub of ['chrome-headless-shell-linux64','chrome-headless-shell-mac-arm64','chrome-headless-shell-mac-x64'])cands.push(path.join(base,d,sub,'chrome-headless-shell'));
  }
  cands.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser');
  const hit=cands.find(p=>{try{fs.accessSync(p,fs.constants.X_OK);return true;}catch(e){return false;}});
  if(!hit){console.error('크롬을 찾지 못했습니다. HW_CHROME=/경로/chrome 으로 알려 주세요.');process.exit(2);}
  return hit;
}
