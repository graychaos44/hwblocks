'use strict';
// 신호 거르기 부품(library/state/signal_gate)의 기준 규칙. 망을 부르지 않는 일반 수식(if 와 대입). py/hwblocks_signal.py 의 SignalGate 와 같은 규칙을 따로 적은 것이다.
//   입력 x = [센 신호(strong), 약한 신호(weak), N(켜기 연속 틱 1..16), M(끄기 빈 틱 1..16), 유지(hold 0/1)]
//   run   = 센 신호가 이어진 틱 수(16 에서 멈춤). 이번 틱 포함해 run >= N 이면 켠다.
//   keep  = hold 이면 약한 신호, 아니면 센 신호. 켜진 동안 keep 이 거짓인 틱이 M 번 연속이면 끈다(M=1 이면 바로).
function rule(id, x, st) {
  if (id !== 'signal_gate') return null;
  const [strong, weak, N, M, hold] = x, run = Math.min((st.run || 0) + 1, 16), runNow = strong ? run : 0;
  const turn = runNow >= N, keep = hold ? weak : strong;
  const gap = turn ? 0 : keep ? 0 : Math.min((st.gap || 0) + 1, 16);
  const on = turn || ((st.on || 0) && gap < M) ? 1 : 0;
  st.run = runNow; st.gap = gap; st.on = on;
  return on;
}
module.exports = {rule};
