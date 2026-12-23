'use strict';
// .hwt (글로 쓰는 회로) <-> 편집기 저장 형식(블록 JSON). 문법 정본은 docs/HWT.md.
// 컴파일은 하지 않는다. 컴파일은 항상 tools/block_state.js 의 compileState 를 거친다.
const fs = require('node:fs'), path = require('node:path');
const store = require('./lib_store.js'), PackLink = require('../web/packlink.js');
const ROOT = path.join(__dirname, '..');
const {makeMath} = require('./hwt_math.js');   // 제곱근 · 나눗셈(기존 블록 조합)
const {createCT} = require('./hwt_ct.js');   // 컴파일 때 계산(상수 · 표 반복)

class HwtError extends Error {
  constructor(message, line, col) { super(message); this.name = 'HwtError'; this.line = line; this.col = col; }
}

// ---------------------------------------------------------------- 라이브러리
let libCache = null;
function library() {
  if (libCache) return libCache;
  const index = store.listing();   // 가벼운 목록(몸체 없음). 몸체가 필요한 곳은 store.item(항목) 으로 그 부품 파일만 읽는다.
  const byId = new Map(), byName = new Map();
  for (const it of index.items) { byId.set(it.id, it); byName.set(it.name, it); }
  const circuits = new Map((index.circuitItems || []).map(c => [c.id, c]));
  libCache = {index, byId, byName, circuits, defKeys: new Map()};
  return libCache;
}
const stripIds = (k, v) => (k === 'id' || k === 'x' || k === 'y' || k === '__pos' || k === '__kw') ? undefined : v;
function cleanKey(def) { return JSON.stringify(def, stripIds); }
function libDefKey(item) {
  const lib = library();
  if (!lib.defKeys.has(item.id)) lib.defKeys.set(item.id, cleanKey(store.part(item).definition));
  return lib.defKeys.get(item.id);
}
function findLibraryItem(name) {
  const lib = library();
  const entry = lib.byId.get(name) || lib.byName.get(name);
  return entry ? store.item(entry) : null;   // 몸체와 전체 망 정보까지 든 항목(그 부품 파일만 읽는다)
}

// ---------------------------------------------------------------- 글자 쪼개기
const IDENT_START = /[\p{L}_]/u, IDENT_PART = /[\p{L}\p{N}_]/u;
function tokenize(src) {
  const toks = [], open = [];
  let i = 0, line = 1, lineStart = 0, depth = 0;
  const fail = (m, l, c) => { throw new HwtError(m, l, c); };
  while (i < src.length) {
    const ch = src[i], col = i - lineStart + 1, ln = line, s = i;
    if (ch === '\n') { if (depth === 0) toks.push({t: 'NL', v: '\n', s: i, e: i + 1, line, col}); i++; line++; lineStart = i; continue; }
    if (ch === ' ' || ch === '\t' || ch === '\r') { i++; continue; }
    if (ch === '#') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (ch === '"') {
      i++;
      while (i < src.length && src[i] !== '"') { if (src[i] === '\n') fail("문자열의 닫는 '\"' 가 줄 끝 전에 필요합니다", ln, col); if (src[i] === '\\') i++; i++; }
      if (i >= src.length) fail("문자열의 닫는 '\"' 가 필요합니다", ln, col);
      i++;
      let v; try { v = JSON.parse(src.slice(s, i)); } catch (e) { fail('문자열 이스케이프가 잘못됐습니다', ln, col); }
      toks.push({t: 'STR', v, s, e: i, line: ln, col}); continue;
    }
    if (ch === '{') {
      let d = 0, inStr = false;
      for (; i < src.length; i++) {
        const c = src[i];
        if (c === '\n') { line++; lineStart = i + 1; }
        if (inStr) { if (c === '\\') i++; else if (c === '"') inStr = false; continue; }
        if (c === '"') inStr = true; else if (c === '{') d++; else if (c === '}') { d--; if (d === 0) { i++; break; } }
      }
      if (d !== 0) fail("닫히지 않은 '{' 입니다. 짝이 되는 '}' 가 필요합니다", ln, col);
      toks.push({t: 'JSON', v: src.slice(s, i), s, e: i, line: ln, col}); continue;
    }
    const rest = src.slice(i, i + 40);
    let m;
    if ((m = /^-?\d+(\.\d+)?([eE][+-]?\d+)?/.exec(rest)) && !(ch === '-' && !/\d/.test(src[i + 1] || ''))) {
      i += m[0].length; toks.push({t: 'NUM', v: Number(m[0]), s, e: i, line: ln, col}); continue;
    }
    if (ch === '$' && IDENT_START.test(src[i + 1] || '')) {
      i++; while (i < src.length && IDENT_PART.test(src[i])) i++;
      toks.push({t: 'ARG', v: src.slice(s + 1, i), s, e: i, line: ln, col}); continue;
    }
    if (IDENT_START.test(ch)) {
      while (i < src.length && IDENT_PART.test(src[i])) i++;
      toks.push({t: 'ID', v: src.slice(s, i), s, e: i, line: ln, col}); continue;
    }
    if (ch === '.' && src[i + 1] === '.') { i += 2; toks.push({t: 'P', v: '..', s, e: i, line: ln, col}); continue; }
    if ('([)]'.includes(ch)) {
      if (ch === '(' || ch === '[') { open.push({ch, line: ln, col}); depth++; }
      else {
        const o = open.pop();
        if (!o) fail(`짝 없는 '${ch}' 입니다`, ln, col);
        if ((o.ch === '(') !== (ch === ')')) fail(`'${o.ch}'(${o.line}:${o.col}) 의 짝은 '${o.ch === '(' ? ')' : ']'}' 인데 '${ch}' 가 왔습니다`, ln, col);
        depth--;
      }
      i++; toks.push({t: 'P', v: ch, s, e: i, line: ln, col}); continue;
    }
    if (ch === '-' && src[i + 1] === '>') { i += 2; toks.push({t: 'P', v: '->', s, e: i, line: ln, col}); continue; }   // 첫번째참(조건 -> 값, ...)
    i++; toks.push({t: ',=*:+-'.includes(ch) ? 'P' : 'CH', v: ch, s, e: i, line: ln, col});
  }
  if (open.length) { const o = open[open.length - 1]; fail(`닫히지 않은 '${o.ch}' 입니다. 짝이 되는 '${o.ch === '(' ? ')' : ']'}' 가 필요합니다`, o.line, o.col); }
  toks.push({t: 'EOF', v: '', s: src.length, e: src.length, line, col: src.length - lineStart + 1});
  return toks;
}

// ---------------------------------------------------------------- 식 이름표
const BIGF = 3.4028234663852886e38;
const TRUE_WORDS = new Set(['참', 'TRUE', 'true', '예', '켬']), FALSE_WORDS = new Set(['거짓', 'FALSE', 'false', '아니오', '끔']);
const ALIAS = {
  number: '수', input: '입력', memory: '기억', direction: '방향', group: '입력묶음', cell: '칸읽기', add: '더하기', sub: '빼기', scale: '배', mul: '곱하기',
  affine: '가중합', reglu: '곱렐루', min: '최소', max: '최대', abs: '절댓값', clamp: '자르기', div: '나누기', gt: '크다', ge: '크거나같다', eq: '같다',
  and: '그리고', or: '또는', not: '아니다', select: '고르기', round: '비트반올림', table: '표', get: '꺼내기', int: '정수식', call: '호출',
  all: '여럿그리고', any: '여럿또는', first: '여럿처음참', forall: '모두참', exists: '하나라도참', findfirst: '처음참', port: '포트규격', vector: '값묶음', lane: '묶음칸', arg: '인자', priority: '첫번째참', between: '사이', between_lt: '사이미만'
};
const KEYALIAS = {min: '최소', max: '최대', init: '처음', integer: '정수', grid: '격자', next: '다음', bias: '편향', eps: '허용', gate: '문', gatebias: '문편향', low: '아래', high: '위', by: '곱', rows: '행', cols: '열', count: '개수', index: '번호', manual: '직접'};

const blk = (type, fields, inputs, extraState, pos) => {
  const b = {type, fields: fields || {}, inputs: inputs || {}};
  if (extraState) b.extraState = extraState;
  if (pos) b.__pos = pos;
  return b;
};
const sub = b => ({block: b});
const flag = v => v ? 'TRUE' : 'FALSE';

// 정의: 이름 -> {sig:{pos,rest,kw,min,max}, help, build(args, pos, parser)}
const DEFS = new Map();
function def(name, sig, help, build, opts = {}) { DEFS.set(name, {name, sig, help, build, ...opts}); }
const rest = (args, from, key = 'V') => Object.fromEntries(args.pos.slice(from).map((b, i) => [key + i, sub(b)]));
const kwOr = (a, k, d) => a.kw[k] !== undefined ? a.kw[k] : d;

