'use strict';
// node tools/check_route_safety.js  (hwroute와 hwrun을 release로 빌드한 뒤 실행)
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {test} = require('node:test');
const gate = require('./hw_route.js').gate;
const hw = require('./hw.js');
const fixtures = path.resolve(__dirname, '../examples/chunks');

function sample(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'route-review-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  for (const name of ['tile8.hwm.json', 'cell.hwt', 'region.tpl.hwt']) {
    fs.copyFileSync(path.join(fixtures, name), path.join(dir, name));
  }
  const file = path.join(dir, 'tile8.hwm.json');
  return {dir, file, record: file + '.route.json'};
}

for (const script of ['check_route_gate.js','check_route_mcp.js','check_route_wiring.js','check_route_dodge.js']) {
  test(script + ' 기존 결과 폴더 보존', t => {
    const {dir, file} = sample(t);
    const before = fs.readFileSync(file);
    const r = spawnSync(process.execPath, [path.join(__dirname, script), dir], {encoding:'utf8'});
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /이미 존재하는 결과 경로/);
    assert.deepEqual(fs.readFileSync(file), before);
  });
}

test('한 무리의 필수 검사만 빠져도 전체 부착을 보류', t => {
  const {file,record} = sample(t);
  let count = 0;
  const result = gate('build', file, {}, {cmdBuild(f,opts) {
    const b = hw.cmdBuild(f,opts);
    if (++count === 2) b.steps = b.steps.filter(s => s.step !== 'verify');
    return b;
  }});
  assert.equal(count, 2);
  assert.equal(result.ok, false);
  assert.equal(result.router.verdict, '검증 미완료');
  assert.equal(result.steps.find(s => s.step === 'verify').status, '건너뜀');
  assert.equal(fs.existsSync(record), false);
});

test('필수 단계가 사라진 기록은 조회해도 부착으로 표시하지 않음', t => {
  const {file,record} = sample(t);
  assert.equal(hw.routeGate('build',file,{}).ok,true);
  const rec = JSON.parse(fs.readFileSync(record));
  delete rec.steps.verify;
  const modified = JSON.stringify(rec);
  fs.writeFileSync(record, modified);
  assert.equal(hw.routeGate('check',file,{}).router.attached,'검증 미완료');
  assert.equal(fs.readFileSync(record,'utf8'),modified);
});

test('그룹 이름에는 경로를 넣을 수 없음', t => {
  const {file} = sample(t);
  const data = JSON.parse(fs.readFileSync(file));
  data.groups['하위/이름'] = data.groups['칸'];
  fs.writeFileSync(file,JSON.stringify(data));
  const r = hw.routeGate('check',file,{});
  assert.equal(r.ok,false);
  assert.ok(JSON.stringify(r.findings).includes('무리 이름'));
});

const convertDodge = require('./dodge_frames.js').main;

test('저장 관측의 잘못된 판 시작 번호와 화소는 변환 전에 거부', t => {
  const {dir} = sample(t);
  const data = Buffer.alloc(3 * 4096);
  const file = path.join(dir, 'masks.bin'), starts = path.join(dir, 'starts.txt');
  const output = path.join(dir, 'frames');
  const convert = () => convertDodge(['masks', file, starts, '1', '2', output]);
  fs.writeFileSync(file, data);
  for (const value of ['0 -1', '0 invalid', '0 1.5', '0 3']) {
    fs.writeFileSync(starts, value);
    assert.throws(convert, /판 시작 번호/);
    assert.equal(fs.existsSync(output), false);
  }
  fs.writeFileSync(starts, '0 2 2');
  data[8192] = 3;
  fs.writeFileSync(file, data);
  assert.throws(convert, /틱 2 화소 0/);
  assert.equal(fs.existsSync(output), false);
  data[8192] = 1;
  fs.writeFileSync(file, data);
  assert.deepEqual(convert().starts, [0, 1]);
  assert.deepEqual(fs.readFileSync(path.join(output, 'frames.bin')), data.subarray(4096));
});

test('장면은 비어 있지 않아야 하며 start는 참거짓만 허용', t => {
  const {dir} = sample(t);
  const input = path.join(dir, 'scene.jsonl'), output = path.join(dir, 'frames');
  const convert = () => convertDodge(['scene', input, output]);
  for (const value of [' \n', '{"start":"false"}', '{"start":0}', '{"start":null}']) {
    fs.writeFileSync(input, value);
    assert.throws(convert, e => e.usage === true);
    assert.equal(fs.existsSync(output), false);
  }
  fs.writeFileSync(input, '{"start":false,"constructor":1,"__proto__":2}\n{"start":true,"constructor":0}');
  const result = convert();
  assert.deepEqual(result.starts, [0, 1]);
  assert.deepEqual(result.excluded.map(e => [e.key, e.lines]), [['constructor', 2], ['__proto__', 1]]);
  assert.deepEqual(fs.readFileSync(path.join(output, 'frames.bin')), Buffer.alloc(8192));
});
