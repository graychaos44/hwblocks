#!/usr/bin/env node
'use strict';
// 크기 표: 층 / 가중치 / 부품(JSON parts) 수. 비교용으로 기존 사목 한 수 부품(connect4_move 라이브러리판, 원래 raw 판)도 센다. 파일은 쓰지 않는다.
const fs = require('node:fs'), path = require('node:path');
const H = require('../web/hwcore.js'), B = require('./block_state.js');
const root = path.resolve(__dirname, '..');
const rd = f => JSON.parse(fs.readFileSync(path.join(root, f), 'utf8'));
const stat = c => { const p = H.compile(c), s = H.statistics(p); const rows = p.layers.reduce((a, l) => a + l.rows.length, 0); return {parts: c.parts.length, layers: s.layers, weights: s.weights, rows}; };
const rows = {};
const state = rd('examples/connect4_blocks.json');
rows['connect4_move 라이브러리판(한 수)'] = stat(B.compileState(state, state.inputs));
rows['connect4 raw 판(한 수, examples/connect4.json)'] = stat(rd('examples/connect4.json'));
rows['A think_flat'] = stat(rd('examples/think/think_flat.json'));
rows['B think_ticks'] = stat(rd('examples/think/think_ticks.json'));
const b = rd('examples/think/think_ticks.json');
rows['B 기억 칸 수'] = {memoryCells: b.cells.filter(c => c.policy === 3).length, inputCells: b.cells.filter(c => c.policy === 1).length};
console.log(JSON.stringify(rows, null, 1));