def('수', {pos: ['F']}, '수(값)', (a, p) => blk('hw_number', {VALUE: a.pos[0]}, {}, null, p));
const cellKw = {최소: 'F', 최대: 'F', 처음: 'F', 정수: 'B', 격자: 'F'};
const cellFields = (a, lo, hi) => ({NAME: a.pos[0], MIN: kwOr(a, '최소', lo), MAX: kwOr(a, '최대', hi), INITIAL: kwOr(a, '처음', 0), INTEGER: flag(a.kw.정수), GRID: a.kw.격자 !== undefined ? String(a.kw.격자) : ''});
// 입력(이름, ..., 없음=S, 대신=V): 범위 밖 "없음 표시" S(-1, 1e9 등)가 들어오면 V 로 받는다. 새 블록 없이 기존 블록 조합이다(기본 꺼짐: 두 키를 안 쓰면 예전과 같음).
//   칸 선언 범위를 S 까지 넓힌다. S 와 원래 범위 사이의 값은 모두 "없음" 으로 보고 V 로 받는다(정수 칸이고 S 가 바로 옆이면 S 하나뿐).
//   V 가 S 쪽의 가장 가까운 끝(S<최소 이면 최소, S>최대 이면 최대)이면 최대(칸, 최소) 또는 최소(칸, 최대) 하나로 끝난다. 다르면 최대|최소(고르기(작다|크다(칸, 끝), V, 칸), 끝).
const sentinelInput = (a, p) => {
  if (a.kw.없음 === undefined && a.kw.대신 === undefined) return blk('hw_input', cellFields(a, 0, 1), {}, null, p);
  if (a.kw.없음 === undefined || a.kw.대신 === undefined) throw new HwtError("입력 '없음=' 과 '대신=' 은 같이 써야 합니다. 꼴: 입력(이름, 최소=0, 최대=100, 없음=-1, 대신=100)  (없음 표시가 들어오면 대신 값으로 받음, docs/HWT.md 15절)", p[0], p[1]);
  const lo = Number(kwOr(a, '최소', 0)), hi = Number(kwOr(a, '최대', 1)), S = Number(a.kw.없음), V = Number(a.kw.대신);
  if (S >= lo && S <= hi) throw new HwtError(`입력 없음=${S} 이 이미 범위 ${lo}..${hi} 안입니다. 없음 표시는 범위 밖 값이어야 합니다 (범위 안의 값이면 고르기(같다(...), ...) 로 직접 바꾸세요)`, p[0], p[1]);
  if (!(V >= lo && V <= hi)) throw new HwtError(`입력 대신=${V} 이 범위 ${lo}..${hi} 밖입니다. 대신 값은 선언한 범위 안이어야 합니다`, p[0], p[1]);
  return sentinelWrap(() => blk('hw_input', {...cellFields(a, 0, 1), MIN: Math.min(lo, S), MAX: Math.max(hi, S)}, {}, null, p), lo, hi, S, V, p);
};
// 없음/대신 공통: cell() = 넓힌 범위의 칸을 읽는 블록. 입력() 과 입력묶음()+칸읽기() 가 같이 쓴다.
const sentinelWrap = (cell, lo, hi, S, V, p) => {
  const below = S < lo, edge = below ? lo : hi;
  const num = v => blk('hw_number', {VALUE: v}, {}, null, p);
  let inner = cell();
  if (V !== edge) {
    const out = blk('hw_decision', {MODE: '>', EPSILON: ''}, below ? {A: sub(num(lo)), B: sub(cell())} : {A: sub(cell()), B: sub(num(hi))}, {mode: '>'}, p);
    inner = blk('hw_decision', {MODE: 'select', EPSILON: ''}, {C: sub(out), A: sub(num(V)), B: sub(cell())}, {mode: 'select'}, p);
  }
  const mode = below ? 'max' : 'min';   // 한쪽만 넓혔으니 반대쪽은 이미 범위 안이다: 자르기(양쪽)보다 연산이 적다
  return blk('hw_arithmetic', {MODE: mode}, {A: sub(inner), B: sub(num(edge))}, {mode}, p);
};
def('입력', {pos: ['N'], kw: {...cellKw, 없음: 'F', 대신: 'F'}}, '입력(이름, 최소=0, 최대=1, 처음=0, 정수=참, 격자=걸음, 없음=범위 밖 표시값, 대신=그때 받을 값)', sentinelInput);
def('기억', {pos: ['N'], kw: {...cellKw, 다음: 'E', 조건: 'E'}}, '기억(이름, 최소, 최대, 처음, 정수, 격자, 다음=식, 조건=식)  (조건= 은 맨 바깥 줄에서 같은 이름을 여러 줄 쓸 때: 먼저 쓴 줄이 우선, 하나도 안 맞으면 값 유지)', (a, p) => {
  if (a.kw.조건 && !a.kw.다음) throw new HwtError("기억 '조건=' 에는 '다음=' 이 같이 필요합니다", p[0], p[1]);
  return blk('hw_memory', cellFields(a, -BIGF, BIGF), {...(a.kw.조건 ? {WHEN: sub(a.kw.조건)} : {}), ...(a.kw.다음 ? {NEXT: sub(a.kw.다음)} : {})}, null, p);
});
def('방향', {pos: ['N', 'F', 'F'], min: 1, kw: {개수: 'F', 번호: 'F'}}, '방향(이름, 개수=4, 번호=0)', (a, p) => blk('hw_direction', {NAME: a.pos[0], N: a.pos[1] ?? kwOr(a, '개수', 4), INDEX: a.pos[2] ?? kwOr(a, '번호', 0)}, {}, null, p));
// 입력묶음(..., 없음=S, 대신=V) (12-18, 이슈 #4): 묶음 모든 칸에 입력() 과 같은 규약. 묶음 범위를 S 까지 넓히고, 이 묶음을 읽는 칸읽기() 마다
//   같은 감싸기(끝 대신 = 최대|최소 하나, 아니면 고르기)를 붙인다. 두 키를 안 쓰면 예전과 같다. 칸읽기보다 먼저 선언해야 한다.
const groupSentinel = new Map(), groupRead = new Set();   // parse() 마다 비운다
def('입력묶음', {pos: ['N', 'F', 'F'], kw: {최소: 'F', 최대: 'F', 처음: 'F', 정수: 'B', 없음: 'F', 대신: 'FL'}}, '입력묶음(이름, 행, 열, 최소=-1, 최대=1, 처음=0, 정수=참, 없음=범위 밖 표시값, 대신=수 또는 [칸별 수, ...])',
  (a, p) => {
    let extra = null;
    let lo = Number(kwOr(a, '최소', -1)), hi = Number(kwOr(a, '최대', 1)), MIN = kwOr(a, '최소', -1), MAX = kwOr(a, '최대', 1);
    if (a.kw.없음 !== undefined || a.kw.대신 !== undefined) {
      if (a.kw.없음 === undefined || a.kw.대신 === undefined) throw new HwtError("입력묶음 '없음=' 과 '대신=' 은 같이 써야 합니다. 꼴: 입력묶음(이름, 1, 3, 최소=0, 최대=100, 없음=-1, 대신=100)  (docs/HWT.md 15절)", p[0], p[1]);
      const S = a.kw.없음, V = a.kw.대신, [name, rows, cols] = a.pos;
      if (S >= lo && S <= hi) throw new HwtError(`입력묶음 없음=${S} 이 이미 범위 ${lo}..${hi} 안입니다. 없음 표시는 범위 밖 값이어야 합니다`, p[0], p[1]);
      if (Array.isArray(V)) {
        if (!Number.isInteger(rows) || !Number.isInteger(cols) || rows < 1 || cols < 1 || rows * cols > 10000)
          throw new HwtError('입력묶음 행과 열은 양의 정수이고 전체 칸 수는 10000 이하여야 합니다', ...p);
        if (V.length !== rows * cols) throw new HwtError(`입력묶음 대신 목록의 수(${V.length})가 칸 수(${rows * cols})와 다릅니다`, ...p);
        if (![lo, hi, S].every(Number.isFinite)) throw new HwtError('입력묶음 범위와 없음 표시에는 유한한 숫자가 필요합니다', ...p);
        const i = V.findIndex(v => !Number.isFinite(v) || v < lo || v > hi);
        if (i !== -1) throw new HwtError(`입력묶음 ${name}[${Math.floor(i / cols)},${i % cols}] 대신=${V[i]} 이 범위 ${lo}..${hi} 밖입니다`, ...p);
        // 반복과 함수의 행·열이 정해질 때 값을 고르도록 목록을 묶음 한 곳에 둔다.
        extra = {sentinel: {below: S < lo, edge: S < lo ? lo : hi, values: V}};
      } else {
        if (!(V >= lo && V <= hi)) throw new HwtError(`입력묶음 대신=${V} 이 범위 ${lo}..${hi} 밖입니다. 대신 값은 선언한 범위 안이어야 합니다`, p[0], p[1]);
        groupSentinel.set(name, {lo, hi, S, V});
      }
      if (groupRead.has(name)) throw new HwtError(`입력묶음 '${name}' 의 없음=/대신= 은 이 묶음을 읽는 칸읽기보다 먼저 선언해야 합니다`, p[0], p[1]);
      MIN = Math.min(lo, S); MAX = Math.max(hi, S);
    }
    return Object.assign(blk('hw_group', {NAME: a.pos[0], ROWS: a.pos[1], COLS: a.pos[2], MIN, MAX, INITIAL: kwOr(a, '처음', 0), INTEGER: flag(a.kw.정수 === undefined ? true : a.kw.정수)}, {}, extra, p), {__kw: Object.keys(a.kw)});
  }, {stmt: true});
def('칸읽기', {pos: ['N', 'R', 'R']}, '칸읽기(묶음이름, 행식, 열식)', (a, p) => {
  const name = a.pos[0], cell = () => blk('hw_cell', {NAME: name, I: a.pos[1], J: a.pos[2]}, {}, null, p), g = groupSentinel.get(name);
  groupRead.add(name);
  return g ? sentinelWrap(cell, g.lo, g.hi, g.S, g.V, p) : cell();
});
def('더하기', {pos: ['E', 'E']}, '더하기(a, b)', (a, p) => blk('hw_arithmetic', {MODE: 'add'}, {A: sub(a.pos[0]), B: sub(a.pos[1])}, {mode: 'add'}, p));
def('빼기', {pos: ['E', 'E']}, '빼기(a, b)', (a, p) => blk('hw_arithmetic', {MODE: 'subtract'}, {A: sub(a.pos[0]), B: sub(a.pos[1])}, {mode: 'subtract'}, p));
def('배', {pos: ['E', 'F'], min: 1, kw: {곱: 'F'}}, '배(a, 곱=수)', (a, p) => blk('hw_arithmetic', {MODE: 'scale', SCALE: a.pos[1] ?? kwOr(a, '곱', 1)}, {A: sub(a.pos[0])}, {mode: 'scale'}, p));
def('곱하기', {pos: ['E', 'E']}, '곱하기(a, b)', (a, p) => blk('hw_arithmetic', {MODE: 'multiply'}, {A: sub(a.pos[0]), B: sub(a.pos[1])}, {mode: 'multiply'}, p));
def('최소', {pos: ['E', 'E']}, '최소(a, b)', (a, p) => blk('hw_arithmetic', {MODE: 'min'}, {A: sub(a.pos[0]), B: sub(a.pos[1])}, {mode: 'min'}, p));
def('최대', {pos: ['E', 'E']}, '최대(a, b)', (a, p) => blk('hw_arithmetic', {MODE: 'max'}, {A: sub(a.pos[0]), B: sub(a.pos[1])}, {mode: 'max'}, p));
def('절댓값', {pos: ['E']}, '절댓값(a)', (a, p) => blk('hw_arithmetic', {MODE: 'abs'}, {A: sub(a.pos[0])}, {mode: 'abs'}, p));
def('자르기', {pos: ['E', 'F', 'F'], min: 1, kw: {아래: 'F', 위: 'F', 의도: 'B'}}, '자르기(a, 아래=0, 위=1, 의도=참)  (의도=참 은 일부러 입력 범위보다 좁게 자르는 것이라 review 가 "범위 좁힘" 참고를 내지 않음, 회로는 그대로)', (a, p) => blk('hw_arithmetic', {MODE: 'clamp', LOW: a.pos[1] ?? kwOr(a, '아래', 0), HIGH: a.pos[2] ?? kwOr(a, '위', 1)}, {A: sub(a.pos[0])}, a.kw.의도 ? {mode: 'clamp', intent: true} : {mode: 'clamp'}, p));
def('나누기', {pos: ['E', 'FD'], min: 1, kw: {나눌수: 'F'}}, '나누기(a, 나눌수=2)  (2의 거듭제곱 상수만. 변수·임의 수는 나눗셈(a, b, 아래=, 위=))', (a, p) => blk('hw_arithmetic', {MODE: 'divide', DIVISOR: a.pos[1] ?? kwOr(a, '나눌수', 2)}, {A: sub(a.pos[0])}, {mode: 'divide'}, p));
const termFields = (terms, prefix, inKey) => {
  const fields = {}, inputs = {};
  terms.forEach(([k, b], i) => { fields[prefix + i] = k; inputs[inKey + i] = sub(b); });
  return {fields, inputs};
};
def('가중합', {rest: 'T', min: 0, kw: {편향: 'F'}}, '가중합(계수*식, 식, ..., 편향=0)', (a, p) => {
  const t = termFields(a.pos, 'W', 'A');
  return blk('hw_arithmetic', {MODE: 'affine', BIAS: kwOr(a, '편향', 0), ...t.fields}, t.inputs, {mode: 'affine', count: a.pos.length, gateCount: 1}, p);
});
def('곱렐루', {rest: 'T', min: 0, kw: {편향: 'F', 문: 'L', 문편향: 'F'}}, '곱렐루(계수*식, ..., 편향=0, 문=[계수*식, ...], 문편향=0)', (a, p) => {
  const t = termFields(a.pos, 'W', 'A'), g = termFields(a.kw.문 || [], 'GW', 'G');
  return blk('hw_arithmetic', {MODE: 'reglu', BIAS: kwOr(a, '편향', 0), ...t.fields, GATE_BIAS: kwOr(a, '문편향', 0), ...g.fields}, {...t.inputs, ...g.inputs}, {mode: 'reglu', count: a.pos.length, gateCount: (a.kw.문 || []).length}, p);
});
const cmp = (name, mode) => def(name, {pos: ['E', 'E'], kw: {허용: 'F'}}, `${name}(a, b, 허용=e)`, (a, p) =>
  blk('hw_decision', {MODE: mode, EPSILON: a.kw.허용 !== undefined ? String(a.kw.허용) : ''}, {A: sub(a.pos[0]), B: sub(a.pos[1])}, {mode}, p));
