'use strict';
// 제곱근(a) · 나눗셈(a, b): 새 블록 없이 기존 블록(가중합·곱하기·크거나같다·자르기)만으로 펼치는 식.
// 회로에는 반복(루프)이 없으므로 "범위를 미리 정하고, 2의 거듭제곱 구간으로 나눠 [0.5,1) 또는 [0.25,1) 로 옮긴 뒤 뉴턴 반복 3번" 을 그대로 풀어 쓴다.
//   나눗셈: m = 자르기(|b|, 아래, 위),  구간 e (2^e <= m < 2^(e+1)) 를 비교 합으로 찾아 t = m * 2^-(e+1) in [0.5,1),
//           역수 x0 = 48/17 - 32/17 t (상대오차 1/17), x <- x (2 - t x) 3번(오차 제곱씩: 5.9% -> 3.5e-3 -> 1.2e-5 -> 1.5e-10),  a / b = a * 부호(b) * 2^-(e+1) * x.
//   제곱근: a' = 자르기(a, 0, 위), 구간 k (4^(k-1) <= a' < 4^k) 로 t = a' * 4^-k in [0.25,1),
//           역제곱근 y0 = 2.132 - 1.218 t (상대오차 8.6%), y <- y (1.5 - 0.5 t y y) 3번(8.6% -> 1.1% -> 1.9e-4 -> 6e-8),  sqrt(a) = t * y * 2^k.
// 구간 경계와 배율은 모두 2의 거듭제곱이라 배율 곱은 정확하고, 오차는 f32 반올림 몇 번뿐이다.
const pow2floor = x => { let e = Math.floor(Math.log2(x)); while (2 ** (e + 1) <= x) e++; while (2 ** e > x) e--; return e; };   // 2^e <= x < 2^(e+1)
const pow4floor = x => { let j = Math.floor(Math.log2(x) / 2); while (4 ** (j + 1) <= x) j++; while (4 ** j > x) j--; return j; };   // 4^j <= x < 4^(j+1)

