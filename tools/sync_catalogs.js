'use strict';
// web/index.html 은 file:// 로 열려 fetch 를 못 쓰므로 목록·프리셋·부품 몸체의 사본을 페이지 안에 박는다.
//   LIBRARY_DATA    library/index.json 그대로(가벼운 목록, 몸체 없음)
//   LIBRARY_BODIES  {부품 id: 블록 몸체(definition)}. 같은 하위 트리를 한 번만 적은 압축 형태(web/libpack.js)이고, 블록을 놓을 때 HWLibPack.unpack 으로 푼다.
//   PRESET_DATA     presets/index.json 그대로
// 실행: node tools/sync_catalogs.js   (--check 이면 쓰지 않고 페이지 사본이 원본과 같은지만 본다)
const fs = require('node:fs'), assert = require('node:assert/strict');
const store = require('./lib_store.js'), Pack = require('../web/libpack.js');
let html = fs.readFileSync('web/index.html', 'utf8');
const check = process.argv.includes('--check');

const bodies = () => Object.fromEntries(store.listing().items.map(e => [e.id, Pack.pack(store.part(e).definition)]));
const sources = [
  ['LIBRARY_DATA', () => JSON.parse(fs.readFileSync('library/index.json'))],
  ['LIBRARY_BODIES', bodies],
  ['PRESET_DATA', () => JSON.parse(fs.readFileSync('presets/index.json'))],
];
for (const [name, make] of sources) {
  const re = new RegExp('^const ' + name + ' = (.*);$', 'm'), data = make();
  if (check) {
    const match = html.match(re);
    assert(match, name + ' 페이지 사본 없음');
    assert.deepEqual(JSON.parse(match[1]), data, name + ' 페이지 사본이 원본과 다릅니다.');
    if (name === 'LIBRARY_BODIES') for (const e of store.listing().items) assert.deepEqual(Pack.unpack(data[e.id]), store.part(e).definition, name + ' ' + e.id + ' 풀어낸 몸체가 부품 파일과 다릅니다.');
  } else {
    html = html.replace(re, '');
    html = html.replace('// file://', 'const ' + name + ' = ' + JSON.stringify(data) + ';\n// file://');
  }
}
if (check) assert(/<script src="libpack\.js"><\/script>/.test(html), '페이지에 libpack.js 가 없습니다');
if (check) assert(/<script src="packlink\.js"><\/script>/.test(html), '페이지에 packlink.js 가 없습니다');
if (!check) fs.writeFileSync('web/index.html', html);