cmp('크다', '>'); cmp('크거나같다', '>='); cmp('같다', '==');
// 작다·작거나같다·다르다: 코어에는 > >= == 만 있으므로 앞단에서 바꿔 만든다(<  = 양쪽을 바꾼 >,  <= = 양쪽을 바꾼 >=,  다르다 = 아니다(같다)).
const cmpFlip = (name, mode) => def(name, {pos: ['E', 'E'], kw: {허용: 'F'}}, `${name}(a, b, 허용=e)`, (a, p) =>
  blk('hw_decision', {MODE: mode, EPSILON: a.kw.허용 !== undefined ? String(a.kw.허용) : ''}, {A: sub(a.pos[1]), B: sub(a.pos[0])}, {mode}, p));
cmpFlip('작다', '>'); cmpFlip('작거나같다', '>=');
def('다르다', {pos: ['E', 'E'], kw: {허용: 'F'}}, '다르다(a, b, 허용=e)  (아니다(같다(a, b)) 와 같음)', (a, p) =>
  blk('hw_decision', {MODE: 'not', EPSILON: ''}, {A: sub(blk('hw_decision', {MODE: '==', EPSILON: a.kw.허용 !== undefined ? String(a.kw.허용) : ''}, {A: sub(a.pos[0]), B: sub(a.pos[1])}, {mode: '=='}, p))}, {mode: 'not'}, p));
// 그리고·또는: 둘이면 예전 그대로(hw_decision), 셋 이상이면 여럿그리고·여럿또는 과 같은 hw_many(한 번에 여러 개).
for (const [name, mode] of [['그리고', 'and'], ['또는', 'or']])
  def(name, {rest: 'E', min: 2}, `${name}(a, b, ...)  (0/1 입력, 셋 이상 가능: ${name}(a, b, c, d))`, (a, p) => a.pos.length === 2
    ? blk('hw_decision', {MODE: mode, EPSILON: ''}, {A: sub(a.pos[0]), B: sub(a.pos[1])}, {mode}, p)
    : blk('hw_many', {MODE: mode}, rest(a, 0), {count: a.pos.length}, p));
def('아니다', {pos: ['E']}, '아니다(a)  (0/1 입력)', (a, p) => blk('hw_decision', {MODE: 'not', EPSILON: ''}, {A: sub(a.pos[0])}, {mode: 'not'}, p));
def('고르기', {pos: ['E', 'E', 'E']}, '고르기(조건, 참이면, 아니면)', (a, p) => blk('hw_decision', {MODE: 'select', EPSILON: ''}, {C: sub(a.pos[0]), A: sub(a.pos[1]), B: sub(a.pos[2])}, {mode: 'select'}, p));
def('비트반올림', {pos: ['E']}, '비트반올림(a)', (a, p) => blk('hw_decision', {MODE: 'boolean', EPSILON: ''}, {A: sub(a.pos[0])}, {mode: 'boolean'}, p));
// 후보 자리에는 식 말고 `반복 i = 0..46 -> 계산식` 도 쓸 수 있다(컴파일 때 계산한 수 블록으로 펼침, 섞어 써도 됨).
// 내림(a): 정수로 내림(floor). 새 블록이 아니라 기존 블록 조합이다.
//   비트반올림(v) 은 0 <= v < 2^23 에서만 가까운 정수(음수는 소수가 남음)라서 양수 쪽 p = 최대(a, 0) 와 음수 쪽 n = 최소(a, 0) 를 따로 본다.
//   내림(a) = 내림양(p) - 올림양(-n),  내림양(y) = r - (r > y),  올림양(y) = r + (y > r),  r = 비트반올림(y).   |a| < 2^23 에서 정확.
//   a 식이 여러 번 들어가므로 안에 기억(다음=) 을 쓰지 않는다.
def('내림', {pos: ['E']}, '내림(a)  (정수로 내림 = floor, |a| < 2^23, 음수 포함)', (a, p) => {
  const cp = b => JSON.parse(JSON.stringify(b));
  const num0 = () => blk('hw_number', {VALUE: 0}, {}, null, p);
  const bin = (type, mode, A, B) => blk(type, type === 'hw_arithmetic' ? {MODE: mode} : {MODE: mode, EPSILON: ''}, {A: sub(A), B: sub(B)}, {mode}, p);
  const rnd = y => blk('hw_decision', {MODE: 'boolean', EPSILON: ''}, {A: sub(cp(y))}, {mode: 'boolean'}, p);
  const pos = () => bin('hw_arithmetic', 'max', cp(a.pos[0]), num0());
  const neg = () => bin('hw_arithmetic', 'subtract', num0(), bin('hw_arithmetic', 'min', cp(a.pos[0]), num0()));
  const down = y => bin('hw_arithmetic', 'subtract', rnd(y), bin('hw_decision', '>', rnd(y), cp(y)));
  const up = y => bin('hw_arithmetic', 'add', rnd(y), bin('hw_decision', '>', cp(y), rnd(y)));
  return bin('hw_arithmetic', 'subtract', down(pos()), up(neg()));
});
// 제곱근(a, 아래=0.0625, 위=4096) · 나눗셈(a, b, 아래=, 위=): 새 블록 없이 기존 블록 조합(tools/hwt_math.js). 나누기(a, 2의 거듭제곱) 는 그대로 정확한 한 블록.
const MATH = makeMath({blk, sub, HwtError});
def('제곱근', {pos: ['E'], kw: {아래: 'F', 위: 'F'}}, '제곱근(a, 아래=0.0625, 위=4096)  (a 가 아래..위 일 때 상대오차 3e-7 이내, 0 은 0, 위보다 크면 sqrt(위))', (a, p, ps) => MATH.sqrt(a.pos[0], kwOr(a, '아래', 0.0625), kwOr(a, '위', 4096), p, (n, f) => ps.defineGen(n, f)));
def('나눗셈', {pos: ['E', 'E'], kw: {아래: 'F', 위: 'F'}}, '나눗셈(a, b, 아래=최소|b|, 위=최대|b|)  (b 가 숫자 상수면 아래·위 없이 역수 곱 한 블록)  (|b| 가 아래..위 일 때 상대오차 3e-7 이내, 바깥은 잘라 넣음, b=0 은 +아래)', (a, p, ps) => {
  const b = a.pos[1];
  if (b.type === 'hw_number' && Number(b.fields.VALUE) !== 0 && Number.isFinite(1 / Number(b.fields.VALUE))) {   // 상수로 나누면 역수를 곱하는 한 블록
    const d = Number(b.fields.VALUE);
    return blk('hw_arithmetic', {MODE: 'scale', SCALE: Math.fround(1 / d)}, {A: sub(a.pos[0])}, {mode: 'scale'}, p);
  }
  if (a.kw.아래 === undefined || a.kw.위 === undefined) throw new HwtError("나눗셈(a, b) 의 b 가 변수나 식이면 '아래=' 와 '위=' 가 필요합니다(|b| 가 가질 수 있는 최소·최대, 예: 나눗셈(a, b, 아래=0.5, 위=100)). 숫자 상수로 나눌 때만 생략합니다", p[0], p[1]);
  return MATH.divide(a.pos[0], b, a.kw.아래, a.kw.위, p, (n, f) => ps.defineGen(n, f));
});
def('표', {pos: ['E'], rest: 'C', min: 2}, '표(번호식, 후보0, 후보1, ..., 반복 i = 0..46 -> 계산식, ...)', (a, p) => {
  const cands = a.pos.slice(1).flatMap(x => x && x.gen ? x.gen.map(v => blk('hw_number', {VALUE: v}, {}, null, x.pos)) : [x]);
  return blk('hw_table', {}, {INDEX: sub(a.pos[0]), ...Object.fromEntries(cands.map((b, i) => ['V' + i, sub(b)]))}, {count: cands.length}, p);
});
def('꺼내기', {pos: ['N'], rest: 'R', max: 3}, '꺼내기(이름, 번호식, 번호식2)', (a, p) => blk('hw_get', {NAME: a.pos[0], DIM: String(a.pos.length - 1), I: a.pos[1] ?? '0', J: a.pos[2] ?? '0'}, {}, null, p));
def('정수식', {pos: ['R']}, '정수식(번호식)  예: 정수식(r*7+c)', (a, p) => blk('hw_integer', {EXPR: a.pos[0]}, {}, null, p));
def('인자', {pos: ['N']}, '인자(이름)  또는 $이름', (a, p) => blk('hw_arg', {NAME: a.pos[0]}, {}, null, p));
def('호출', {pos: ['N'], rest: 'E'}, '호출(내블록이름, 값, 값, ...)', (a, p, ps) => {
  const given = a.pos[0], lib = ps.libIds.get(given);
  return blk('hw_call', {NAME: lib || given}, rest(a, 1), {count: a.pos.length - 1}, p);
});
for (const [name, mode] of [['여럿그리고', 'and'], ['여럿또는', 'or'], ['여럿처음참', 'first']])
  def(name, {rest: 'E', min: 0}, `${name}(식, 식, ...)`, (a, p) => blk('hw_many', {MODE: mode}, rest(a, 0), {count: a.pos.length}, p));
// 우선순위: 첫번째참(조건0 -> 값0, 조건1 -> 값1, ..., 기본). 앞에서부터 처음 참인 조건의 값, 모두 거짓이면 기본.
// 블록은 hw_many 의 priority 모드(입력 = 조건0 값0 조건1 값1 ... 기본). 컴파일은 고르기를 뒤에서부터 겹친 것과 같은 망.
def('첫번째참', {rest: 'Q', min: 1}, '첫번째참(조건 -> 값, 조건 -> 값, ..., 기본값)  (앞에서부터 처음 참인 조건의 값, 모두 거짓이면 마지막 기본값)', (a, p) => {
  const last = a.pos.length - 1, v = [];
  a.pos.forEach((q, i) => {
    if (i < last && !q.pair) throw new HwtError(`첫번째참 ${i + 1}번째 인자는 '조건 -> 값' 꼴이어야 합니다 (조건 없는 기본값은 맨 마지막 하나뿐). 꼴: 첫번째참(조건 -> 값, ..., 기본값)`, p[0], p[1]);
    if (i === last && q.pair) throw new HwtError("첫번째참의 마지막 인자는 조건 없는 기본값이어야 합니다 (모두 거짓일 때의 값). 꼴: 첫번째참(조건 -> 값, ..., 기본값)", p[0], p[1]);
    if (q.pair) v.push(q.c, q.v); else v.push(q.e);
  });
  return blk('hw_many', {MODE: 'priority'}, Object.fromEntries(v.map((b, i) => ['V' + i, sub(b)])), {count: v.length}, p);
});
def('사이', {pos: ['E', 'E', 'E']}, '사이(x, 아래, 위)  (아래 <= x 이고 x <= 위 이면 1)', (a, p) => blk('hw_decision', {MODE: 'between', EPSILON: ''}, {A: sub(a.pos[0]), B: sub(a.pos[1]), C: sub(a.pos[2])}, {mode: 'between'}, p));
def('사이미만', {pos: ['E', 'E', 'E']}, '사이미만(x, 아래, 위)  (아래 <= x 이고 x < 위 이면 1, 반열린)', (a, p) => blk('hw_decision', {MODE: 'between_lt', EPSILON: ''}, {A: sub(a.pos[0]), B: sub(a.pos[1]), C: sub(a.pos[2])}, {mode: 'between_lt'}, p));
for (const [name, mode] of [['모두참', 'and'], ['하나라도참', 'or'], ['처음참', 'first']])
  def(name, {pos: ['N', 'R', 'R', 'E']}, `${name}(변수, 시작, 끝, 조건식)`, (a, p) => blk('hw_fold', {MODE: mode, VAR: a.pos[0], A: a.pos[1], B: a.pos[2]}, {VALUE: sub(a.pos[3])}, null, p));
