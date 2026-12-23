'use strict';
// 스크래치(MIT Scratch 3)의 블록 중 회로에 뜻이 있는 것을 라이브러리 부품으로 만든다. 대응 표: docs/SCRATCH_MAP.md
// 부품 정의는 기존 블록(hw_decision·hw_arithmetic·hw_table·hw_memory·hw_many)만 쓴다. 코어는 바꾸지 않는다.
// 실행: node tools/make_scratch_library.js   (library/sc_*/ 와 library/index.json 의 스크래치 항목만 다시 쓴다)
const store = require('./lib_store.js'), fs = require('node:fs'), H = require('../web/hwcore.js'), B = require('./block_state.js');
const {b, n, workspace} = require('./make_library.js');
const {rule, r4, DX, DY} = require('./scratch_rules.js');
const arg = NAME => b('hw_arg', {NAME});
const int = (min, max, d) => ({kind: 'int', min, max, ...(d === undefined ? {} : {default: d})}), bool = {kind: 'bool'}, real = (min, max) => ({kind: 'real', min, max});
const dec = (MODE, A, B_, C) => b('hw_decision', {MODE, EPSILON: ''}, {A, ...(B_ ? {B: B_} : {}), ...(C ? {C} : {})}, {mode: MODE});
const ar = (MODE, A, B_, extra = {}) => b('hw_arithmetic', {MODE, ...extra}, {A, ...(B_ ? {B: B_} : {})}, {mode: MODE});
const many = (MODE, vs) => b('hw_many', {MODE}, Object.fromEntries(vs.map((v, i) => ['V' + i, v])), {count: vs.length});
const S = (c, a, e) => dec('select', a, e, c);                       // 조건 c 가 참이면 a 아니면 e
const ge = (a, c) => dec('>=', a, c), gt = (a, c) => dec('>', a, c), eq = (a, c) => dec('==', a, c);
const le = (a, c) => ge(c, a), lt = (a, c) => gt(c, a);
const and = (a, c) => dec('and', a, c), or = (a, c) => dec('or', a, c), not = a => dec('not', a);
const add = (a, c) => ar('add', a, c), sub = (a, c) => ar('subtract', a, c), mn = (a, c) => ar('min', a, c), mx = (a, c) => ar('max', a, c);
const clampv = (v, lo, hi) => ar('clamp', v, null, {LOW: lo, HIGH: hi}), scale = (v, k) => ar('scale', v, null, {SCALE: k});
const sum = vs => { let l = vs.slice(); if (!l.length) return n(0); while (l.length > 1) { const nx = []; for (let i = 0; i < l.length; i += 2) nx.push(i + 1 < l.length ? add(l[i], l[i + 1]) : l[i]); l = nx; } return l[0]; };   // 균형 합(층을 줄임)
const x = i => arg('x' + i);
const table = (idx, vals) => b('hw_table', {}, {INDEX: idx, ...Object.fromEntries(vals.map((v, i) => ['V' + i, typeof v === 'number' ? n(v) : v]))}, {count: vals.length});
// 두 값의 표: 바깥 표가 두 번째 값(bMin..)으로 고르고 안쪽 표가 첫 값(aMin..)으로 읽는다. 후보 100개 한계 때문에 두 층으로 쓴다.
const table2 = (a, bb, aMin, aCount, bMin, bCount, f) => table(sub(bb, n(bMin)), Array.from({length: bCount}, (_, j) => table(sub(a, n(aMin)), Array.from({length: aCount}, (_, i) => f(aMin + i, bMin + j)))));
const memi = (NAME, MIN, MAX, INITIAL, NEXT) => b('hw_memory', {NAME, MIN, MAX, INITIAL, INTEGER: 'TRUE', GRID: ''}, NEXT ? {NEXT} : {});
// 상태 부품: cells = {이름: [최소, 최대, 처음]}, nexts(r) = 칸마다 다음값 식, out(r) = 출력 식.
// r(이름) 은 그 칸을 읽는 블록이다. 출력 식 안에서 처음 읽는 곳에 다음값을 붙인다(칸마다 한 곳에만 쓰는 규칙).
function stateful(cells, nexts, out) {
  const plain = nm => memi(nm, ...cells[nm]), nx = nexts(plain), seen = new Set();
  const value = JSON.parse(JSON.stringify(out(nm => memi(nm, ...cells[nm], nx[nm]))));   // 식 조각이 여러 곳에 공유될 수 있어 먼저 복사한다
  (function walk(blk) {                                                                  // 칸마다 다음값은 처음 만난 한 곳에만 둔다
    if (!blk || typeof blk !== 'object') return;
    if (blk.type === 'hw_memory') { const nm = blk.fields.NAME; if (seen.has(nm)) delete blk.inputs.NEXT; else if (blk.inputs.NEXT) seen.add(nm); }
    for (const io of Object.values(blk.inputs || {})) walk(io.block);
  })(value);
  for (const nm of Object.keys(cells)) if (!seen.has(nm)) throw Error('다음값을 붙일 자리가 없는 기억 칸: ' + nm);
  return value;
}
const items = [], CAT = {sc_operators: '스크래치 연산', sc_control: '스크래치 제어', sc_data: '스크래치 변수와 리스트', sc_events: '스크래치 이벤트', sc_motion: '스크래치 움직임', sc_looks: '스크래치 형태', sc_sensing: '스크래치 감지'};
function add_(id, category, name, description, inputs, output, value, rows, extra = {}) {
  const params = inputs.map((_, i) => 'x' + i);
  const definition = b('hw_function', {NAME: name, PARAMS: params.join(',')}, {VALUE: value}, {libraryId: id, ports: {inputs, output}, ...extra});
  items.push({id, category, name, description, ports: {inputs, output}, definition, rows});
}
// ---------------------------------------------------------------- 시험 입력 만들기
const seq = (len, f) => Array.from({length: len}, (_, i) => f(i));
const range = (a, c) => Array.from({length: c - a + 1}, (_, i) => a + i);
const cross = (...ls) => ls.reduce((acc, l) => acc.flatMap(p => l.map(v => [...p, v])), [[]]);
const pick = (rows, count) => rows.length <= count ? rows : Array.from({length: count}, (_, i) => rows[Math.floor(i * rows.length / count)]);
let seed = 12345; const rnd = m => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % m; };
const f32 = v => Math.fround(v);
// ---------------------------------------------------------------- 연산
const mod2 = (cb) => table2(x(0), x(1), -16, 33, 1, 8, cb);
add_('sc_mod', 'sc_operators', '나머지(mod)', '스크래치의 (a mod b) 입니다. 나누는 수 b 는 1부터 8, 결과는 b 로 나눈 나머지이고 a 가 음수여도 0 이상입니다(스크래치와 같음).', [int(-16, 16), int(1, 8, 3)], int(0, 7), mod2((a, c) => a - c * Math.floor(a / c)),
  [...cross(range(-16, 16), [3]), ...cross([-16, -9, -8, -1, 0, 1, 7, 8, 16], [1, 2, 5, 8])]);
