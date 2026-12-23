'use strict';
// 메탈슬러그 피드백 상태 부품(library/state 의 counter_reset·prev_value·increased·decreased·every_n)의 기준 규칙.
// 망이나 블록 컴파일러를 부르지 않는 일반 수식(if 와 대입)으로 기대값을 계산한다. library_rules.js 의 rule() 이 모르는 id 를 여기로 넘긴다.
// 반환은 숫자 하나(또는 null: 이 파일이 모르는 id). st 는 시험 쌍을 위에서 아래로 돌리는 동안 들고 가는 상태.
function rule(id, x, st) {
  switch (id) {
    case 'counter_reset': case 'counter_reset_w': st.c = x[1] ? 0 : Math.min((st.c || 0) + x[0], x[2]); return st.c;
    case 'prev_value': case 'prev_value_w': { const y = st.p || 0; st.p = x[0]; return y; }
    case 'increased': case 'increased_w': { const y = +(x[0] > (st.p || 0)); st.p = x[0]; return y; }
    case 'decreased': case 'decreased_w': { const y = +((st.p || 0) > x[0]); st.p = x[0]; return y; }
    case 'every_n': case 'every_n_w': { const top = id === 'every_n' ? 16 : 1023, c = st.c || 0, pulse = !x[0] && c + 1 >= x[1]; st.c = (x[0] || pulse) ? 0 : Math.min(c + 1, top); return +pulse; }
  }
  return null;
}
module.exports = {rule};