def('포트규격', {pos: ['E', 'J'], kw: {직접: 'B'}}, '포트규격(값, {"kind":"bool"}, 직접=참)', (a, p) => blk('hw_port', {SPEC: a.pos[1], MANUAL: flag(a.kw.직접)}, {VALUE: sub(a.pos[0])}, null, p));
def('값묶음', {rest: 'E', min: 0}, '값묶음(식, 식, ...)', (a, p) => blk('hw_vector', {}, rest(a, 0), {count: a.pos.length}, p));
def('묶음칸', {pos: ['E', 'F']}, '묶음칸(묶음식, 번호)', (a, p) => blk('hw_lane', {INDEX: a.pos[1]}, {VALUE: sub(a.pos[0])}, null, p));

const STMT_TYPES = new Set(['hw_let', 'hw_loop', 'hw_group']);
const KEYWORDS = new Set(['제목', '틱', '학습연결', '사용', '함수', '정하기', '반복', '출력', '결과', '끝']);

// ---------------------------------------------------------------- 파서
class Parser {
  constructor(src, knobOpts) {
    this.src = src; this.toks = tokenize(src); this.p = 0;
    this.libIds = new Map(); this.used = [];
    this.consts = new Map(); this.ct = createCT(HwtError);   // 상수 이름표, 컴파일 때 계산기
    this.knobs = new Map(); this.knobOpts = knobOpts || null;   // 손잡이 이름표(이름 -> {name, default, min, max, value, line, col})
    // 내 함수 이름 미리 모으기(함수 이름(...) 정의는 파일 어디에 있어도 부를 수 있으므로): `이름(인자, ...)` 로 바로 부르는 별칭에 쓴다.
    this.userFns = new Set();
    for (let k = 0; k + 2 < this.toks.length; k++) if (this.toks[k].t === 'ID' && this.toks[k].v === '함수' && this.toks[k + 1].t === 'ID' && this.toks[k + 2].t === 'P' && this.toks[k + 2].v === '(') this.userFns.add(this.toks[k + 1].v);
    this.genFns = new Map();   // 제곱근·나눗셈이 펼칠 때 만드는 함수 정의(이름 -> 블록)
    this.state = {blocks: {languageVersion: 0, blocks: []}};
  }
  defineGen(name, make) { if (!this.genFns.has(name)) this.genFns.set(name, make()); }
  peek(k = 0) { return this.toks[Math.min(this.p + k, this.toks.length - 1)]; }
  next() { return this.toks[this.p++]; }
  describe(t) { return t.t === 'EOF' ? '파일 끝' : t.t === 'NL' ? '줄 끝' : t.t === 'STR' ? JSON.stringify(t.v) : `'${this.src.slice(t.s, Math.min(t.e, t.s + 24))}'`; }
  fail(t, expected) { throw new HwtError(`${expected} (만난 것: ${this.describe(t)})`, t.line, t.col); }
  isP(v, k = 0) { const t = this.peek(k); return t.t === 'P' && t.v === v; }
  expectP(v, why) { const t = this.peek(); if (t.t === 'P' && t.v === v) return this.next(); this.fail(t, why || `'${v}' 가 필요합니다`); }
  skipNL() { while (this.peek().t === 'NL') this.p++; }
  endOfStatement() { const t = this.peek(); if (t.t === 'NL') { this.p++; return; } if (t.t === 'EOF') return; this.fail(t, '이 줄은 여기서 끝나야 합니다. 줄을 바꾸거나 쉼표/괄호를 확인하세요'); }