add_('sc_divide_floor', 'sc_operators', '나눗셈 내림', '정수 a 를 b 로 나눈 몫을 내림합니다(스크래치의 / 를 정수로 바꾼 것). b 는 1부터 8.', [int(-16, 16), int(1, 8, 2)], int(-16, 16), mod2((a, c) => Math.floor(a / c)),
  [...cross(range(-16, 16), [3]), ...cross([-16, -9, -8, -1, 0, 1, 7, 8, 16], [1, 2, 5, 8])]);
const realRows = () => [...range(-8, 8), ...range(-8, 7).map(k => k + 0.5), -7.5, 7.5, f32(0.1), f32(-0.1), f32(2.5 - 2 ** -20), f32(2.5 + 2 ** -20), f32(-2.5 - 2 ** -20), f32(-2.5 + 2 ** -20), f32(0.49999), f32(0.50001)].map(v => [v]);
add_('sc_floor', 'sc_operators', '내림(floor)', '실수 -8부터 8을 내림한 정수입니다.', [real(-8, 8)], int(-8, 8), add(n(-8), sum(range(-7, 8).map(k => ge(x(0), n(k))))), realRows());
add_('sc_ceiling', 'sc_operators', '올림(ceiling)', '실수 -8부터 8을 올림한 정수입니다.', [real(-8, 8)], int(-8, 8), add(n(-8), sum(range(-8, 7).map(k => gt(x(0), n(k))))), realRows());
add_('sc_round', 'sc_operators', '반올림(round)', '실수 -8부터 8을 반올림합니다. .5 는 위로 올립니다(스크래치와 같음).', [real(-8, 8)], int(-8, 8), add(n(-8), sum(range(-7, 8).map(k => ge(x(0), n(k - 0.5))))), realRows());
add_('sc_sqrt', 'sc_operators', '제곱근 내림(sqrt)', '0부터 64 정수의 제곱근을 내림한 값입니다.', [int(0, 64)], int(0, 8), sum(range(1, 8).map(k => ge(x(0), n(k * k)))), range(0, 64).map(v => [v]));
// 각도 함수: 0..90 도 표 하나를 접어서 쓴다(후보 100개 한계). 값은 소수 넷째 자리까지 반올림한 f32.
const sinTab = range(0, 90).map(d => r4(Math.sin(d * Math.PI / 180)));
const tanTab = range(0, 90).map(d => r4(Math.max(-64, Math.min(64, Math.tan(d * Math.PI / 180)))));
const quad = (a, tab, signSecond, signThird) => {                      // a 0..359 를 0..90 표 번호와 부호로 접는다
  const idx = S(le(a, n(90)), a, S(le(a, n(180)), sub(n(180), a), S(le(a, n(270)), sub(a, n(180)), sub(n(360), a))));
  const neg = or(and(gt(a, n(90)), le(a, n(180))), gt(a, n(270)));       // 사분면 2·4: tan 은 음수. sin 은 아래 별도
  return {idx, neg};
};
{
  const a = x(0);
  const idx = S(le(a, n(90)), a, S(le(a, n(180)), sub(n(180), a), S(le(a, n(270)), sub(a, n(180)), sub(n(360), a))));
  const sinNeg = gt(a, n(180)), tanNeg = or(and(gt(a, n(90)), le(a, n(180))), gt(a, n(270)));
  const fold = (tab, neg) => { const v = table(idx, tab); return S(neg, sub(n(0), v), v); };
  const angles = [...range(0, 359).filter(v => v % 15 === 0 || [1, 89, 91, 179, 181, 269, 271, 359].includes(v))].map(v => [v]);
  add_('sc_sin', 'sc_operators', '사인(sin)', '각도(도, 0부터 359 정수)의 사인입니다. 소수 넷째 자리까지 반올림하고 0이어야 할 값은 정확히 0입니다.', [int(0, 359)], real(-1, 1), fold(sinTab, sinNeg), angles);
  add_('sc_tan', 'sc_operators', '탄젠트(tan)', '각도(도, 0부터 359 정수)의 탄젠트입니다. 90도와 270도처럼 끝없이 커지는 곳은 64 로 막습니다. 소수 넷째 자리까지 반올림합니다.', [int(0, 359)], real(-64, 64), fold(tanTab, tanNeg), angles);
  const c = add(a, n(90)), w = S(ge(c, n(360)), sub(c, n(360)), c);       // cos(a) = sin(a+90)
  const idx2 = S(le(w, n(90)), w, S(le(w, n(180)), sub(n(180), w), S(le(w, n(270)), sub(w, n(180)), sub(n(360), w))));
  const v2 = table(idx2, sinTab);
  add_('sc_cos', 'sc_operators', '코사인(cos)', '각도(도, 0부터 359 정수)의 코사인입니다. 소수 넷째 자리까지 반올림하고 0이어야 할 값은 정확히 0입니다.', [int(0, 359)], real(-1, 1), S(gt(w, n(180)), sub(n(0), v2), v2), angles);
}
// 거꾸로 각도: 문턱 값을 세어 가장 가까운 정수 도를 구한다(음수는 부호를 뒤집어 같은 표를 쓴다)
const invRows = (lo, hi, steps, thr) => { const out = []; for (let i = 0; i <= steps; i++) { const v = f32(lo + (hi - lo) * i / steps); if (thr.every(t => Math.abs(v - t) > 1e-5)) out.push([v]); } for (const v of [0, lo, hi]) out.push([v]); return out; };
const countAbove = (v, thr) => sum(thr.map(t => ge(v, n(t))));
{
  const asinThr = range(1, 90).map(d => f32(Math.sin((d - 0.5) * Math.PI / 180))), v = x(0);
  const asinExpr = sub(countAbove(v, asinThr), countAbove(sub(n(0), v), asinThr));
  add_('sc_asin', 'sc_operators', '아크사인(asin)', '-1부터 1 실수의 아크사인을 가장 가까운 정수 도(-90부터 90)로 냅니다.', [real(-1, 1)], int(-90, 90), asinExpr, invRows(-1, 1, 40, asinThr.map(Number)));
  add_('sc_acos', 'sc_operators', '아크코사인(acos)', '-1부터 1 실수의 아크코사인을 가장 가까운 정수 도(0부터 180)로 냅니다.', [real(-1, 1)], int(0, 180), sub(n(90), asinExpr), invRows(-1, 1, 40, asinThr.map(Number)));
  const atanThr = range(1, 84).map(d => f32(Math.tan((d - 0.5) * Math.PI / 180)));
  add_('sc_atan', 'sc_operators', '아크탄젠트(atan)', '-8부터 8 실수의 아크탄젠트를 가장 가까운 정수 도(-90부터 90)로 냅니다.', [real(-8, 8)], int(-90, 90), sub(countAbove(v, atanThr), countAbove(sub(n(0), v), atanThr)), invRows(-8, 8, 64, atanThr.map(Number)));
}
add_('sc_ln', 'sc_operators', '자연로그(ln)', '1부터 16 정수의 자연로그입니다. 소수 넷째 자리까지 반올림합니다.', [int(1, 16)], real(0, 2.8), table(sub(x(0), n(1)), range(1, 16).map(v => r4(Math.log(v)))), range(1, 16).map(v => [v]).concat(range(1, 8).map(v => [v * 2 % 16 + 1])));
add_('sc_log', 'sc_operators', '상용로그(log)', '1부터 16 정수의 밑 10 로그입니다. 소수 넷째 자리까지 반올림합니다.', [int(1, 16)], real(0, 1.21), table(sub(x(0), n(1)), range(1, 16).map(v => r4(Math.log10(v)))), range(1, 16).map(v => [v]).concat(range(1, 8).map(v => [v * 2 % 16 + 1])));
add_('sc_exp', 'sc_operators', 'e의 거듭제곱(e^)', '0부터 8 정수 e 의 거듭제곱입니다. 소수 넷째 자리까지 반올림합니다.', [int(0, 8)], real(1, 2981), table(x(0), range(0, 8).map(v => r4(Math.exp(v)))), range(0, 8).map(v => [v]).concat(range(0, 11).map(v => [(v * 3) % 9])));
add_('sc_pow10', 'sc_operators', '10의 거듭제곱(10^)', '0부터 6 정수 e 에 대해 10 의 e 제곱입니다.', [int(0, 6)], int(1, 1000000), table(x(0), range(0, 6).map(v => 10 ** v)), range(0, 6).map(v => [v]).concat(range(0, 14).map(v => [(v * 3) % 7])));
{ // 무작위: 선형 합동 수열 s' = (5 s + 17) mod 64, 처음 1. 매 틱 한 번 굴리고, 두 끝(포함)은 작은 쪽이 아래.
  const lo = mn(x(0), x(1)), hi = mx(x(0), x(1)), cnt = clampv(add(sub(hi, lo), n(1)), 1, 16);
  const nxt = s => table(s, range(0, 63).map(v => (5 * v + 17) % 64));
  const cells = {'수열': [0, 63, 1]};
  const value = stateful(cells, r => ({'수열': nxt(r('수열'))}), r => clampv(add(lo, table2(nxt(r('수열')), cnt, 0, 64, 1, 16, (s, c) => s % c)), -8, 7));
  add_('sc_random', 'sc_operators', '무작위 수(pick random)', '두 끝(포함, 작은 쪽이 아래, 폭 16 이하) 사이 정수를 고릅니다. 결정적 수열(s 다음 = (5s+17) mod 64, 처음 1)이라 같은 입력이면 항상 같은 순서입니다. 매 틱 한 칸씩 나아갑니다.', [int(-8, 7), int(-8, 7, 7)], int(-8, 7), value,
    seq(48, i => i < 8 ? [-8, 7] : i < 16 ? [3, 3] : i < 24 ? [7, -8] : i < 32 ? [1, 6] : [-3 + rnd(5), 2 + rnd(5)]));
}
// ---------------------------------------------------------------- 제어
{ // 반복 기계: c = 지금 번호(0 은 쉬는 중), N = 바퀴 수
  const cells = {'번호': [0, 16, 0], '바퀴': [1, 16, 1]};
  const idxOf = (r, start, cnt) => { const running = and(gt(r('번호'), n(0)), gt(r('바퀴'), r('번호'))); return {running, idx: clampv(S(running, add(r('번호'), n(1)), S(start, n(1), n(0))), 0, 16)}; };
  const mk = f => stateful(cells, r => { const {running, idx} = idxOf(r, x(0)); return {'번호': idx, '바퀴': S(running, r('바퀴'), x(1))}; }, r => f(idxOf(r, x(0)).idx));
  const rows = seq(48, i => [+(i % 12 === 0 || i === 3 || i === 30), [1, 2, 3, 4, 16, 5][Math.floor(i / 8)]]);
  add_('sc_for_each', 'sc_control', '번호 세며 반복(for each)', '시작 신호가 오면 그 틱부터 번호 1, 2, ... 바퀴 수까지 한 틱에 하나씩 냅니다. 쉬는 틱은 0 입니다. 도는 중의 시작 신호는 무시합니다(스크래치의 스크립트 하나가 도는 중과 같음).', [bool, int(1, 16, 4)], int(0, 16), mk(v => v), rows);
  add_('sc_repeat', 'sc_control', '몇 틱 반복(repeat)', '시작 신호가 오면 그 틱부터 바퀴 수만큼 틱 동안 1 입니다. 도는 중의 시작 신호는 무시합니다.', [bool, int(1, 16, 4)], bool, mk(v => gt(v, n(0))), rows);
}
{
  const run = r => and(or(x(0), r('돎')), not(x(1)));
  add_('sc_run_until', 'sc_control', '멈출 때까지 실행(repeat until·while·stop)', '시작 신호가 오면 켜지고 멈춤 신호가 오는 틱에 꺼집니다. 멈춤 신호에 조건을 넣으면 repeat until 이고 조건의 반대를 넣으면 while 이며 멈춤 신호가 stop this script 입니다. 같은 틱에 둘 다 오면 꺼짐이 이깁니다.', [bool, bool], bool,
    stateful({'돎': [0, 1, 0]}, r => ({'돎': run(r)}), r => run(r)), seq(40, i => [+(i === 2 || i === 9 || i === 10 || i === 25 || i === 33), +(i === 5 || i === 10 || i === 18 || i === 28 || i === 34 || i === 35)]));
}
{
  const idle = r => eq(r('남은'), n(0));
  const nextC = r => clampv(S(idle(r), S(x(0), x(1), n(0)), sub(r('남은'), n(1))), 0, 16);
  add_('sc_wait_ticks', 'sc_control', '몇 틱 기다리기(wait)', '시작 신호가 오고 정해진 틱 수가 지난 틱에만 1 입니다(0이면 같은 틱). 기다리는 동안의 시작 신호는 무시합니다.', [bool, int(0, 16, 3)], bool,
    stateful({'남은': [0, 16, 0]}, r => ({'남은': nextC(r)}), r => or(and(idle(r), and(x(0), eq(x(1), n(0)))), eq(r('남은'), n(1)))),
    seq(48, i => [+(i === 0 || i === 7 || i === 8 || i === 20 || i === 21 || i === 40), i < 16 ? 3 : i < 32 ? 0 : i < 40 ? 1 : 5]));
}
{
  const runOf = r => or(x(0), r('기다림'));
  add_('sc_wait_until', 'sc_control', '조건 될 때까지 기다리기(wait until)', '시작 신호부터 기다리다가 조건이 참인 틱에만 1 입니다(시작과 같은 틱에 참이면 바로). 그 뒤에는 다시 시작 신호를 기다립니다.', [bool, bool], bool,
    stateful({'기다림': [0, 1, 0]}, r => ({'기다림': and(runOf(r), not(x(1)))}), r => and(runOf(r), x(1))), seq(40, i => [+(i === 1 || i === 12 || i === 13 || i === 30), +(i === 5 || i === 13 || i === 14 || i === 20 || i === 33 || i === 34)]));
}
add_('sc_counter', 'sc_control', '카운터(counter·clear counter)', '켜진 틱마다 1 늘고(16에서 멈춤) 지우기 신호가 오면 0 으로 돌아갑니다(같은 틱이면 지우기가 이김). 출력은 이번 틱 처리 뒤의 값입니다.', [bool, bool], int(0, 16),
  stateful({'횟수': [0, 16, 0]}, r => ({'횟수': S(x(1), n(0), mn(add(r('횟수'), x(0)), n(16)))}), r => S(x(1), n(0), mn(add(r('횟수'), x(0)), n(16)))), seq(48, i => [+(i % 5 !== 4), +(i === 7 || i === 30 || i === 31 || i === 44)]));
