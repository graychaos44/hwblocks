'use strict';
// hw.js(터미널 도구)가 함께 쓰는 부품: 파일 읽기, 컴파일, 실행, hwrun·파이썬 호출.
// 컴파일은 항상 tools/block_state.js 의 compileState 를 거친다(새 컴파일러 없음).
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), cp = require('node:child_process');
const ROOT = path.join(__dirname, '..');
const H = require('../web/hwcore.js'), B = require('./block_state.js'), HWT = require('./hwt.js');
const {run: nodeRun} = require('./run_node.js');

class CliError extends Error {
  constructor(info) { super(info.message); this.name = 'CliError'; this.info = info; }
}
const fail = (kind, message, extra = {}) => { throw new CliError({kind, message, ...extra}); };

// ---------------------------------------------------------------- 파일 읽기
// 종류: hwt(글 회로) / blocks(편집기 저장 형식) / circuit(낮은 단계 회로 JSON) / libitem(library/*.json 부품 한 개)
function load(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { fail('파일', `파일을 읽을 수 없습니다: ${file} (${e.code || e.message})`); }
  const isJson = /^\s*[\[{]/.test(text) && path.extname(file).toLowerCase() !== '.hwt';
  if (!isJson) {
    let parsed;
    try { parsed = HWT.parse(text); } catch (e) { if (e instanceof HWT.HwtError) fail('문법', e.message, {line: e.line, col: e.col, file}); throw e; }
    return {kind: 'hwt', file, text, state: parsed.state, used: parsed.used};
  }
  let json;
  try { json = JSON.parse(text); } catch (e) { fail('문법', 'JSON 문법 오류: ' + e.message, {file}); }
  json = require('../web/libpack.js').unpack(json);   // 100KB 넘는 라이브러리 부품은 압축돼 있다(같은 하위 트리를 한 번만 적음). 압축이 아니면 그대로.
  if (json && json.blocks && Array.isArray(json.blocks.blocks)) return {kind: 'blocks', file, state: json};
  if (json && Array.isArray(json.parts) && Array.isArray(json.cells)) return {kind: 'circuit', file, circuit: H.normalizeRelations(json)}; // 비교 '<' '<=' '!=' 는 여기서 '>' '>=' '==' 로 바꿔 파이썬·러스트도 같은 회로를 받게 한다
  if (json && json.definition && json.ports) return {kind: 'libitem', file, item: json, state: B.libraryWorkspace(json)};
  if (json && Array.isArray(json.blocks) === false && json.blocks && json.blocks.blocks) return {kind: 'blocks', file, state: json};
  fail('형식', `알 수 없는 JSON 형식입니다: ${file} (hwt 글, 블록 JSON(blocks.blocks), 회로 JSON(parts/cells), 라이브러리 부품 중 하나여야 합니다)`);
}

const stateInputs = s => Array.isArray(s.inputs) ? s.inputs : [];
// 컴파일. ids=true 이면 .hwt 의 줄:칸을 블록 id('h줄:칸')로 달아 오류·경고 위치를 알 수 있게 한다.
// (id 는 회로의 blockId 만 바꾼다. 망 구조·통계는 같다.)
function compile(loaded, {ids = false, instances = false, traceNames = false} = {}) {
  const attempt = useIds => {
    if (loaded.kind === 'circuit') return {circuit: loaded.circuit};
    const state = loaded.kind === 'hwt' ? (useIds ? HWT.withIds(loaded.state) : HWT.clean(loaded.state)) : loaded.state;
    return {circuit: B.compileState(state, stateInputs(loaded.state), {...(instances ? {instanceNames: true} : {}), ...(traceNames ? {traceNames: true} : {})}), state};
  };
  let r;
  try { r = attempt(ids); } catch (e) {
    if (e instanceof CliError) throw e;
    if (e && e.name === 'PackLinkError') fail('무결성', e.message, {file: loaded.file, problems: e.problems});   // 압축 조립: 풀기 전 해시 검사에서 막힘(조용히 진행하지 않는다)
    let pos = null;
    if (loaded.kind === 'hwt') {
      let blockId = ids ? e.blockId : null;
      if (!ids) { try { attempt(true); } catch (e2) { blockId = e2.blockId; } }
      pos = HWT.posOfId(blockId);
    }
    fail('컴파일', e.message, {...(pos || {}), file: loaded.file, blockId: e.blockId});
  }
  let program;
  try { program = H.compile(r.circuit); } catch (e) { fail('컴파일', e.message, {file: loaded.file}); }
  return {circuit: r.circuit, program, state: r.state};
}

function stats(program, circuit) {
  const s = H.statistics(program);
  const inputs = program.cells.filter(c => c.policy === 1).length, memories = program.cells.filter(c => c.policy === 3).length;
  return {
    parts: circuit.parts.length, inputCells: inputs, memoryCells: memories, outputs: program.outputs.length,
    ops: program.ops.length, layers: s.layers, weights: s.weights,
    clippedConnections: s.clippedConnections || 0, automaticConnections: s.automaticConnections,
    connectionKinds: s.connectionKinds, approximateComparisons: s.approximateComparisons
  };
}

// ---------------------------------------------------------------- 이름표 (.hwt 정하기 이름 + 줄:칸)
// 회로 부품은 p534 같은 내부 id 라 읽기 어렵다. .hwt 글에서 온 회로는 부품의 blockId('h줄:칸')로
// 그 부품이 들어 있는 정하기(출력·기억·함수) 이름을 찾아 `이름 (줄:칸)` 으로 보여 준다. 블록 JSON 은 입력 선언 위치를 보존한 경우에 이름을 읽는다.
function blockLabeler(loaded) {
  const m = new Map();
  if (loaded && (loaded.kind === 'hwt' || loaded.kind === 'blocks') && loaded.state) {
    const own = b => {
      const f = b.fields || {};
      if (b.type === 'hw_let') return '정하기 ' + f.NAME + (Number(f.DIM || 0) ? '[' + ['I', 'J'].slice(0, Number(f.DIM)).map(k => f[k]).join('][') + ']' : '');
      if (b.type === 'hw_output') return '출력 ' + f.NAME;
      if (b.type === 'hw_function') return '함수 ' + f.NAME;
      if (b.type === 'hw_memory' && b.inputs && b.inputs.NEXT) return '기억 ' + f.NAME + ' 다음값';
      return null;
    };
    const visit = (b, outer) => {
      if (!b || typeof b !== 'object') return;
      const lab = own(b) || outer;
      if (b.__pos && lab && !m.has(b.__pos[0] + ':' + b.__pos[1])) m.set(b.__pos[0] + ':' + b.__pos[1], lab);
      for (const io of Object.values(b.inputs || {})) { visit(io.block, lab); visit(io.shadow, lab); }
      if (b.next) visit(b.next.block, outer);
      for (const d of b.extraState?.definitions || []) visit(d, outer);
      if (b.extraState?.setup) visit(b.extraState.setup, outer);
    };
    for (const t of loaded.state.blocks?.blocks || []) visit(t, null);
  }
  const nameAt = (line, col) => m.get(line + ':' + col) || null;
  const byBlockId = id => { const r = /^h(\d+):(\d+)$/.exec(id || ''); return r ? {line: +r[1], col: +r[2], name: nameAt(+r[1], +r[2])} : null; };
  const text = id => { const r = byBlockId(id); return r ? (r.name ? `${r.name} (${r.line}:${r.col})` : `${r.line}:${r.col}`) : null; };
  return {size: m.size, nameAt, byBlockId, text};
}

// ---------------------------------------------------------------- 틱별 추적(--trace, 기본 꺼짐)
// 이름 붙은 중간값(정하기 이름·출력·기억 칸·입력 칸)을 틱마다 한 줄 JSON(jsonl)로 뽑는다. 계산은 건드리지 않고 같은 입력으로 실행기를 한 번 더 돌려 읽기만 한다.
// 한 줄: {"tick":n,"input":{칸:값},"names":{정하기 이름:값},"outputs":{출력:값},"memory":{칸:값(현재)}}
// 이름 목록은 compile(..., {traceNames:true}) 가 회로의 traceNames(정하기 이름 -> 부품 id)로 준다. names 에 묶음(벡터) 이름은 들어가지 않는다.
function traceAvailable(c) {
  const out = {names: Object.keys(c.circuit.traceNames || {}), outputs: c.program.outputs.map(o => o.name), memory: c.program.cells.filter(x => x.policy === 3).map(x => x.name), input: c.program.cells.filter(x => x.policy === 1).map(x => x.name)};
  return out;
}
function writeTrace(c, ticks, file, wanted) {
  const av = traceAvailable(c), tn = c.circuit.traceNames || {}, num = v => Number.isFinite(v) ? v : String(v);
  const all = new Set([...av.names, ...av.outputs, ...av.memory, ...av.input]);
  if (wanted) { const bad = wanted.filter(w => !all.has(w)); if (bad.length) { const e = new Error(`--trace-names 에 없는 이름: ${bad.join(', ')} (쓸 수 있는 이름: 정하기 ${av.names.length}개 ${av.names.slice(0, 12).join(',')}${av.names.length > 12 ? ' ...' : ''} · 출력 ${av.outputs.join(',') || '-'} · 기억 ${av.memory.join(',') || '-'} · 입력 ${av.input.join(',') || '-'})`); e.usage = true; throw e; } }
  const pick = names => wanted ? names.filter(n => wanted.includes(n)) : names;
  const nameWires = pick(av.names).map(n => [n, c.program.wire.get(tn[n])]).filter(([, w]) => w !== undefined);
  const runner = H.createRunner(c.program), lines = [];
  ticks.forEach((input, i) => {
    const r = runner.step(input), v = runner.values;
    const sel = (obj, names) => Object.fromEntries(pick(names).map(n => [n, num(obj[n])]));
    lines.push(JSON.stringify({tick: i + 1, input: sel(r.cells, av.input), names: Object.fromEntries(nameWires.map(([n, w]) => [n, num(v[w])])), outputs: sel(r.outputs, av.outputs), memory: sel(r.cells, av.memory)}));
  });
  fs.mkdirSync(path.dirname(path.resolve(file)), {recursive: true});
  fs.writeFileSync(file, lines.join('\n') + (lines.length ? '\n' : ''));
  return {file, ticks: lines.length, names: pick(av.names).filter(n => nameWires.some(([m]) => m === n)), outputs: pick(av.outputs), memory: pick(av.memory), input: pick(av.input)};
}

// ---------------------------------------------------------------- 범위 자르기 관측
// 맞춤 연결이 끼운 자르기(clamp)가 지금 입력 틱에서 실제로 값을 자르는지 돌려서 센다. 증명이 아니라 관측이다.
// 반환: 어댑터(kind 범위 자르기) 목록과 같은 순서의 배열 {ticks, clippedTicks} (못 재면 null).
function clipPicks(c) {
  const adapters = (c.circuit.adapters || []).filter(a => a.kind === '범위 자르기');
  const used = new Set(), picks = adapters.map(a => {
    const part = c.circuit.parts.find(p => p.op === 'clamp' && !used.has(p.id) && p.low === a.to.min && p.high === a.to.max);
    if (part) used.add(part.id);
    return part || null;
  });
  return {adapters, picks};
}
// 의도된 포화 판별(정적): 자르기 앞의 식이 "조건이 막아 주는 쪽에서는 받는 범위 안" 임을 간단한 구간 계산으로 증명하면 true.
// 예: 기억 n(0..90) 의 다음값 = 고르기(작다(n, 90), 더하기(n, 1), n) — 더하기(n, 1) 은 선언만 보면 0..91 이지만 n < 90 일 때만 쓰이므로 1..90.
// 증명 못 하면 false(경고는 그대로). 관측이 아니라 증명이라 입력에 상관없다. 구간 계산이 아는 부품: 상수·가중합(affine)·최소·최대·자르기·고르기(조건 좁히기). 조건은 크다·크거나같다·같다(같지 않다 = 끝값 건너뜀)·그리고·또는(거짓일 때)·아니다. 그 밖은 선언 범위.
function provenInside(c, part) {
  const circuit = c.circuit, byId = new Map(circuit.parts.map(p => [p.id, p])), ports = circuit.ports || {};
  const base = id => { const q = ports[id]; return q && Number.isFinite(q.min) && Number.isFinite(q.max) ? [q.min, q.max] : [-Infinity, Infinity]; };
  const isInt = id => ports[id] && ports[id].grid >= 1;
  const meet = (r, lo, hi) => [Math.max(r[0], lo), Math.min(r[1], hi)];
  const cst = id => { const p = byId.get(id); return p && p.op === 'constant' ? p.value : null; };
  // 조건 cond 가 참(yes=true)/거짓일 때 선(id)마다 좁혀지는 구간을 env 에 더한 새 env.
  function narrow(env, cond, yes) {
    const p = byId.get(cond); if (!p) return env;
    const e = new Map(env), put = (id, lo, hi) => { const r = meet(e.get(id) || base(id), lo, hi); e.set(id, r); };
    if (p.op === 'and' && yes) { let cur = env; for (const k of [p.a, p.b]) cur = narrow(cur, k, true); return cur; }
    if (p.op === 'or' && !yes) { let cur = env; for (const k of [p.a, p.b]) cur = narrow(cur, k, false); return cur; }   // 또는 이 거짓이면 두 쪽이 다 거짓
    if (p.op === 'not') return narrow(env, p.a, !yes);
    if (p.op !== 'compare' || p.epsilon !== undefined) return env;
    const ca = cst(p.a), cb = cst(p.b);
    // 관계 a > b / a >= b / a == b 를 (참이면 그대로, 거짓이면 반대로) 한쪽 선 X 와 상수 k 의 관계로 바꾼다.
    const apply = (id, rel, k) => {            // 선 id 에 대해 'id rel k' 가 성립(rel: > >= < <=)
      const step = isInt(id) ? 1 : 0;
      if (rel === '>') put(id, k + step, Infinity); else if (rel === '>=') put(id, k, Infinity);
      else if (rel === '<') put(id, -Infinity, k - step); else if (rel === '<=') put(id, -Infinity, k);
    };
    const flip = {'>': '<=', '>=': '<', '<': '>=', '<=': '>'}, mirror = {'>': '<', '>=': '<=', '<': '>', '<=': '>='};
    if (p.relation === '>' || p.relation === '>=') {
      if (cb !== null && ca === null) apply(p.a, yes ? p.relation : flip[p.relation], cb);
      else if (ca !== null && cb === null) apply(p.b, yes ? mirror[p.relation] : mirror[flip[p.relation]], ca);
    } else if (p.relation === '==' && yes) {
      if (cb !== null && ca === null) put(p.a, cb, cb); else if (ca !== null && cb === null) put(p.b, ca, ca);
    } else if (p.relation === '==' && !yes) {   // 같지 않다: 정수 칸의 한쪽 끝값이면 그 끝을 한 칸 줄인다(예: 잠금 != 0 이면 잠금 >= 1)
      const id = cb !== null && ca === null ? p.a : ca !== null && cb === null ? p.b : null, k = cb !== null && ca === null ? cb : ca;
      if (id && isInt(id)) { const cur = e.get(id) || base(id); if (cur[0] === k) put(id, k + 1, Infinity); else if (cur[1] === k) put(id, -Infinity, k - 1); }
    }
    return e;
  }
  const memo = new Map();
  function range(id, env, depth = 0) {
    if (depth > 40) return base(id);
    const key = id + '|' + [...env].map(([k, v]) => k + ':' + v[0] + ':' + v[1]).join(','); if (memo.has(key)) return memo.get(key);
    const p = byId.get(id); let r = env.get(id) || base(id);
    const sub = x => range(x, env, depth + 1);
    if (p) {
      if (p.op === 'constant') r = [p.value, p.value];
      else if (p.op === 'affine') { let lo = p.bias || 0, hi = p.bias || 0; for (const [t, w] of p.terms) { const q = sub(t); const a = q[0] * w, b = q[1] * w; lo += Math.min(a, b); hi += Math.max(a, b); } r = meet(r, lo, hi); }
      else if (p.op === 'min') { const a = sub(p.a), b = sub(p.b); r = meet(r, Math.min(a[0], b[0]), Math.min(a[1], b[1])); }
      else if (p.op === 'max') { const a = sub(p.a), b = sub(p.b); r = meet(r, Math.max(a[0], b[0]), Math.max(a[1], b[1])); }
      else if (p.op === 'clamp') { const a = sub(p.value); r = meet(r, Math.min(Math.max(a[0], p.low), p.high), Math.max(Math.min(a[1], p.high), p.low)); }
      else if (p.op === 'select') {
        const y = range(p.yes, narrow(env, p.condition, true), depth + 1), n = range(p.no, narrow(env, p.condition, false), depth + 1);
        r = meet(r, Math.min(y[0], n[0]), Math.max(y[1], n[1]));
      }
    }
    memo.set(key, r);
    return r;
  }
  const r = range(part.value, new Map());
  return r[0] >= part.low && r[1] <= part.high;
}
// 자르기 어댑터마다(clipPicks 와 같은 순서) 증명 여부. 못 찾은 부품은 false.
function clipProofs(c) {
  const {picks} = clipPicks(c);
  return picks.map(p => { try { return !!p && provenInside(c, p); } catch (e) { return false; } });
}
function observeClips(c, opts = {}) {
  const {adapters, picks} = clipPicks(c);
  if (!adapters.length) return [];
  let ticks;
  try { ticks = resolveTicks(c.circuit, c.program, {}).ticks; } catch (e) { return adapters.map(() => null); }
  const counts = picks.map(p => p ? 0 : null), first = picks.map(() => null);
  try {
    const runner = H.createRunner(c.program);
    let t = 0;
    for (const input of ticks) {
      runner.step(input); t++;
      picks.forEach((p, i) => { if (!p) return; const v = runner.values[c.program.wire.get(p.value)]; if (v < p.low || v > p.high) { counts[i]++; if (!first[i]) first[i] = {tick: t, value: v}; } });
    }
  } catch (e) { return adapters.map(() => null); }
  return counts.map((n, i) => n === null ? null : {ticks: ticks.length, clippedTicks: n, ...(opts.detail && first[i] ? {firstTick: first[i].tick, firstValue: first[i].value} : {})});
}
// 서브 옵션 --clip-warn(기본 꺼짐): 실행 중 맞춤 연결의 자르기가 값을 실제로 자르는 첫 틱에 경고를 한 번 낸다(자리마다 1회, 이후는 센다).
// 경고에는 자르는 자리의 이름(.hwt 이면 정하기 이름 줄:칸, 아니면 부품 id)·그때 값·받는 쪽 범위가 들어간다. 계산은 건드리지 않는다.
// labels: 부품 id -> 이름표(있으면). 반환 객체의 step(runner, 틱번호) 를 실행 루프에서 틱마다 부르면 된다.
function clipMonitor(c, labels = new Map(), onWarn = null) {
  const {adapters, picks} = clipPicks(c), sites = [];
  const blockLabel = a => { if (!a.blockId) return null; const m = /^h(\d+):(\d+)$/.exec(a.blockId); return m ? m[1] + ':' + m[2] : String(a.blockId); };
  picks.forEach((p, i) => {
    if (!p) return;
    const a = adapters[i], name = labels.get(p.id) || labels.get(p.value) || (blockLabel(a) ? '블록 ' + blockLabel(a) : p.id);
    sites.push({part: p, wire: c.program.wire.get(p.value), name, at: blockLabel(a), low: p.low, high: p.high, count: 0, firstTick: null, firstValue: null, maxOver: 0});
  });
  return {
    sites,
    step(runner, tick) {
      for (const s of sites) {
        const v = runner.values[s.wire];
        if (v < s.low || v > s.high) {
          s.count++; s.maxOver = Math.max(s.maxOver, v < s.low ? s.low - v : v - s.high);
          if (s.firstTick === null) {
            s.firstTick = tick; s.firstValue = v;
            if (onWarn) onWarn(`경고: 틱 ${tick} 에서 '${s.name}' 값 ${v} 이(가) 받는 쪽 범위 ${s.low}..${s.high} 를 넘어 조용히 잘렸습니다 (이 자리 경고는 한 번만, 횟수는 마지막에 요약)`);
          }
        }
      }
    },
    summary() { return sites.map(s => ({name: s.name, ...(s.at ? {at: s.at} : {}), range: [s.low, s.high], count: s.count, ...(s.count ? {firstTick: s.firstTick, firstValue: s.firstValue, maxOver: s.maxOver} : {})})); }
  };
}
// 관측 결과를 한 줄 글로.
function clipText(o) {
  if (!o) return '';
  return o.clippedTicks ? ` [관측: 입력 ${o.ticks}틱 중 ${o.clippedTicks}틱에서 실제로 값이 잘림]` : ` [관측: 입력 ${o.ticks}틱 동안 잘린 적 없음, 지금 입력에서는 무해해 보이나 증명은 아님]`;
}
// 기억 칸 선언 범위가 다음값 범위보다 좁은 칸의 알림 글.
function rangeNoteText(n) {
  return `기억 칸 '${n.cell}' 선언 범위 ${n.declared[0]}..${n.declared[1]} 이(가) 다음값 범위 ${n.next[0]}..${n.next[1]} 보다 좁습니다. 컴파일은 되지만 이 칸의 범위 근거가 빠져 층·연산이 늘고, 실행 중 '다음 칸 범위 밖' 오류가 날 수 있습니다`;
}

// ---------------------------------------------------------------- 입력과 실행
function parseInputsOption(opts) {
  let v;
  if (opts['inputs-file']) { try { v = JSON.parse(fs.readFileSync(opts['inputs-file'], 'utf8')); } catch (e) { fail('입력', `--inputs-file 을 읽을 수 없습니다: ${e.message}`); } if (v && !Array.isArray(v) && Array.isArray(v.inputs)) v = v.inputs; }
  else if (opts.inputs !== undefined) { try { v = JSON.parse(opts.inputs); } catch (e) { fail('입력', `--inputs JSON 문법 오류: ${e.message}`); } }
  else return null;
  if (Array.isArray(v) && v.length && v.every(x => typeof x === 'number')) v = [v]; // 한 틱
  else if (v && !Array.isArray(v) && typeof v === 'object') v = [v];
  if (!Array.isArray(v)) fail('입력', '--inputs 는 틱 목록([[...],[...]]), 한 틱([...]), 또는 {"칸이름":값} 이어야 합니다');
  return v;
}
function defaultTick(program) { return program.cells.filter(c => c.policy === 1).map(c => c.initial); }
// 실행할 입력 틱 목록을 정한다. 반환 {ticks, source}
function resolveTicks(circuit, program, opts) {
  let inputs = parseInputsOption(opts), source = '--inputs';
  if (!inputs) { inputs = Array.isArray(circuit.inputs) && circuit.inputs.length ? circuit.inputs : null; source = '파일의 입력 틱'; }
  const n = opts.ticks !== undefined ? Number(opts.ticks) : null;
  if (n !== null && !(Number.isInteger(n) && n >= 1)) fail('입력', '--ticks 는 1 이상의 정수여야 합니다');
  if (!inputs) { return {ticks: Array.from({length: n || 1}, () => defaultTick(program)), source: '입력 없음: 입력 칸 처음값'}; }
  if (n === null) return {ticks: inputs, source};
  if (n <= inputs.length) return {ticks: inputs.slice(0, n), source: source + ` 앞 ${n}틱`};
  if (opts['hold-last'] && inputs.length) { // 서브 옵션: 모자란 틱은 마지막 입력을 그대로 되풀이(.hwt 의 `틱 [...] * N` 과 같은 효과)
    const last = inputs[inputs.length - 1];
    return {ticks: inputs.concat(Array.from({length: n - inputs.length}, () => JSON.parse(JSON.stringify(last)))), source: source + ` + 마지막 입력 ${n - inputs.length}틱 되풀이(--hold-last)`};
  }
  fail('입력', `--ticks ${n} 인데 입력 틱은 ${inputs.length}개뿐입니다. --inputs 로 더 주거나 --ticks 를 줄이세요 (마지막 입력을 되풀이하려면 --hold-last)`);
}
// 입력이 선언 범위 밖일 때: 없음 표시(-1, 1e9 등)를 받으려면 입력(이름, ..., 없음=값, 대신=값) 을 쓴다는 안내(docs/HWT.md 15절). 안내만 붙이고 판정은 안 바꾼다.
function rangeHint(message) {
  const m = /^칸 범위 밖: (.+)$/.exec(String(message));
  return m ? `${message}  (안내: '${m[1]}' 이 선언한 범위 밖 값입니다. -1 이나 1e9 같은 "없음" 표시값이면 입력(${m[1]}, ..., 없음=값, 대신=값) 으로 받으세요: docs/HWT.md 15절, docs/MANUAL.md 센티널)` : message;
}
function runCircuit(circuit, ticks) {
  const c = {...circuit, inputs: ticks};
  try { return nodeRun(c); } catch (e) { fail('실행', rangeHint(e.message)); }
}

// ---------------------------------------------------------------- 바깥 도구
function pythonPath() {
  // 파이썬 찾는 규칙은 tools/hw_env.js 한 곳에 둔다(HW_PYTHON -> 메인 PC venv -> python3).
  return require('./hw_env.js').python();
}
function hwrunPath() {
  // HW_HWRUN 이 있으면 그것만 본다(없는 파일이면 없다고 알린다). 없으면 저장소 안의 빌드 결과를 본다.
  const cands = process.env.HW_HWRUN ? [process.env.HW_HWRUN] : [path.join(ROOT, 'rust/hwcore/target/release/hwrun')];
  for (const c of cands) if (fs.existsSync(c)) return {path: c};
  return {path: null, missing: `hwrun 실행 파일이 없습니다 (${cands.join(', ')}). 만들려면: cargo build --offline --release --manifest-path rust/hwcore/Cargo.toml`};
}
function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'hw-')); }
function spawn(cmd, args, o = {}) {
  const [program, ...argv] = [...require('./hw_env.js').pin(), cmd, ...args];
  return cp.spawnSync(program, argv, {
    stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', maxBuffer: 1 << 30,
    timeout: o.timeout || 300000, env: {...process.env, OMP_NUM_THREADS: '2', ...(o.env || {})}
  });
}
function writeJson(dir, name, obj) { const f = path.join(dir, name); fs.writeFileSync(f, JSON.stringify(obj)); return f; }

