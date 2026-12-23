'use strict';
// 회로 정적 리뷰. 컴파일 결과(회로 JSON·망 통계)와 블록 트리를 읽어 문제 후보를 모은다.
// 심각도: 오류(고쳐야 함, 종료 코드 1) / 경고(고치는 것이 좋음) / 참고(알아 두면 좋음)
const fs = require('node:fs'), path = require('node:path');
const H = require('../web/hwcore.js'), P = require('../web/ports.js'), B = require('./block_state.js');
const HWT = require('./hwt.js'), L = require('./hw_lib.js'), LS = require('./learned_schema.js');

const SEV = {오류: 0, 경고: 1, 참고: 2};
const portText = s => {
  if (!s) return '?';
  if (s.kind === 'bool') return '참거짓(0/1)';
  if (s.kind === 'onehot') return `원핫 ${s.n}칸`;
  if (s.kind === 'index') return `번호 0..${(s.n ?? s.max + 1) - 1}`;
  if (s.kind === 'vector') return `묶음 ${s.n}칸`;
  return `${s.kind === 'int' ? '정수' : '실수'} ${s.min}..${s.max}`;
};
const COMPILE_FIX = [
  [/처음값이 범위/, "처음=값 을 최소~최대 안으로 맞추거나, 최소/최대를 넓히세요"],
  [/다음값을 연결/, "기억(이름, ..., 다음=식) 으로 다음값을 연결하세요"],
  [/다음값은 이름마다 한 곳/, "같은 이름 기억 칸의 다음=식 은 한 곳에만 쓰세요"],
  [/먼저 이름을 정해/, "정하기 이름 = 식 줄을 읽는 줄보다 위에 쓰세요"],
  [/내 블록을 먼저 정의/, "함수 ... 끝 으로 정의하거나 `사용 <라이브러리id>` 로 끌어오세요"],
  [/매개 이름과 입력 개수/, "호출(이름, ...) 의 값 개수를 함수 매개 개수와 맞추세요"],
  [/같은 이름의 칸 선언이 다릅니다/, "같은 이름의 입력/기억 칸은 최소·최대·처음·정수 선언을 똑같이 쓰세요"],
  [/비어 있는 값 연결/, "빈 자리에 식을 채우세요"],
  [/같은 이름을 두 번 정했습니다/, "정하기 이름을 바꾸거나 한 곳만 남기세요"],
  [/범위 배율을 정확히 증명/, "받는 쪽 범위를 넓히거나 2의 거듭제곱 배율로 맞추세요"],
  [/이 규격으로 정확히 바꿀 수 없습니다/, "포트 종류를 맞추거나 정수/번호로 바꾸는 식을 직접 쓰세요 (실수를 and/or 에 쓸 때는 입력에 정수=참을 적거나 크다(x, 0) 로 비교하세요)"],
  [/순환/, "같은 틱 안에서 자기 자신을 읽지 않게 기억 칸을 쓰세요"]
];
const fixFor = m => (COMPILE_FIX.find(([re]) => re.test(m)) || [0, '메시지의 줄:칸 근처 블록을 확인하세요'])[1];

const refs = p => [
  ...['a', 'b', 'condition', 'yes', 'no', 'index'].filter(k => p[k]).map(k => p[k]),
  ...(['boolean', 'abs', 'clamp', 'divide'].includes(p.op) && p.value ? [p.value] : []),
  ...(p.terms || []).map(t => t[0]), ...(p.gate || []).map(t => t[0]), ...(p.candidates || [])];

function walk(b, fn, seen = new Set()) {
  if (!b || typeof b !== 'object') return;
  fn(b);
  for (const io of Object.values(b.inputs || {})) { walk(io.block, fn); walk(io.shadow, fn); }
  if (b.next) walk(b.next.block, fn);
  for (const d of b.extraState?.definitions || []) walk(d, fn);
  if (b.extraState?.setup) walk(b.extraState.setup, fn);
}
function topBlocks(state) { return HWT.chainOf ? (state.blocks?.blocks || []).flatMap(t => HWT.chainOf(t)) : []; }
function posOf(b) { return b && b.__pos ? {line: b.__pos[0], col: b.__pos[1]} : null; }
const whereOf = (blockId, part) => { const p = HWT.posOfId(blockId); return p ? {...p, ...(part ? {part} : {})} : (blockId || part ? {...(blockId ? {block: blockId} : {}), ...(part ? {part} : {})} : null); };
const posOfSite = blockId => { const p = HWT.posOfId(blockId); return p ? p.line + ':' + p.col : null; };
const spell = w => w ? (w.line ? `${w.line}:${w.col}` : (w.part || w.block || '')) : '';

