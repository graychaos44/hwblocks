#!/usr/bin/env node
'use strict';
// recipes/*/check.js 를 전부 돌려 통과 수를 낸다. 하나라도 실패하면 종료 코드 1.
// 또 recipes/index.json 의 부품 수·층 수·기억 칸 수·가중치 수가 hw.js check 의 실제 출력과 같은지 대조한다.
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const DIR = path.join(ROOT, 'recipes');
const names = fs.readdirSync(DIR).filter(n => fs.existsSync(path.join(DIR, n, 'check.js'))).sort();
let pass = 0;
const failed = [];

for (const n of names) {
  const r = cp.spawnSync(process.execPath, [path.join(DIR, n, 'check.js')], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28 });
  const line = (r.stdout || '').trim().split('\n').pop();
  if (r.status === 0) { pass++; console.log('통과 ' + line); } else { failed.push(n); console.log('실패 ' + n + '\n' + (r.stdout || '') + (r.stderr || '')); }
}

// 색인 숫자 대조
const index = JSON.parse(fs.readFileSync(path.join(DIR, 'index.json'), 'utf8'));
let indexBad = 0;
const indexNames = index.map(x => x.name).sort();
if (JSON.stringify(indexNames) !== JSON.stringify(names)) { indexBad++; console.log('색인 이름 불일치: ' + indexNames.join(',') + ' / ' + names.join(',')); }
for (const rec of index) {
  for (const c of rec.circuits) {
    const out = cp.spawnSync(process.execPath, [path.join(ROOT, 'tools', 'hw.js'), 'check', path.join('recipes', rec.name, c.file)], { cwd: ROOT, encoding: 'utf8' });
    let s;
    try { s = JSON.parse(out.stdout).stats; } catch (e) { s = null; }
    if (!s || s.parts !== c.parts || s.layers !== c.layers || s.memoryCells !== c.memoryCells || s.weights !== c.weights) {
      indexBad++; console.log(`색인 숫자 불일치: ${rec.name}/${c.file}`);
    }
  }
}

console.log(`기술 모음 검사 통과 ${pass}/${names.length}, 색인 불일치 ${indexBad}`);
process.exit(failed.length === 0 && indexBad === 0 && names.length > 0 ? 0 : 1);
