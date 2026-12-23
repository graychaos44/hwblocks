#!/usr/bin/env node
'use strict';
// 같은 입력을 두 자바스크립트 실행기에 따로 넣고 러스트가 고른 회로와 출력 비트를 대조한다.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {hwrunPath, tmpDir} = require('./hw_lib.js');
const {run} = require('./run_node.js');

const hw = hwrunPath();
if (!hw.path) throw Error(hw.missing);
const example = path.join(__dirname, '../examples/multi');
const read = name => JSON.parse(fs.readFileSync(name, 'utf8'));
const config = read(path.join(example, 'move.json'));
// 생략한 입력, 소수 점수와 동점을 섞는다.
config.inputs = Array.from({length: 1024}, (_, i) => ({
  ...(i % 4 === 2 ? {} : {목표방향: i % 3 - 1}),
  ...(i % 7 === 2 ? {} : {위험: ((i * 17 + 5) % 41) / 20}),
}));
const [approach, retreat] = config.circuits.map(spec => {
  spec.file = path.join(example, spec.file);
  return run({...read(spec.file), inputs: config.inputs}).ticks;
});
const dir = tmpDir(), file = path.join(dir, 'list.json');
function execute(mode) {
  const result = spawnSync(hw.path, ['--multi', file, '--arbiter', mode], {
    stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', maxBuffer: 1 << 24,
  });
  if (result.error) throw result.error;
  return result;
}

try {
  fs.writeFileSync(file, JSON.stringify(config));
  for (const mode of ['order', 'priority', 'score']) {
    const result = execute(mode);
    assert.equal(result.status, 0, result.stderr);
    const {ticks} = JSON.parse(result.stdout);
    assert.equal(ticks.length, config.inputs.length);
    for (const [i, tick] of ticks.entries()) {
      const a = approach[i], b = retreat[i];
      const back = mode === 'priority' || (mode === 'score' && b.outputs.점수 > a.outputs.점수);
      const winner = back ? '후퇴' : '접근';
      const outputs = back ? {...a.bits.outputs, ...b.bits.outputs} : {...b.bits.outputs, ...a.bits.outputs};
      const winners = {이동: winner, 점수: winner, 조준: '접근', 직전위험: '후퇴'};
      assert.deepEqual(tick, {tick: i + 1, bits: {outputs}, winners}, mode + ' ' + (i + 1) + '틱');
    }
    console.log(mode, ticks.length, '틱 출력 4칸 비트와 회로 이름 일치');
  }

  function reject(doc, mode) {
    fs.writeFileSync(file, JSON.stringify(doc));
    const result = execute(mode);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.ok(result.stderr && !result.stderr.includes('panicked'));
  }
  for (const bad of [[0], {모르는입력: 1}, {위험: 3}, {목표방향: true}, null])
    reject({...config, inputs: [{}, bad]}, 'score');
  for (const priority of [1.4, 2147483648, '1'])
    reject({...config, circuits: [{...config.circuits[0], priority}]}, 'priority');
  reject(config, 'unknown');
  console.log('잘못된 입력·우선순위·방식 9건 모두 거부');
} finally {
  fs.rmSync(dir, {recursive: true, force: true});
}
