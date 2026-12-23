#!/usr/bin/env node
'use strict';
// algo2hwt.py 가 부르는 등록 도우미: library/algo/<id>.json + .test.json 을 쓰고 library/index.json 에 항목을 넣는다(같은 id 는 바꿔 씀).
// 쓰는 법: node tools/algo_lib_add.js spec.json   (spec = {id, fname, blocks, ports, desc, pairs, ...} 파이썬이 만듦)
const fs = require('node:fs');
const store = require('./lib_store.js'), H = require('../web/hwcore.js'), B = require('./block_state.js');
const {workspace} = require('./make_library.js');
const spec = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const blocks = JSON.parse(fs.readFileSync(spec.blocks, 'utf8')).blocks.blocks;
const def = blocks.find(b => b.type === 'hw_function');
if (!def) throw Error('hw_function 블록이 없습니다');
def.extraState = {...(def.extraState || {}), libraryId: spec.id, ports: spec.ports};
const name = def.fields.NAME;
const item = {id: spec.id, category: 'algo', name, description: spec.desc, ports: spec.ports, definition: def};
item.network = H.statistics(H.compile(B.compileState(workspace(item))));
store.writePart('algo/' + spec.id + '.json', item);
const test = {rule: spec.id, sequential: false, pairs: spec.pairs};
fs.writeFileSync('library/algo/' + spec.id + '.test.json', JSON.stringify(test, null, 1).replace(/\n\s+(-?\d+(\.\d+)?,?)(?=\n)/g, ' $1') + '\n');
const l = store.listing();
l.categories.algo = '알고리즘 카드(자동 변환)';
const entry = store.entryFromItem(item, 'algo/' + spec.id + '.json');
const k = l.items.findIndex(i => i.id === spec.id);
if (k >= 0) l.items[k] = entry; else l.items.push(entry);
store.writeListing(l);
console.log('등록 ' + spec.id + ' 층 ' + item.network.layers + ' 가중치 ' + item.network.weights + ' 부품 ' + (item.network.parts ?? ''));