// ---------------------------------------------------------------- 블록 트리 점검
function treeChecks(state, add) {
  // 기억 칸·입력 칸 선언
  const scopes = new Map(); // 범위(함수 이름 또는 '') -> 칸 이름 -> 기록
  const visit = (b, scope) => {
    walk(b, x => {
      const f = x.fields || {};
      if (x.type === 'hw_memory' || x.type === 'hw_input') {
        const sc = scopes.get(scope) || scopes.set(scope, new Map()).get(scope);
        const key = x.type + ':' + String(f.NAME).trim();
        const rec = sc.get(key) || sc.set(key, {type: x.type, name: String(f.NAME).trim(), pos: posOf(x), hasNext: false}).get(key);
        if (x.inputs && x.inputs.NEXT && (x.inputs.NEXT.block || x.inputs.NEXT.shadow)) rec.hasNext = true;
        const lo = Number(f.MIN), hi = Number(f.MAX), ini = Number(f.INITIAL);
        const grid = String(f.GRID ?? '').trim() !== '' ? Number(f.GRID) : (f.INTEGER === 'TRUE' || f.INTEGER === true ? 1 : null);
        const label = x.type === 'hw_memory' ? '기억 칸' : '입력 칸';
        if (!(lo <= ini && ini <= hi)) add('오류', '처음값 범위 밖', posOf(x), `${label} '${f.NAME}' 의 처음값 ${ini} 이 범위 ${lo}..${hi} 밖입니다`, "처음=값 을 최소~최대 안으로 맞추거나 최소/최대를 넓히세요");
        else if (grid && ini % grid !== 0) add('오류', '처음값 격자 어긋남', posOf(x), `${label} '${f.NAME}' 의 처음값 ${ini} 이 격자 ${grid} 에 맞지 않습니다`, "처음값을 격자의 배수로 맞추세요");
      }
    });
  };
  // 함수 안 기억 칸은 호출마다 따로 생기므로 함수별로 범위를 나눈다.
  const top = topBlocks(state), fnDefs = [];
  for (const t of top) walk(t, x => { if (x.type === 'hw_function') fnDefs.push(x); });
  const nonFn = top.filter(t => t.type !== 'hw_function');
  for (const t of nonFn) visit(t, '');
  for (const fnb of fnDefs) { // 함수 본문과 준비 문장만(중첩 정의는 자기 차례에)
    const only = {type: fnb.type, fields: fnb.fields, inputs: fnb.inputs, extraState: {setup: fnb.extraState?.setup}};
    visit(only, 'fn:' + fnb.fields.NAME);
  }
  for (const [, sc] of scopes) for (const rec of sc.values()) {
    if (rec.type === 'hw_memory' && !rec.hasNext) add('오류', '다음값 없는 기억 칸', rec.pos, `기억 칸 '${rec.name}' 에 다음값 연결이 없습니다`, "기억(이름, ..., 다음=식) 처럼 다음 틱 값을 연결하세요 (읽기만 하는 곳이 아니라 선언 한 곳에는 필요)");
  }
  // 쓰이지 않는 함수 정의
  const defs = new Map();
  for (const fnb of fnDefs) if (!defs.has(fnb.fields.NAME)) defs.set(fnb.fields.NAME, fnb);
  const called = new Set(), queue = [];
  const collect = b => walk(b, x => { if (x.type === 'hw_call' && !called.has(x.fields.NAME)) { called.add(x.fields.NAME); queue.push(x.fields.NAME); } });
  const collectBody = fnb => { collect(fnb.inputs?.VALUE?.block); if (fnb.extraState?.setup) collect(fnb.extraState.setup); };
  for (const t of nonFn) collect(t);
  // collect() 는 중첩 정의 안으로도 들어가므로, 함수 본문 안의 호출만 따라가도록 함수는 따로 처리한다.
  while (queue.length) { const nm = queue.pop(); const d = defs.get(nm); if (d) collectBody(d); }
  for (const [name, d] of defs) if (!called.has(name)) {
    add('경고', '안 쓰이는 함수', posOf(d), `함수 '${name}' 은(는) 어디에서도 호출되지 않습니다${d.extraState?.libraryId ? ` (라이브러리 ${d.extraState.libraryId})` : ''}`, "호출(...) 로 쓰거나 이 정의(사용 줄)를 지우세요");
  }
  return fnDefs;
}

