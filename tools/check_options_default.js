#!/usr/bin/env node
'use strict';
// 서브 옵션 4종은 기본 꺼짐이다. 옵션을 쓰지 않은 기존 예제·기술 모음(recipes)의 run/check/회로 변환 결과가
// 옵션을 넣기 전(tools/fixtures/options_baseline.json, 옵션 넣기 전 코드로 만든 해시)과 바이트 단위로 같은지 대조한다.
// 다시 만들기: node tools/check_options_default.js --make > tools/fixtures/options_baseline.json  (옵션 넣기 전 코드에서만!)
// 보태기(12-10): 기준 해시가 모르는 새 예제(judge_ladder·ladder·mario·think 등 기준을 만든 뒤에 생긴 것)는 옵션을 모두 끈 지금 출력으로
//   tools/fixtures/options_baseline_new.json 에 따로 등록한다. 기존 해시 파일은 건드리지 않고, 같은 파일이 양쪽에 있으면 기존 쪽이 이긴다.
//   대조는 node tools/check_options_default.js 로 한다. 새 예제는 --make-new 로 미리 보고 --make-new --write 로 등록한다.
//   기준 파일로 직접 > 리디렉션하면 셸이 읽기 전에 지운다. 의도한 기존 값 변경은 해당 칸만 직접 수정하고 다시 대조한다.
//   12-18: --make-new 는 이미 등록된 해시를 덮지 않고 빠진 파일만 보탠다. '기준 없음' = 등록 안 된 새 예제, '달라짐' = 등록된 값이 바뀜
const fs = require('node:fs'), path = require('node:path'), {runNode} = require('./hw_env.js'), crypto = require('node:crypto'), os = require('node:os');
const ROOT = path.join(__dirname, '..');
const h = s => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);
const files = [];
(function walk(d) { for (const f of fs.readdirSync(d)) { if (['bad', 'defect', 'fixtures', 'options'].includes(f)) continue; const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else if (/\.hwt$/.test(f) || /^examples\/[^/]*\.json$/.test(path.relative(ROOT, p))) files.push(path.relative(ROOT, p)); } })(path.join(ROOT, 'examples'));
(function walk(d) { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else if (/\.hwt$/.test(f)) files.push(path.relative(ROOT, p)); } })(path.join(ROOT, 'recipes'));
const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hwdef-')), 'c.circuit.json');
process.on('exit', () => fs.rmSync(path.dirname(tmp), {recursive: true, force: true}));
function measure(skip = {}) {
  const out = {};
  for (const f of [...new Set(files)].sort()) {
    if (skip[f]) continue;
    const e = {};
    for (const [k, args] of [['run', ['run', f]], ['check', ['check', f]], ['circuit', ['convert', f, '-o', tmp, '--to', 'circuit']]]) {
      const r = runNode(['tools/hw.js', ...args], {cwd: ROOT});
      e[k] = k === 'circuit' ? (r.status === 0 ? h(fs.readFileSync(tmp, 'utf8')) : 'rc' + r.status) : h(r.stdout) + ':' + r.status;
    }
    out[f] = e;
  }
  return out;
}
if (process.argv.includes('--make')) { console.log(JSON.stringify(measure(), null, 1)); process.exit(0); }
const base0 = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/options_baseline.json'), 'utf8'));
const NEW_FILE = path.join(__dirname, 'fixtures/options_baseline_new.json'), baseNewFile = fs.existsSync(NEW_FILE) ? JSON.parse(fs.readFileSync(NEW_FILE, 'utf8')) : {};
const base = {...baseNewFile, ...base0};
function addNew(original, registered, measured) {
  const result = {...registered};
  for (const [file, row] of Object.entries(measured))
    if (!original[file] && !registered[file]) result[file] = row;
  return result;
}
if (process.argv.includes('--make-new')) {
  const out = addNew(base0, baseNewFile, measure(base));
  const text = JSON.stringify(out, null, 1) + '\n';
  if (process.argv.includes('--write')) {
    const next = NEW_FILE + '.' + process.pid;
    fs.writeFileSync(next, text, {flag: 'wx'});
    try { fs.renameSync(next, NEW_FILE); }
    finally { fs.rmSync(next, {force: true}); }
    console.log('새 예제 등록', Object.keys(out).length - Object.keys(baseNewFile).length);
  } else process.stdout.write(text);
  process.exit(0);
}

function compare(expected, actual, report = () => {}) {
  let n = 0, diff = 0, missing = 0;
  for (const f of new Set([...Object.keys(expected), ...Object.keys(actual)])) {
    for (const k of ['run', 'check', 'circuit']) {
      n++;
      if (!expected[f]) {
        missing++;
        report(`기준 없음(새 예제 - 확인 후 node tools/check_options_default.js --make-new --write 로 등록): ${f} ${k}`);
      } else if (!actual[f] || expected[f][k] !== actual[f][k]) {
        diff++;
        report(`달라짐: ${f} ${k}`);
      }
    }
  }
  return {n, diff, missing};
}

// 기존 두 기준 보존, 한 칸 변경, 새 예제, 등록된 파일 삭제를 각각 확인한다.
const assert = require('node:assert/strict');
const row = {run: 'a', check: 'b', circuit: 'c'}, changed = {...row, run: 'x'};
const sample = {old: changed, saved: changed, added: row};
assert.deepEqual(addNew({old: row}, {saved: row}, sample), {saved: row, added: row});
assert.deepEqual(compare({old: row}, {old: changed, added: row}), {n: 6, diff: 1, missing: 3});
assert.deepEqual(compare({old: row}, {}), {n: 3, diff: 3, missing: 0});
console.log('심은 결함(기준 해시 1칸 변경): 달라짐 1 -> 잡힘');

const {n, diff, missing} = compare(base, measure(), console.log);
console.log(`기본 동작 불변: 파일 ${Object.keys(base).length}개(기존 기준 ${Object.keys(base0).length} + 새 예제 등록 ${Object.keys(baseNewFile).filter(f => !base0[f]).length}) x 3(run·check·회로) = ${n}건 해시 대조, 기준 없음 ${missing}, 달라짐 ${diff}`);
process.exitCode = diff === 0 && missing === 0 && n > 0 ? 0 : 1;
