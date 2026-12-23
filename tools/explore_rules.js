'use strict';
// 탐험 부품(explore_*)의 기준 규칙. 망이나 블록 컴파일러를 부르지 않는 일반 수식(if 와 대입). library_rules.js 의 rule() 이 모르는 id 를 여기로 넘긴다.
// 반환은 숫자 하나(또는 null: 이 파일이 모르는 id). st 는 시험 쌍을 위에서 아래로 돌리는 동안 들고 가는 상태.
const f = Math.fround;
// 상수(생성기 tools/make_explore_library.js 와 같은 정의를 따로 적는다: 기준 규칙은 생성기를 부르지 않는다)
const CAP = 1023;                                                   // 써 본 횟수 포화
const TH = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 16, 20, 24, 28, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384, 448, 512, 640, 768, 896, 1023];
// 호기심 표: 횟수 n 이 문턱 TH 를 몇 개 넘었나(b) -> 1/sqrt(대표값+1) 를 1/256 칸으로 반올림(정확히 f32 로 표현됨)
const VAL = Array.from({length: TH.length + 1}, (_, b) => Math.round(256 / Math.sqrt((b === 0 ? 0 : TH[b - 1]) + 1)) / 256);
const bonus = (n, c) => f(c * VAL[TH.filter(t => n >= t).length]);
// 무작위: 두 곱셈 수열. A = 97 법, 곱 5(주기 96), B = 89 법, 곱 3(주기 88). 칸 0 = 아직 씨앗 안 받음.
const stepA = s => (5 * s) % 97, stepB = s => (3 * s) % 89;
const seedB = seed => 1 + ((seed * 7) % 88);
function gens(st, seed) {                                           // 이번 틱의 두 수열 값을 돌려주고 다음 값을 저장
  const a = st.ga || seed, b = st.gb || seedB(seed);
  st.ga = stepA(a); st.gb = stepB(b);
  return {a, b};
}
const offTab = (b, K) => Math.floor((b - 1) * (K - 1) / 88);
const shakePick = (k, pn, K, g) => ((g.a - 1) / 12 | 0) < pn ? (k + 1 + offTab(g.b, K)) % K : k;
const argBest = (v) => { let best = v[0], pos = 0; for (let i = 1; i < v.length; i++) if (v[i] > best) { best = v[i]; pos = i; } return pos; };
function rule(id, x, st) {
  let m;
  if ((m = /^explore_score_(\d+)x(\d+)$/.exec(id))) {              // x = [갱신, ls, lk, 보상, qs, qk]
    const S = +m[1], K = +m[2]; st.q = st.q || Array.from({length: S}, () => Array(K).fill(0));
    const y = st.q[x[4]][x[5]];
    if (x[0]) { const c = st.q[x[1]][x[2]]; st.q[x[1]][x[2]] = f(f(c * 0.875) + f(x[3] * 0.125)); }
    return y;
  }
  if ((m = /^explore_count_(\d+)x(\d+)$/.exec(id))) {              // x = [갱신, ls, lk, qs, qk]
    const S = +m[1], K = +m[2]; st.n = st.n || Array.from({length: S}, () => Array(K).fill(0));
    const y = st.n[x[3]][x[4]];
    if (x[0]) st.n[x[1]][x[2]] = Math.min(CAP, st.n[x[1]][x[2]] + 1);
    return y;
  }
  if (id === 'explore_bonus') return bonus(x[0], x[1]);             // x = [횟수, c]
  if ((m = /^explore_pick_(\d+)$/.exec(id))) { const K = +m[1]; return argBest(Array.from({length: K}, (_, i) => f(x[i] + x[K + i]))); }
  if ((m = /^explore_shake_pick_(\d+)$/.exec(id))) { const K = +m[1], g = gens(st, x[2]); return shakePick(x[0], x[1], K, g); }   // x = [k, pn, 씨앗]
  if (id === 'explore_shake_jitter') {                              // x = [값, j, 씨앗]
    const g = gens(st, x[2]), off = Math.floor((g.b - 1) * (2 * x[1] + 1) / 88) - x[1];
    return Math.max(-1024, Math.min(1023, x[0] + off));
  }
  if (id === 'explore_shake_delay') {                               // x = [시작, d, 씨앗]
    const g = gens(st, x[2]), w = Math.floor((g.b - 1) * (x[1] + 1) / 88), c = st.c || 0, idle = c === 0;
    const y = (x[0] && idle && w === 0) || c === 1 ? 1 : 0;
    st.c = idle ? (x[0] ? w : 0) : c - 1;
    return y;
  }
  if ((m = /^explore_agent_(\d+)x(\d+)$/.exec(id))) {              // x = [갱신, ls, lk, 보상, s, c, pn, 씨앗]
    const S = +m[1], K = +m[2]; st.q = st.q || Array.from({length: S}, () => Array(K).fill(0)); st.n = st.n || Array.from({length: S}, () => Array(K).fill(0));
    const v = Array.from({length: K}, (_, k) => f(st.q[x[4]][k] + bonus(st.n[x[4]][k], x[5])));
    const g = gens(st, x[7]), y = shakePick(argBest(v), x[6], K, g);
    if (x[0]) { const c = st.q[x[1]][x[2]]; st.q[x[1]][x[2]] = f(f(c * 0.875) + f(x[3] * 0.125)); st.n[x[1]][x[2]] = Math.min(CAP, st.n[x[1]][x[2]] + 1); }
    return y;
  }
  return null;
}
module.exports = {rule, bonus, shakePick, argBest, gens, stepA, stepB, seedB, offTab, CAP, TH, VAL};
