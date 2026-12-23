'use strict';
const store=require('./lib_store.js'),fs=require('node:fs'),path=require('node:path'),H=require('../web/hwcore.js'),B=require('./block_state.js'),{rule}=require('./library_rules.js');
const b=(type,fields={},kids={},extraState)=>({type,fields,inputs:Object.fromEntries(Object.entries(kids).map(([k,v])=>[k,{block:v}])),...(extraState?{extraState}:{})});
const n=VALUE=>b('hw_number',{VALUE}),arg=NAME=>b('hw_arg',{NAME}),int=(min,max)=>({kind:'int',min,max}),bool={kind:'bool'},real=(min,max)=>({kind:'real',min,max}),index=n=>({kind:'index',n});
const dec=(MODE,A,B,C)=>b('hw_decision',{MODE,EPSILON:''},{A,...(B?{B}:{}),...(C?{C}:{})},{mode:MODE});
const ar=(MODE,A,B,extra={})=>b('hw_arithmetic',{MODE,...extra},{A,...(B?{B}:{})},{mode:MODE});
const many=(MODE,vs)=>b('hw_many',{MODE},Object.fromEntries(vs.map((v,i)=>['V'+i,v])),{count:vs.length});
const vector=vs=>b('hw_vector',{},Object.fromEntries(vs.map((v,i)=>['V'+i,v])),{count:vs.length});
const sum=vs=>vs.reduce((a,x)=>ar('add',a,x),n(0));
const call=(NAME,vs)=>b('hw_call',{NAME},Object.fromEntries(vs.map((v,i)=>['V'+i,v])),{count:vs.length});
const mem=(NAME,MAX,NEXT)=>b('hw_memory',{NAME,MIN:0,MAX,INITIAL:0,INTEGER:'TRUE',GRID:''},NEXT?{NEXT}:{});
const items=[];
function add(id,category,name,description,inputs,output,value,extra={}){const params=inputs.map((_,i)=>'x'+i);const definition=b('hw_function',{NAME:name,PARAMS:params.join(',')},{VALUE:value},{libraryId:id,ports:{inputs,output},...extra});const item={id,category,name,description,ports:{inputs,output},definition};items.push(item);return item;}
const x=i=>arg('x'+i),xs=n=>Array.from({length:n},(_,i)=>x(i));
add('in_range','logic','범위 안인가','아래와 위를 포함해 범위 안인지 봅니다.',[int(-8,8),int(-8,8),int(-8,8)],bool,dec('and',dec('>=',x(0),x(1)),dec('>=',x(2),x(0))));
add('count_equal','logic','같은 것 세기','앞 네 값 중 마지막 값과 같은 개수입니다.',Array(5).fill(int(-2,2)),int(0,4),sum(xs(4).map(v=>dec('==',v,x(4)))));
add('first_true','logic','처음 참인 번호','네 조건 중 처음 참인 번호, 없으면 -1입니다.',Array(4).fill(bool),int(-1,3),many('first',xs(4)));
let best=x(0),pos=n(0);for(let i=1;i<4;i++){const c=dec('>',x(i),best);pos=dec('select',n(i),pos,c);best=ar('max',best,x(i));}
add('argmax','logic','가장 큰 값의 번호','같은 크기이면 작은 번호를 고릅니다.',Array(4).fill(int(-4,4)),index(4),pos);
add('toggle','state','토글','1이 들어올 때마다 켜짐을 바꿉니다.',[bool],bool,mem('켜짐',1,dec('select',dec('not',mem('켜짐',1)),mem('켜짐',1),x(0))));
const limitSpec={...int(0,16),default:5};
const counterNext=ar('min',ar('add',mem('횟수',16),x(0)),x(1));
add('counter','state','카운터 상한','켜진 틱마다 하나씩 늘리고 상한(두 번째 입력)에서 멈춥니다. 상한을 낮추면 그 틱에 바로 새 상한으로 내려가고, 다시 올려도 내려간 값부터 셉니다.',[bool,limitSpec],int(0,16),ar('min',ar('add',mem('횟수',16,counterNext),x(0)),x(1)));
const timerSpec={...int(0,16),default:4};
const next=dec('select',x(1),ar('clamp',ar('subtract',mem('남은 틱',16),n(1)),null,{LOW:0,HIGH:16}),x(0));
add('cooldown','state','쿨다운 타이머','신호를 받은 틱부터 지정한 틱 수 동안 1입니다.',[bool,timerSpec],bool,dec('>',dec('select',x(1),ar('clamp',ar('subtract',mem('남은 틱',16,next),n(1)),null,{LOW:0,HIGH:16}),x(0)),n(0)));
// 기억 블록은 현재값을 읽으므로 토글은 다음 식을 직접 출력한다.
items.find(i=>i.id==='toggle').definition.inputs.VALUE.block=dec('select',dec('not',mem('켜짐',1)),mem('켜짐',1,dec('select',dec('not',mem('켜짐',1)),mem('켜짐',1),x(0))),x(0));
add('rising','state','상승 순간 잡기','0에서 1로 바뀐 틱에만 1입니다.',[bool],bool,dec('and',x(0),dec('not',mem('이전',1,x(0)))));
let bottom=n(-1);for(let r=0;r<6;r++)bottom=dec('select',n(r),bottom,dec('==',x(r),n(0)));
add('bottom_empty','board','열의 바닥 빈칸','여섯 칸 중 가장 아래 빈칸의 행, 없으면 -1입니다.',Array(6).fill(int(-1,1)),int(-1,5),bottom);
add('window_three','board','네 칸 창문 검사','내 돌 3개와 빈칸 1개가 있는지 봅니다.',Array(4).fill(int(-1,1)),bool,dec('and',dec('==',sum(xs(4).map(v=>dec('==',v,n(1)))),n(3)),dec('==',sum(xs(4).map(v=>dec('==',v,n(0)))),n(1))));
// v6의 실제 블록 규칙을 부품 내부 지역 이름과 정의로 옮긴다.
const old=JSON.parse(fs.readFileSync('tools/fixtures/connect4_v6.json','utf8'));const tops=old.blocks.blocks;
function rewrite(v){if(!v||typeof v!=='object')return v;if(v.type==='hw_cell')return arg('x'+(Number(v.fields.I)*7+Number(v.fields.J)));return Object.fromEntries(Object.entries(v).map(([k,z])=>[k,Array.isArray(z)?z.map(rewrite):typeof z==='object'?rewrite(z):z]));}
// 좌표가 동적인 칸 읽기는 42개 매개를 읽는 표로 바꾼다.
function cells(v){if(!v||typeof v!=='object')return v;if(v.type==='hw_cell'){const vs=xs(42);return b('hw_table',{}, {INDEX:b('hw_integer',{EXPR:'('+v.fields.I+')*7+'+v.fields.J}),...Object.fromEntries(vs.map((z,i)=>['V'+i,z]))},{count:42});}return Object.fromEntries(Object.entries(v).map(([k,z])=>[k,Array.isArray(z)?z.map(cells):typeof z==='object'?cells(z):z]));}
let setup=tops.slice(1,-1).filter(v=>v.type!=='hw_function').map(cells);
// 바닥 검사만 정적으로 펼쳐 역방향 목록과 빈 범위를 혼동하지 않게 한다.
const get=(NAME,r,c)=>b('hw_get',{NAME,DIM:'2',I:String(r),J:String(c)});
const bottomPart=items.find(i=>i.id==='bottom_empty');
const land=[];for(let c=0;c<7;c++)land.push(b('hw_let',{NAME:'바닥',DIM:'1',I:String(c),J:'0'},{VALUE:call(bottomPart.name,Array.from({length:6},(_,r)=>x(r*7+c)))}));
for(let r=0;r<6;r++)for(let c=0;c<7;c++)land.push(b('hw_let',{NAME:'착지',DIM:'2',I:String(r),J:String(c)},{VALUE:dec('==',b('hw_get',{NAME:'바닥',DIM:'1',I:String(c),J:'0'}),n(r))}));
setup.splice(1,1,...land);for(let i=0;i<setup.length-1;i++)setup[i].next={block:setup[i+1]};
const defs=[bottomPart.definition,...tops.filter(v=>v.type==='hw_function')];
add('connect4_move','board','한 수 이기기 막기 열','판은 6행 7열 42칸을 맨 위 줄부터 왼쪽에서 오른쪽으로 넣습니다(칸 = 행x7+열, 행 0이 맨 위). 돌은 그 열의 가장 아래 빈칸에 놓입니다. 돌 -1을 놓으면 바로 네 개가 이어지는 열을 먼저 고르고, 없으면 돌 1이 바로 네 개가 되는 열(막을 자리)을 고르며, 둘 다 없으면 -1입니다. 여러 열이면 왼쪽 열입니다.',Array(42).fill(int(-1,1)),int(-1,6),tops.at(-1).inputs.VALUE.block,{setup:setup[0],definitions:defs});
add('distance','motion','거리 판단','0.25 이하는 가깝다 0, 0.5 이하는 중간 1, 나머지는 멀다 2입니다.',[real(0,1)],index(3),dec('select',n(0),dec('select',n(1),n(2),dec('>=',n(0.5),x(0))),dec('>=',n(0.25),x(0))));
add('direction_index','motion','방향 원핫에서 번호','네 방향 중 켜진 칸의 번호입니다.',[{kind:'onehot',n:4}],index(4),b('hw_port',{SPEC:JSON.stringify(index(4)),MANUAL:'TRUE'},{VALUE:x(0)}));
add('index_direction','motion','번호에서 방향 원핫','0부터 3까지 번호를 네 방향 원핫으로 바꿉니다.',[index(4)],{kind:'onehot',n:4},vector(Array.from({length:4},(_,i)=>dec('==',x(0),n(i)))));
// v18 라이브러리 넓히기(12-05 작업자, docs/LIBRARY_PLAN_1205.md): 셈 6 · 기억 7 · 판 7 · 움직임 5
const memr=(NAME,MIN,MAX,NEXT)=>b('hw_memory',{NAME,MIN,MAX,INITIAL:0,INTEGER:'TRUE',GRID:''},NEXT?{NEXT}:{});
const absv=v=>ar('abs',v);
const sub=(a,c)=>ar('subtract',a,c);
add('abs','math','절댓값','음수면 부호를 뗀 값입니다.',[int(-8,8)],int(0,8),ar('clamp',absv(x(0)),null,{LOW:0,HIGH:8}));
add('sign','math','부호','양수 1, 0은 0, 음수 -1입니다.',[int(-8,8)],int(-1,1),dec('select',n(1),dec('select',n(-1),n(0),dec('>',n(0),x(0))),dec('>',x(0),n(0))));
add('bucket','math','네 칸 구간 번호','0부터 15를 네 칸씩 나눈 번호 0부터 3입니다.',[int(0,15)],int(0,3),sum([4,8,12].map(k=>dec('>=',x(0),n(k)))));
add('near','math','가까운가','두 값의 차이가 허용폭 이하인지 봅니다.',[int(-8,8),int(-8,8),{...int(0,4),default:1}],bool,dec('>=',x(2),absv(sub(x(0),x(1)))));
add('mean4','math','네 값 평균','네 정수의 평균입니다.',Array(4).fill(int(-4,4)),real(-4,4),ar('scale',sum(xs(4)),null,{SCALE:0.25}));
add('step_toward','math','한 걸음 다가가기','현재 값을 목표 쪽으로 최대 걸음만큼 옮깁니다.',[int(-8,8),int(-8,8),{...int(0,4),default:1}],int(-8,8),ar('clamp',ar('add',x(0),ar('max',sub(n(0),x(2)),ar('min',x(2),sub(x(1),x(0))))),null,{LOW:-8,HIGH:8}));
add('falling','state','하강 순간 잡기','1에서 0으로 바뀐 틱에만 1입니다.',[bool],bool,dec('and',dec('not',x(0)),mem('이전',1,x(0))));
add('changed','state','바뀐 순간','앞 틱과 값이 다르면 1입니다. 처음 앞 값은 0입니다.',[int(-4,4)],bool,dec('not',dec('==',x(0),memr('이전',-4,4,x(0)))));
const latchExpr=m=>dec('select',n(1),dec('select',n(0),m,x(1)),x(0));
add('latch','state','켜고 끄기 기억','켜기가 오면 1, 끄기가 오면 0을 기억합니다. 둘 다 오면 켜기가 이깁니다.',[bool,bool],bool,latchExpr(mem('켜짐',1,latchExpr(mem('켜짐',1)))));
const holdExpr=m=>dec('select',ar('min',ar('add',m,n(1)),n(16)),n(0),x(0));
add('hold_timer','state','계속 눌림 타이머','입력이 연속으로 켜진 틱 수(최대 16)가 지정값 이상이면 1입니다. 입력이 꺼진 틱은 지정값과 상관없이 0이고 수도 0으로 돌아갑니다. 지정값이 0이나 1이면 켜진 틱마다 1입니다.',[bool,{...int(0,16),default:3}],bool,dec('and',x(0),dec('>=',holdExpr(mem('연속',16,holdExpr(mem('연속',16)))),x(1))));
const peakExpr=m=>dec('select',n(0),ar('max',m,x(0)),x(1));
add('peak','state','최고값 기억','지금까지 가장 큰 값을 기억하고 초기화가 오면 0으로 돌아갑니다.',[int(0,8),bool],int(0,8),peakExpr(mem('최고',8,peakExpr(mem('최고',8)))));
add('delay2','state','두 틱 전 값','두 틱 전에 들어온 값입니다. 처음 두 틱은 0입니다.',[int(0,8)],int(0,8),mem('두틱전',8,mem('한틱전',8,x(0))));
add('recent_count','state','최근 세 틱 켜진 수','이번 틱을 포함한 최근 세 틱에서 켜진 횟수입니다.',[bool],int(0,3),sum([x(0),mem('한틱전',1,x(0)),mem('두틱전',1,mem('한틱전',1))]));
let low=x(0),lpos=n(0);for(let i=1;i<4;i++){const c=dec('>',low,x(i));lpos=dec('select',n(i),lpos,c);low=ar('min',low,x(i));}
add('argmin','board','가장 작은 값의 번호','같은 크기이면 작은 번호를 고릅니다.',Array(4).fill(int(-4,4)),index(4),lpos);
add('count_at_least','board','기준 이상 세기','앞 네 값 중 마지막 기준값 이상인 개수입니다.',[...Array(4).fill(int(0,8)),{...int(0,8),default:4}],int(0,4),sum(xs(4).map(v=>dec('>=',v,x(4)))));
add('neighbors8','board','이웃 내 돌 세기','가운데 칸을 둘러싼 여덟 칸 값 중 내 돌 1의 개수입니다.',Array(8).fill(int(-1,1)),int(0,8),sum(xs(8).map(v=>dec('==',v,n(1)))));
add('row_full','board','줄 꽉 참','여섯 칸이 모두 차 있으면 1입니다.',Array(6).fill(bool),bool,many('and',xs(6)));
let above=n(0),holes=[];for(let r=0;r<6;r++){holes.push(dec('and',above,dec('not',x(r))));above=dec('or',above,x(r));}
add('holes','board','열의 구멍 수','위에서 아래로 여섯 칸 중 찬 칸 아래에 있는 빈칸 수입니다.',Array(6).fill(bool),int(0,5),ar('clamp',sum(holes),null,{LOW:0,HIGH:5}));
let hgt=n(0);for(let r=5;r>=0;r--)hgt=dec('select',n(6-r),hgt,x(r));
add('column_height','board','열 높이','위에서 아래로 여섯 칸 중 가장 위 찬 칸까지의 높이, 비면 0입니다.',Array(6).fill(bool),int(0,6),hgt);
add('overlap','board','네모 겹침','두 네모의 가로 구간과 세로 구간이 모두 겹치면 1입니다. 입력은 a가로 시작·끝, b가로 시작·끝, a세로 시작·끝, b세로 시작·끝입니다. 끝 칸도 포함해 경계가 닿기만 해도 겹침입니다. 시작이 끝보다 큰 구간은 바로잡지 않고 (a시작 <= b끝 그리고 b시작 <= a끝) 식 그대로 따집니다.',Array(8).fill(int(0,8)),bool,many('and',[dec('>=',x(3),x(0)),dec('>=',x(1),x(2)),dec('>=',x(7),x(4)),dec('>=',x(5),x(6))]));
const towardOf=(dx,dy)=>{const hz=dec('>=',absv(dx),absv(dy)),horiz=dec('select',n(1),n(3),dec('>',dx,n(0))),vert=dec('select',n(2),n(0),dec('>',dy,n(0)));return dec('select',n(-1),dec('select',horiz,vert,hz),dec('and',dec('==',dx,n(0)),dec('==',dy,n(0))));};
add('toward','motion','다가가는 방향','차이 dx, dy 쪽 방향 번호 0위 1오른쪽 2아래 3왼쪽입니다. 가로세로가 같으면 가로, 0이면 -1입니다.',[int(-4,4),int(-4,4)],int(-1,3),towardOf(x(0),x(1)));
add('away','motion','피하는 방향','차이 dx, dy 의 반대쪽 방향 번호입니다. 0이면 -1입니다.',[int(-4,4),int(-4,4)],int(-1,3),towardOf(sub(n(0),x(0)),sub(n(0),x(1))));
add('manhattan','motion','가로세로 거리','가로 차이와 세로 차이의 절댓값 합입니다.',[int(-4,4),int(-4,4)],int(0,8),ar('clamp',ar('add',absv(x(0)),absv(x(1))),null,{LOW:0,HIGH:8}));
add('chebyshev','motion','대각 포함 거리','가로 차이와 세로 차이 절댓값 중 큰 쪽입니다.',[int(-4,4),int(-4,4)],int(0,4),ar('clamp',ar('max',absv(x(0)),absv(x(1))),null,{LOW:0,HIGH:4}));
add('predict2','motion','두 틱 뒤 위치','위치에 속도를 두 번 더한 값입니다.',[int(0,8),int(-2,2)],int(-4,12),ar('add',x(0),ar('add',x(1),x(1))));
// 12-05 조립 시험(out/agent_test_1205/compose)에서 실제로 모자랐던 부품 (핑퐁·테트리스·쫓기)
add('bounce','motion','벽 반사 위치','0부터 8까지 판 밖으로 나간 위치를 벽에 튕겨 접어 넣습니다. 음수는 부호를 떼고 8을 넘으면 16에서 뺍니다.',[int(-4,12)],int(0,8),b('hw_table',{},{INDEX:ar('add',x(0),n(4)),...Object.fromEntries(Array.from({length:17},(_,k)=>{const p=k-4;return ['V'+k,n(p<0?-p:p>8?16-p:p)];}))},{count:17}));
let wideBest=x(0),widePos=n(0);for(let i=1;i<4;i++){const c=dec('>',x(i),wideBest);widePos=dec('select',n(i),widePos,c);wideBest=ar('max',wideBest,x(i));}
add('argmax_wide','logic','넓은 범위 가장 큰 값의 번호','점수처럼 -128부터 127까지 넓은 네 값 중 가장 큰 값의 번호입니다. 같으면 작은 번호입니다.',Array(4).fill(int(-128,127)),index(4),widePos);
add('fallback','logic','없음이면 대신 값','첫 값이 음수(없음 -1)이면 두 번째 값으로 바꾸고 아니면 그대로 둡니다.',[int(-1,4),int(0,4)],int(0,4),b('hw_table',{},{INDEX:ar('add',x(0),n(1)),V0:x(1),...Object.fromEntries([0,1,2,3,4].map(k=>['V'+(k+1),n(k)]))},{count:6}));
add('steer','motion','목표 쪽으로 조종','목표와 지금 값의 차이가 허용폭 이하면 0 멈춤, 목표가 크면 1 올림, 작으면 2 내림입니다.',[int(0,8),int(0,8),{...int(0,4),default:1}],index(3),dec('select',n(0),dec('select',n(1),n(2),dec('>',x(0),x(1))),dec('>=',x(2),absv(sub(x(0),x(1))))));
add('absdiff','math','두 값 차이 크기','두 값의 차이의 절댓값입니다. 표 읽기 한 번이라 절댓값 부품보다 층이 훨씬 적습니다.',[int(0,8),int(0,8)],int(0,8),b('hw_table',{},{INDEX:ar('add',sub(x(0),x(1)),n(8)),...Object.fromEntries(Array.from({length:17},(_,k)=>['V'+k,n(Math.abs(k-8))]))},{count:17}));
function workspace(item){const params=item.ports.inputs.map((s,i)=>{if(s.kind==='onehot')return vector(Array.from({length:s.n},(_,k)=>b('hw_direction',{NAME:'x'+i,N:s.n,INDEX:k})));s=require('../web/ports.js').normalize(s);return b('hw_input',{NAME:'x'+i,MIN:s.min,MAX:s.max,INITIAL:s.default??Math.max(s.min,0),INTEGER:['bool','int','index'].includes(s.kind)?'TRUE':'FALSE',GRID:''});});return {blocks:{blocks:[item.definition,b('hw_output',{NAME:'결과'},{VALUE:call(item.name,params)})]}};}
function samples(item){const specs=item.ports.inputs,id=item.id,rows=[];for(let j=0;j<(item.category==='state'?64:32);j++){let x=specs.flatMap((s,i)=>{if(s.kind==='onehot')return Array.from({length:s.n},(_,k)=>+(k===j%s.n));s=require('../web/ports.js').normalize(s);if(s.kind==='bool')return [j<16?(j>>i)&1:+(j%7===0)];if(s.kind==='real')return [[0,0.25,0.5,1,Math.fround(0.25-2**-25),Math.fround(0.25+2**-25),Math.fround(0.5-2**-24),Math.fround(0.5+2**-24)][j%8]];return [s.min+(j*(i+1)+i)%(s.max-s.min+1)];});
if(id==='connect4_move'){x=Array(42).fill(0);if(j<14){const col=j%7,p=j<7?-1:1;for(let r=3;r<6;r++)x[r*7+col]=p;}else if(j<22){const p=j<18?-1:1,col=(j-14)%4;for(let k=0;k<3;k++)x[35+col+k]=p;}else if(j===22)x=Array(42).fill(1);else if(j===23)x=Array(42).fill(-1);else{for(let c=0;c<7;c++)for(let r=5;r>=5-((j+c)%5);r--)x[r*7+c]=(r+c+j)%2?1:-1;}}
if(id==='toggle'||id==='rising')x=[[0],[0],[1],[1],[1],[0],[1],[0]][j%8];if(id==='argmax'&&j<5)x=[[-4,-4,-4,-4],[4,4,4,4],[0,0,0,0],[1,4,4,0],[4,0,4,0]][j];if(id==='counter'){x=[j<48?1:0,j<12?5:j<14?0:j<48?16:j%17];}if(id==='cooldown'){x=[+(j===0||j===1||j===8||j===16||j===20||j===40),j<8?0:j<16?1:j<40?16:4];}if(id==='bounce')x=[-4+j%17];if(id==='argmax_wide'){const edge=[[-128,-128,-128,-128],[127,127,127,127],[-128,127,-128,127],[127,-128,127,-128],[0,0,0,0],[-1,-1,0,0],[126,127,127,126],[-127,-128,-128,-127]];x=j<8?edge[j]:[-128+(j*37)%256,-128+(j*91+17)%256,-64+(j*13)%128,(j*29)%160-80];}if(id==='steer'){x=[j%9,(j*4+j%3)%9,j%5];}if(id==='absdiff'){x=[[0,8],[8,0],[4,4],[0,0],[8,8],[0,1],[1,0],[7,8]][j]||[j%9,(j*5+j%4)%9];}rows.push(x);}return rows;}
if(require.main===module){for(const item of items){const circuit=B.compileState(workspace(item));item.network=H.statistics(H.compile(circuit));const rows=samples(item),state={},pairs=rows.map(input=>({input,expected:rule(item.id,input,state)}));const dir='library/'+item.category;fs.mkdirSync(dir,{recursive:true});store.writePart(item.category+'/'+item.id+'.json',item);fs.writeFileSync(dir+'/'+item.id+'.test.json',JSON.stringify({rule:item.id,sequential:true,pairs},null,2)+'\n');}
const prev=store.listing();const listing={version:1,categories:{logic:'논리와 비교',math:'셈',state:'상태와 기억',board:'판 놀이',motion:'격투와 움직임'},items:items.map(i=>store.entryFromItem(i)),...(prev.circuitItems?{circuitItems:prev.circuitItems}:{})};store.writeListing(listing);}
module.exports={workspace,b,n,call,vector,items};
