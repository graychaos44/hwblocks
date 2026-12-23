#!/usr/bin/env node
'use strict';
const fs=require('node:fs');
const cells=['거리','상대[0]','상대[1]','상대[2]','상대[3]','내 체력','상대 체력','쿨다운'].map((name,i)=>({id:'x'+i,name,policy:1,min:0,max:i===5?2:1,initial:i===1?1:0,...(i>=1&&i<=4?{grid:1}:{})}));
const parts=cells.map(c=>({id:c.id,op:'source'}));
const add=(id,op,rest)=>{parts.push({id,op,...rest});return id;};
for(const [id,value] of [['quarter',.25],['zero',0],['forward',0],['attack',2],['guard',3],['wait',4]])add(id,'constant',{value});
add('far','compare',{a:'x0',b:'quarter',relation:'>='});
add('ready','compare',{a:'zero',b:'x7',relation:'>='});
add('canAttack','and',{a:'x4',b:'ready'});
add('defend','select',{condition:'x3',yes:'guard',no:'wait'});
add('near','select',{condition:'canAttack',yes:'attack',no:'defend'});
add('action','select',{condition:'far',yes:'forward',no:'near'});
const data={version:1,title:'듀얼 규칙',parts,cells,onehot:[{name:'상대',members:['x1','x2','x3','x4']}],outputs:[{name:'행동',value:'action'}],inputs:Array.from({length:40},(_,i)=>[i%5===0?.5:.1,...Array.from({length:4},(_,j)=>+(j===i%4)),1,1,i%3===0?0:.5])};
fs.writeFileSync('examples/duel.json',JSON.stringify(data,null,2)+'\n');
const env = JSON.parse(JSON.stringify(data)); env.title='듀얼 실제 관측 격자'; env.cells[7].grid=.5;
fs.writeFileSync('examples/duel_env.json',JSON.stringify(env,null,2)+'\n');
const approx = JSON.parse(JSON.stringify(data)); approx.title='듀얼 근사 규칙';
for(const p of approx.parts) if(p.op==='compare') p.epsilon=1e-6;
fs.writeFileSync('examples/duel_approx.json',JSON.stringify(approx,null,2)+'\n');
// file:// 페이지의 예제 사본도 원본 파일에서 갱신한다.
let html=fs.readFileSync('web/index.html','utf8');
const examples=Object.fromEntries(['toggle','counter','table','duel','duel_approx','connect4'].map(name=>[name,JSON.parse(fs.readFileSync('examples/'+name+'.json','utf8'))]));
html=html.replace(/const EXAMPLES = .*?;\n/, 'const EXAMPLES = '+JSON.stringify(examples)+';\n');fs.writeFileSync('web/index.html',html);