function makeMath({blk, sub, HwtError}) {
  const num = (v, p) => blk('hw_number', {VALUE: v}, {}, null, p);
  const mul = (A, B, p) => blk('hw_arithmetic', {MODE: 'multiply'}, {A: sub(A), B: sub(B)}, {mode: 'multiply'}, p);
  const aff = (terms, bias, p) => {   // terms = [[계수, 식], ...]
    const fields = {MODE: 'affine', BIAS: bias}, inputs = {};
    terms.forEach(([k, b], i) => { fields['W' + i] = k; inputs['A' + i] = sub(b); });
    return blk('hw_arithmetic', fields, inputs, {mode: 'affine', count: terms.length, gateCount: 1}, p);
  };
  const ge = (A, B, p) => blk('hw_decision', {MODE: '>=', EPSILON: ''}, {A: sub(A), B: sub(B)}, {mode: '>='}, p);
  const gt = (A, B, p) => blk('hw_decision', {MODE: '>', EPSILON: ''}, {A: sub(A), B: sub(B)}, {mode: '>'}, p);
  const clamp = (A, lo, hi, p) => blk('hw_arithmetic', {MODE: 'clamp', LOW: lo, HIGH: hi}, {A: sub(A)}, {mode: 'clamp', intent: true}, p);   // 범위를 정해 일부러 자르는 것(review 의 범위 좁힘 참고 제외)
  const abs = (A, p) => blk('hw_arithmetic', {MODE: 'abs'}, {A: sub(A)}, {mode: 'abs'}, p);
  const arg = (n, p) => blk('hw_arg', {NAME: n}, {}, null, p);
  const get = (n, p) => blk('hw_get', {NAME: n, DIM: '0', I: '0', J: '0'}, {}, null, p);
  const cp = b => JSON.parse(JSON.stringify(b));
  const put = (n, v, p) => blk('hw_let', {NAME: n, DIM: '0', I: '0', J: '0'}, {VALUE: sub(v)}, null, p);
  // 구간 번호로 값을 고르는 가중합: 첫 구간 값 + sum (다음 값 - 앞 값) x [x >= 경계]
  const stepFn = (x, vals, bounds, p) => aff(bounds.map((bd, i) => [vals[i + 1] - vals[i], ge(cp(x), num(bd, p), p)]), vals[0], p);
  // 이름 붙은 중간값(정하기) 으로 한 번만 만들어 나눠 쓰는 함수 정의. 같은 식을 복사해 부품이 늘지 않게 한다.
  const fnDef = (name, params, lets, result, p) => {
    let head = null, last = null;
    for (const [n, v] of lets) { const b = put(n, v, p); if (last) last.next = sub(b); else head = b; last = b; }
    return blk('hw_function', {NAME: name, PARAMS: params.join(',')}, {VALUE: sub(result)}, {setup: head}, p);
  };
  const callOf = (name, args, p) => blk('hw_call', {NAME: name}, Object.fromEntries(args.map((b, i) => ['V' + i, sub(b)])), {count: args.length}, p);
  const numStr = v => String(v).replace('.', 'p').replace('-', 'm').replace('+', '');

  // 나눗셈(a, b, 아래, 위): |b| 가 [아래, 위] 일 때 상대오차 약 3e-7 이내(f32 반올림). 바깥은 자르고, b = 0 은 +아래 로 본다.
  function divide(a, b, lo, hi, p, define) {
    if (!(lo > 0)) throw new HwtError('나눗셈의 아래=는 0 보다 커야 합니다(|b| 가 이 값보다 작으면 이 값으로 봅니다). 예: 나눗셈(a, b, 아래=0.5, 위=100)', p[0], p[1]);
    if (!(hi >= lo)) throw new HwtError('나눗셈의 위= 는 아래= 보다 작을 수 없습니다', p[0], p[1]);
    const e0 = pow2floor(lo), e1 = pow2floor(hi);
    if (e1 - e0 > 60) throw new HwtError(`나눗셈의 범위 위/아래 가 너무 넓습니다(2의 거듭제곱 구간 ${e1 - e0 + 1}개, 최대 61). 범위를 좁히세요`, p[0], p[1]);
    const es = []; for (let e = e0; e <= e1; e++) es.push(e);
    const name = `__나눗셈_${numStr(lo)}_${numStr(hi)}`;
    define(name, () => {
      const g = n => get(n, p), lets = [
        ['m', clamp(abs(arg('b', p), p), lo, hi, p)],
        ['c', stepFn(g('m'), es.map(e => 2 ** -(e + 1)), es.slice(1).map(e => 2 ** e), p)],   // 2^-(e+1)
        ['t', mul(g('m'), g('c'), p)],
        ['x0', aff([[-32 / 17, g('t')]], 48 / 17, p)]];
      for (let i = 1; i <= 3; i++) lets.push(['x' + i, mul(g('x' + (i - 1)), aff([[-1, mul(g('t'), g('x' + (i - 1)), p)]], 2, p), p)]);
      lets.push(['s', aff([[-2, gt(num(0, p), arg('b', p), p)]], 1, p)]);   // b < 0 이면 -1
      return fnDef(name, ['a', 'b'], lets, mul(arg('a', p), mul(mul(g('c'), g('x3'), p), g('s'), p), p), p);
    });
    return callOf(name, [a, b], p);
  }
  // 제곱근(a, 아래, 위): a 가 [아래, 위] 일 때 상대오차 약 3e-7 이내. 위 보다 크면 sqrt(위), 0 은 정확히 0, 0 < a < 아래 는 정확도가 떨어짐.
  function sqrt(a, lo, hi, p, define) {
    if (!(lo > 0)) throw new HwtError('제곱근의 아래=는 0 보다 커야 합니다(이보다 작은 a 는 정확도가 떨어지고 0 은 정확히 0 입니다). 예: 제곱근(a, 아래=0.0625, 위=4096)', p[0], p[1]);
    if (!(hi >= lo)) throw new HwtError('제곱근의 위= 는 아래= 보다 작을 수 없습니다', p[0], p[1]);
    // 구간 k: 4^(k-1) <= a < 4^k.  lo 가 속한 구간부터 hi 가 속한 구간까지(hi 가 정확히 4^j 이면 t = 1 로 그 아래 구간에 둔다).
    const jh = pow4floor(hi), kmin = pow4floor(lo) + 1, kmax = Math.max(kmin, 4 ** jh === hi ? jh : jh + 1);
    if (kmax - kmin > 40) throw new HwtError(`제곱근의 범위 위/아래 가 너무 넓습니다(4의 거듭제곱 구간 ${kmax - kmin + 1}개, 최대 41). 범위를 좁히세요`, p[0], p[1]);
    const ks = []; for (let k = kmin; k <= kmax; k++) ks.push(k);
    const name = `__제곱근_${numStr(lo)}_${numStr(hi)}`;
    define(name, () => {
      const g = n => get(n, p), bounds = ks.slice(1).map(k => 4 ** (k - 1)), lets = [
        ['m', clamp(arg('a', p), 0, hi, p)],
        ['s', stepFn(g('m'), ks.map(k => 4 ** -k), bounds, p)],   // 4^-k
        ['u', stepFn(g('m'), ks.map(k => 2 ** k), bounds, p)],    // 2^k
        ['t', mul(g('m'), g('s'), p)],
        ['y0', aff([[-1.218, g('t')]], 2.132, p)]];
      for (let i = 1; i <= 3; i++) lets.push(['y' + i, mul(g('y' + (i - 1)), aff([[-0.5, mul(g('t'), mul(g('y' + (i - 1)), g('y' + (i - 1)), p), p)]], 1.5, p), p)]);
      return fnDef(name, ['a'], lets, mul(mul(g('t'), g('y3'), p), g('u'), p), p);
    });
    return callOf(name, [a], p);
  }
  return {divide, sqrt};
}
module.exports = {makeMath};