// ---------------------------------------------------------------- 회로 점검
function circuitChecks(c, add, loaded, opts) {
  const {circuit, program} = c;
  const parts = new Map(circuit.parts.map(p => [p.id, p])), cellById = new Map(circuit.cells.map(x => [x.id, x]));
  const portOf = id => (circuit.ports && circuit.ports[id]) || (program.wire.has(id) ? P.fromFact(program.facts[program.wire.get(id)]) : null);
  // 1) 출력까지 닿지 않는 칸·부품
  const live = new Set(), stack = circuit.outputs.map(o => o.value);
  while (stack.length) {
    const id = stack.pop();
    if (live.has(id)) continue;
    live.add(id);
    const p = parts.get(id); if (!p) continue;
    for (const r of refs(p)) stack.push(r);
    if (p.op === 'source') { const cell = cellById.get(id); if (cell && cell.policy === 3 && cell.next) stack.push(cell.next); }
  }
  const memberOf = new Map(); for (const g of circuit.onehot || []) for (const m of g.members) memberOf.set(m, g);
  const deadCells = circuit.cells.filter(x => !live.has(x.id));
  const groupAlive = g => g.members.some(m => live.has(m));
  const byGroup = new Map(), singles = [];
  for (const x of deadCells) {
    const oh = memberOf.get(x.id);
    if (oh) { if (!groupAlive(oh)) (byGroup.get('방향 ' + oh.name) || byGroup.set('방향 ' + oh.name, []).get('방향 ' + oh.name)).push(x); continue; }
    const m = /^(.+)\[\d+,\d+\]$/.exec(x.name);
    if (m) { (byGroup.get('입력묶음 ' + m[1]) || byGroup.set('입력묶음 ' + m[1], []).get('입력묶음 ' + m[1])).push(x); continue; }
    singles.push(x);
  }
  for (const x of singles) {
    const part = parts.get(x.id), kind = x.policy === 3 ? '기억 칸' : '입력 칸';
    add('경고', '안 쓰이는 칸', whereOf(part?.blockId, x.id), `${kind} '${x.name}' 은(는) 출력과 기억 다음값 어디에도 닿지 않습니다`, "칸을 읽는 식을 연결하거나 선언을 지우세요 (입력 칸이면 관측 목록에서 빼도 됩니다)");
  }
  for (const [g, list] of byGroup) {
    const part = parts.get(list[0].id);
    add('경고', '안 쓰이는 칸', whereOf(part?.blockId, list[0].id), `${g} 의 칸 ${list.length}개가 모두 쓰이지 않습니다`, "묶음을 읽는 식을 연결하거나 선언을 지우세요");
  }
  const dead = circuit.parts.filter(p => p.op !== 'source' && !live.has(p.id));
  if (dead.length) {
    const groups = new Map();
    for (const p of dead) { const k = p.blockId || '(출처 없음)'; (groups.get(k) || groups.set(k, []).get(k)).push(p); }
    const items = [...groups.entries()];
    for (const [bid, list] of items.slice(0, 12)) {
      const ops = {}; for (const p of list) ops[p.op] = (ops[p.op] || 0) + 1;
      add('경고', '안 쓰이는 부품', whereOf(bid === '(출처 없음)' ? null : bid, list[0].id), `출력에 닿지 않는 부품 ${list.length}개 (${Object.entries(ops).map(([k, v]) => k + ' ' + v).join(', ')})`, "출력이나 기억 다음값에 연결하거나 이 식(정하기 줄)을 지우세요");
    }
    if (items.length > 12) add('참고', '안 쓰이는 부품', null, `그밖에 안 쓰이는 부품 묶음 ${items.length - 12}곳(부품 ${items.slice(12).reduce((s, [, l]) => s + l.length, 0)}개)이 더 있습니다`, '위와 같습니다');
  }
  // 2) 맞춤 연결(자동 변환)
  const adapters = circuit.adapters || [];
  const clipObs = L.observeClips(c), clipProven = L.clipProofs(c); let clipAt = 0;
  for (const n of program.rangeNotes || []) add('경고', '기억 칸 범위', whereOf((parts.get(n.id) || {}).blockId, n.id), L.rangeNoteText(n), '기억(이름, 최소, 최대, ...) 의 범위를 다음값 범위까지 넓히거나, 다음값을 자르기(...)로 선언 범위에 맞추세요');
  for (const a of adapters) {
    const w = whereOf(a.blockId);
    if (a.kind === '범위 자르기') {
      const ob = clipObs[clipAt], proven = clipProven[clipAt++];
      if (proven) continue; // 의도된 포화: 조건이 막아 줘서 받는 범위 안임이 증명됨(진짜 넘침만 알린다)
      add(ob && ob.clippedTicks === 0 && ob.ticks >= 8 ? '참고' : '경고', '범위 자르기', w, `값 범위 ${portText(a.from)} 이(가) 받는 쪽 ${portText(a.to)} 보다 넓어 범위 밖 값이 조용히 잘립니다 (배율 변환 아님)` + L.clipText(ob),
        `받는 쪽 범위를 넓히거나, 배율로 줄이려면 포트규격(값, {"kind":"int","min":..,"max":..,"map":true}) 을 쓰세요. 일부러 자르는 것이면 자르기(값, 아래=, 위=) 로 드러내 쓰세요`);
    } else {
      add('참고', '자동 변환', w, `자동 변환 '${a.kind}' 이 끼어듭니다: ${portText(a.from)} -> ${portText(a.to)}`, "의도한 변환이면 그대로 두고, 아니면 포트규격(...) 으로 직접 맞추세요");
    }
  }
  // 직접 쓴 자르기가 입력 범위를 좁히는 곳(자르기(..., 의도=참) 과 제곱근·나눗셈이 범위를 정해 쓰는 자르기는 일부러 자르는 것이라 제외)
  const intended = new Set();
  if (loaded.kind !== 'circuit') for (const t of topBlocks(loaded.state)) walk(t, b => { if (b.type === 'hw_arithmetic' && b.extraState && b.extraState.intent && b.__pos) intended.add(b.__pos[0] + ':' + b.__pos[1]); });
  for (const p of circuit.parts) if (p.op === 'clamp' && p.blockId && live.has(p.id) && !intended.has(posOfSite(p.blockId))) {
    const q = portOf(p.value);
    if (q && Number.isFinite(q.min) && Number.isFinite(q.max) && (q.min < p.low || q.max > p.high))
      add('참고', '범위 좁힘', whereOf(p.blockId, p.id), `자르기 ${p.low}..${p.high} 이(가) 입력 범위 ${q.min}..${q.max} 중 바깥쪽을 잘라냅니다`, "일부러 자르는 것이 맞는지 확인하세요 (배율 변환이 아니라 값이 한쪽 끝으로 몰립니다)");
  }
  // 3) 항상 같은 값인 조건
  const ev = (rel, a, b) => {
    if (!a || !b) return null;
    if (rel === '>') return a.min > b.max ? 1 : a.max <= b.min ? 0 : null;
    if (rel === '>=') return a.min >= b.max ? 1 : a.max < b.min ? 0 : null;
    if (a.min === a.max && b.min === b.max && a.min === b.min) return 1;
    return a.max < b.min || a.min > b.max ? 0 : null;
  };
  // 제곱근·나눗셈이 만든 함수(__ 로 시작) 안의 비교는 범위 끝까지 구간을 늘어놓은 것이라 입력이 좁으면 늘 같은 값이어도 정상이다: 경고하지 않는다.
  const genSites = new Set();
  if (loaded.kind !== 'circuit') for (const t of topBlocks(loaded.state)) if (t.type === 'hw_function' && String(t.fields.NAME).startsWith('__') && t.__pos) genSites.add(t.__pos[0] + ':' + t.__pos[1]);
  for (const p of circuit.parts) {
    if (!live.has(p.id) || !p.blockId || genSites.has(posOfSite(p.blockId))) continue;
    if (p.op === 'compare' && p.epsilon === undefined) {
      const v = ev(p.relation, portOf(p.a), portOf(p.b));
      if (v !== null) add('경고', '항상 같은 조건', whereOf(p.blockId, p.id), `비교 '${p.relation}' 은(는) 입력 범위(${portText(portOf(p.a))} 와 ${portText(portOf(p.b))})로는 항상 ${v} 입니다`, "상수로 바꾸거나 불필요한 비교를 지우세요 (상수 접힘)");
    } else if (p.op === 'select') {
      const q = portOf(p.condition);
      if (q && q.min === q.max) add('경고', '항상 같은 조건', whereOf(p.blockId, p.id), `고르기 조건이 항상 ${q.min} 이라 ${q.min ? '아니면' : '참이면'} 쪽은 쓰이지 않습니다`, "고르기를 지우고 쓰이는 쪽 식만 남기세요 (상수 접힘)");
    } else if (['and', 'or', 'not'].includes(p.op)) {
      for (const k of ['a', 'b']) if (p[k]) { const q = portOf(p[k]); if (q && q.min === q.max) add('경고', '항상 같은 조건', whereOf(p.blockId, p.id), `'${p.op}' 의 입력 ${k === 'a' ? '앞' : '뒤'}쪽이 항상 ${q.min} 입니다`, "상수 입력을 없애고 식을 줄이세요 (상수 접힘)"); }
    }
  }
  // 4) 같은 식 반복(cse 로 줄일 수 있는 연산)
  const sitePart = new Map();   // 선 -> 쓴 자리(줄:칸). 같은 줄이 반복·함수 호출로 여러 번 펼쳐진 것과 서로 다른 줄의 같은 식을 가르는 데 쓴다
  for (const p of circuit.parts) if (p.blockId && program.wire.has(p.id)) { const w = posOfSite(p.blockId); if (w) sitePart.set(program.wire.get(p.id), w); }
  const cse = cseEstimate(program, sitePart);
  if (cse.removedOps > 0) {
    // 세 가지로 가른다. 고칠 수 있는 것은 (3) 뿐이라 경고·비율은 (3) 만 센다.
    //  (1) 컴파일러가 비교·고르기 등을 펼치며 만든 이름 없는 연산(internalOps): 식을 고쳐도 안 줄고 --opt cse 로만 준다.
    //  (2) 같은 줄이 반복·함수 호출·라이브러리 부품으로 여러 번 펼쳐지며 생긴 겹침(expandedOps): 줄 하나를 고쳐서는 안 준다.
    //  (3) 서로 다른 줄에 같은 식을 두 번 쓴 것(userOps): 정하기 이름 = 식 으로 합칠 수 있다.
    const userOps = cse.userOps, ratio = userOps / Math.max(1, program.ops.length);
    if (userOps > 0) add(ratio >= 0.25 && userOps >= 10 ? '경고' : '참고', '같은 식 반복', null, `서로 다른 줄에 쓴 같은 연산이 ${userOps}개 겹칩니다 (연산 ${program.ops.length} 중 ${(ratio * 100).toFixed(1)}%, 추정치)`, "같은 식은 정하기 이름 = 식 으로 한 번만 만들고 이름으로 읽으세요. 또는 export --opt cse");
    const auto = cse.internalOps + cse.expandedOps;
    if (auto > 0) add('참고', '펼친 연산 겹침', null, `겹치는 연산 ${auto}개(연산 ${program.ops.length} 중 ${(auto / Math.max(1, program.ops.length) * 100).toFixed(1)}%)는 식을 고쳐도 안 줄어듭니다: 컴파일러가 비교·고르기를 펼치며 만든 것 ${cse.internalOps}개, 같은 줄이 반복·함수 호출로 여러 번 펼쳐진 것 ${cse.expandedOps}개. 경고에 세지 않습니다`, '줄이려면 export --opt cse (같은 인자로 함수를 여러 번 부르면 정하기 이름 = 호출(...) 로 한 번만 부르세요)');
  }
  return {cse};
}
function cseEstimate(program, site = new Map()) {
  const rep = new Int32Array(program.width).map((_, i) => i), seen = new Map();
  let removedOps = 0, removedWeights = 0, internalOps = 0, expandedOps = 0, userOps = 0;
  const named = new Set(); // 부품 이름이 있는 선(사용자가 쓴 식)
  for (const [, w] of program.wire) named.add(w);
  const hx = H.hex;
  for (const o of program.ops) {
    const key = o.kind + '|' + o.terms.map(([w, k]) => rep[w] + ':' + hx(k)).join(',') + '|' + hx(o.bias) + '|' + o.gate.map(([w, k]) => rep[w] + ':' + hx(k)).join(',') + '|' + hx(o.gateBias) + '|' + o.candidates.map(w => rep[w]).join(',');
    const prev = seen.get(key);
    if (prev === undefined) seen.set(key, o.wire);
    else {
      rep[o.wire] = prev; removedOps++; removedWeights += o.terms.length + o.gate.length;
      if (!named.has(o.wire)) internalOps++;
      else if (site.has(o.wire) && site.has(prev) && site.get(o.wire) !== site.get(prev)) userOps++;
      else expandedOps++;
    }
  }
  return {removedOps, removedWeights, internalOps, expandedOps, userOps};
}

