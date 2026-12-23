'use strict';
// 라이브러리 저장소: 목록(library/index.json)은 가볍게, 블록 몸체는 부품 파일(library/<분류>/<id>.json) 한 곳에만 둔다.
// 쓸 때만 필요한 부품 파일을 읽고(100KB 넘는 부품은 web/libpack.js 형식으로 압축돼 있어 읽을 때 푼다) 쓴다.
//   listing()          목록 전체(index.json). 항목은 path·id·category·name·description·ports·network{layers,weights}. definition 은 없다.
//   part(entry)        부품 파일 한 개를 읽어 푼 것(id·category·name·description·ports·definition·network 전체). 캐시한다(읽기 전용으로 쓸 것).
//   item(idOrEntry)    {path, ...part}: 예전 index.items[i] 와 같은 모양(몸체와 전체 network 포함).
//   writePart/writeListing   부품 파일과 목록을 같은 규칙으로 쓴다(make_library.js, make_scratch_library.js 가 부른다).
const fs = require('node:fs'), path = require('node:path');
const Pack = require('../web/libpack.js'), PackLink = require('../web/packlink.js');
const ROOT = path.join(__dirname, '..');
const PACK_ABOVE = 100 * 1024;   // 들여쓴 글자로 100KB 를 넘는 부품만 압축해 한 줄로 쓴다

let listingCache = null;
const partCache = new Map();

const readJson = rel => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
function listing() { if (!listingCache) listingCache = readJson('library/index.json'); return listingCache; }
function reset() { listingCache = null; partCache.clear(); }

function entryOf(idOrEntry) {
  if (idOrEntry && typeof idOrEntry === 'object') return idOrEntry;
  return listing().items.find(i => i.id === idOrEntry || i.name === idOrEntry) || null;
}
function readPart(relPath) { return Pack.unpack(readJson('library/' + relPath)); }
function part(idOrEntry) {
  const e = entryOf(idOrEntry); if (!e) return null;
  if (!partCache.has(e.path)) partCache.set(e.path, readPart(e.path));
  return partCache.get(e.path);
}
function item(idOrEntry) {
  const e = entryOf(idOrEntry); if (!e) return null;
  return {path: e.path, ...part(e)};
}

// ---- 쓰기
function serializePart(obj) {
  const pretty = JSON.stringify(obj, null, 2) + '\n';
  if (Buffer.byteLength(pretty) <= PACK_ABOVE) return pretty;
  return JSON.stringify(Pack.pack(obj)) + '\n';
}
function writePart(relPath, obj) {
  const file = path.join(ROOT, 'library', relPath); fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, serializePart(obj)); partCache.delete(relPath);
}
// 목록 항목: 몸체(definition)는 빼고, 망은 층·가중치 두 수만 둔다(자세한 망은 부품 파일).
// params(매개 이름)·hash(풀어낸 definition 트리의 sha256, web/packlink.js)는 압축 조립(packedAssembly)이 참조 블록을 만들고 풀 때 무결성을 맞춰 보는 데 쓴다.
function entryFromItem(it, relPath) {
  const {id, category, name, description, ports, network} = it;
  return {path: relPath || it.path || (category + '/' + id + '.json'), id, category, name, description, ports, network: {layers: network.layers, weights: network.weights}, params: it.definition.fields.PARAMS, hash: PackLink.treeHash(it.definition)};
}
// 한 줄에 항목 하나: 읽기 쉽고 git diff 가 항목 단위로 난다.
function serializeListing(l) {
  const parts = ['{"version":' + JSON.stringify(l.version), '"categories":' + JSON.stringify(l.categories), '"items":[\n' + l.items.map(i => JSON.stringify(i)).join(',\n') + '\n]'];
  if (l.circuitItems) parts.push('"circuitItems":[\n' + l.circuitItems.map(i => JSON.stringify(i)).join(',\n') + '\n]');
  return parts.join(',\n') + '}\n';
}
function writeListing(l) { fs.writeFileSync(path.join(ROOT, 'library/index.json'), serializeListing(l)); listingCache = null; }

module.exports = {ROOT, PACK_ABOVE, listing, part, item, entryOf, readPart, reset, serializePart, writePart, entryFromItem, serializeListing, writeListing, Pack};