  parse() {
    this.skipNL();
    const top = [];
    while (this.peek().t !== 'EOF') { this.statement('top', top); this.skipNL(); }
    top.unshift(...this.genFns.values());
    this.resolveUpdates(top);
    top.forEach((b, i) => { b.x = 24; b.y = 20 + 260 * i; });
    this.state.blocks.blocks = top;
    return this.state;
  }
  // 갱신 줄이 쓴 기억 칸의 선언을 파일에서 처음 나오는 기억(이름, ...) 선언에서 가져온다.
  resolveUpdates(top) {
    const todo = [], decl = new Map();
    const visit = b => {
      if (!b || typeof b !== 'object') return;
      if (b.type === 'hw_memory') { if (b.__inherit !== undefined) todo.push(b); else if (!decl.has(String(b.fields.NAME))) decl.set(String(b.fields.NAME), b); }
      for (const io of Object.values(b.inputs || {})) { visit(io.block); visit(io.shadow); }
      if (b.next) visit(b.next.block);
      for (const d of b.extraState?.definitions || []) visit(d);
      if (b.extraState?.setup) visit(b.extraState.setup);
    };
    top.forEach(visit);
    for (const b of todo) {
      const d = decl.get(b.__inherit);
      if (!d) throw new HwtError(`갱신(${b.__inherit}, ...): 이 칸의 선언이 없습니다. 먼저 기억(${b.__inherit}, 최소=.., 최대=.., 정수=참) 으로 칸을 선언하고 읽으세요(갱신 줄은 그 선언을 가져옵니다)`, b.__pos[0], b.__pos[1]);
      for (const k of ['MIN', 'MAX', 'INITIAL', 'INTEGER', 'GRID']) b.fields[k] = d.fields[k];
      delete b.__inherit;
    }
  }
  // ctx: 'top' | 'loop' | 'func'(setup 문장). out 에 블록을 쌓는다.
  statement(ctx, out, fnCtx) {
    const t = this.peek();
    if (t.t === 'ID' && KEYWORDS.has(t.v) && !this.isP('(', 1)) {
      const allowed = ctx === 'top' ? ['제목', '틱', '학습연결', '사용', '함수', '정하기', '반복', '출력'] : ctx === 'loop' ? ['정하기', '반복'] : ['함수', '정하기', '반복', '결과'];
      if (!allowed.includes(t.v)) this.fail(t, `여기서는 '${t.v}' 을(를) 쓸 수 없습니다 (쓸 수 있는 것: ${allowed.join(' ')} 또는 식)${ctx !== 'top' ? "; 위에 연 반복/함수의 '끝' 이 빠졌을 수 있습니다" : ''}`);
      this.next();
      switch (t.v) {
        case '제목': { const s = this.peek(); if (s.t !== 'STR') this.fail(s, "제목 뒤에는 \"글\" 이 필요합니다"); this.next(); this.state.title = s.v; this.endOfStatement(); return; }
        case '틱': return this.tickLine(t);
        case '학습연결': { const s = this.peek(); if (s.t !== 'JSON') this.fail(s, '학습연결 뒤에는 {"items":[...]} 가 필요합니다'); this.next(); try { this.state.learnedConnections = JSON.parse(s.v).items || []; } catch (e) { throw new HwtError('학습연결 JSON 이 잘못됐습니다: ' + e.message, s.line, s.col); } this.endOfStatement(); return; }
        case '사용': return this.useLine(t, out);
        case '함수': return out.push(this.functionDef(t, ctx === 'func' ? fnCtx : null));
        case '정하기': return out.push(this.letStmt(t));
        case '반복': return out.push(this.loopStmt(t));
        case '출력': return out.push(this.outputStmt(t));
        case '결과': { fnCtx.result = this.parseExpr(); fnCtx.resultTok = t; this.endOfStatement(); return; }
      }
    }
    // 상수 이름 = 계산식 | [계산식, ...] | 반복 i = a..b -> 계산식  (컴파일 때 계산, 회로에는 안 남음. 표 반복 식에서 쓴다)
    if (t.t === 'ID' && t.v === '상수' && (this.peek(1).t === 'ID' || this.peek(1).t === 'STR') && this.isP('=', 2)) return this.constStmt(t);
    // 손잡이 이름 = 기본값 [최소..최대] ["설명"]  (기본 꺼짐: 쓰지 않으면 문법도 회로도 그대로. 값은 회로 식·표 계산식 어디서나 이름으로 쓰고 --knob 이름=값 으로 바꾼다)
    if (t.t === 'ID' && t.v === '손잡이' && (this.peek(1).t === 'ID' || this.peek(1).t === 'STR') && this.isP('=', 2)) { if (ctx !== 'top') throw new HwtError("'손잡이' 는 파일 맨 바깥 문장으로만 쓸 수 있습니다", t.line, t.col); return this.knobStmt(t); }
    // 서브 옵션: 기억 칸 묶음(기억묶음 / 묶음다음). 쓰지 않으면 문법도 회로도 그대로다.
    if (t.t === 'ID' && (t.v === '기억묶음' || t.v === '묶음다음') && this.isP('(', 1)) {
      if (ctx !== 'top') throw new HwtError(`'${t.v}' 은 파일 맨 바깥 문장으로만 쓸 수 있습니다`, t.line, t.col);
      this.next();
      return t.v === '기억묶음' ? this.memGroupDecl(t, out) : this.memGroupNext(t, out);
    }
    // 갱신(이름, 조건 -> 다음값, 조건 -> 다음값, ..., 기본다음값): 같은 기억 칸의 갈래별 갱신. 선언(최소·최대·처음·정수)은 파일 안의 기억(이름, ...) 선언을 가져온다.
    if (t.t === 'ID' && t.v === '갱신' && this.isP('(', 1)) {
      if (ctx !== 'top') throw new HwtError("'갱신' 은 파일 맨 바깥 문장으로만 쓸 수 있습니다", t.line, t.col);
      this.next();
      return this.updateStmt(t, out);
    }
    // 식 문장
    const e = this.parseExpr();
    if (ctx !== 'top' && !STMT_TYPES.has(e.type)) throw new HwtError(`반복·함수 안에서는 '정하기', '반복', '입력묶음' 문장만 쓸 수 있습니다 (만난 블록: ${e.type})`, t.line, t.col);
    this.endOfStatement(); out.push(e);
  }
  constStmt(t) {
    this.next(); const nm = this.next(), name = String(nm.v); this.next();
    if (this.consts.has(name)) throw new HwtError(`상수 '${name}' 을(를) 두 번 정했습니다`, nm.line, nm.col);
    let v;
    if (this.ct.isGen(this)) v = this.ct.evalGen(this.ct.parseGen(this), null, this.consts);
    else if (this.isP('[')) {
      this.next(); v = [];
      if (!this.isP(']')) for (;;) {
        const tk = this.peek(), e = this.ct.ev(this.ct.parseCT(this), null, this.consts);
        if (typeof e !== 'number') throw new HwtError('상수 목록의 칸은 숫자여야 합니다', tk.line, tk.col);
        v.push(e); if (this.isP(',')) { this.next(); continue; } break;
      }
      this.expectP(']', "상수 목록의 ',' 또는 ']' 가 필요합니다");
    } else v = this.ct.ev(this.ct.parseCT(this), null, this.consts);
    this.consts.set(name, v);
    this.endOfStatement();
  }
  knobStmt(t) {
    this.next(); const nm = this.next(), name = String(nm.v); this.next();
    if (this.knobs.has(name)) throw new HwtError(`손잡이 '${name}' 을(를) 두 번 정했습니다`, nm.line, nm.col);
    if (this.consts.has(name)) throw new HwtError(`'${name}' 은(는) 이미 상수입니다. 상수와 손잡이는 같은 이름을 쓸 수 없습니다`, nm.line, nm.col);
    const vt = this.peek(), def = this.ct.ev(this.ct.parseCT(this), null, this.consts);
    if (typeof def !== 'number') throw new HwtError('손잡이 기본값은 숫자여야 합니다', vt.line, vt.col);
    let min = -Infinity, max = Infinity;
    if (this.isP('[')) {
      this.next();
      const a = this.peek(); if (a.t !== 'NUM') this.fail(a, '범위의 아래 끝 숫자가 필요합니다 (예: [0..10])');
      this.next(); this.expectP('..', "범위는 [아래..위] 꼴입니다 (예: [0..10])");
      const b = this.peek(); if (b.t !== 'NUM') this.fail(b, '범위의 위 끝 숫자가 필요합니다 (예: [0..10])');
      this.next(); this.expectP(']', "범위의 닫는 ']' 가 필요합니다");
      min = a.v; max = b.v;
      if (!(min <= max)) throw new HwtError(`손잡이 '${name}' 범위가 거꾸로입니다 (${min}..${max})`, a.line, a.col);
    }
    if (def < min || def > max) throw new HwtError(`손잡이 '${name}' 기본값 ${def} 이(가) 범위 ${min}..${max} 밖입니다`, vt.line, vt.col);
    let note = '';
    if (this.peek().t === 'STR') note = String(this.next().v);
    let value = def;
    const ov = this.knobOpts && Object.prototype.hasOwnProperty.call(this.knobOpts, name) ? this.knobOpts[name] : undefined;
    if (ov !== undefined) {
      const n = Number(ov);
      if (!Number.isFinite(n)) throw new HwtError(`손잡이 '${name}' 에 준 값 '${ov}' 이(가) 숫자가 아닙니다`, nm.line, nm.col);
      if (n < min || n > max) throw new HwtError(`손잡이 '${name}' 에 준 값 ${n} 이(가) 범위 ${min}..${max} 밖입니다`, nm.line, nm.col);
      value = n;
    }
    this.knobs.set(name, {name, default: def, min: min === -Infinity ? null : min, max: max === Infinity ? null : max, value, note, line: nm.line, col: nm.col});
    this.consts.set(name, value);   // 표 계산식(구간최소 등)에서도 이름으로 읽힌다
    this.endOfStatement();
  }
  // 기억묶음(이름, 개수=N, 최소, 최대, 처음, 정수, 리셋=식, 리셋값=수)
  //   = 기억 칸 N 개(이름[0] ... 이름[N-1])를 만들고 `정하기 이름[i] = 기억(...)` 으로 읽을 수 있게 한다.
  //   리셋=식 이 있으면 그 식이 1 인 틱에 묶음 전체의 다음값이 리셋값(기본 = 처음)으로 덮인다.
  memGroupDecl(t, out) {
    const sig = {pos: ['N'], kw: {개수: 'F', 최소: 'F', 최대: 'F', 처음: 'F', 정수: 'B', 격자: 'F', 리셋: 'E', 리셋값: 'FL'}};
    const open = this.expectP('(');
    const a = this.args({name: '기억묶음', sig, help: '기억묶음(이름, 개수=N, 최소, 최대, 처음, 정수, 리셋=식, 리셋값=수 또는 [칸별 수, ...])'}, t, open);
    this.endOfStatement();
    const name = a.pos[0], n = a.kw.개수;
    if (!Number.isInteger(n) || n < 1 || n > 10000) throw new HwtError('기억묶음 개수=N 은 1..10000 정수여야 합니다', t.line, t.col);
    if (!this.memGroups) this.memGroups = new Map();
    if (this.memGroups.has(name)) throw new HwtError(`기억묶음 '${name}' 을(를) 두 번 선언했습니다`, t.line, t.col);
    // 리셋값=[...] (기본 꺼짐 문법): 칸별 리셋값. 개수와 같은 길이여야 한다. 숫자 하나면 예전처럼 전 칸 같은 값.
    const rv = a.kw.리셋값;
    if (Array.isArray(rv)) {
      if (a.kw.리셋 === undefined) throw new HwtError('리셋값=[...] 목록은 리셋=식 과 같이 써야 합니다', t.line, t.col);
      if (rv.length !== n) throw new HwtError(`리셋값 목록의 수(${rv.length})가 기억묶음 개수(${n})와 다릅니다`, t.line, t.col);
    }
    const g = {n, fields: i => cellFields({pos: [`${name}[${i}]`], kw: a.kw}, -BIGF, BIGF), reset: a.kw.리셋 !== undefined, resetValue: rv !== undefined ? rv : (a.kw.처음 || 0), next: false};
    this.memGroups.set(name, g);
    const pos = [t.line, t.col];
    for (let i = 0; i < n; i++) out.push(blk('hw_let', {NAME: name, DIM: '1', I: String(i), J: '0'}, {VALUE: sub(blk('hw_memory', g.fields(i), {}, null, pos))}, null, pos));
    if (g.reset) out.push(blk('hw_let', {NAME: `${name}.리셋`, DIM: '0', I: '0', J: '0'}, {VALUE: sub(a.kw.리셋)}, null, pos));
  }
  // 묶음다음(이름, 식0, 식1, ...)  묶음 칸마다 다음값. 리셋이 켜진 틱엔 리셋값이 이긴다.
  memGroupNext(t, out) {
    const open = this.expectP('(');
    const a = this.args({name: '묶음다음', sig: {pos: ['N'], rest: 'E', min: 1}, help: '묶음다음(이름, 다음값0, 다음값1, ...)'}, t, open);
    this.endOfStatement();
    const name = a.pos[0], g = this.memGroups && this.memGroups.get(name);
    if (!g) throw new HwtError(`'${name}' 은(는) 기억묶음으로 선언되지 않았습니다 (먼저 기억묶음(${name}, 개수=N ...) 을 쓰세요)`, t.line, t.col);
    if (g.next) throw new HwtError(`기억묶음 '${name}' 의 묶음다음을 두 번 적었습니다`, t.line, t.col);
    const exprs = a.pos.slice(1);
    if (exprs.length !== g.n) throw new HwtError(`묶음다음 '${name}' 의 식 수(${exprs.length})가 묶음 개수(${g.n})와 다릅니다`, t.line, t.col);
    g.next = true;
    const pos = [t.line, t.col];
    exprs.forEach((e, i) => {
      let nx = e;
      if (g.reset) {
        const cond = blk('hw_get', {NAME: `${name}.리셋`, DIM: '0', I: '0', J: '0'}, {}, null, pos);
        nx = blk('hw_decision', {MODE: 'select', EPSILON: ''}, {C: sub(cond), A: sub(blk('hw_number', {VALUE: Array.isArray(g.resetValue) ? g.resetValue[i] : g.resetValue}, {}, null, pos)), B: sub(e)}, {mode: 'select'}, pos);
      }
      out.push(blk('hw_memory', g.fields(i), {NEXT: sub(nx)}, null, pos));
    });
  }
  // 갱신(이름, 조건 -> 값, ..., [기본값]): 조건 줄마다 기억 블록(조건=, 다음=) 하나씩. 기본값(조건 없는 마지막 식)이 없으면 하나도 안 맞을 때 값 유지.
  updateStmt(t, out) {
    const open = this.expectP('(');
    const a = this.args({name: '갱신', sig: {pos: ['N'], rest: 'Q', min: 2}, help: '갱신(이름, 조건 -> 다음값, 조건 -> 다음값, ..., 기본 다음값)  (먼저 쓴 조건이 우선, 기본을 안 쓰면 값 유지)'}, t, open);
    this.endOfStatement();
    const name = a.pos[0], qs = a.pos.slice(1), pos = [t.line, t.col];
    qs.forEach((q, i) => {
      if (!q.pair && i !== qs.length - 1) throw new HwtError(`갱신 ${i + 1}번째 인자는 '조건 -> 다음값' 꼴이어야 합니다 (조건 없는 기본값은 맨 마지막 하나뿐)`, t.line, t.col);
      const b = blk('hw_memory', {NAME: name}, {...(q.pair ? {WHEN: sub(q.c)} : {}), NEXT: sub(q.pair ? q.v : q.e)}, null, pos);
      b.__inherit = name;
      out.push(b);
    });
  }
  tickLine(t) {
    const s = this.peek();
    if (!this.state.inputs) this.state.inputs = [];
    if (s.t === 'JSON') { this.next(); try { this.state.inputs.push(JSON.parse(s.v)); } catch (e) { throw new HwtError('틱 JSON 이 잘못됐습니다: ' + e.message + ' (칸 이름과 문자열은 큰따옴표로 쓰세요. 예: 틱 {"칸이름": 1})', s.line, s.col); } }
    else {
      this.expectP('[', "틱 뒤에는 [값, 값, ...] 또는 {\"칸이름\":값} 이 필요합니다");
      const row = [];
      if (!this.isP(']')) for (;;) { const n = this.peek(); if (n.t !== 'NUM') this.fail(n, '틱 값은 숫자여야 합니다. [ ] 안에는 입력 칸 순서대로 숫자만 씁니다. 칸 이름으로 주려면 틱 {"칸이름": 값} 꼴(이름은 큰따옴표)을 쓰세요'); this.next(); row.push(n.v); if (this.isP(',')) { this.next(); continue; } break; }
      this.expectP(']', "틱 목록의 닫는 ']' 또는 ',' 가 필요합니다");
      this.state.inputs.push(row);
    }
    // 같은 틱 되풀이: `틱 [1, 0] * 7` = 같은 줄 7번. 1..100000 정수.
    if (this.isP('*')) {
      const star = this.next(), n = this.peek();
      if (n.t !== 'NUM' || !Number.isInteger(n.v) || n.v < 1 || n.v > 100000) this.fail(n.t === 'NUM' ? n : star, "틱 되풀이 '*' 뒤에는 1..100000 정수가 필요합니다");
      this.next();
      const last = this.state.inputs[this.state.inputs.length - 1];
      for (let i = 1; i < n.v; i++) this.state.inputs.push(JSON.parse(JSON.stringify(last)));
    }
    this.endOfStatement();
  }
  useLine(t, out) {
    let n = 0;
    for (;;) {
      const s = this.peek();
      if (s.t === 'ID' || s.t === 'STR' || s.t === 'NUM') {
        this.next(); n++;
        const name = String(s.v);
        // 압축 조립(packedAssembly, 기본 꺼짐): 몸체를 복사하지 않고 {부품 id, 내용 해시} 참조만 둔다. 목록에서 이름·매개를 읽는다(부품 파일을 안 읽는다).
        const packedEntry = module.exports.packedAssembly === true ? (library().byId.get(name) || library().byName.get(name)) : null;
        const item = packedEntry ? {id: packedEntry.id, name: packedEntry.name} : findLibraryItem(name);
        if (!item) {
          const lib = library();
          if (lib.circuits.has(name)) throw new HwtError(`'${name}' 는 회로 부품(circuit-v1)이라 블록으로 끌어올 수 없습니다`, s.line, s.col);
          const near = [...lib.byId.keys()].filter(k => k.includes(name) || name.includes(k)).slice(0, 5);
          throw new HwtError(`없는 라이브러리 부품 '${name}' 입니다${near.length ? ' (비슷한 것: ' + near.join(', ') + ')' : ' (목록: node tools/hw.js lib 목록)'}`, s.line, s.col);
        }
        const copy = packedEntry ? PackLink.makeRef(packedEntry) : JSON.parse(JSON.stringify(item.definition));
        annotate(copy, [s.line, s.col]);
        out.push(copy); this.libIds.set(item.id, item.name); this.used.push(item.id);
        if (this.isP(',')) this.next();
        continue;
      }
      break;
    }
    if (!n) this.fail(this.peek(), "사용 뒤에는 라이브러리 부품 id 나 이름이 필요합니다");
    this.endOfStatement();
  }
  nameTok(why) {
    const t = this.peek();
    if (t.t === 'ID' || t.t === 'STR' || t.t === 'NUM') { this.next(); return String(t.v); }
    this.fail(t, why || '이름이 필요합니다');
  }
  indexList() { // [식][식] 최대 2개. 원문 글자를 그대로 돌려준다.
    const list = [];
    while (this.isP('[')) { this.next(); list.push(this.rawExpr(']')); this.expectP(']', "']' 가 필요합니다"); }
    return list;
  }
  letStmt(t) {
    const nameTk = this.peek(), name = this.nameTok("정하기 뒤에는 이름이 필요합니다");
    if (this.knobs.has(name)) throw new HwtError(`'${name}' 은(는) 손잡이 이름이라 정하기로 다시 정할 수 없습니다`, nameTk.line, nameTk.col);
    const idx = this.indexList();
    if (idx.length > 2) throw new HwtError('번호는 최대 2개까지입니다', t.line, t.col);
    this.expectP('=', "정하기 이름 = 식 꼴이어야 합니다. '=' 가 필요합니다");
    const v = this.parseExpr();
    this.endOfStatement();
    return blk('hw_let', {NAME: name, DIM: String(idx.length), I: idx[0] ?? '0', J: idx[1] ?? '0'}, {VALUE: sub(v)}, null, [t.line, t.col]);
  }
  outputStmt(t) {
    const name = this.nameTok("출력 뒤에는 이름이 필요합니다");
    this.expectP('=', "출력 이름 = 식 꼴이어야 합니다. '=' 가 필요합니다");
    const v = this.parseExpr(); this.endOfStatement();
    return blk('hw_output', {NAME: name}, {VALUE: sub(v)}, null, [t.line, t.col]);
  }
  loopStmt(t) {
    const v = this.peek(); if (v.t !== 'ID') this.fail(v, '반복 변수 이름이 필요합니다'); this.next();
    this.expectP('=', "반복 i = 0..3 꼴이어야 합니다. '=' 가 필요합니다");
    const a = this.peek(); if (a.t !== 'NUM') this.fail(a, '시작 정수가 필요합니다'); this.next();
    this.expectP('..', "'..' 가 필요합니다 (예: 0..3)");
    const b = this.peek(); if (b.t !== 'NUM') this.fail(b, '끝 정수가 필요합니다'); this.next();
    this.endOfStatement();
    const body = [];
    for (;;) {
      this.skipNL();
      const n = this.peek();
      if (n.t === 'EOF') throw new HwtError(`반복(${t.line}:${t.col}) 을 닫는 '끝' 이 필요합니다`, t.line, t.col);
      if (n.t === 'ID' && n.v === '끝') { this.next(); this.endOfStatement(); break; }
      this.statement('loop', body);
    }
    return blk('hw_loop', {VAR: v.v, A: a.v, B: b.v}, body.length ? {DO: sub(chain(body))} : {}, null, [t.line, t.col]);
  }
  functionDef(t, parentCtx) {
    const name = this.nameTok("함수 뒤에는 이름이 필요합니다");
    this.expectP('(', "함수 이름 뒤에 '(' 와 매개 이름 목록이 필요합니다");
    const params = [];
    if (!this.isP(')')) for (;;) { params.push(this.nameTok('매개 이름이 필요합니다')); if (this.isP(',')) { this.next(); continue; } break; }
    this.expectP(')', "매개 목록의 ',' 또는 ')' 가 필요합니다");
    const extra = {};
    while (this.peek().t === 'ID' && this.isP('=', 1)) {
      const k = this.next(); this.next();
      if (k.v === '라이브러리') extra.libraryId = this.nameTok('라이브러리 id 가 필요합니다');
      else if (k.v === '포트') { const j = this.peek(); if (j.t !== 'JSON') this.fail(j, '포트= 뒤에는 {"inputs":[...],"output":{...}} 가 필요합니다'); this.next(); try { extra.ports = JSON.parse(j.v); } catch (e) { throw new HwtError('포트 JSON 이 잘못됐습니다: ' + e.message, j.line, j.col); } }
      else throw new HwtError(`알 수 없는 함수 속성 '${k.v}' (쓸 수 있는 것: 라이브러리 포트)`, k.line, k.col);
    }
    this.endOfStatement();
    const ctx = {definitions: [], setup: [], result: null, resultTok: null}, items = [];
    for (;;) {
      this.skipNL();
      const n = this.peek();
      if (n.t === 'EOF') throw new HwtError(`함수 '${name}'(${t.line}:${t.col}) 을 닫는 '끝' 이 필요합니다`, t.line, t.col);
      if (n.t === 'ID' && n.v === '끝') { this.next(); this.endOfStatement(); break; }
      if (n.t === 'ID' && n.v === '함수' && !this.isP('(', 1)) { this.statement('func', ctx.definitions, ctx); continue; }
      this.statement('func', ctx.setup, ctx);
    }
    if (!ctx.result) throw new HwtError(`함수 '${name}' 에 '결과 식' 줄이 없습니다`, t.line, t.col);
    const es = {...extra};
    if (ctx.definitions.length) es.definitions = ctx.definitions;
    if (ctx.setup.length) es.setup = chain(ctx.setup);
    return blk('hw_function', {NAME: name, PARAMS: params.join(',')}, {VALUE: sub(ctx.result)}, Object.keys(es).length ? es : null, [t.line, t.col]);
  }

