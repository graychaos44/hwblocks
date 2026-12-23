'use strict';
const fs=require('node:fs');const b=(type,fields={},inputs={})=>({type,fields,inputs});
const group=(NAME,ROWS,COLS)=>b('hw_group',{NAME,ROWS,COLS,MIN:-1,MAX:1,INITIAL:0,INTEGER:'TRUE'});
const output=NAME=>b('hw_output',{NAME},{VALUE:{block:b('hw_number',{VALUE:-1})}});
const duel=JSON.parse(fs.readFileSync('examples/duel.json'));
const duelBlocks=duel.cells.filter(c=>c.policy===1).map(c=>b('hw_input',{NAME:c.name,MIN:c.min,MAX:c.max,INITIAL:c.initial,INTEGER:c.grid===1?'TRUE':'FALSE',GRID:c.grid&&c.grid!==1?String(c.grid):''}));
// 방향 묶음 선언은 보통 입력 네 개 대신 원핫 블록으로 보존한다.
const dirs=duel.onehot||[];const members=new Set(dirs.flatMap(g=>g.members));
const duelInputs=duel.cells.filter(c=>c.policy===1&&!members.has(c.id)).map(c=>b('hw_input',{NAME:c.name,MIN:c.min,MAX:c.max,INITIAL:c.initial,INTEGER:c.grid===1?'TRUE':'FALSE',GRID:c.grid&&c.grid!==1?String(c.grid):''}));
for(const g of dirs)duelInputs.push(b('hw_direction',{NAME:g.name,N:g.members.length,INDEX:0}));
const items=[
 ['board6x7','입력 칸 묶음','판 6x7 사목',[group('판',6,7)]],
 ['board3x3','입력 칸 묶음','판 3x3',[group('판',3,3)]],
 ['direction4','입력 칸 묶음','방향 4 원핫',[b('hw_direction',{NAME:'방향',N:4,INDEX:0})]],
 ['direction8','입력 칸 묶음','방향 8 원핫',[b('hw_direction',{NAME:'방향',N:8,INDEX:0})]],
 ['duel_inputs','입력 칸 묶음','듀얼 관측',duelInputs],
 ['board_start','시작 틀','빈 판 놀이 틀',[group('판',6,7),output('고른 열')]],
 ['duel_start','시작 틀','빈 격투 틀',[...duelInputs,output('행동')]],
 ['state_start','시작 틀','빈 상태기계 틀',[b('hw_input',{NAME:'신호',MIN:0,MAX:1,INITIAL:0,INTEGER:'TRUE',GRID:''}),b('hw_memory',{NAME:'상태',MIN:0,MAX:3,INITIAL:0,INTEGER:'TRUE',GRID:''},{NEXT:{block:b('hw_number',{VALUE:0})}}),output('결과')]]
].map(([id,category,name,blocks])=>({id,category,name,blocks:{languageVersion:0,blocks:blocks.map((v,i)=>({...v,x:24,y:i*260+20}))},inputs:[]}));
for(const p of items)fs.writeFileSync('presets/'+p.id+'.json',JSON.stringify(p,null,2)+'\n');
fs.writeFileSync('presets/index.json',JSON.stringify({version:1,items},null,2)+'\n');
