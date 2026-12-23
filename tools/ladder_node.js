#!/usr/bin/env node
'use strict';
// 기초 게임 사다리용 회로 서버. 회로(.hwt 또는 회로 JSON)를 여러 개 읽어 두고,
// 표준입력 한 줄 = `번호|{"입력칸":값,...}` 을 받아 표준출력 한 줄 = {"o":{"출력":값,...}} 로 답한다.
// 첫 줄은 머리말(회로마다 입력 칸 이름 순서, 출력 이름). 오류는 {"err":"..."}.
// 사용: node tools/ladder_node.js a.hwt b.hwt   (기억 칸이 없는 회로는 틱 사이에 상태가 없다)
const readline = require('node:readline');
const H = require('../web/hwcore.js');
const L = require('./hw_lib.js');
const files = process.argv.slice(2);
if (!files.length) { console.error('사용: node tools/ladder_node.js 회로파일...'); process.exit(2); }
const runners = files.map(f => {
  const c = L.compile(L.load(f), {ids: false});
  const inputs = c.program.cells.filter(x => x.policy === 1).map(x => x.name);
  return {runner: H.createRunner(c.program), inputs, outputs: c.program.outputs.map(o => o.name)};
});
process.stdout.write(JSON.stringify(runners.map(r => ({inputs: r.inputs, outputs: r.outputs}))) + '\n');
const rl = readline.createInterface({input: process.stdin});
rl.on('line', line => {
  try {
    const bar = line.indexOf('|'), idx = +line.slice(0, bar), r = runners[idx];
    const out = r.runner.step(JSON.parse(line.slice(bar + 1))).outputs;
    process.stdout.write(JSON.stringify({o: Object.fromEntries(Object.entries(out))}) + '\n');
  } catch (e) { process.stdout.write(JSON.stringify({err: String(e.message || e)}) + '\n'); }
});