  // ---- 식
  parseExpr() {
    const t = this.peek();
    if (t.t === 'NUM') { this.next(); return blk('hw_number', {VALUE: t.v}, {}, null, [t.line, t.col]); }
    if (t.t === 'ARG') { this.next(); return blk('hw_arg', {NAME: t.v}, {}, null, [t.line, t.col]); }
    if (t.t === 'ID' || t.t === 'STR') {
      if (t.t === 'ID' && this.isP('(', 1)) return this.call(t);
      if (this.knobs.has(String(t.v)) && !this.isP('[', 1)) { this.next(); return blk('hw_number', {VALUE: this.knobs.get(String(t.v)).value}, {}, null, [t.line, t.col]); }   // 손잡이는 그 값의 수 블록
      this.next();
      const idx = this.indexList();
      if (idx.length > 2) throw new HwtError('번호는 최대 2개까지입니다', t.line, t.col);
      return blk('hw_get', {NAME: String(t.v), DIM: String(idx.length), I: idx[0] ?? '0', J: idx[1] ?? '0'}, {}, null, [t.line, t.col]);
    }
    this.fail(t, '식이 필요합니다 (숫자, 이름, $매개, 또는 이름(인자...) 꼴)');
  }
  resolve(name) { return DEFS.has(name) ? name : ALIAS[name] || null; }
  call(t) {
    const canon = this.resolve(t.v);
    // 별칭: 내가 정의한 함수(또는 `사용` 한 라이브러리 부품)는 호출(이름, 값, ...) 대신 이름(값, ...) 으로 바로 부를 수 있다. 같은 이름의 기본 식이 있으면 기본 식이 이긴다.
    if (!canon && (this.userFns.has(t.v) || this.libIds.has(t.v))) {
      this.next();
      const open = this.expectP('('), a = this.args({name: t.v, sig: {rest: 'E', min: 0}, help: `${t.v}(값, ...)  (호출(${t.v}, 값, ...) 과 같음)`}, t, open);
      return blk('hw_call', {NAME: this.libIds.get(t.v) || t.v}, rest(a, 0), {count: a.pos.length}, [t.line, t.col]);
    }
    if (!canon) {
      const names = [...DEFS.keys()];
      const near = names.filter(n => n.includes(t.v) || t.v.includes(n)).slice(0, 4);
      throw new HwtError(`알 수 없는 식 이름 '${t.v}' 입니다${near.length ? ' (비슷한 것: ' + near.join(', ') + ')' : ' (식 이름 목록: docs/HWT.md)'}`, t.line, t.col);
    }
    this.next(); // 이름
    const d = DEFS.get(canon), open = this.expectP('(');
    const a = this.args(d, t, open);
    const b = d.build(a, [t.line, t.col], this);
    if (a.order) {
      const want = a.order.split(',').map(x => x.trim()), have = Object.keys(b.inputs);
      if (want.length !== have.length || want.some(k => !have.includes(k))) throw new HwtError(`순서=${JSON.stringify(a.order)} 는 이 블록의 입력 ${have.join(',')} 와 맞아야 합니다`, t.line, t.col);
      b.inputs = Object.fromEntries(want.map(k => [k, b.inputs[k]]));
    }
    return b;
  }
  args(d, nameTok, open) {
    const sig = d.sig, a = {pos: [], kw: {}};
    const hint = `${d.help}`;
    if (!this.isP(')')) for (;;) {
      const t = this.peek();
      if (t.t === 'ID' && t.v === '순서' && this.isP('=', 1)) { this.next(); this.next(); a.order = this.value('N'); }
      else if ((t.t === 'ID') && this.isP('=', 1)) {
        const key = KEYALIAS[t.v] || t.v, kind = sig.kw && sig.kw[key];
        if (!kind) throw new HwtError(`'${d.name}' 에서 알 수 없는 키 '${t.v}' 입니다. 꼴: ${hint}`, t.line, t.col);
        if (a.kw[key] !== undefined) throw new HwtError(`키 '${t.v}' 를 두 번 적었습니다`, t.line, t.col);
        this.next(); this.next();
        a.kw[key] = this.value(kind, key);
      } else {
        if (Object.keys(a.kw).length && sig.pos && a.pos.length < sig.pos.length && false) this.fail(t, '키=값 뒤에는 위치 인자를 쓸 수 없습니다');
        const k = a.pos.length, kind = (sig.pos && sig.pos[k]) || sig.rest;
        const max = sig.max ?? (sig.rest ? Infinity : (sig.pos || []).length);
        if (!kind || k >= max) throw new HwtError(`'${d.name}' 에 인자가 너무 많습니다. 꼴: ${hint}`, t.line, t.col);
        a.pos.push(this.value(kind));
      }
      if (this.isP(',')) { this.next(); continue; }
      break;
    }
    const close = this.peek();
    if (!(close.t === 'P' && close.v === ')')) this.fail(close, `',' 또는 ')' 가 필요합니다 ('(' 는 ${open.line}:${open.col} 에서 열렸습니다)`);
    this.next();
    const need = sig.min ?? (sig.pos || []).length;
    if (a.pos.length < need) throw new HwtError(`'${d.name}' 인자 수가 맞지 않습니다: ${need}개 이상 필요한데 ${a.pos.length}개입니다. 꼴: ${hint}`, close.line, close.col);
    for (const k of Object.keys(sig.kw || {})) if (a.kw[k] === undefined && d.required && d.required.includes(k)) throw new HwtError(`'${d.name}' 에 '${k}=' 가 필요합니다. 꼴: ${hint}`, close.line, close.col);
    return a;
  }
  value(kind, key) {
    const t = this.peek();
    switch (kind) {
      case 'E': return this.parseExpr();
      case 'C': { // 표 후보: 식 또는 반복 i = a..b -> 계산식
        if (this.ct.isGen(this)) { const g = this.ct.parseGen(this); return {gen: this.ct.evalGen(g, null, this.consts), pos: [t.line, t.col]}; }
        return this.parseExpr();
      }
      case 'Q': { // 조건 -> 값 짝(첫번째참) 또는 조건 없는 식(기본값)
        const e = this.parseExpr();
        if (this.isP('->')) { this.next(); return {pair: true, c: e, v: this.parseExpr()}; }
        return {pair: false, e};
      }
      case 'N': return this.nameTok('이름(글자 또는 "따옴표 글")이 필요합니다');
      case 'FD': if (t.t !== 'NUM') this.fail(t, "나누기는 상수(2의 거듭제곱)로만 나눕니다. 변수나 임의 수로 나누려면 나눗셈(a, b, 아래=, 위=) 을 쓰세요"); this.next(); return t.v;
      case 'F': if (t.t !== 'NUM') this.fail(t, '숫자가 필요합니다'); this.next(); return t.v;
      case 'FL': { // 숫자 하나 또는 칸별 목록(기억묶음 리셋값, 입력묶음 대신)
        if (!(t.t === 'P' && t.v === '[')) return this.value('F');
        this.next(); const list = [];
        if (!this.isP(']')) for (;;) { list.push(this.value('F')); if (this.isP(',')) { this.next(); continue; } break; }
        this.expectP(']', `${key} 목록의 ',' 또는 ']' 가 필요합니다`); return list;
      }
      case 'B': if (t.t === 'ID' && TRUE_WORDS.has(t.v)) { this.next(); return true; } if (t.t === 'ID' && FALSE_WORDS.has(t.v)) { this.next(); return false; } this.fail(t, '참 또는 거짓이 필요합니다');
      case 'J': if (t.t !== 'JSON') this.fail(t, '{...} JSON 이 필요합니다'); this.next(); try { JSON.parse(t.v); } catch (e) { throw new HwtError('JSON 이 잘못됐습니다: ' + e.message, t.line, t.col); } return t.v;
      case 'R': return this.rawExpr(null);
      case 'T': { // [계수 *] 식
        let k = 1; const n = this.peek();
        if (n.t === 'NUM' && this.isP('*', 1)) { this.next(); this.next(); k = n.v; }
        return [k, this.parseExpr()];
      }
      case 'L': {
        this.expectP('[', "목록은 [ 로 시작해야 합니다");
        const list = [];
        if (!this.isP(']')) for (;;) { list.push(this.value('T')); if (this.isP(',')) { this.next(); continue; } break; }
        this.expectP(']', "목록의 ',' 또는 ']' 가 필요합니다"); return list;
      }
    }
    throw new Error('내부 오류: 알 수 없는 값 종류 ' + kind);
  }
  // 컴파일 때 계산하는 번호 식. 쉼표나 닫는 괄호 앞까지 원문 글자를 그대로 가져온다.
  rawExpr(stop) {
    const first = this.peek(); let depth = 0, last = null;
    for (;;) {
      const t = this.peek();
      if (t.t === 'EOF' || t.t === 'NL') break;
      if (depth === 0 && ((t.t === 'P' && (t.v === ',' || t.v === ')' || t.v === ']')) || t.t === 'JSON')) break;
      if (t.t === 'P' && t.v === '(') depth++;
      if (t.t === 'P' && t.v === ')') depth--;
      last = t; this.next();
    }
    if (!last) this.fail(first, '번호 식이 필요합니다 (예: i*7+c)');
    return this.src.slice(first.s, last.e).trim();
  }
}
function chain(list) { for (let i = 0; i + 1 < list.length; i++) list[i].next = sub(list[i + 1]); return list[0]; }
function annotate(b, pos) {
  if (!b || typeof b !== 'object') return;
  b.__pos = pos;
  for (const io of Object.values(b.inputs || {})) { annotate(io.block, pos); annotate(io.shadow, pos); }
  if (b.next) annotate(b.next.block, pos);
  for (const d of b.extraState?.definitions || []) annotate(d, pos);
  if (b.extraState?.setup) annotate(b.extraState.setup, pos);
}