// ---------------------------------------------------------------- 변수와 리스트
const register = (id, category, name, desc, lo, hi, init, setSpec) => {
  const f = r => clampv(add(S(x(0), x(1), r('값')), x(2)), lo, hi);
  add_(id, category, name, desc, [bool, setSpec, int(-4, 4)], int(lo, hi), stateful({'값': [lo, hi, init]}, r => ({'값': f(r)}), f),
    seq(48, i => [+(i % 9 === 4), i % 9 === 4 ? [lo, hi, 0, lo + 1, hi - 1][i % 5] : 0, [1, 1, 1, -1, 0, 3, -4, 4, 2][i % 9]]));
};
register('sc_variable', 'sc_data', '변수(set·change)', '정수 변수 하나입니다. 값 정하기 신호가 오면 그 값으로 바꾸고, 같은 틱의 바꾸기 값을 더합니다. -32부터 31 밖은 끝에서 멈춥니다. 출력은 이번 틱 처리 뒤의 값입니다.', -32, 31, 0, int(-32, 31));
register('sc_size', 'sc_looks', '크기(set size·change size)', '크기를 나타내는 정수입니다(단위 12.5%, 처음 8 이 100%). 정하기와 바꾸기가 한 부품에 있습니다. 0부터 32 밖은 끝에서 멈춥니다.', 0, 32, 8, int(0, 32));
{ // 리스트: 8칸. 명령 0 없음, 1 끝에 넣기, 2 지우기, 3 모두 지우기, 4 끼워 넣기, 5 바꾸기. 번호는 1부터.
  const cmdSpec = int(0, 5), idxSpec = int(1, 8, 1), valSpec = int(-8, 8);
  // 공통 조건은 부품 안의 정하기(hw_let)로 한 번만 만들어 이름으로 읽는다(복사하지 않아 파일과 망이 작아진다).
  const gt_ = nm => b('hw_get', {NAME: nm, DIM: '0', I: '0', J: '0'});
  const letChain = (defs) => { const blocks = defs.map(([NAME, VALUE]) => b('hw_let', {NAME, DIM: '0', I: '0', J: '0'}, {VALUE})); for (let i = 0; i + 1 < blocks.length; i++) blocks[i].next = {block: blocks[i + 1]}; return blocks[0]; };
  const lets = slots => {
    const rd = nm => memi(nm, ...cells[nm]), cmd = x(0), i = x(1), v = x(2), L = rd('길이');
    const defs = [['추가', and(eq(cmd, n(1)), lt(L, n(8)))], ['지움', and(eq(cmd, n(2)), and(ge(i, n(1)), le(i, L)))], ['비움', eq(cmd, n(3))],
      ['끼움', and(eq(cmd, n(4)), and(lt(L, n(8)), and(ge(i, n(1)), le(i, add(L, n(1))))))], ['바꿈', and(eq(cmd, n(5)), and(ge(i, n(1)), le(i, L)))]];
    return defs;
  };
  const listNext = (r, slots) => {
    const i = x(1), v = x(2), L = r('길이');
    const out = {'길이': clampv(S(gt_('비움'), n(0), S(or(gt_('추가'), gt_('끼움')), add(L, n(1)), S(gt_('지움'), sub(L, n(1)), L))), 0, 8)};
    if (slots) for (let k = 1; k <= 8; k++) {
      const s = j => r('칸' + j);
      const addV = S(eq(add(L, n(1)), n(k)), v, s(k)), delV = S(ge(n(k), i), k < 8 ? s(k + 1) : n(0), s(k));
      const insV = S(lt(n(k), i), s(k), S(eq(n(k), i), v, k > 1 ? s(k - 1) : s(k))), repV = S(eq(n(k), i), v, s(k));
      out['칸' + k] = S(gt_('비움'), n(0), S(gt_('추가'), addV, S(gt_('지움'), delV, S(gt_('끼움'), insV, S(gt_('바꿈'), repV, s(k))))));
    }
    return out;
  };
  const cells = {'길이': [0, 8, 0]}; for (let k = 1; k <= 8; k++) cells['칸' + k] = [-8, 8, 0];
  const listRows = qf => { const rows = [], push = (c, i, v, q) => rows.push([c, i, v, q]); for (let j = 0; j < 12; j++) push(1, 1, (j * 3) % 9 - 4, 1 + j % 8);          // 12번 넣기
    push(0, 1, 0, 1); push(0, 1, 0, 2); push(4, 1, 5, 1); push(4, 14 % 8 + 1, 6, 3); push(2, 2, 0, 2); push(5, 3, -8, 3); push(5, 20 % 9 || 1, 8, 4); push(2, 8, 0, 8); push(4, 3, 7, 3); push(1, 1, 2, 5);
    push(0, 1, 0, 1); push(5, 1, 3, qf); push(2, 1, 0, qf); push(2, 1, 0, 7); push(3, 1, 0, 1); push(0, 1, 0, 1); push(2, 1, 0, 1); push(5, 1, 1, 1); push(1, 1, 4, 1); push(1, 1, -4, 2); push(4, 3, 8, 3); push(4, 2, 1, 2); push(5, 2, -3, 2); push(0, 1, 0, 4); push(3, 1, 0, 1);
    return rows.map(r => r.map((v, k) => k === 1 ? Math.max(1, Math.min(8, v)) : k === 3 ? v : v)); };
  const item = (id, name, desc, inputs, output, build, rowFix) => add_(id, 'sc_data', name, desc, inputs, output, stateful(cells, r => listNext(r, true), r => build(listNext(r, true))), rowFix, {setup: letChain(lets(true))});
  // 이번 틱 명령을 반영한 뒤의 칸 값 s'1..s'8 와 길이 L' 에서 읽는다
  const slotsOf = nx => range(1, 8).map(k => nx['칸' + k]);
  const common = '명령(0 없음 · 1 끝에 넣기 · 2 지우기 · 3 모두 지우기 · 4 끼워 넣기 · 5 바꾸기)과 번호(1부터)·값으로 8칸 리스트를 바꿉니다. 번호가 범위 밖이거나 가득 찬 명령은 무시합니다(스크래치와 같음). 출력은 이번 틱 명령을 반영한 뒤의 값입니다. 같은 명령 입력을 리스트 부품 여러 개에 주면 같은 리스트를 읽습니다.';
  // 길이만 읽는 부품은 칸 없이 길이만 기억한다
  const lenCells = {'길이': [0, 8, 0]};
  add_('sc_list_length', 'sc_data', '리스트 길이(length of list)', '리스트 길이입니다. ' + common, [cmdSpec, idxSpec], int(0, 8), stateful(lenCells, r => ({'길이': listNext(r, false)['길이']}), r => listNext(r, false)['길이']), listRows(1).map(r => r.slice(0, 2)), {setup: letChain(lets(false))});
  item('sc_list_item', '리스트 항목(item of list)', '넷째 입력 q 번(1부터) 항목입니다. 길이 밖이면 0 입니다. ' + common, [cmdSpec, idxSpec, valSpec, int(1, 8, 1)], int(-8, 8), nx => S(le(x(3), nx['길이']), table(sub(x(3), n(1)), slotsOf(nx)), n(0)), listRows(2));
  item('sc_list_contains', 'bool' === 0 ? '' : '리스트에 있나(list contains)', '넷째 입력 값이 리스트에 있으면 1 입니다. ' + common, [cmdSpec, idxSpec, valSpec, int(-8, 8, 0)], bool, nx => many('or', range(1, 8).map(k => and(eq(nx['칸' + k], x(3)), le(n(k), nx['길이'])))), listRows(2).map((r, j) => [r[0], r[1], r[2], j % 2 ? r[2] : [3, 0, -8, 8, 5][(r[1] + r[2] + 8) % 5]]));
  item('sc_list_item_number', '값의 번호(item # of)', '넷째 입력 값이 처음 나오는 번호(1부터), 없으면 0 입니다. ' + common, [cmdSpec, idxSpec, valSpec, int(-8, 8, 0)], int(0, 8), nx => add(many('first', range(1, 8).map(k => and(eq(nx['칸' + k], x(3)), le(n(k), nx['길이'])))), n(1)), listRows(2).map((r, j) => [r[0], r[1], r[2], j % 2 ? r[2] : [3, 0, -8, 8, 5][(r[1] + r[2] + 8) % 5]]));
}
// ---------------------------------------------------------------- 이벤트
add_('sc_flag', 'sc_events', '깃발 눌림(when flag clicked)', '회로를 처음 돌린 첫 틱에만 1 입니다(리셋 뒤에도 첫 틱). 입력이 없습니다.', [], bool, stateful({'시작함': [0, 1, 0]}, r => ({'시작함': n(1)}), r => not(r('시작함'))), seq(24, () => []));
add_('sc_broadcast', 'sc_events', '신호 보내기·받기(broadcast·when I receive)', '보내기 신호가 켜진 틱에 보낸 번호가 듣는 번호와 같으면, 한 틱 늦게(다음 틱에) 1 이 됩니다. 구역 사이 메시지를 이렇게 한 틱 늦게 전달합니다. 보낸 번호 0부터 7.', [bool, int(0, 7), int(0, 7)], bool,
  stateful({'보냄': [0, 1, 0]}, r => ({'보냄': and(x(0), eq(x(1), x(2)))}), r => r('보냄')), seq(48, i => [+(i % 3 !== 2), (i * 5 + 1) % 8, [3, 3, 3, 3, 3, 3, 3, 3, 0, 7, 5, 1][Math.floor(i / 4)]]));
