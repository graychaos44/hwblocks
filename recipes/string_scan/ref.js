'use strict';
// 기준 구현(회로와 독립): 상태 기계 없이 endsWith 로만 센다. 문자는 H=0 W=1 A=2 B=3.
const LETTER = 'HWAB';
function scan(codes) {
  const text = codes.map(c => LETTER[c]);
  const out = [];
  let pos1 = 0, pos2 = 0, total = 0;
  for (let t = 0; t < text.length; t++) {
    const head = text.slice(0, t + 1).join('');
    const f1 = head.endsWith('HWA') ? 1 : 0;
    const f2 = head.endsWith('ABA') ? 1 : 0;
    if (f1) pos1 = t;
    if (f2) pos2 = t;
    total += f1 + f2;
    out.push({ 발견1: f1, 발견2: f2, 발견1위치: pos1, 발견2위치: pos2, 문자수: t + 1, 발견총수: total });
  }
  return out;
}
module.exports = { scan };
