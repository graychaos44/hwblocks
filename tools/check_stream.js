#!/usr/bin/env node
'use strict';
// hwrun --stream 대조 시험(새 기능은 기본 꺼짐: 기존 배치 출력은 그대로).
// 같은 입력 열을 (가) 기존 배치 `hwrun --circuit`, (나) JS 실행(run_node.js), (다) --stream 으로 돌려 매 틱 f32 비트를 대조한다.
// 회로 = 예제 6개(기억 칸 있는 것: toggle, counter, counter_full) + .hwt 기억 회로. 그밖에: --opt incr, reset 줄, 오류 뒤 이어가기, 힌트, 일부러 한 비트 바꿔 잡히는지.
// 사용: node tools/check_stream.js   (hwrun 이 없으면 건너뜀 표시, HW_HWRUN 으로 경로)
const fs = require('node:fs'), path = require('node:path'), cp = require('node:child_process');
const L = require('./hw_lib.js'), RN = require('./run_node.js');
const ROOT = path.join(__dirname, '..');
const hw = L.hwrunPath();
if (!hw.path) { console.log('건너뜀: ' + hw.missing); process.exit(0); }
const tmp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'hwstream-'));
let fails = 0;
const ok = (name, cond, extra = '') => { console.log(`${cond ? '통과' : '실패'}  ${name}${extra ? '  ' + extra : ''}`); if (!cond) fails++; };
const env = {...process.env, OMP_NUM_THREADS: '1'};
const bitsOf = ticks => ticks.map(t => JSON.stringify(t.bits));
function batch(file, extra = []) { const r = cp.spawnSync(hw.path, ['--circuit', file, ...extra], {stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', env, maxBuffer: 1 << 28}); if (r.status !== 0) throw new Error('batch 실패 ' + r.stderr); return JSON.parse(r.stdout).ticks; }
function stream(file, lines, extra = []) {
  // 표준입력 파이프를 닫지 못하는 환경에서도 마지막 줄 뒤에 파일 끝이 전달되게 한다.
  const input = path.join(tmp, 'ticks.jsonl');
  fs.writeFileSync(input, lines.map(l => typeof l === 'string' ? l : JSON.stringify(l)).join('\n') + '\n');
  const fd = fs.openSync(input, 'r');
  let r;
  try {
    r = cp.spawnSync(hw.path, ['--stream', file, ...extra], {stdio: [fd, 'pipe', 'pipe'], encoding: 'utf8', env, maxBuffer: 1 << 28, timeout: 30000});
  } finally { fs.closeSync(fd); }
  if (r.error || r.status !== 0) throw new Error('stream 실패 ' + (r.error || r.stderr) + ' · hwrun을 다시 빌드하세요 (README.md)');
  const rows = r.stdout.split('\n').filter(Boolean).map(s => JSON.parse(s));
  return {ready: rows[0], rows: rows.slice(1)};
}
const circuits = [];
for (const n of ['toggle', 'counter', 'counter_full', 'table', 'duel', 'connect4']) circuits.push({name: n, file: path.join(ROOT, 'examples', n + '.json')});
for (const n of ['examples/hwt/counter.hwt', 'examples/options/memgroup.hwt']) {   // .hwt -> 회로 JSON
  const out = path.join(tmp, path.basename(n) + '.circuit.json');
  const r = require('./hw_env.js').runNode([path.join(ROOT, 'tools/hw.js'), 'convert', path.join(ROOT, n), '-o', out]);
  if (r.status !== 0 || !JSON.parse(fs.readFileSync(out, 'utf8')).inputs?.length) throw Error('스트림 시험 회로 변환 실패 ' + n);
  circuits.push({name: n, file: out});
}
for (const c of circuits) {
  const doc = JSON.parse(fs.readFileSync(c.file, 'utf8')), inputs = doc.inputs;
  const b = batch(c.file), js = RN.run(doc).ticks;
  const s = stream(c.file, inputs), sIncr = stream(c.file, inputs, ['--opt', 'incr']);
  ok(`${c.name}: stream = 배치 (${inputs.length}틱)`, JSON.stringify(bitsOf(s.rows)) === JSON.stringify(bitsOf(b)));
  ok(`${c.name}: stream = JS runner.step`, JSON.stringify(bitsOf(s.rows)) === JSON.stringify(js.map(t => JSON.stringify(t.bits))));
  ok(`${c.name}: stream --opt incr = 배치`, JSON.stringify(bitsOf(sIncr.rows)) === JSON.stringify(bitsOf(b)));
  const rs = stream(c.file, [...inputs, '"reset"', ...inputs]);
  const half = rs.rows.slice(inputs.length + 1);
  ok(`${c.name}: reset 뒤 처음부터 같은 출력`, rs.rows[inputs.length].reset === true && JSON.stringify(bitsOf(half)) === JSON.stringify(bitsOf(b)));
}
// 기억 칸이 틱 사이에 이어지는지(counter: 같은 입력에서 출력이 틱마다 달라야 함)
{
  const f = path.join(ROOT, 'examples/counter.json'), doc = JSON.parse(fs.readFileSync(f, 'utf8'));
  const s = stream(f, doc.inputs.slice(0, 6)), outs = new Set(s.rows.map(r => JSON.stringify(r.bits.outputs)));
  ok('기억 칸 유지: counter 6틱 출력이 서로 다른 값을 가짐', outs.size > 2, `서로 다른 출력 ${outs.size}가지`);
}
// 오류 뒤 이어가기: 범위 밖 한 줄을 끼워도 상태가 그대로라 나머지는 깨끗한 실행과 같다
{
  const f = path.join(ROOT, 'examples/counter.json'), doc = JSON.parse(fs.readFileSync(f, 'utf8')), b = batch(f);
  const lines = [...doc.inputs.slice(0, 5), [99], {없는이름: 1}, '이건 json 아님', ...doc.inputs.slice(5, 12)];
  const s = stream(f, lines), errs = s.rows.filter(r => r.error), good = s.rows.filter(r => r.bits);
  ok('오류 3줄 뒤에도 이어서 돌고 상태 보존', errs.length === 3 && JSON.stringify(bitsOf(good)) === JSON.stringify(bitsOf(b.slice(0, 12))), `오류 ${errs.length}줄`);
  ok('범위 밖 오류에 없음=/대신= 안내(hint)와 문서 위치', /없음=/.test(errs[0].hint || '') && /HWT\.md/.test(errs[0].hint || ''));
}
// 대조 하네스 자체 시험: 출력 한 비트를 바꾸면 어긋남으로 잡혀야 한다
{
  const f = path.join(ROOT, 'examples/toggle.json'), doc = JSON.parse(fs.readFileSync(f, 'utf8')), b = batch(f), s = stream(f, doc.inputs);
  const bad = JSON.parse(JSON.stringify(s.rows)); const k = Object.keys(bad[7].bits.outputs)[0]; bad[7].bits.outputs[k] = '0x3f800001';
  ok('하네스: 일부러 바꾼 한 비트를 잡음', JSON.stringify(bitsOf(bad)) !== JSON.stringify(bitsOf(b)));
}
// ready 줄: 입력 칸 이름 순서(번호 목록 틱의 순서)
{
  const s = stream(path.join(ROOT, 'examples/table.json'), []);
  ok('ready 줄에 입력 칸 순서와 출력 이름', s.ready.ready === true && Array.isArray(s.ready.inputs) && s.ready.inputs.length > 0 && Array.isArray(s.ready.outputs), JSON.stringify(s.ready).slice(0, 90));
}
fs.rmSync(tmp, {recursive: true, force: true});
console.log(fails ? `실패 ${fails}건` : '전부 통과');
process.exit(fails ? 1 : 0);