// ---------------------------------------------------------------- 움직임 (방향 0=위 1=오른쪽위 2=오른쪽 3=오른쪽아래 4=아래 5=왼쪽아래 6=왼쪽 7=왼쪽위, y 는 스크래치처럼 위로 커짐)
{
  const hf = r => { const t = add(S(x(0), x(1), r('방향')), x(2)); return clampv(add(t, sub(scale(lt(t, n(0)), 8), scale(ge(t, n(8)), 8))), 0, 7); };
  add_('sc_heading', 'sc_motion', '방향(point in direction·turn)', '방향 0부터 7(45도 단위, 0 이 위, 시계 방향)을 기억합니다. 정하기 신호가 오면 그 방향으로 바꾸고, 같은 틱의 돌리기 값(오른쪽 +, 왼쪽 -)을 더해 한 바퀴를 넘으면 접습니다. 출력은 처리 뒤 방향입니다.', [bool, int(0, 7), int(-4, 4)], int(0, 7),
    stateful({'방향': [0, 7, 0]}, r => ({'방향': hf(r)}), hf), seq(48, i => [+(i % 7 === 3), (i * 3) % 8, [1, 1, -1, 2, -2, 4, -4, 0, 3][i % 9]]));
}
register('sc_axis', 'sc_motion', '좌표 한 축(go to·set x·change x by)', '가로 또는 세로 좌표 하나를 기억합니다. 정하기 신호(go to x, set x)가 오면 그 값으로 바꾸고 같은 틱의 바꾸기 값(change x by)을 더합니다. 무대 밖(-8부터 8)은 끝에서 멈춥니다. 읽기(x position)는 출력입니다.', -8, 8, 0, int(-8, 8));
add_('sc_move_dx', 'sc_motion', '걸음 가로 변화(move steps)', '방향(0부터 7)으로 걸음 수(0부터 4)만큼 갈 때 가로 변화입니다. 오른쪽이 +.', [int(0, 7), int(0, 4, 1)], int(-4, 4), table(add(scale(x(0), 5), x(1)), range(0, 7).flatMap(h => range(0, 4).map(s => s * DX[h]))), cross(range(0, 7), range(0, 4)));
add_('sc_move_dy', 'sc_motion', '걸음 세로 변화(move steps)', '방향(0부터 7)으로 걸음 수(0부터 4)만큼 갈 때 세로 변화입니다. 위가 +.', [int(0, 7), int(0, 4, 1)], int(-4, 4), table(add(scale(x(0), 5), x(1)), range(0, 7).flatMap(h => range(0, 4).map(s => s * DY[h]))), cross(range(0, 7), range(0, 4)));
{
  const hd = (dx, dy) => (dx === 0 && dy === 0) ? -1 : (((Math.round(Math.atan2(dx, dy) * 180 / Math.PI / 45)) % 8) + 8) % 8;
  add_('sc_toward', 'sc_motion', '그쪽 보기(point towards)', '차이 dx, dy(-4부터 4, y 가 위로 +) 쪽 방향 번호 0부터 7(45도 단위로 반올림)입니다. 둘 다 0이면 -1.', [int(-4, 4), int(-4, 4)], int(-1, 7), table(add(scale(add(x(0), n(4)), 9), add(x(1), n(4))), range(-4, 4).flatMap(dx => range(-4, 4).map(dy => hd(dx, dy)))), pick(cross(range(-4, 4), range(-4, 4)), 81));
}
{
  const dx = table(x(2), DX), dy = table(x(2), DY), e = x(3);
  const fx = or(and(gt(dx, n(0)), ge(x(0), e)), and(lt(dx, n(0)), le(x(0), sub(n(0), e)))), fy = or(and(gt(dy, n(0)), ge(x(1), e)), and(lt(dy, n(0)), le(x(1), sub(n(0), e))));
  const ndx = S(fx, sub(n(0), dx), dx), ndy = S(fy, sub(n(0), dy), dy);
  const inv = {}; range(0, 7).forEach(h => { inv[(DX[h] + 1) * 3 + DY[h] + 1] = h; });
  add_('sc_edge_bounce', 'sc_motion', '벽에서 튕기기(if on edge, bounce)', '위치 x, y 가 끝(-끝부터 끝)에 닿았고 그쪽으로 가는 중이면 그 방향 성분을 뒤집은 새 방향(0부터 7)을 냅니다. 닿지 않았으면 그대로입니다.', [int(-8, 8), int(-8, 8), int(0, 7), int(1, 8, 8)], int(0, 7),
    table(add(scale(add(ndx, n(1)), 3), add(ndy, n(1))), range(0, 8).map(k => inv[k] === undefined ? 0 : inv[k])), pick(cross([-8, -7, 0, 7, 8], [-8, 3, 8], range(0, 7), [8]), 120).concat(cross([-3, 2, 3], [-3, 0, 3], [1, 3, 5, 7], [3]).slice(0, 30)));
}
{
  const cells = {'위치': [-8, 8, 0], '목표': [-8, 8, 0], '남은': [0, 8, 0]};
  const calc = r => { const starting = and(x(0), eq(r('남은'), n(0))), T = S(starting, x(1), r('목표')), R = S(starting, x(2), r('남은')), moving = gt(R, n(0));
    const step = S(moving, table2(sub(T, r('위치')), R, -16, 33, 1, 8, (d, c) => Math.trunc(d / c)), n(0));
    return {'위치': clampv(add(r('위치'), step), -8, 8), '목표': T, '남은': clampv(S(moving, sub(R, n(1)), n(0)), 0, 8)}; };
  add_('sc_glide', 'sc_motion', '미끄러지기(glide to)', '신호가 오면 정해진 틱 수 동안 목표 좌표(-8부터 8)까지 같은 걸음으로 다가갑니다(걸음은 0 쪽으로 버림, 마지막 틱에 정확히 도착). 이 부품이 자기 좌표를 기억하고 출력합니다. 도는 중의 신호는 무시합니다.', [bool, int(-8, 8), int(1, 8, 4)], int(-8, 8),
    stateful(cells, r => calc(r), r => { const k = calc(r); return k['위치']; }), seq(48, i => [+(i === 0 || i === 10 || i === 11 || i === 24 || i === 40), [6, -7, 3, 8, -8][Math.floor(i / 10)], [4, 1, 3, 8][Math.floor(i / 12)]]));
}
// ---------------------------------------------------------------- 형태
{
  const f = r => { const base = S(x(0), x(1), r('번호')); return clampv(S(x(2), S(ge(base, x(3)), n(1), add(base, n(1))), base), 1, 8); };
  add_('sc_costume', 'sc_looks', '모양 번호(switch costume·next costume·backdrop)', '모양 번호 1부터 8을 기억합니다. 정하기 신호가 오면 그 번호로 바꾸고, 다음 신호가 오면 하나 올립니다(개수를 넘으면 1 로 돌아감). 배경(backdrop) 번호도 같습니다. 처음 1.', [bool, int(1, 8, 1), bool, int(1, 8, 4)], int(1, 8),
    stateful({'번호': [1, 8, 1]}, r => ({'번호': f(r)}), f), seq(48, i => [+(i === 5 || i === 20 || i === 33), [3, 8, 1][i % 3], +(i % 4 === 1), i < 24 ? 4 : i < 40 ? 8 : 2]));
}
// ---------------------------------------------------------------- 감지
add_('sc_timer', 'sc_sensing', '타이머(timer·reset timer)', '리셋 신호가 오면 0, 아니면 틱마다 1 씩 늘어납니다(255 에서 멈춤). 스크래치의 초 대신 틱 수입니다. 출력은 이번 틱 처리 뒤의 값입니다.', [bool], int(0, 255),
  stateful({'틱': [0, 255, 0]}, r => ({'틱': S(x(0), n(0), mn(add(r('틱'), n(1)), n(255)))}), r => S(x(0), n(0), mn(add(r('틱'), n(1)), n(255)))), seq(48, i => [+(i === 5 || i === 6 || i === 30)]));