// opts.knobs = {손잡이이름: 값} (없으면 module.exports.knobOverrides). 손잡이를 안 쓴 파일은 state 에 아무것도 더하지 않는다.
function parse(text, opts) {
  const kn = (opts && opts.knobs) || module.exports.knobOverrides || null;
  const ps = new Parser(text, kn);
  groupSentinel.clear(); groupRead.clear();
  const state = ps.parse();
  if (kn) for (const k of Object.keys(kn)) if (!ps.knobs.has(k)) throw new HwtError(`손잡이 '${k}' 이(가) 이 파일에 없습니다` + (ps.knobs.size ? ` (있는 것: ${[...ps.knobs.keys()].join(', ')})` : ' (이 파일에는 손잡이가 없습니다)'), 1, 1);
  if (ps.knobs.size) state.knobs = [...ps.knobs.values()].map(k => ({name: k.name, default: k.default, min: k.min, max: k.max, value: k.value, note: k.note, line: k.line, col: k.col}));
  return {state, used: ps.used};
}

// __pos 를 없앤(깨끗한) 사본 / __pos 를 id('h줄:칸') 로 바꾼 사본
function cloneWith(b, mapPos, keepInputKeys = false) {
  if (Array.isArray(b)) return b.map(x => cloneWith(x, mapPos, keepInputKeys));
  if (!b || typeof b !== 'object') return b;
  const o = {};
  for (const [k, v] of Object.entries(b)) {
    // 입력 선언에만 원래 위치와 명시한 키를 보존한다. 회로로 변환할 때는 항상 뺀다.
    if (keepInputKeys && (k === '__kw' || k === '__pos') && ['hw_group', 'hw_input', 'hw_direction'].includes(b.type)) {
      o[k] = v.slice();
      continue;
    }
    if (k === '__kw') continue;
    if (k === '__pos') { const r = mapPos(v); if (r) o.id = r; continue; }
    o[k] = cloneWith(v, mapPos, keepInputKeys);
  }
  return o;
}
const clean = (s, {keepInputKeys = false} = {}) => cloneWith(s, () => null, keepInputKeys);
const withIds = s => cloneWith(s, p => 'h' + p[0] + ':' + p[1]);
function posOfId(id) { const m = /^h(\d+):(\d+)$/.exec(id || ''); return m ? {line: +m[1], col: +m[2]} : null; }

// ---------------------------------------------------------------- 쓰기(블록 JSON -> .hwt)
const fnum = v => { const n = Number(v); if (Number.isNaN(n)) throw new Error('숫자가 아닌 필드 값: ' + JSON.stringify(v)); return Object.is(n, -0) ? '-0' : String(n); };
const IDENT_RE = /^[\p{L}_][\p{L}\p{N}_]*$/u;
const nameText = s => { s = String(s); return IDENT_RE.test(s) && !KEYWORDS.has(s) ? s : JSON.stringify(s); };
const isTrue = v => v === true || v === 'TRUE';
const isDefault = (v, d) => Object.is(Number(v), d);

// 조각 트리: 문자열 또는 {h, a, o, c}  (h o a, a, ... c)  기본 o='(' c=')'
const lenOf = n => typeof n === 'string' ? n.length : (n.l ??= n.h.length + 2 + n.a.reduce((s, x) => s + lenOf(x) + 2, 0));
function flatText(n) { return typeof n === 'string' ? n : n.h + (n.o || '(') + n.a.map(flatText).join(', ') + (n.c || ')'); }
function render(n, ind, width) {
  if (typeof n === 'string') return n;
  if (!n.a.length || ind.length + lenOf(n) <= width) return flatText(n);
  return n.h + (n.o || '(') + '\n' + n.a.map(x => ind + '  ' + render(x, ind + '  ', width)).join(',\n') + '\n' + ind + (n.c || ')');
}
const prefixNode = (n, p) => typeof n === 'string' ? p + n : {h: p + n.h, a: n.a, o: n.o, c: n.c};