// hwrun 의 cse / incr / table 을 켰을 때 전·후 숫자
function optNumbers(circuit, program, tickInfo) {
  const hw = L.hwrunPath();
  if (!hw.path) return {skipped: true, reason: hw.missing};
  const js = L.runCircuit(circuit, tickInfo.ticks);
  let r = L.hwrunCompare(circuit, tickInfo.ticks, js, {opt: ['cse', 'incr', 'table']});
  let used = 'cse,incr,table';
  if (r.error) { r = L.hwrunCompare(circuit, tickInfo.ticks, js, {opt: ['cse', 'incr']}); used = 'cse,incr'; }
  if (r.error) return {skipped: false, error: r.error};
  const o = r.opt || {};
  return {
    skipped: false, opt: used, trainTicks: tickInfo.ticks.length, bitMismatches: r.mismatches,
    weightsBefore: o.cse ? o.cse.weights_before : null, weightsAfter: o.cse ? o.cse.weights_after : null,
    opsBefore: o.cse ? o.cse.ops_before : null, opsAfter: o.cse ? o.cse.ops_after : null,
    layersBefore: o.cse ? o.cse.layers_before : null, layersAfter: o.cse ? o.cse.layers_after : null,
    table: o.table ? {opsBefore: o.table.ops_before, opsAfter: o.table.ops_after, regions: o.table.regions, opsReplaced: o.table.ops_replaced} : null
  };
}