add_('sc_distance', 'sc_sensing', '거리(distance to)', '가로 차이와 세로 차이(-8부터 8)의 직선 거리를 반올림한 정수입니다.', [int(-8, 8), int(-8, 8)], int(0, 12), table2(x(0), x(1), -8, 17, -8, 17, (a, c) => Math.round(Math.hypot(a, c))), pick(cross(range(-8, 8), range(-8, 8)), 90).concat([[0, 0], [8, 8], [-8, -8], [3, 4], [-3, -4], [5, 12 > 8 ? 8 : 12]]));
// ---------------------------------------------------------------- 쓰기
if (require.main === module) {
  const prev = store.listing();
  const keep = prev.items.filter(i => !i.category.startsWith('sc_'));
  const written = [];
  const only = process.env.SC_CATS ? new Set(process.env.SC_CATS.split(',')) : null;   // 일부 분류만 쓰기(커밋을 분류별로 나눌 때)
  for (const it of items) {
    if (only && !only.has(it.category)) continue;
    const {rows, ...item} = it;
    try { item.network = H.statistics(H.compile(B.compileState(workspace(item)))); } catch (e) { throw Error(item.id + ': ' + e.message); }
    const pairs = []; const st = {};
    for (const input of rows) pairs.push({input, expected: rule1(item.id, input, st)});
    if (pairs.length < 20) throw Error(item.id + ' 시험 쌍이 ' + pairs.length + '개입니다');
    const dir = 'library/' + item.category; fs.mkdirSync(dir, {recursive: true});
    store.writePart(item.category + '/' + item.id + '.json', item);
    fs.writeFileSync(dir + '/' + item.id + '.test.json', JSON.stringify({rule: item.id, sequential: true, pairs}, null, 2) + '\n');
    written.push(store.entryFromItem(item));
  }
  const listing = {...prev, categories: {...Object.fromEntries(Object.entries(prev.categories).filter(([k]) => !k.startsWith('sc_'))), ...Object.fromEntries(Object.entries(CAT).filter(([k]) => !only || only.has(k)))}, items: [...keep, ...written]};
  store.writeListing(listing);
  console.log('스크래치 부품 ' + written.length + '개 작성');
}
function rule1(id, input, st) { const v = require('./library_rules.js').rule(id, input, st); return v; }
module.exports = {items, helpers: {S, ge, gt, eq, le, lt, and, or, not, add, sub, mn, mx, clampv, memi, stateful, x, seq, int, bool, range, cross, dec, ar}};
