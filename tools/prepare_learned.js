'use strict';
// 학습 검사에 빠진 본체 회로만 조립한다. 편집기와 예제는 읽기만 한다.
const fs = require('node:fs');
const {compileState} = require('./block_state.js');
const {workspace} = require('./make_library.js');
const {readPart} = require('./lib_store.js');

fs.mkdirSync('out/library', {recursive: true});
const board = 'out/connect4_blocks.circuit.json';
if (!fs.existsSync(board)) {
  const state = require('../examples/connect4_blocks.json');
  fs.writeFileSync(board, JSON.stringify(compileState(state, state.inputs), null, 2) + '\n');
}
const timer = 'out/library/cooldown.circuit.json';
if (!fs.existsSync(timer)) {
  const circuit = compileState(workspace(readPart('state/cooldown.json')));
  circuit.inputs = require('../library/state/cooldown.test.json').pairs.map(p => p.input);
  fs.writeFileSync(timer, JSON.stringify(circuit));
}
