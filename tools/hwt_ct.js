'use strict';
// .hwt 컴파일 때 계산하는 수식(상수 · 표 반복). 회로에는 아무것도 새로 만들지 않고, 계산한 숫자를 수(숫자) 블록으로 펼친다.
//   상수 Y = [0, 10, 18]            상수 B = 4            상수 H = 반복 i = 0..9 -> i*i
//   표(번호, -1, 반복 d = 1..46 -> 구간최소(k, 0, 40, 절댓값(B*k - d) < 14, Y[k]), -1)
// 수식: 숫자 · 상수·반복 변수 · 상수[번호] · + - * / % · 비교 < <= > >= == != (참 1, 거짓 0) · (괄호) · 함수 호출.
// 계산은 64비트 실수로 하고, 표 칸이 될 때 f32 로 반올림된다(수 블록과 같다).
// 정본 문법: docs/HWT.md 11절.
const MAX_ITER = 100000;

function createCT(HwtError) {
  const err = (tok, msg) => new HwtError(msg, tok.line, tok.col);

  // ---------------------------------------------------------------- 파서 (토큰 -> 식 나무)
  function adj(a, b) { return a && b && a.e === b.s; }
  function parseCT(ps) { return cmp(ps); }
  function cmp(ps) {
    let a = add(ps);
    for (;;) {
      const t = ps.peek(), n = ps.peek(1);
      let op = null, len = 0;
      if (t.t === 'CH' && (t.v === '<' || t.v === '>')) { if (n.t === 'P' && n.v === '=' && adj(t, n)) { op = t.v + '='; len = 2; } else { op = t.v; len = 1; } }
      else if (t.t === 'P' && t.v === '=' && n.t === 'P' && n.v === '=' && adj(t, n)) { op = '=='; len = 2; }
      else if (t.t === 'CH' && t.v === '!' && n.t === 'P' && n.v === '=' && adj(t, n)) { op = '!='; len = 2; }
      if (!op) return a;
      for (let i = 0; i < len; i++) ps.next();
      a = {k: 'bin', op, a, b: add(ps), tok: t};
    }
  }
  function add(ps) {
    let a = mul(ps);
    for (;;) {
      const t = ps.peek();
      if (t.t === 'P' && (t.v === '+' || t.v === '-')) { ps.next(); a = {k: 'bin', op: t.v, a, b: mul(ps), tok: t}; continue; }
      // `i-1` 은 글자 쪼개기에서 이름 i 와 숫자 -1 로 나뉜다. 연산 자리에서 만난 음수 숫자는 빼기로 읽는다.
      if (t.t === 'NUM' && ps.src[t.s] === '-') { ps.next(); a = {k: 'bin', op: '-', a, b: mul(ps, {k: 'num', v: -t.v, tok: t}), tok: t}; continue; }
      return a;
    }
  }
  function mul(ps, first) {
    let a = first || unary(ps);
    for (;;) {
      const t = ps.peek();
      if ((t.t === 'P' && t.v === '*') || (t.t === 'CH' && (t.v === '/' || t.v === '%'))) { ps.next(); a = {k: 'bin', op: t.v, a, b: unary(ps), tok: t}; continue; }
      return a;
    }
  }
  function unary(ps) {
    const t = ps.peek();
    if (t.t === 'P' && t.v === '-') { ps.next(); return {k: 'neg', a: unary(ps), tok: t}; }
    if (t.t === 'P' && t.v === '+') { ps.next(); return unary(ps); }
    return primary(ps);
  }
  const FOLDS = new Set(['구간최소', '구간최대', '구간합', '구간개수']);
  function primary(ps) {
    const t = ps.peek();
    if (t.t === 'NUM') { ps.next(); return {k: 'num', v: t.v, tok: t}; }
    if (t.t === 'P' && t.v === '(') { ps.next(); const e = parseCT(ps); ps.expectP(')', "')' 가 필요합니다"); return e; }
    if (t.t === 'ID' || t.t === 'STR') {
      ps.next();
      if (t.t === 'ID' && ps.isP('(')) {
        ps.next();
        const args = [];
        if (FOLDS.has(t.v)) {
          const v = ps.peek();
          if (v.t !== 'ID') ps.fail(v, `${t.v} 의 첫 인자는 반복 변수 이름이어야 합니다. 꼴: ${t.v}(변수, 시작, 끝, 조건, 식)`);
          ps.next(); args.push({k: 'name', v: v.v, tok: v});
          if (ps.isP(',')) ps.next();
        }
        if (!ps.isP(')')) for (;;) { args.push(parseCT(ps)); if (ps.isP(',')) { ps.next(); continue; } break; }
        ps.expectP(')', `',' 또는 ')' 가 필요합니다`);
        return {k: 'call', name: t.v, args, tok: t};
      }
      if (ps.isP('[')) { ps.next(); const i = parseCT(ps); ps.expectP(']', "']' 가 필요합니다"); return {k: 'idx', name: String(t.v), i, tok: t}; }
      return {k: 'var', name: String(t.v), tok: t};
    }
    ps.fail(t, '계산식이 필요합니다 (숫자, 상수 이름, 반복 변수, 이름(인자...) 꼴)');
  }
  // 반복 v = 시작..끝 -> 식   (현재 토큰이 '반복')
  function isGen(ps) { const t = ps.peek(); return t.t === 'ID' && t.v === '반복' && ps.peek(1).t === 'ID' && ps.isP('=', 2); }
  function parseGen(ps) {
    const kw = ps.next(), v = ps.next(); ps.next(); // 반복 변수 =
    const a = parseCT(ps);
    ps.expectP('..', "'..' 가 필요합니다 (예: 반복 i = 0..46 -> 식)");
    const b = parseCT(ps);
    ps.expectP('->', "'->' 가 필요합니다 (예: 반복 i = 0..46 -> 식)");
    return {k: 'gen', v: v.v, a, b, body: parseCT(ps), tok: kw};
  }

  // ---------------------------------------------------------------- 계산
  const isNum = x => typeof x === 'number';
  function num(x, tok, what) {
    if (!isNum(x)) throw err(tok, `${what || '여기'}에는 숫자가 필요한데 목록입니다`);
    return x;
  }
  function lookup(name, env, consts, tok) {
    if (env && name in env) return env[name];
    if (consts.has(name)) return consts.get(name);
    const names = [...Object.keys(env || {}), ...consts.keys()];
    throw err(tok, `계산식에서 모르는 이름 '${name}' 입니다${names.length ? ' (쓸 수 있는 이름: ' + names.slice(0, 12).join(', ') + ')' : ' (상수 이름 = 값 줄로 먼저 정하세요)'}`);
  }
  const FN = {
    절댓값: a => Math.abs(a[0]), 내림: a => Math.floor(a[0]), 올림: a => Math.ceil(a[0]),
    더하기: a => a[0] + a[1], 빼기: a => a[0] - a[1], 곱하기: a => a[0] * a[1],
    크다: a => +(a[0] > a[1]), 크거나같다: a => +(a[0] >= a[1]), 작다: a => +(a[0] < a[1]), 작거나같다: a => +(a[0] <= a[1]), 같다: a => +(a[0] === a[1]), 다르다: a => +(a[0] !== a[1]),
    아니다: a => +!a[0], 최소: a => Math.min(...a), 최대: a => Math.max(...a), 나머지: a => a[0] - Math.floor(a[0] / a[1]) * a[1]
  };
  const ARITY = {절댓값: 1, 내림: 1, 올림: 1, 더하기: 2, 빼기: 2, 곱하기: 2, 크다: 2, 크거나같다: 2, 작다: 2, 작거나같다: 2, 같다: 2, 다르다: 2, 아니다: 1, 나머지: 2};
  function ev(n, env, consts, depth = 0) {
    if (depth > 200) throw err(n.tok, '계산식이 너무 깊습니다');
    const d = depth + 1;
    switch (n.k) {
      case 'num': return n.v;
      case 'var': return lookup(n.name, env, consts, n.tok);
      case 'neg': return -num(ev(n.a, env, consts, d), n.tok, "'-' 뒤");
      case 'idx': {
        const arr = lookup(n.name, env, consts, n.tok);
        if (!Array.isArray(arr)) throw err(n.tok, `'${n.name}' 은 목록이 아니라서 [번호] 로 읽을 수 없습니다`);
        const i = num(ev(n.i, env, consts, d), n.tok, '번호');
        if (!Number.isInteger(i) || i < 0 || i >= arr.length) throw err(n.tok, `${n.name}[${i}] 은 범위 밖입니다 (번호 0..${arr.length - 1}). 번호가 넘칠 때는 고르기(조건, ${n.name}[번호], 0) 처럼 조건으로 막으세요`);
        return arr[i];
      }
      case 'bin': {
        const a = num(ev(n.a, env, consts, d), n.tok, `'${n.op}' 왼쪽`), b = num(ev(n.b, env, consts, d), n.tok, `'${n.op}' 오른쪽`);
        switch (n.op) {
          case '+': return a + b; case '-': return a - b; case '*': return a * b;
          case '/': if (b === 0) throw err(n.tok, '0 으로 나눌 수 없습니다'); return a / b;
          case '%': if (b === 0) throw err(n.tok, '0 으로 나머지를 구할 수 없습니다'); return a - Math.floor(a / b) * b;
          case '<': return +(a < b); case '<=': return +(a <= b); case '>': return +(a > b); case '>=': return +(a >= b); case '==': return +(a === b); case '!=': return +(a !== b);
        }
        throw err(n.tok, '내부 오류: 모르는 연산 ' + n.op);
      }
      case 'call': return call(n, env, consts, d);
    }
    throw err(n.tok, '내부 오류: 모르는 계산식 ' + n.k);
  }
  function call(n, env, consts, d) {
    const a = n.args, nm = n.name, e = x => num(ev(x, env, consts, d), n.tok, `${nm} 의 인자`);
    if (nm === '고르기') {
      if (a.length !== 3) throw err(n.tok, '고르기(조건, 참이면, 아니면) 인자는 3개입니다');
      return num(ev(a[0], env, consts, d), n.tok, '조건') ? ev(a[1], env, consts, d) : ev(a[2], env, consts, d); // 고른 쪽만 계산한다(범위 밖 번호 막기용)
    }
    if (nm === '그리고' || nm === '또는') {
      if (a.length < 2) throw err(n.tok, `${nm}(a, b, ...) 인자는 2개 이상입니다`);
      for (const x of a) { const v = e(x); if (nm === '그리고' ? !v : !!v) return nm === '그리고' ? 0 : 1; }
      return nm === '그리고' ? 1 : 0;
    }
    if (nm === '길이') {
      const v = a[0] && a[0].k === 'var' ? lookup(a[0].name, env, consts, a[0].tok) : null;
      if (a.length !== 1 || !Array.isArray(v)) throw err(n.tok, '길이(목록이름) 꼴이어야 합니다');
      return v.length;
    }
    if (FOLDS.has(nm)) {
      const need = nm === '구간개수' ? [4, 4] : nm === '구간합' ? [5, 5] : [5, 6];
      if (a.length < need[0] || a.length > need[1]) throw err(n.tok, nm === '구간개수' ? '구간개수(변수, 시작, 끝, 조건) 꼴입니다' : nm === '구간합' ? '구간합(변수, 시작, 끝, 조건, 식) 꼴입니다' : `${nm}(변수, 시작, 끝, 조건, 식, 비었을 때 값) 꼴입니다 (마지막은 생략 가능, 생략하면 조건에 맞는 칸이 없을 때 오류)`);
      const lo = e(a[1]), hi = e(a[2]);
      if (!Number.isInteger(lo) || !Number.isInteger(hi)) throw err(n.tok, `${nm} 의 시작·끝은 정수여야 합니다 (${lo}..${hi})`);
      if (hi - lo + 1 > MAX_ITER) throw err(n.tok, `${nm} 범위가 ${MAX_ITER} 칸을 넘습니다`);
      let best = null, sum = 0, cnt = 0;
      const inner = Object.create(env || null);
      for (let i = lo; i <= hi; i++) {
        inner[a[0].v] = i;
        if (!num(ev(a[3], inner, consts, d), n.tok, '조건')) continue;
        cnt++;
        if (nm === '구간개수') continue;
        const v = num(ev(a[4], inner, consts, d), n.tok, '식');
        sum += v;
        if (best === null || (nm === '구간최소' ? v < best : v > best)) best = v;
      }
      if (nm === '구간개수') return cnt;
      if (nm === '구간합') return sum;
      if (best === null) { if (a.length === 6) return e(a[5]); throw err(n.tok, `${nm}(${a[0].v}, ${lo}, ${hi}, ...) 에 조건이 맞는 칸이 하나도 없습니다. 마지막에 비었을 때 값을 적으세요`); }
      return best;
    }
    if (nm === '최소' || nm === '최대') { if (a.length < 1) throw err(n.tok, `${nm}(a, b, ...) 인자가 필요합니다`); return FN[nm](a.map(e)); }
    if (FN[nm]) {
      if (a.length !== ARITY[nm]) throw err(n.tok, `${nm} 인자는 ${ARITY[nm]}개입니다 (${a.length}개를 적었습니다)`);
      return FN[nm](a.map(e));
    }
    throw err(n.tok, `계산식에서 모르는 함수 '${nm}' 입니다 (쓸 수 있는 것: ${[...Object.keys(FN), '고르기', '그리고', '또는', '길이', ...FOLDS].join(' ')})`);
  }
  // 반복 식 -> 숫자 목록
  function evalGen(g, env, consts) {
    const lo = num(ev(g.a, env, consts), g.tok, '시작'), hi = num(ev(g.b, env, consts), g.tok, '끝');
    if (!Number.isInteger(lo) || !Number.isInteger(hi)) throw err(g.tok, `반복 범위는 정수여야 합니다 (${lo}..${hi})`);
    if (hi < lo) throw err(g.tok, `반복 범위가 거꾸로입니다 (${lo}..${hi})`);
    if (hi - lo + 1 > MAX_ITER) throw err(g.tok, `반복 범위가 ${MAX_ITER} 칸을 넘습니다`);
    const out = [], inner = Object.create(env || null);
    for (let i = lo; i <= hi; i++) {
      inner[g.v] = i;
      const v = ev(g.body, inner, consts);
      if (!isNum(v)) throw err(g.tok, `반복 식의 결과가 숫자가 아닙니다(목록)`);
      if (!Number.isFinite(v)) throw err(g.tok, `반복 ${g.v}=${i} 의 결과가 유한한 숫자가 아닙니다 (${v})`);
      out.push(v);
    }
    return out;
  }
  return {parseCT, isGen, parseGen, ev, evalGen};
}

module.exports = {createCT, MAX_ITER};
