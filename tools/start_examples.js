'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const hw=require('../web/hwcore.js'),B=require('./block_state.js'),{items}=require('../web/lessons.js');
const cases={
 sum:[['결과',{},12]],
 threshold:[['결과',{신호:50},0],['결과',{신호:51},1]],
 score:[['결과',{},6],['결과',{},6]],
 potion:[['물약 사용 제안',{체력:29,물약:1},1],['물약 사용 제안',{체력:30,물약:1},0],['물약 사용 제안',{체력:29,물약:0},0]],
 memory:[['결과',{},0],['결과',{},1],['결과',{},2]]
};
for(const {id,file,data} of items){
 const dest=path.resolve(__dirname,'../examples/start',file);
 if(process.argv.includes('--write'))fs.writeFileSync(dest,JSON.stringify(data,null,2)+'\n');
 const loaded=JSON.parse(fs.readFileSync(dest,'utf8'));
 assert.deepEqual(data,loaded);
 const r=hw.createRunner(hw.compile(B.compileState(loaded)));
 for(const [name,input,expected] of cases[id])assert.equal(r.step(input).outputs[name],expected,id);
 console.log(file,'OK');
}
assert.deepEqual(Object.keys(cases),items.map(i=>i.id));
