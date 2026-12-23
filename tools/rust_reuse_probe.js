// Copy of the team lead's reuse probe (scratchpad/reuse_probe.js) with an optional stream file as 2nd argument.
// Usage: node tools/rust_reuse_probe.js <circuit.json> [stream.json]
// 재활용 여지 재기: (A) 같은 계산 합치기 (B) 바뀐 곳만 다시 계산 (C) 결과 캐시·자주 나오는 꼴 표
'use strict';
const fs = require('fs');
const H = require('../web/hwcore.js');
const d = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
if (process.argv[3]) d.inputs = JSON.parse(fs.readFileSync(process.argv[3], 'utf8')).inputs;   // optional stream file
const p = H.compile(d), nc = p.cells.length;
// (A) 같은 종류·같은 항·같은 편향·같은 문·같은 후보면 하나로 (바뀐 wire 로 다시 이름 붙여 끝까지 반복)
const canon = new Map(), alias = new Map(); let merged = 0, wsaved = 0;
const A = w => alias.has(w) ? alias.get(w) : w;
for (const o of p.ops) {
  const key = JSON.stringify([o.kind, o.terms.map(([w, k]) => [A(w), H.hex(k)]), H.hex(o.bias),
    o.gate.map(([w, k]) => [A(w), H.hex(k)]), H.hex(o.gateBias), o.candidates.map(A)]);
  if (canon.has(key)) { alias.set(o.wire, canon.get(key)); merged++; wsaved += o.terms.length + o.gate.length; }
  else canon.set(key, o.wire);
}
const W = p.layers.reduce((s, l) => s + l.weights.length, 0);
// 실행하며 값 기록
const r = H.createRunner(p), ticks = d.inputs, vals = [];
for (const x of ticks) { r.advance(x); vals.push(Uint32Array.from(new Uint32Array(Float32Array.from(r.values).buffer))); }
// (B) 앞 틱과 비교해 입력 중 하나라도 바뀐 연산 비율
const deps = p.ops.map(o => [...o.terms.map(t => t[0]), ...o.gate.map(t => t[0]), ...o.candidates]);
let dirtySum = 0, changedSum = 0;
for (let t = 1; t < vals.length; t++) {
  const a = vals[t - 1], b = vals[t];
  let dirty = 0, changed = 0;
  p.ops.forEach((o, i) => { if (deps[i].some(w => a[w] !== b[w])) dirty++; if (a[o.wire] !== b[o.wire]) changed++; });
  dirtySum += dirty; changedSum += changed;
}
const n1 = Math.max(1, vals.length - 1);
// (C) 틱 전체 캐시: (현재 칸 값 전체) 가 앞에서 나온 적 있나
const seen = new Set(); let hit = 0;
for (const v of vals) { const k = Array.from(v.slice(0, nc)).join(','); if (seen.has(k)) hit++; else seen.add(k); }
// (C') 연산 하나 단위 캐시(n-gram 꼴): 그 연산의 입력 값 묶음이 앞에서 나온 적 있나
let opHit = 0, opAll = 0, tableable = 0;
p.ops.forEach((o, i) => {
  const s = new Set();
  for (const v of vals) { const k = deps[i].map(w => v[w]).join(','); opAll++; if (s.has(k)) opHit++; else s.add(k); }
  if (s.size <= 16) tableable++;
});
console.log(JSON.stringify({
  ticks: vals.length, cells: nc, ops: p.ops.length, weights: W,
  A_merged_ops: merged, A_merged_pct: +(100 * merged / p.ops.length).toFixed(1), A_weights_saved_pct: +(100 * wsaved / W).toFixed(1),
  B_dirty_pct: +(100 * dirtySum / n1 / p.ops.length).toFixed(1), B_value_changed_pct: +(100 * changedSum / n1 / p.ops.length).toFixed(1),
  C_tick_cache_hit_pct: +(100 * hit / vals.length).toFixed(1), C_op_cache_hit_pct: +(100 * opHit / opAll).toFixed(1),
  C_ops_with_16_or_fewer_patterns_pct: +(100 * tableable / p.ops.length).toFixed(1)
}));