// ---------------------------------------------------------------- 라이브러리에 같은 일을 하는 부품이 있는데 손으로 다시 짠 경우
function libraryDuplicates(state, fnDefs, add) {
  const lib = HWT.library(), tops = topBlocks(state).filter(t => t.type === 'hw_function');
  const results = [];
  for (const fnb of fnDefs) {
    const es = fnb.extraState || {};
    if (es.libraryId || !es.ports || !Array.isArray(es.ports.inputs) || !es.ports.output) continue;
    const name = fnb.fields.NAME;
    const sameName = lib.byName.get(name);
    const others = tops.filter(t => t !== fnb);
    let circuit, program;
    try {
      const clean = HWT.clean({blocks: {blocks: [fnb]}}).blocks.blocks[0];
      const ws = B.libraryWorkspace({name, ports: es.ports, definition: clean});
      ws.blocks.blocks = [...HWT.clean({blocks: {blocks: others}}).blocks.blocks, ...ws.blocks.blocks];
      circuit = B.compileState(ws); program = H.compile(circuit);
    } catch (e) { continue; }
    const mine = H.statistics(program);
    const sig = JSON.stringify(es.ports);
    for (const item of lib.index.items) {
      if (JSON.stringify(item.ports.inputs.map(s => P.normalize(s))) !== JSON.stringify(es.ports.inputs.map(s => P.normalize(s)))) continue;
      if (JSON.stringify(P.normalize(item.ports.output)) !== JSON.stringify(P.normalize(es.ports.output))) continue;
      let test; try { test = JSON.parse(fs.readFileSync(path.join(L.ROOT, 'library', item.path.replace(/\.json$/, '.test.json')), 'utf8')); } catch (e) { continue; }
      const runner = H.createRunner(program); let same = true, n = 0;
      try {
        for (const pair of test.pairs) {
          const out = Object.values(runner.step(pair.input).outputs);
          if (out.length !== pair.expected.length || out.some((v, i) => !Object.is(Math.fround(v), Math.fround(pair.expected[i])) && v !== pair.expected[i])) { same = false; break; }
          n++;
        }
      } catch (e) { same = false; }
      if (!same) continue;
      const sameStats = mine.layers === item.network.layers && mine.weights === item.network.weights;
      results.push({function: name, library: item.id, pairs: n, sameStats});
      add('경고', '라이브러리와 같은 일', posOf(fnb), `함수 '${name}' 은(는) 라이브러리 '${item.name}'(${item.id}) 과 같은 일을 합니다 (시험 ${n}쌍 모두 같음, 통계 ${sameStats ? '같음' : `다름: 층 ${mine.layers}/${item.network.layers}, 가중치 ${mine.weights}/${item.network.weights}`})`,
        `직접 짠 함수를 지우고 '사용 ${item.id}' 와 호출(${item.id}, ...) 로 바꾸세요`);
    }
    if (sameName && !results.some(r => r.function === name)) add('참고', '라이브러리와 이름 같음', posOf(fnb), `함수 '${name}' 은(는) 라이브러리 '${sameName.id}' 와 이름이 같지만 동작은 다릅니다`, "다른 부품이면 이름을 바꾸세요");
  }
  return results;
}

