'use strict';
// hw.js crosscheck <회로> <ref.py:함수> --n 10000
// 같은 무작위 입력(경계값을 일부러 많이 섞음)을 회로와 파이썬 판에 똑같이 넣고 출력(또는 기억 칸) 일치율을 잰다.
// 도구가 하는 일: 입력 칸 이름 순서 맞추기(이름으로 넣음) · 입력을 f32 로 맞춰 두 쪽에 같은 값 주기 · 파이썬 판의 기억 상태 이어 부르기 · 일치율·어긋난 예 보고.
// 파이썬 판 규칙: def 함수(inp) 또는 def 함수(inp, state). inp = {입력 칸 이름: 값(f32 로 맞춘 float)}, state = 틱 사이에 이어지는 빈 dict(처음엔 {}).
//   돌려주는 것 = {출력 이름 또는 기억 칸 이름: 값} 또는 회로 출력 순서대로의 목록. 돌려준 이름만 비교하고, 안 돌려준 출력은 "비교 안 함" 으로 알린다.
const fs = require('node:fs'), path = require('node:path');
const L = require('./hw_lib.js');

const f32 = Math.fround;
const _buf = new Float32Array(1), _u32 = new Uint32Array(_buf.buffer);
function nextAfter32(x, dir) { // f32 에서 다음/이전 값
  x = f32(x); if (x === 0) return dir > 0 ? 1.401298464324817e-45 : -1.401298464324817e-45;
  _buf[0] = x; _u32[0] += (x > 0) === (dir > 0) ? 1 : -1; return _buf[0];
}
function rng(seed) { // mulberry32
  let a = (seed >>> 0) || 1;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// 입력 칸 하나의 값 뽑기: 처음값·양 끝·0·±1·반 칸·사용자 경계값·그 f32 바로 옆 값·정수 구간·전체 구간 고르게.
function sampler(cell, extra, rnd) {
  const lo = cell.min, hi = cell.max, isInt = cell.grid >= 1, init = cell.initial;
  const inR = v => Number.isFinite(v) && v >= lo && v <= hi;
  const pool = [...new Set([init, 0, 1, -1, 0.5, -0.5, 2, ...extra, ...extra.map(v => v + 0.5), ...extra.map(v => v - 1)].filter(v => inR(v) && (!isInt || Number.isInteger(v))))];
  const win = [Math.max(lo, -64), Math.min(hi, 64)];
  const snap = v => { v = Math.min(hi, Math.max(lo, v)); return f32(isInt ? Math.round(v) : v); };
  return () => {
    const r = rnd();
    if (r < 0.04) return snap(init);
    if (r < 0.07) return snap(lo);
    if (r < 0.10) return snap(hi);
    if (r < 0.34 && pool.length) return snap(pool[Math.floor(rnd() * pool.length)]);
    if (r < 0.40 && pool.length && !isInt) { // 경계값 바로 옆(f32 한 칸 위·아래)
      const v = pool[Math.floor(rnd() * pool.length)], w = nextAfter32(v, rnd() < 0.5 ? 1 : -1);
      return inR(w) ? w : snap(v);
    }
    if (r < 0.60 && win[1] >= win[0]) { // 작은 구간: 정수 또는 반·4분의 1 칸
      const k = Math.floor(win[0]) + Math.floor(rnd() * (Math.floor(win[1]) - Math.floor(win[0]) + 1));
      return snap(isInt ? k : k + [0, 0, 0.25, 0.5, 0.75][Math.floor(rnd() * 5)]);
    }
    return snap(lo + rnd() * (hi - lo)); // 전체 구간
  };
}

const DRIVER = `
import sys, json, os, importlib.util, inspect, traceback, math
sys.dont_write_bytecode = True
mod_path, fname, in_path, out_path, names_path = sys.argv[1:6]
sys.path.insert(0, os.path.dirname(os.path.abspath(mod_path)))
spec = importlib.util.spec_from_file_location('hw_ref_module', mod_path)
mod = importlib.util.module_from_spec(spec)
try:
    spec.loader.exec_module(mod)
    f = getattr(mod, fname)
except Exception:
    print(json.dumps({'error': traceback.format_exc()[-1500:]})); sys.exit(3)
names = json.load(open(names_path))
ticks = json.load(open(in_path))
params = inspect.signature(f).parameters
two = len(params) >= 2 and 'knobs' not in list(params)[:2]
knobs = json.load(open(sys.argv[6])) if len(sys.argv) > 6 else None
want_knobs = knobs is not None and 'knobs' in params   # 손잡이: 함수가 knobs 인자를 받으면 {이름: 값} 을 넘긴다(회로의 손잡이 값과 항상 같음)
state = {}
out = []
for t, inp in enumerate(ticks):
    try:
        if want_knobs: r = f(inp, state, knobs=knobs) if two else f(inp, knobs=knobs)
        else: r = f(inp, state) if two else f(inp)
    except Exception:
        print(json.dumps({'error': '틱 %d 입력 %s 에서 파이썬 판이 실패했습니다:\\n%s' % (t + 1, json.dumps(inp, ensure_ascii=False), traceback.format_exc()[-1200:])})); sys.exit(3)
    if isinstance(r, (list, tuple)):
        if len(r) != len(names):
            print(json.dumps({'error': '파이썬 판이 목록 %d 개를 돌려줬는데 회로 출력은 %d 개입니다(%s)' % (len(r), len(names), ','.join(names))})); sys.exit(3)
        r = dict(zip(names, r))
    if not isinstance(r, dict):
        print(json.dumps({'error': '파이썬 판은 {이름: 값} 또는 목록을 돌려줘야 합니다(받은 것: %s)' % type(r).__name__})); sys.exit(3)
    row = {}
    for k, v in r.items():
        v = float(v)
        if math.isnan(v) or math.isinf(v): v = None
        row[str(k)] = v
    out.append(row)
json.dump(out, open(out_path, 'w'))
`;

function crosscheck(file, refSpec, opts) {
  const colon = String(refSpec || '').lastIndexOf(':');
  if (colon <= 0 || colon === refSpec.length - 1) { const e = new Error('crosscheck 의 두 번째 인자는 <ref.py>:<함수이름> 꼴이어야 합니다 (예: jump_ref.py:ref)'); e.usage = true; throw e; }
  const refFile = refSpec.slice(0, colon), fname = refSpec.slice(colon + 1);
  const n = opts.n !== undefined ? Number(opts.n) : 10000;
  if (!(Number.isInteger(n) && n >= 1 && n <= 5000000)) { const e = new Error('--n 은 1..5000000 정수여야 합니다'); e.usage = true; throw e; }
  const seed = opts.seed !== undefined ? Number(opts.seed) : 1, tol = opts.tol !== undefined ? Number(opts.tol) : 0;
  if (!Number.isFinite(seed) || !(tol >= 0)) { const e = new Error('--seed 는 숫자, --tol 은 0 이상 숫자여야 합니다'); e.usage = true; throw e; }
  const extra = opts.edge ? String(opts.edge).split(',').map(s => Number(s.trim())).filter(Number.isFinite) : [];
  if (opts.edge && !extra.length) { const e = new Error('--edge 는 쉼표로 나눈 숫자여야 합니다 (예: --edge 999,0.8)'); e.usage = true; throw e; }

  if (!fs.existsSync(refFile)) L.fail('파일', `파이썬 판 파일이 없습니다: ${refFile}`);
  const loaded = L.load(file), c = L.compile(loaded);
  const inputs = c.program.cells.filter(x => x.policy === 1), mems = c.program.cells.filter(x => x.policy === 3);
  const outNames = c.program.outputs.map(o => o.name), memNames = mems.map(m => m.name);
  const rnd = rng(seed), draw = inputs.map(cell => sampler(cell, extra, rnd));
  const ticks = Array.from({length: n}, () => Object.fromEntries(inputs.map((cell, i) => [cell.name, draw[i]()])));

  const dir = L.tmpDir();
  try {
    const inF = L.writeJson(dir, 'in.json', ticks), namesF = L.writeJson(dir, 'names.json', outNames), outF = path.join(dir, 'out.json'), drv = path.join(dir, 'driver.py');
    fs.writeFileSync(drv, DRIVER);
    const knobList = loaded.state && loaded.state.knobs;   // .hwt 의 손잡이(없으면 예전 그대로)
    const knobF = knobList ? L.writeJson(dir, 'knobs.json', Object.fromEntries(knobList.map(k => [k.name, k.value]))) : null;
    const r = L.spawn(L.pythonPath(), ['-I', drv, path.resolve(refFile), fname, inF, outF, namesF, ...(knobF ? [knobF] : [])]);
    if (r.status !== 0 || !fs.existsSync(outF)) {
      let msg = ((r.stdout || '').trim().split('\n').pop() || '') || (r.stderr || String(r.error || '')).slice(-600);
      try { msg = JSON.parse(msg).error || msg; } catch (e) { /* 그대로 */ }
      L.fail('실행', `파이썬 판을 돌리지 못했습니다 (${refFile}:${fname}): ${String(msg).slice(-1200)}`);
    }
    const ref = JSON.parse(fs.readFileSync(outF, 'utf8'));
    const js = L.runCircuit(c.circuit, ticks);
    const known = new Set([...outNames, ...memNames]), keys = Object.keys(ref[0] || {});
    const unknown = keys.filter(k => !known.has(k));
    if (unknown.length) L.fail('입력', `파이썬 판이 돌려준 이름 ${unknown.join(', ')} 이(가) 회로의 출력·기억 칸에 없습니다 (출력: ${outNames.join(', ') || '-'} · 기억 칸: ${memNames.join(', ') || '-'})`);
    if (!keys.length) L.fail('입력', '파이썬 판이 아무 이름도 돌려주지 않았습니다');
    const per = Object.fromEntries(keys.map(k => [k, {mismatches: 0, values: new Map()}]));
    let bad = 0; const examples = [];
    for (let t = 0; t < n; t++) {
      const tk = js.ticks[t]; let tickBad = false; const diffs = {};
      for (const k of keys) {
        const rv = ref[t][k], cv = outNames.includes(k) ? tk.outputs[k] : tk.cells[k];
        let same;
        if (rv === null || rv === undefined) same = !Number.isFinite(cv);
        else same = tol > 0 ? Math.abs(cv - rv) <= tol * Math.max(1, Math.abs(rv)) : cv === f32(rv) || (cv === 0 && f32(rv) === 0);
        const pk = per[k]; pk.values.set(cv, (pk.values.get(cv) || 0) + 1);
        if (!same) { pk.mismatches++; tickBad = true; diffs[k] = {ref: rv, circuit: cv}; }
      }
      if (tickBad) { bad++; if (examples.length < 8) examples.push({tick: t + 1, input: ticks[t], diffs}); }
    }
    const coverage = {}, warnings = [];
    for (const k of keys) {
      const vals = [...per[k].values.entries()].sort((a, b) => b[1] - a[1]), top = vals[0];
      coverage[k] = {distinct: vals.length, topValue: top[0], topShare: Number((top[1] / n).toFixed(4)), mismatches: per[k].mismatches};
      if (top[1] / n >= 0.99) warnings.push(`'${k}' 은 ${(100 * top[1] / n).toFixed(1)}% 가 같은 값(${top[0]}) 이라 이 입력으로는 판별력이 거의 없습니다. --edge 로 경계값을 더하거나 --n 을 늘리세요`);
    }
    return {
      ok: bad === 0, command: 'crosscheck', file, ref: refSpec, n, seed, tol,
      matched: n - bad, mismatched: bad, matchPercent: Number((100 * (n - bad) / n).toFixed(4)),
      compared: keys, notCompared: outNames.filter(o => !keys.includes(o)), perName: Object.fromEntries(keys.map(k => [k, coverage[k]])),
      ...(knobList ? {knobs: Object.fromEntries(knobList.map(k => [k.name, k.value]))} : {}), ...(warnings.length ? {warnings} : {}), examples
    };
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
}

module.exports = {crosscheck, sampler, rng, nextAfter32};
