#!/usr/bin/env node
'use strict';
// 스크래치 대응 검사: (1) docs/SCRATCH_MAP.md 의 '가져옴' 부품이 라이브러리에 있다 (2) 원본에서 뽑은 블록 목록(out/ref_scratch, 있을 때만)이 표에 빠짐없이 들어 있다
// (3) 예제 scratch/ball_bounce.hwt 를 컴파일·실행해 따로 짠 시뮬레이션과 틱마다 대조한다.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict'), cp = require('node:child_process');
const ROOT = path.join(__dirname, '..');
const lib = JSON.parse(fs.readFileSync(path.join(ROOT, 'library/index.json')));
const ids = new Set(lib.items.map(i => i.id));
const md = fs.readFileSync(path.join(ROOT, 'docs/SCRATCH_MAP.md'), 'utf8');
// 표 줄: | 분류 | `opcode` | 이름 | 상태 | 대응 | 이유 |
const rows = md.split('\n').filter(l => /^\|\s*`[a-z]+_[a-z0-9_]+`/.test(l)).map(l => l.split('|').map(s => s.trim()).slice(1, -1));
const mapped = new Map();
for (const r of rows) {
  const [op, , status, target] = [r[0].replace(/`/g, ''), r[1], r[2], r[3]];
  assert(['이미 있음', '가져옴', '해당 없음'].includes(status), op + ' 상태가 이상합니다: ' + status);
  if (status === '가져옴') for (const m of target.matchAll(/`(sc_[a-z0-9_]+)`/g)) assert(ids.has(m[1]), op + ' 의 부품이 라이브러리에 없습니다: ' + m[1]);
  assert(!mapped.has(op), '표에 두 번 나옴: ' + op); mapped.set(op, status);
}
const ref = path.join(ROOT, 'out/ref_scratch/scratch-vm/src/blocks');
let refCount = 'ref 없음(건너뜀)';
if (fs.existsSync(ref)) {
  const all = new Set();
  for (const f of fs.readdirSync(ref).filter(f => /^scratch3_.*\.js$/.test(f) && !/core_example/.test(f))) {
    const s = fs.readFileSync(path.join(ref, f), 'utf8');
    for (const part of ['getPrimitives', 'getHats']) {
      const i = s.indexOf(part); if (i < 0) continue;
      const seg = s.slice(i, i + 9000);
      for (const m of seg.matchAll(/^\s+((?:control|data|event|looks|motion|operator|procedures|argument|sensing|sound)_[a-z0-9_]+):\s*(?:this\.|\{)/gm)) all.add(m[1]);
    }
  }
  const missing = [...all].filter(o => !mapped.has(o));
  assert.equal(missing.length, 0, '표에 없는 스크래치 블록: ' + missing.join(' '));
  const extra = [...mapped.keys()].filter(o => !all.has(o) && !/^operator_mathop_/.test(o));
  assert.equal(extra.length, 0, '원본에 없는 이름이 표에 있습니다: ' + extra.join(' '));
  refCount = all.size + '개 원본 블록 모두 표에 있음';
}
// 예제: 공 튕기기
const DX = [0, 1, 1, 1, 0, -1, -1, -1], DY = [1, 1, 0, -1, -1, -1, 0, 1];
const sim = []; { let x = 0, y = 0, h = 1; for (let t = 0; t < 80; t++) {
  const nx = t === 0 ? -6 + DX[h] : Math.max(-8, Math.min(8, x + DX[h])), ny = t === 0 ? 2 + DY[h] : Math.max(-8, Math.min(8, y + DY[h]));
  sim.push([nx, ny, h]); x = nx; y = ny;
  let dx = DX[h], dy = DY[h]; if ((x >= 8 && dx > 0) || (x <= -8 && dx < 0)) dx = -dx; if ((y >= 8 && dy > 0) || (y <= -8 && dy < 0)) dy = -dy;
  h = DX.findIndex((_, k) => DX[k] === dx && DY[k] === dy);
} }
const r = cp.spawnSync('node', ['tools/hw.js', 'run', 'scratch/ball_bounce.hwt', '--ticks', '80'], {cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26});
assert.equal(r.status, 0, r.stdout + r.stderr);
const out = JSON.parse(r.stdout), ticks = out.ticks || out.result?.ticks;
assert.equal(ticks.length, 80);
let bad = 0; ticks.forEach((t, i) => { const o = t.outputs; if (o['x'] !== sim[i][0] || o['y'] !== sim[i][1] || o['방향'] !== sim[i][2]) bad++; });
assert.equal(bad, 0, '공 튕기기 시뮬레이션과 어긋난 틱 ' + bad);
const walls = new Set(ticks.map(t => t.outputs['방향'])).size;
assert(walls >= 3, '방향이 3가지 이상 바뀌어야 합니다');
console.log(`스크래치 대응 통과: 표 ${mapped.size}줄, ${refCount}, 공 튕기기 80틱 시뮬레이션 어긋남 0 (방향 ${walls}가지)`);
