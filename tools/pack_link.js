'use strict';
// 압축 조립(packedAssembly, 기본 꺼짐)의 node 쪽 도구: 통째 복사 판 <-> 참조 판 바꾸기, 목록 해시 점검. 규칙 본체는 web/packlink.js.
//   packState(state)    라이브러리 몸체 복사(목록의 부품과 똑같은 것만)를 {id, 해시} 참조로 바꾼다 -> {state, report:{replaced, kept}}
//   unpackState(state)  참조를 몸체로 푼다(해시 세 개를 맞춰 본다) -> {state, report}
//   verifyListing()     목록(index.json)의 hash 가 부품 파일을 푼 트리의 해시와 같은지 -> 틀린 부품 목록
const store = require('./lib_store.js'), PL = require('../web/packlink.js');

const lookup = id => { const entry = store.listing().items.find(i => i.id === id); return entry ? {entry, definition: store.part(entry).definition} : null; };
const packState = state => PL.toPacked(state, lookup);
const unpackState = state => PL.resolve(state, require('./block_state.js').libraryResolver);
function verifyListing() {
  const bad = [];
  for (const e of store.listing().items) { const h = PL.treeHash(store.part(e).definition); if (e.hash !== h) bad.push({id: e.id, listing: e.hash, tree: h}); }
  return bad;
}
module.exports = {packState, unpackState, verifyListing, lookup, PL};
