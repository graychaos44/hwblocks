'use strict';
// 사목 "두 수 앞보기" 열 고르기의 기준 규칙. 망, 블록 컴파일러, 라이브러리 부품을 부르지 않는 일반 코드다.
// 판 표현은 connect4_move 와 같다: 42칸(행x7+열, 행 0이 맨 위), 둘 차례인 쪽의 돌 = -1, 상대 돌 = 1, 빈칸 0.
//  1) 내가 바로 이기는 열 중 가장 작은 번호
//  2) 아니면 상대가 바로 이기는 열(막을 열) 중 가장 작은 번호
//  3) 아니면 안전한 열(두고 나서 상대가 바로 이길 열이 없는 합법 열) 중, 두고 나서 내가 바로 이길 열이 2개 이상 생기는 열 중 가장 작은 번호
//  4) 아니면 안전한 열 중 가장 작은 번호
//  5) 안전한 열이 없으면 합법 열 중 가장 작은 번호, 합법 열이 없으면 -1
const R = 6, C = 7, ME = -1, OPP = 1;
const DIRS = [[0, 1], [1, 0], [1, 1], [-1, 1]];
function hasLine(b, p) {
  for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) for (const [dr, dc] of DIRS) {
    let ok = true;
    for (let i = 0; i < 4 && ok; i++) {
      const rr = r + dr * i, cc = c + dc * i;
      if (rr < 0 || rr >= R || cc < 0 || cc >= C || b[rr * C + cc] !== p) ok = false;
    }
    if (ok) return true;
  }
  return false;
}
const legal = b => { const out = []; for (let c = 0; c < C; c++) if (b[c] === 0) out.push(c); return out; };
function drop(b, c, p) { // 새 판을 돌려준다. 열이 꽉 찼으면 null
  let r = R - 1; while (r >= 0 && b[r * C + c] !== 0) r--;
  if (r < 0) return null;
  const t = b.slice(); t[r * C + c] = p; return t;
}
const winCols = (b, p) => legal(b).filter(c => hasLine(drop(b, c, p), p));
function think(b) { // 열 번호, 없으면 -1
  const mine = winCols(b, ME); if (mine.length) return mine[0];
  const block = winCols(b, OPP); if (block.length) return block[0];
  const safe = [], fork = [];
  for (const c of legal(b)) {
    const t = drop(b, c, ME);
    if (winCols(t, OPP).length) continue;
    safe.push(c);
    if (winCols(t, ME).length >= 2) fork.push(c);
  }
  if (fork.length) return fork[0];
  if (safe.length) return safe[0];
  const l = legal(b); return l.length ? l[0] : -1;
}
// 단계 번호(1~5, 합법 열이 없으면 0)도 같이 돌려주는 판(디버그용)
function tier(b) {
  if (winCols(b, ME).length) return 1;
  if (winCols(b, OPP).length) return 2;
  let any = false, fork = false;
  for (const c of legal(b)) {
    const t = drop(b, c, ME);
    if (winCols(t, OPP).length) continue;
    any = true; if (winCols(t, ME).length >= 2) fork = true;
  }
  if (fork) return 3; if (any) return 4; return legal(b).length ? 5 : 0;
}
module.exports = {think, tier, hasLine, legal, drop, winCols, R, C};