// hwrun 으로 회로를 돌려 JS 결과와 비트를 대조한다. 반환 {skipped?, mismatches, ticks, opt}
function hwrunCompare(circuit, ticks, jsResult, {opt, exportTo} = {}) {
  const hw = hwrunPath();
  if (!hw.path) return {skipped: true, reason: hw.missing};
  const dir = tmpDir();
  try {
    const f = writeJson(dir, 'c.json', {...circuit, inputs: ticks});
    const args = ['--circuit', f];
    if (opt && opt.length) args.push('--opt', opt.join(','));
    if (exportTo) args.push('--export', exportTo);
    const r = spawn(hw.path, args);
    if (r.status !== 0) return {skipped: false, error: `hwrun 실패(rc=${r.status}): ${(r.stderr || r.error || '').toString().slice(0, 300)}`};
    let out; try { out = JSON.parse(r.stdout); } catch (e) { return {skipped: false, error: 'hwrun 출력 JSON 해석 실패: ' + e.message}; }
    let mism = Math.abs(out.ticks.length - jsResult.ticks.length);
    const detail = [];
    for (let i = 0; i < Math.min(out.ticks.length, jsResult.ticks.length); i++) {
      for (const key of ['cells', 'nextCells', 'outputs']) {
        const a = out.ticks[i].bits[key], b = jsResult.ticks[i].bits[key];
        if (JSON.stringify(Object.keys(a).sort()) !== JSON.stringify(Object.keys(b).sort())) { mism++; if (detail.length < 5) detail.push(`틱 ${i + 1} ${key}: 이름 목록 다름`); continue; }
        for (const name of Object.keys(b)) if (a[name] !== b[name]) { mism++; if (detail.length < 5) detail.push(`틱 ${i + 1} ${key}[${name}]: hwrun ${a[name]} JS ${b[name]}`); }
      }
    }
    return {skipped: false, ticks: out.ticks.length, mismatches: mism, detail, opt: out.opt || null, hwrun: hw.path};
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
}

// 파이썬 기준 구현과 비트 대조 뒤 .hwc 내보내기. 반환 {ok, mismatches, out, log}
function pythonExport(circuit, ticks, jsResult, outFile) {
  const py = pythonPath(), dir = tmpDir();
  try {
    const c = writeJson(dir, 'c.json', {...circuit, inputs: ticks}), n = writeJson(dir, 'n.json', jsResult);
    fs.mkdirSync(path.dirname(path.resolve(outFile)), {recursive: true});
    const r = spawn(py, [path.join(ROOT, 'py/hwblocks_load.py'), c, n, '--check-network', '--export', outFile]);
    const log = ((r.stdout || '') + (r.stderr || '')).trim();
    const m = /어긋남 (\d+)/.exec(log);
    return {ok: r.status === 0 && fs.existsSync(outFile), rc: r.status, mismatches: m ? Number(m[1]) : null, python: py, log: log.slice(-400), out: outFile};
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
}

module.exports = {rangeHint, clipProofs, provenInside, writeTrace, traceAvailable, observeClips, clipMonitor, clipText, rangeNoteText, blockLabeler, ROOT, CliError, fail, load, compile, stats, stateInputs, parseInputsOption, defaultTick, resolveTicks, runCircuit, pythonPath, hwrunPath, spawn, tmpDir, writeJson, hwrunCompare, pythonExport};