// ---------------------------------------------------------------- 작성 함정 3종 (퀜4 사용 피드백 12-17, 기본 켜짐인 경고이고 회로는 안 바뀐다)
//  (가) 입력묶음은 정수=참 이 기본인데 실수 값을 넣는 묶음에 정수=거짓 을 안 씀   (나) 범위를 안 쓴 맨 입력묶음의 기본 범위 -1..1 (입력() 은 0..1)
//  (다) 입력 칸 순서: 방향 묶음이 맨 앞으로 오고 묶음은 행*열 칸으로 펼쳐져서 번호 목록 틱(`틱 [..]`)이 한 칸씩 밀림
function authoringChecks(state, compiled, add) {
  const {circuit, program} = compiled;
  const inCells = program.cells.filter(c => c.policy === 1).map(c => c.name);
  const ownerOf = n => { const m = /^(.*)\[[^\]]*\]$/.exec(n); return m ? m[1] : n; };
  const ticks = Array.isArray(circuit.inputs) && circuit.inputs.length ? circuit.inputs : null;
  const seen = new Map(); // 묶음 이름 -> {vals:[...]}  (파일 틱에서 그 묶음 칸에 들어간 값)
  if (ticks) for (const t of ticks) {
    const pairs = Array.isArray(t) ? t.map((v, i) => [inCells[i], v]) : Object.entries(t || {});
    for (const [n, v] of pairs) { if (n === undefined || typeof v !== 'number') continue; const o = ownerOf(n); (seen.get(o) || seen.set(o, []).get(o)).push(v); }
  }
  const decl = []; // 글 순서의 입력 선언 (이름, 종류, 블록)
  for (const t of topBlocks(state)) walk(t, b => {
    if (!['hw_input', 'hw_group', 'hw_direction'].includes(b.type)) return;
    if (!Array.isArray(b.__pos) || b.__pos.length !== 2 || !b.__pos.every(n => Number.isSafeInteger(n) && n > 0)) return;
    if (b.type === 'hw_group' && !Array.isArray(b.__kw)) return;
    decl.push({name: String(b.fields.NAME).trim(), type: b.type, b, pos: b.__pos});
  });
  decl.sort((x, y) => x.pos[0] - y.pos[0] || x.pos[1] - y.pos[1]);
  for (const d of decl) {
    if (d.type !== 'hw_group' || d.b.__done) continue;
    const f = d.b.fields, kw = new Set(d.b.__kw || []), vals = seen.get(d.name) || [];
    const where = posOf(d.b), nm = d.name;
    // (가)
    if (!kw.has('정수') && f.INTEGER === 'TRUE') {
      const frac = ['MIN', 'MAX', 'INITIAL'].filter(k => !Number.isInteger(Number(f[k])));
      const bad = vals.find(v => !Number.isInteger(v));
      if (frac.length || bad !== undefined) add('경고', '묶음 정수 기본값', where,
        `입력묶음 '${nm}' 은 정수=참 이 기본인데 ${frac.length ? '범위·처음값에 소수가 있습니다' : `틱 값 ${bad} 처럼 소수를 넣습니다`}. 실행하면 '칸 격자와 맞지 않습니다' 오류가 납니다`,
        `실수 값을 받는 묶음이면 입력묶음(${nm}, 행, 열, 최소=, 최대=, 정수=거짓) 처럼 정수=거짓 을 쓰세요 (정수 묶음이 맞으면 정수=참 을 적어 의도를 밝히세요)`);
    }
    // (나)
    if (!kw.has('최소') && !kw.has('최대') && Number(f.MIN) === -1 && Number(f.MAX) === 1) {
      const out = vals.find(v => v < -1 || v > 1);
      if (out !== undefined) add('경고', '묶음 기본 범위', where,
        `입력묶음 '${nm}' 은 범위를 안 써서 기본 -1..1 인데(입력() 의 기본은 0..1) 틱 값 ${out} 이 그 밖입니다. 실행하면 '칸 범위 밖' 오류가 납니다`,
        `입력묶음(${nm}, 행, 열, 최소=, 최대=) 로 값이 가질 범위를 쓰세요`);
      else if (!vals.length) add('경고', '묶음 기본 범위', where,
        `입력묶음 '${nm}' 은 범위를 안 써서 기본 -1..1 입니다 (입력() 의 기본은 0..1이라 헷갈리기 쉽습니다). -1,0,1 밖의 값을 넣으면 '칸 범위 밖' 오류가 납니다`,
        `입력묶음(${nm}, 행, 열, 최소=, 최대=) 로 범위를 쓰세요 (정말 -1..1 이면 최소=-1, 최대=1 을 적어 의도를 밝히세요)`);
    }
  }
  // (다)
  const order = []; for (const n of inCells) { const o = ownerOf(n); if (!order.includes(o)) order.push(o); }
  const writeOrder = []; for (const d of decl) if (!writeOrder.includes(d.name)) writeOrder.push(d.name);
  if (order.length >= 2 && order.length === writeOrder.length && order.every(o => writeOrder.includes(o))) {
    const sameOrder = order.every((o, i) => o === writeOrder[i]);
    const positional = Array.isArray(state.inputs) && state.inputs.some(t => Array.isArray(t));
    const cnt = o => inCells.filter(n => ownerOf(n) === o).length;
    const shifted = order.find((o, i) => cnt(o) === 1 && order.slice(0, i).some(q => cnt(q) > 1));   // 여러 칸짜리 묶음 뒤에 오는 첫 낱칸
    const cellsText = inCells.length > 8 ? inCells.slice(0, 8).join(', ') + ', ...' : inCells.join(', ');
    const first = decl[0];
    const named = Array.isArray(state.inputs) && state.inputs.length > 0 && state.inputs.every(t => !Array.isArray(t));   // 틱을 이름으로만 쓴 파일은 순서에 안 걸린다
    if (!sameOrder && !named) add('경고', '입력 칸 순서', posOf(first.b),
      `입력 칸 순서가 선언 순서와 다릅니다 (칸 순서: ${order.join(', ')} / 선언 순서: ${writeOrder.join(', ')}). 방향 묶음은 맨 앞 칸이 됩니다. 번호 목록 틱은 칸 순서를 따라서 값이 한 칸씩 밀립니다`,
      `틱을 {"칸이름": 값} 으로 쓰세요 (칸 순서: ${cellsText})`);
    else if (positional && shifted) add('경고', '입력 칸 순서', posOf(first.b),
      `묶음은 행*열 칸으로 펼쳐져 번호 목록 틱의 자리를 여럿 차지합니다: '${shifted}' 는 번호 목록의 ${inCells.indexOf(shifted) + 1}번째 값인데 선언은 ${writeOrder.indexOf(shifted) + 1}번째입니다 (칸 순서: ${cellsText})`,
      `틱을 {"칸이름": 값} 으로 쓰세요 (번호 목록이면 위 칸 순서대로 칸 수만큼 값을 넣어야 합니다)`);
  }
}

