#!/usr/bin/env node
'use strict';
const fs=require('node:fs'),H=require('../web/hwcore.js'),B=require('./block_state.js');
const item=require('./lib_store.js').readPart('board/connect4_move.json');
const {b,call}=require('./make_library.js');
const top=[b('hw_group',{NAME:'판',ROWS:6,COLS:7,MIN:-1,MAX:1,INITIAL:0,INTEGER:'TRUE'}),item.definition,b('hw_output',{NAME:'열'},{VALUE:call(item.name,Array.from({length:42},(_,i)=>b('hw_cell',{NAME:'판',I:String(Math.floor(i/7)),J:String(i%7)})))})];
top.forEach((v,i)=>{v.x=24;v.y=i*260+20;});
const state={title:'라이브러리 사목 블록판',blocks:{languageVersion:0,blocks:top},inputs:JSON.parse(fs.readFileSync('examples/connect4.json')).inputs};
const circuit=B.compileState(state,state.inputs);fs.writeFileSync('examples/connect4_blocks.json',JSON.stringify(state,null,2)+'\n');fs.writeFileSync('out/connect4_blocks.circuit.json',JSON.stringify(circuit,null,2)+'\n');
let count=0;function visit(v){count++;for(const i of Object.values(v.inputs||{}))visit(i.block);if(v.next)visit(v.next.block);}top.forEach(visit);
let html=fs.readFileSync('web/index.html','utf8');html=html.replace(/^[ \t]*const CONNECT4_BLOCKS = .*?;\n/m,'  const CONNECT4_BLOCKS = '+JSON.stringify(state)+';\n');fs.writeFileSync('web/index.html',html);
console.log(JSON.stringify({blocks:count,previousBlocks:99,parts:circuit.parts.length,statistics:H.statistics(H.compile(circuit))}));
