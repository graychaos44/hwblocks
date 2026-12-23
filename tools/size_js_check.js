#!/usr/bin/env node
// 도구: JS(hardware-core)와 Python 기준평가의 출력 비트(f32)를 대조한다.
// 씀: 이 코드의 결과를 파이썬 쪽 기록과 비교한다.
// 쓰임: node tools/size_js_check.js 회로.json 보드.json [single|step] [판 수] [최대 틱]
'use strict';
const fs = require('fs');
const path = require('path');
const hw = require(path.join(__dirname, '..', 'web', 'hwcore.js'));

const [,, cfile, bfile, mode = 'single', countArg, maxArg] = process.argv;
const circuit = JSON.parse(fs.readFileSync(cfile, 'utf8'));
const boards = JSON.parse(fs.readFileSync(bfile, 'utf8'));
const count = countArg ? Math.min(+countArg, boards.rows.length) : boards.rows.length;

function hex32(x) {           // f32 비트 하나를 8자리 16진수(빅엔디안 순서)로 — hwcore.hex 와 동일 산출
  return hw.hex(Math.fround(x)).slice(2);
}

try {
  const t0 = Date.now();
  const s = hw.compile(circuit);
  const compileMs = Date.now() - t0;
  const stat = hw.statistics(s);   // {layers, weights, ...}
  const statShort = {
    layers: stat.layers,
    weights: stat.weights,
    memoryCells: (circuit.cells || []).filter(c => c.policy !== 1).length,
  };
  const byName = {};
  for (const o of s.outputs) byName[o.name] = o.wire;
  const names = s.outputs.map(o => o.name);   // 회로에 있는 출력만(펼친 꼴 y0..y4, 반복 꼴 +done)
  const run = hw.createRunner(s);
  if (mode === 'single') {
    const bits = [];
    const t1 = Date.now();
    for (let i = 0; i < count; i++) {
      run.reset();
      run.advance(boards.rows[i]);   // 입력 순서는 회로의 입력 칸 순서와 같다
      bits.push(names.map(k => hex32(Math.fround(run.values[byName[k]]))));
    }
    console.log(JSON.stringify({
      종류: 'JS_단일', 비트: bits, 초: +((Date.now() - t1) / 1000).toFixed(2),
      compile_초: +(compileMs / 1000).toFixed(2), 통계: statShort,
    }));
  } else {
    const maxticks = +maxArg || 10000;
    const bits = [], ticks = [];
    const t1 = Date.now();
    for (let i = 0; i < count; i++) {
      run.reset();
      let tick = 0, d = 0;
      for (let t = 1; t <= maxticks && d < 1; t++) {
        tick = run.advance(boards.rows[i]);
        d = run.values[byName.done];
      }
      ticks.push(d >= 1 ? tick : -1);
      bits.push(names.map(k => hex32(Math.fround(run.values[byName[k]]))));
    }
    console.log(JSON.stringify({
      종류: 'JS_반복', 비트: bits, 틱: ticks, 초: +((Date.now() - t1) / 1000).toFixed(2),
      compile_초: +(compileMs / 1000).toFixed(2), 통계: statShort,
    }));
  }
} catch (e) {
  console.log(JSON.stringify({오류: String(e && e.message || e).slice(0, 300)}));
  process.exitCode = 3;
}