// ---------------------------------------------------------------- 진입점
function review(loaded, opts = {}) {
  const findings = [];
  const lab = L.blockLabeler(loaded); // .hwt 정하기 이름표(.hwt 가 아니면 비어 있음)
  const add = (severity, kind, where, message, fix) => {
    const nm = where && where.line ? lab.nameAt(where.line, where.col) : null;
    findings.push({severity, kind, ...(where ? {where: {...where, ...(nm ? {name: nm} : {})}, at: spell(where) + (nm ? ` (${nm})` : '')} : {}), message, fix});
  };
  { // 학습 연결 항목 최소 형식(tools/learned_schema.js). 학습 연결이 없거나 형식이 맞으면 아무것도 안 낸다.
    const lc = LS.validate(LS.itemsOf(loaded));
    if (lc.errors.length) add('오류', '학습 연결 형식', null, lc.errors.join('; '), 'tools/learned_schema.js 의 최소 형식(id 또는 kind, accuracy 는 0~1, test_states 는 정수)을 따르세요');
    if (lc.warnings.length) add('경고', '학습 연결 형식', null, lc.warnings.join('; '), 'test_states(시험 상태 수)를 같이 적으세요');
  }
  const state = loaded.kind === 'circuit' ? null : loaded.state;
  let fnDefs = [];
  if (state) fnDefs = treeChecks(state, add);
  const preErrors = findings.filter(f => f.severity === '오류').length;
  let compiled = null, extra = {};
  try { compiled = L.compile(loaded, {ids: true}); }
  catch (e) {
    if (!(e instanceof L.CliError)) throw e;
    if (!preErrors) add('오류', '컴파일 오류', e.info.line ? {line: e.info.line, col: e.info.col} : null, e.info.message, fixFor(e.info.message));
  }
  if (compiled) {
    extra = circuitChecks(compiled, add, loaded, opts);
    const tickInfo = L.resolveTicks(compiled.circuit, compiled.program, {});
    try {
      const o = optNumbers(compiled.circuit, compiled.program, tickInfo);
      extra.opt = o;
      if (!o.skipped && !o.error && o.opsAfter !== null && o.opsAfter < o.opsBefore)
        add('참고', '최적화 효과', null, `--opt cse 로 연산 ${o.opsBefore} -> ${o.opsAfter}, 가중치 ${o.weightsBefore} -> ${o.weightsAfter}${o.table ? `; table 은 연산 ${o.table.opsBefore} -> ${o.table.opsAfter}` : ''} (훈련 입력 ${o.trainTicks}틱 기준)`, 'export <파일> -o out.hwc --opt cse,incr,table');
      if (o.error) add('참고', '최적화 숫자 못 얻음', null, o.error, 'hwrun 로그를 확인하세요');
    } catch (e) { if (!(e instanceof L.CliError)) throw e; }
    if (state) extra.libraryDuplicates = libraryDuplicates(state, fnDefs, add);
    if (state && (loaded.kind === 'hwt' || loaded.kind === 'blocks')) authoringChecks(state, compiled, add);
  }
  // 같은 위치·같은 종류는 한 건으로 묶는다(반복으로 펼친 식이 수천 건이 되는 것을 막는다).
  const merged = new Map();
  for (const f of findings) {
    const k = [f.severity, f.kind, f.where && f.where.line ? f.at : ''].join('|');
    const g = merged.get(k);
    if (g) g.count++; else merged.set(k, {...f, count: 1});
  }
  findings.length = 0;
  for (const g of merged.values()) { if (g.count > 1) g.message += ` (같은 자리 ${g.count}건)`; findings.push(g); }
  findings.sort((a, b) => SEV[a.severity] - SEV[b.severity]);
  const counts = {오류: 0, 경고: 0, 참고: 0};
  for (const f of findings) counts[f.severity]++;
  return {ok: counts.오류 === 0, counts, findings, stats: compiled ? L.stats(compiled.program, compiled.circuit) : null, cse: extra.cse || null, opt: extra.opt || null, libraryDuplicates: extra.libraryDuplicates || []};
}

