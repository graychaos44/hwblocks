'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict'),B=require('./block_state.js'),H=require('../web/hwcore.js');
const presets=JSON.parse(fs.readFileSync('presets/index.json'));
for(const item of presets.items){assert.deepEqual(JSON.parse(fs.readFileSync('presets/'+item.id+'.json')),item);const c=JSON.parse(JSON.stringify(B.compileState(item)));H.compile(c);const expected={board6x7:42,board3x3:9,direction4:4,direction8:8,board_start:42,state_start:1};if(expected[item.id])assert.equal(c.cells.filter(c=>c.policy===1).length,expected[item.id]);
if(item.id==='duel_inputs'||item.id==='duel_start'){const old=JSON.parse(fs.readFileSync('examples/duel.json')).cells.filter(c=>c.policy===1);assert.deepEqual(c.cells.filter(c=>c.policy===1).map(({name,min,max,grid,initial})=>({name,min,max,grid,initial})).sort((a,b)=>a.name.localeCompare(b.name)),old.map(({name,min,max,grid,initial})=>({name,min,max,grid,initial})).sort((a,b)=>a.name.localeCompare(b.name)));}}
console.log('프리셋 '+presets.items.length+'개 입력 칸, 규격, 파일 사본 통과');

// 오프라인 편집기 사본은 화면의 스크립트와 미디어를 모두 로컬에서 읽어야 한다.
{
  const path = require('node:path'), prepare = require('./prepare_offline.js');
  const tmp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'hwoffline-'));
  try {
    const out = path.join(tmp, 'site');
    const pkg = version => fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({name: 'blockly', version}));
    pkg('0.0.0');
    assert.throws(() => prepare(tmp, out), /같은 Blockly/);
    pkg('10.4.3');
    assert.throws(() => prepare(tmp, out), /blockly_compressed/);
    for (const file of ['blockly_compressed.js', 'blocks_compressed.js', 'msg/ko.js', 'media/sprites.svg']) {
      fs.mkdirSync(path.dirname(path.join(tmp, file)), {recursive: true});
      fs.writeFileSync(path.join(tmp, file), file);
    }
    const html = fs.readFileSync(prepare(tmp, out), 'utf8');
    assert.doesNotMatch(html, /unpkg\.com/);
    assert.match(html, /media: 'blockly\/media\//);
    assert.equal(fs.readFileSync(path.join(out, 'blockly/media/sprites.svg'), 'utf8'), 'media/sprites.svg');
    for (const [, file] of html.matchAll(/<script src="([^"]+)"/g)) assert(fs.statSync(path.join(out, file)).size);
    console.log('오프라인 편집기 경로, 판 불일치와 빠진 파일 검사 통과');
  } finally { fs.rmSync(tmp, {recursive: true, force: true}); }
}
