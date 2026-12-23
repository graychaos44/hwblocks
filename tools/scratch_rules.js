'use strict';
// 스크래치 대응 부품(library/sc_*)의 기준 규칙. 망이나 블록 컴파일러를 부르지 않는 일반 수식으로 기대값을 계산한다.
// library_rules.js 의 rule() 이 모르는 id 를 여기로 넘긴다. 반환은 숫자 하나(또는 null: 이 파일이 모르는 id).
const r4 = v => Math.fround(Math.round(v * 1e4) / 1e4) || 0;           // 소수 넷째 자리 반올림 뒤 f32 (+0 으로 통일)
const D2R = Math.PI / 180, R2D = 180 / Math.PI;
const DX = [0, 1, 1, 1, 0, -1, -1, -1], DY = [1, 1, 0, -1, -1, -1, 0, 1];      // 방향 0=위 1=오른쪽위 2=오른쪽 ... (스크래치처럼 y 가 위로 커짐)
const mod = (a, m) => ((a % m) + m) % m;
const headingOf = (dx, dy) => (dx === 0 && dy === 0) ? -1 : mod(Math.round(Math.atan2(dx, dy) * R2D / 45), 8);
const trunc = Math.trunc;
// 반복 기계(for_each / repeat_ticks 공용): 상태 c(지금 번호), N(바퀴 수)
function loopStep(st, start, n) {
  st.c = st.c || 0; st.N = st.N === undefined ? 1 : st.N;
  const running = st.c > 0 && st.c < st.N;
  const idx = running ? st.c + 1 : (start ? 1 : 0);
  st.N = running ? st.N : n; st.c = idx; return idx;
}
// 리스트: 8칸. 칸 밖은 항상 0
function listStep(st, cmd, i, v) {
  st.len = st.len || 0; st.s = st.s || Array(8).fill(0);
  const L = st.len, s = st.s;
  if (cmd === 1 && L < 8) { s[L] = v; st.len = L + 1; }
  else if (cmd === 2 && i >= 1 && i <= L) { s.splice(i - 1, 1); s.push(0); st.len = L - 1; }
  else if (cmd === 3) { st.s = Array(8).fill(0); st.len = 0; }
  else if (cmd === 4 && L < 8 && i >= 1 && i <= L + 1) { s.splice(i - 1, 0, v); s.pop(); st.len = L + 1; }
  else if (cmd === 5 && i >= 1 && i <= L) { s[i - 1] = v; }
  return st;
}
function rule(id, x, st) {
  switch (id) {
    // ---- 연산
    case 'sc_mod': return x[0] - x[1] * Math.floor(x[0] / x[1]);
    case 'sc_divide_floor': return Math.floor(x[0] / x[1]);
    case 'sc_floor': return Math.floor(x[0]);
    case 'sc_ceiling': return Math.ceil(x[0]) || 0;
    case 'sc_round': return Math.round(x[0]) || 0;
    case 'sc_sqrt': return Math.floor(Math.sqrt(x[0]));
    case 'sc_sin': return r4(Math.sin(x[0] * D2R));
    case 'sc_cos': return r4(Math.cos(x[0] * D2R));
    case 'sc_tan': return r4(Math.max(-64, Math.min(64, Math.tan(x[0] * D2R))));
    case 'sc_asin': return Math.round(Math.asin(x[0]) * R2D) || 0;
    case 'sc_acos': return Math.round(Math.acos(x[0]) * R2D) || 0;
    case 'sc_atan': return Math.round(Math.atan(x[0]) * R2D) || 0;
    case 'sc_ln': return r4(Math.log(x[0]));
    case 'sc_log': return r4(Math.log10(x[0]));
    case 'sc_exp': return r4(Math.exp(x[0]));
    case 'sc_pow10': return 10 ** x[0];
    case 'sc_random': {
      st.s = st.s === undefined ? 1 : st.s; st.s = (5 * st.s + 17) % 64;
      const lo = Math.min(x[0], x[1]), hi = Math.max(x[0], x[1]);
      return lo + st.s % Math.min(16, hi - lo + 1);
    }
    // ---- 제어
    case 'sc_for_each': return loopStep(st, x[0], x[1]);
    case 'sc_repeat': return +(loopStep(st, x[0], x[1]) > 0);
    case 'sc_run_until': { const act = (x[0] || st.r) && !x[1]; st.r = act ? 1 : 0; return act ? 1 : 0; }
    case 'sc_wait_ticks': {
      const c = st.c || 0, idle = c === 0, y = (idle && x[0] && x[1] === 0) || c === 1;
      st.c = idle ? (x[0] ? x[1] : 0) : c - 1; return y ? 1 : 0;
    }
    case 'sc_wait_until': { const run = x[0] || st.w; st.w = (run && !x[1]) ? 1 : 0; return (run && x[1]) ? 1 : 0; }
    case 'sc_counter': st.v = x[1] ? 0 : Math.min(16, (st.v || 0) + x[0]); return st.v;
    // ---- 변수와 리스트
    case 'sc_variable': { const base = x[0] ? x[1] : (st.v || 0); st.v = Math.max(-32, Math.min(31, base + x[2])); return st.v; }
    case 'sc_size': { const base = x[0] ? x[1] : (st.v === undefined ? 8 : st.v); st.v = Math.max(0, Math.min(32, base + x[2])); return st.v; }
    case 'sc_list_length': listStep(st, x[0], x[1], 0); return st.len;
    case 'sc_list_item': { listStep(st, x[0], x[1], x[2]); const q = x[3]; return q >= 1 && q <= st.len ? st.s[q - 1] : 0; }
    case 'sc_list_contains': { listStep(st, x[0], x[1], x[2]); return +st.s.slice(0, st.len).includes(x[3]); }
    case 'sc_list_item_number': { listStep(st, x[0], x[1], x[2]); return st.s.slice(0, st.len).indexOf(x[3]) + 1; }
    // ---- 이벤트
    case 'sc_flag': { const y = st.started ? 0 : 1; st.started = 1; return y; }
    case 'sc_broadcast': { const y = st.p || 0; st.p = (x[0] && x[1] === x[2]) ? 1 : 0; return y; }
    // ---- 움직임
    case 'sc_heading': { const base = x[0] ? x[1] : (st.h || 0); st.h = mod(base + x[2], 8); return st.h; }
    case 'sc_axis': { const base = x[0] ? x[1] : (st.v || 0); st.v = Math.max(-8, Math.min(8, base + x[2])); return st.v; }
    case 'sc_move_dx': return x[1] * DX[x[0]] || 0;
    case 'sc_move_dy': return x[1] * DY[x[0]] || 0;
    case 'sc_toward': return headingOf(x[0], x[1]);
    case 'sc_edge_bounce': {
      let dx = DX[x[2]], dy = DY[x[2]]; const e = x[3];
      if ((x[0] >= e && dx > 0) || (x[0] <= -e && dx < 0)) dx = -dx;
      if ((x[1] >= e && dy > 0) || (x[1] <= -e && dy < 0)) dy = -dy;
      return headingOf(dx, dy);
    }
    case 'sc_glide': {
      st.pos = st.pos || 0; st.tgt = st.tgt || 0; st.rem = st.rem || 0;
      const starting = x[0] && st.rem === 0, T = starting ? x[1] : st.tgt, R = starting ? x[2] : st.rem;
      if (R > 0) { st.pos += trunc((T - st.pos) / R); st.rem = R - 1; } else st.rem = 0;
      st.tgt = T; return st.pos || 0;
    }
    // ---- 형태·감지
    case 'sc_costume': {
      st.i = st.i || 1; const base = x[0] ? x[1] : st.i;
      st.i = x[2] ? (base >= x[3] ? 1 : base + 1) : base; return st.i;
    }
    case 'sc_timer': st.t = x[0] ? 0 : Math.min(255, (st.t || 0) + 1); return st.t;
    case 'sc_distance': return Math.round(Math.hypot(x[0], x[1]));
    default: return null;
  }
}
module.exports = {rule, r4, DX, DY};
