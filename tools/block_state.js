'use strict';
// Node에서 편집기 저장 형식을 컴파일한다. Blockly 화면 의존성은 필요하지 않다.
const vm=require('node:vm'),fs=require('node:fs');
const context={HWCore:require('../web/hwcore.js'),HWPorts:require('../web/ports.js'),HWPackLink:require('../web/packlink.js'),Blockly:{Blocks:{},serialization:{workspaces:{save:w=>w.state,load:(s,w)=>{w.state=s;}}}}};
vm.createContext(context);vm.runInContext(fs.readFileSync(require.resolve('../web/blocks.js'),'utf8'),context);
// 압축 조립(packedAssembly, 기본 꺼짐)의 참조를 푸는 해석기: 목록(library/index.json)과 부품 파일(library/<분류>/<id>.json)에서 읽는다. 참조가 없는 상태는 이 해석기를 부르지 않는다.
context.HWBlocks.libraryResolver=id=>{
  const store=require('./lib_store.js'),entry=store.listing().items.find(i=>i.id===id);
  return entry?{definition:store.part(entry).definition,listingHash:entry.hash}:null;
};
module.exports=context.HWBlocks;
if(require.main===module){const s=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));console.log(JSON.stringify(module.exports.compileState(s,s.inputs||[]),null,2));}
