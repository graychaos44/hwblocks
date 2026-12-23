#!/usr/bin/env node
'use strict';
// 라이브러리 저장 모양을 한 가지로 맞춘다(내용은 안 바뀐다): 목록은 몸체 없이 한 줄에 항목 하나, 100KB 넘는 부품은 같은 하위 트리를 한 번만 적은 압축 한 줄, 나머지는 들여쓰기.
//   node tools/library_repack.js            부품 파일과 library/index.json 을 다시 쓴다
//   node tools/library_repack.js --check    디스크의 모양이 이 규칙 그대로인지, 풀어낸 트리가 부품 원본과 같은지만 본다(쓰지 않음)
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const store = require('./lib_store.js');
const check = process.argv.includes('--check');
const l = store.listing(), items = [];
let packed = 0, bytes = 0;
for (const e of l.items) {
  const file = path.join(store.ROOT, 'library', e.path);
  const part = store.readPart(e.path);
  const text = store.serializePart(part);
  if (store.Pack.isPacked(JSON.parse(text))) packed++;
  bytes += Buffer.byteLength(text);
  if (check) {
    assert.equal(fs.readFileSync(file, 'utf8'), text, e.path + ': 저장 모양이 규칙과 다릅니다(node tools/library_repack.js 로 맞추세요)');
    assert.deepEqual(store.Pack.unpack(JSON.parse(text)), part, e.path + ': 풀어낸 트리가 다릅니다');
    assert.deepEqual(e, store.entryFromItem({...part, path: e.path}), e.path + ': 목록 항목이 부품 파일과 다릅니다');
  } else { fs.writeFileSync(file, text); items.push(store.entryFromItem({...part, path: e.path})); }
}
if (check) {
  assert.equal(fs.readFileSync(path.join(store.ROOT, 'library/index.json'), 'utf8'), store.serializeListing(l), 'index.json 모양이 규칙과 다릅니다');
  console.log(`library_repack --check 통과: 부품 ${l.items.length}개(압축 ${packed}개)`);
} else {
  store.writeListing({...l, items});
  console.log(`부품 ${l.items.length}개 다시 씀(압축 ${packed}개, 부품 합계 ${bytes} 바이트), index.json ${fs.statSync(path.join(store.ROOT, 'library/index.json')).size} 바이트`);
}