class Writer {
  constructor(opts) { this.opts = opts; this.width = opts.width || 100; this.lines = []; this.warn = []; }
  inb(b, name) {
    const io = b.inputs && b.inputs[name]; const c = io && (io.block || io.shadow);
    if (!c) throw new Error(`${b.type} 의 '${name}' 입력 칸이 비어 있습니다`);
    if (c.disabled || c.enabled === false) throw new Error(`${c.type}: 꺼진 블록은 .hwt 로 옮길 수 없습니다`);
    return this.expr(c);
  }
  call(h, args) { return {h, a: args}; }
  expr(b) {
    const node = this.expr0(b), mark = this.orderMark(b);
    if (!mark || typeof node === 'string') return node;
    return {...node, a: [...node.a, '순서=' + JSON.stringify(mark)], l: undefined};
  }
  // 입력 키 순서가 읽기 쪽 기본 순서와 다르면 순서="A,B,C" 로 보존한다(펼치는 순서가 칸 순서·blockId 를 정한다).
  orderMark(b) {
    if (!this.opts.order || !b.inputs) return null;
    const es = b.extraState || {}, f = b.fields || {}, n = k => Number(es[k] ?? 0);
    let canon;
    const seq = (p, c) => Array.from({length: c}, (_, i) => p + i);
    switch (b.type) {
      case 'hw_decision': canon = f.MODE === 'select' ? ['C', 'A', 'B'] : ['A', 'B']; break;
      case 'hw_arithmetic': canon = ['affine', 'reglu'].includes(f.MODE) ? [...seq('A', n('count')), ...(f.MODE === 'reglu' ? seq('G', n('gateCount')) : [])] : ['A', 'B']; break;
      case 'hw_table': canon = ['INDEX', ...seq('V', n('count'))]; break;
      case 'hw_call': case 'hw_many': case 'hw_vector': canon = seq('V', n('count')); break;
      default: return null;
    }
    const actual = Object.keys(b.inputs).filter(k => canon.includes(k)), want = canon.filter(k => k in b.inputs);
    return actual.join() === want.join() ? null : actual.join(',');
  }
  expr0(b) {
    const f = b.fields || {}, es = b.extraState || {};
    switch (b.type) {
      case 'hw_number': return fnum(f.VALUE);
      case 'hw_arg': return IDENT_RE.test(String(f.NAME)) ? '$' + f.NAME : this.call('인자', [nameText(f.NAME)]);
      case 'hw_get': {
        const dim = Number(f.DIM || 0), idx = ['I', 'J'].slice(0, dim).map(k => '[' + String(f[k]).trim() + ']').join('');
        const nm = nameText(f.NAME);
        return IDENT_RE.test(String(f.NAME)) && !KEYWORDS.has(String(f.NAME)) && !DEFS.has(String(f.NAME)) && !ALIAS[String(f.NAME)] ? nm + idx : this.call('꺼내기', [nm, ...['I', 'J'].slice(0, dim).map(k => String(f[k]).trim())]);
      }
      case 'hw_integer': return this.call('정수식', [String(f.EXPR).trim()]);
      case 'hw_input': case 'hw_memory': {
        const lo = b.type === 'hw_input' ? 0 : -BIGF, hi = b.type === 'hw_input' ? 1 : BIGF, a = [nameText(f.NAME)];
        if (!isDefault(f.MIN, lo)) a.push('최소=' + fnum(f.MIN));
        if (!isDefault(f.MAX, hi)) a.push('최대=' + fnum(f.MAX));
        if (!isDefault(f.INITIAL, 0)) a.push('처음=' + fnum(f.INITIAL));
        if (isTrue(f.INTEGER)) a.push('정수=참');
        if (String(f.GRID ?? '').trim() !== '') a.push('격자=' + fnum(f.GRID));
        if (b.type === 'hw_memory' && b.inputs && b.inputs.WHEN && (b.inputs.WHEN.block || b.inputs.WHEN.shadow)) a.push(prefixNode(this.inb(b, 'WHEN'), '조건='));
        if (b.type === 'hw_memory' && b.inputs && b.inputs.NEXT && (b.inputs.NEXT.block || b.inputs.NEXT.shadow)) { const n = this.inb(b, 'NEXT'); a.push(prefixNode(n, '다음=')); }
        return this.call(b.type === 'hw_input' ? '입력' : '기억', a);
      }
      case 'hw_direction': return this.call('방향', [nameText(f.NAME), fnum(f.N), fnum(f.INDEX)]);
      case 'hw_group': {
        const a = [nameText(f.NAME), fnum(f.ROWS), fnum(f.COLS)];
        const s = es.sentinel, lo = s?.below ? s.edge : f.MIN, hi = s && !s.below ? s.edge : f.MAX;
        if (!isDefault(lo, -1)) a.push('최소=' + fnum(lo));
        if (!isDefault(hi, 1)) a.push('최대=' + fnum(hi));
        if (!isDefault(f.INITIAL, 0)) a.push('처음=' + fnum(f.INITIAL));
        if (!isTrue(f.INTEGER)) a.push('정수=거짓');
        if (s) a.push('없음=' + fnum(s.below ? f.MIN : f.MAX), {h: '대신=', o: '[', c: ']', a: s.values.map(fnum)});
        return this.call('입력묶음', a);
      }
      case 'hw_cell': return this.call('칸읽기', [nameText(f.NAME), String(f.I).trim(), String(f.J).trim()]);
      case 'hw_arithmetic': return this.arith(b, f);
      case 'hw_decision': {
        const m = f.MODE, A = () => this.inb(b, 'A'), B = () => this.inb(b, 'B');
        if (['>', '>=', '=='].includes(m)) { const a = [A(), B()]; if (String(f.EPSILON ?? '').trim() !== '') a.push('허용=' + fnum(f.EPSILON)); return this.call({'>': '크다', '>=': '크거나같다', '==': '같다'}[m], a); }
        if (m === 'and' || m === 'or') return this.call(m === 'and' ? '그리고' : '또는', [A(), B()]);
        if (m === 'not') return this.call('아니다', [A()]);
        if (m === 'boolean') return this.call('비트반올림', [A()]);
        if (m === 'select') return this.call('고르기', [this.inb(b, 'C'), A(), B()]);
        if (m === 'between') return this.call('사이', [A(), B(), this.inb(b, 'C')]);
        if (m === 'between_lt') return this.call('사이미만', [A(), B(), this.inb(b, 'C')]);
        throw new Error('모르는 판단 모드: ' + m);
      }
      case 'hw_table': { const n = Number(es.count ?? 3); return this.call('표', [this.inb(b, 'INDEX'), ...Array.from({length: n}, (_, i) => this.inb(b, 'V' + i))]); }
      case 'hw_call': { const n = Number(es.count ?? 2); return this.call('호출', [nameText(f.NAME), ...Array.from({length: n}, (_, i) => this.inb(b, 'V' + i))]); }
      case 'hw_many': if (f.MODE === 'priority') { // 첫번째참(조건 -> 값, ..., 기본)
        const n = Number(es.count ?? 3), v = Array.from({length: n}, (_, i) => this.inb(b, 'V' + i)), a = [];
        if (n % 2 === 0) throw new Error('우선순위 블록의 입력 수는 홀수(조건 값 짝들 + 기본)여야 합니다: ' + n);
        for (let i = 0; i + 1 < n; i += 2) a.push(prefixNode(v[i + 1], flatText(v[i]) + ' -> '));
        a.push(v[n - 1]);
        return this.call('첫번째참', a);
      } else { const n = Number(es.count ?? 3); return this.call({and: '여럿그리고', or: '여럿또는', first: '여럿처음참'}[f.MODE], Array.from({length: n}, (_, i) => this.inb(b, 'V' + i))); }
      case 'hw_fold': return this.call({and: '모두참', or: '하나라도참', first: '처음참'}[f.MODE], [nameText(f.VAR), String(f.A).trim(), String(f.B).trim(), this.inb(b, 'VALUE')]);
      case 'hw_port': { const a = [this.inb(b, 'VALUE'), String(f.SPEC)]; if (f.MANUAL === 'TRUE' || f.MANUAL === true) a.push('직접=참'); return this.call('포트규격', a); }
      case 'hw_vector': { const n = Number(es.count ?? 4); return this.call('값묶음', Array.from({length: n}, (_, i) => this.inb(b, 'V' + i))); }
      case 'hw_lane': return this.call('묶음칸', [this.inb(b, 'VALUE'), fnum(f.INDEX)]);
    }
    throw new Error('값으로 쓸 수 없는 블록: ' + b.type);
  }
  arith(b, f) {
    const m = f.MODE, A = () => this.inb(b, 'A'), B = () => this.inb(b, 'B');
    switch (m) {
      case 'add': return this.call('더하기', [A(), B()]);
      case 'subtract': return this.call('빼기', [A(), B()]);
      case 'multiply': return this.call('곱하기', [A(), B()]);
      case 'min': return this.call('최소', [A(), B()]);
      case 'max': return this.call('최대', [A(), B()]);
      case 'abs': return this.call('절댓값', [A()]);
      case 'scale': return this.call('배', [A(), '곱=' + fnum(f.SCALE)]);
      case 'clamp': return this.call('자르기', [A(), '아래=' + fnum(f.LOW), '위=' + fnum(f.HIGH), ...(b.extraState && b.extraState.intent ? ['의도=참'] : [])]);
      case 'divide': return this.call('나누기', [A(), '나눌수=' + fnum(f.DIVISOR)]);
      case 'affine': case 'reglu': {
        const es = b.extraState || {}, n = Number(es.count ?? 2), g = Number(es.gateCount ?? 1);
        const term = (k, key, w) => { const e = this.inb(b, key), c = Number(f[w]); return isDefault(c, 1) ? e : prefixNode(e, fnum(c) + '*'); };
        const a = Array.from({length: n}, (_, i) => term(i, 'A' + i, 'W' + i));
        if (!isDefault(f.BIAS ?? 0, 0)) a.push('편향=' + fnum(f.BIAS));
        if (m === 'reglu') {
          if (g) a.push({h: '문=', o: '[', c: ']', a: Array.from({length: g}, (_, i) => term(i, 'G' + i, 'GW' + i))});
          if (!isDefault(f.GATE_BIAS ?? 0, 0)) a.push('문편향=' + fnum(f.GATE_BIAS));
        }
        return this.call(m === 'affine' ? '가중합' : '곱렐루', a);
      }
    }
    throw new Error('모르는 계산 모드: ' + m);
  }
  put(ind, text) { this.lines.push(ind + text); }
  putExpr(ind, prefix, node) { this.lines.push(ind + prefix + render(node, ind, this.width)); }

  stmt(b, ind) {
    const f = b.fields || {};
    switch (b.type) {
      case 'hw_let': {
        const dim = Number(f.DIM || 0), idx = ['I', 'J'].slice(0, dim).map(k => '[' + String(f[k]).trim() + ']').join('');
        return this.putExpr(ind, `정하기 ${nameText(f.NAME)}${idx} = `, this.inb(b, 'VALUE'));
      }
      case 'hw_output': return this.putExpr(ind, `출력 ${nameText(f.NAME)} = `, this.inb(b, 'VALUE'));
      case 'hw_loop': {
        this.put(ind, `반복 ${f.VAR} = ${fnum(f.A)}..${fnum(f.B)}`);
        for (const c of chainOf(b.inputs && b.inputs.DO && b.inputs.DO.block)) this.stmt(c, ind + '  ');
        return this.put(ind, '끝');
      }
      case 'hw_function': return this.func(b, ind);
      default: return this.putExpr(ind, '', this.expr(b));
    }
  }
  func(b, ind) {
    const f = b.fields || {}, es = b.extraState || {};
    if (es.libraryRef) { this.used.add(es.libraryRef.id); return this.put(ind, '사용 ' + es.libraryRef.id); }   // 압축 조립의 참조는 몸체가 없어 늘 '사용 id' 로 쓴다
    const lib = this.opts.collapse && es.libraryId ? library().byId.get(es.libraryId) : null;
    if (lib && libDefKey(lib) === cleanKey(b)) { this.used.add(lib.id); return this.put(ind, '사용 ' + lib.id); }
    let head = `함수 ${nameText(f.NAME)}(${String(f.PARAMS || '').split(',').map(s => s.trim()).filter(Boolean).map(nameText).join(', ')})`;
    if (es.libraryId) head += ' 라이브러리=' + nameText(es.libraryId);
    if (es.ports) head += ' 포트=' + JSON.stringify(es.ports);
    this.put(ind, head);
    for (const d of es.definitions || []) this.func(d, ind + '  ');
    for (const s of chainOf(es.setup)) this.stmt(s, ind + '  ');
    this.putExpr(ind + '  ', '결과 ', this.inb(b, 'VALUE'));
    this.put(ind, '끝');
  }
}
function chainOf(b) { const out = []; for (; b; b = b.next && b.next.block) { if (b.disabled || b.enabled === false) continue; out.push(b); } return out; }

function write(state, opts = {}) {
  const w = new Writer({collapse: opts.collapse !== false, width: opts.width, order: opts.order !== false});
  w.used = new Set();
  if (state.title) w.put('', '제목 ' + JSON.stringify(state.title));
  const tops = [...(state.blocks && state.blocks.blocks || [])].sort((a, b) => (a.y || 0) - (b.y || 0) || (a.x || 0) - (b.x || 0));
  for (const t of tops) for (const b of chainOf(t)) w.stmt(b, '');
  if (state.learnedConnections && state.learnedConnections.length) w.put('', '학습연결 ' + JSON.stringify({items: state.learnedConnections}));
  // 이어지는 같은 틱은 `틱 [..] * N` 으로 줄인다(읽을 때 다시 펼쳐지므로 왕복은 그대로).
  const rows = (state.inputs || []).map(row => Array.isArray(row) ? '[' + row.map(fnum).join(', ') + ']' : JSON.stringify(row));
  for (let i = 0; i < rows.length;) {
    let j = i + 1;
    while (j < rows.length && rows[j] === rows[i]) j++;
    w.put('', '틱 ' + rows[i] + (j - i > 1 ? ' * ' + (j - i) : ''));
    i = j;
  }
  const known = new Set(['title', 'blocks', 'inputs', 'learnedConnections']);
  const lost = Object.keys(state).filter(k => !known.has(k));
  return {text: w.lines.join('\n') + '\n', warnings: lost.length ? ['저장 형식의 다음 키는 .hwt 에 옮기지 않았습니다: ' + lost.join(', ')] : []};
}

module.exports = {packedAssembly: false, knobOverrides: null, parse, write, tokenize, clean, withIds, posOfId, library, findLibraryItem, HwtError, DEFS, ALIAS, cleanKey, libDefKey, chainOf};
