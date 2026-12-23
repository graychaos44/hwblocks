#!/usr/bin/env node
'use strict';
// 마리오 팀 회로 서버. 회로(.hwt) 여러 개를 읽어 두고 한 줄씩 명령을 받는다.
//   {"c":번호,"in":{입력칸:값}}  -> {"o":{출력:값}}   (한 틱)
//   {"c":번호,"reset":1}         -> {"ok":1}          (기억 칸을 처음값으로)
// 첫 줄은 머리말(회로마다 입력 칸 이름, 출력 이름). 오류는 {"err":"..."}.
// 사용: node tools/mario_node.js reflex.hwt judge.hwt
const readline = require('node:readline');
const H = require('../web/hwcore.js');
const L = require('./hw_lib.js');
const files = process.argv.slice(2);
if (!files.length) { console.error('사용: node tools/mario_node.js 회로파일...'); process.exit(2); }
const runners = files.map(f => {
  const c = L.compile(L.load(f), {ids: false});
  const inputs = c.program.cells.filter(x => x.policy === 1).map(x => x.name);
  return {runner: H.createRunner(c.program), inputs, outputs: c.program.outputs.map(o => o.name)};
});
process.stdout.write(JSON.stringify(runners.map(r => ({inputs: r.inputs, outputs: r.outputs}))) + '\n');
const rl = readline.createInterface({input: process.stdin});
rl.on('line', line => {
  try {
    const m = JSON.parse(line), r = runners[m.c];
    if (m.reset) { r.runner.reset(); process.stdout.write('{"ok":1}\n'); return; }
    const out = r.runner.step(m.in).outputs;
    process.stdout.write(JSON.stringify({o: Object.fromEntries(Object.entries(out))}) + '\n');
  } catch (e) { process.stdout.write(JSON.stringify({err: String(e.message || e)}) + '\n'); }
});