// 함수별 비용: 함수 정의 안에 쓴 블록에서 나온 부품 수와 부르는 횟수(부를 때마다 몸이 한 번씩 펼쳐지므로 부품 수 / 횟수 = 한 번 부를 때 드는 몫).
// 부품의 자리(줄:칸)로 센다. 안쪽 함수 정의 안의 블록은 안쪽 함수 몫이다. 글(.hwt)·블록 JSON 에서 온 회로만 되고 회로 파일만 있으면 빈 목록이다.
function functionCosts(state, circuit) {
  if (!state) return [];
  const owner = new Map(), defs = [], calls = new Map();
  const mark = (b, fn) => {   // b 와 그 아래 블록의 자리를 fn 몫으로 적는다(안쪽 함수 정의는 따로)
    if (!b || typeof b !== 'object') return;
    const here = b.type === 'hw_function' ? b : fn;
    if (b.type === 'hw_function') defs.push(b);
    if (here && b.__pos) owner.set(b.__pos[0] + ':' + b.__pos[1], here);
    if (b.type === 'hw_call') calls.set(String(b.fields.NAME), (calls.get(String(b.fields.NAME)) || 0) + 1);
    for (const io of Object.values(b.inputs || {})) { mark(io.block, here); mark(io.shadow, here); }
    if (b.next) mark(b.next.block, fn);
    for (const d of b.extraState?.definitions || []) mark(d, here);
    if (b.extraState?.setup) mark(b.extraState.setup, here);
  };
  for (const t of topBlocks(state)) mark(t, null);
  const parts = new Map();
  for (const q of circuit.parts) { const o = q.blockId && owner.get(posOfSite(q.blockId)); if (o) parts.set(o, (parts.get(o) || 0) + 1); }
  return defs.map(d => {
    const name = String(d.fields.NAME), n = parts.get(d) || 0, k = calls.get(name) || 0;
    return {name, ...(d.__pos ? {at: d.__pos[0] + ':' + d.__pos[1]} : {}), calls: k, parts: n, ...(k ? {partsPerCall: Math.round(n / k * 10) / 10} : {})};
  }).sort((a, b) => b.parts - a.parts);
}

module.exports = {review, portText, fixFor, cseEstimate, spell, functionCosts};
