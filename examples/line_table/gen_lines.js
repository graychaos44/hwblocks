#!/usr/bin/env node
'use strict';
// 라인 테이블 생성기(표준 예제): 가로 W 세로 H 판에서 K 칸 연속 줄(가로·세로·대각·반대각)을 전부 뽑아 표로 만들고,
// 그 표대로 "누가 줄을 완성했나(0 없음 / 1 / 2)" 회로(.hwt 글)를 찍어 낸다. 손으로 줄을 적다 빠뜨리는 일을 막는 것이 목적이다.
//   node examples/line_table/gen_lines.js 3 3 3            -> .hwt 글을 표준 출력으로
//   node examples/line_table/gen_lines.js 7 6 4 --table    -> 줄 표(JSON, 칸 번호 = 행*W+열)만(7열 6행 사목은 69줄)
// 줄 표 순서는 고정: 가로, 세로, 대각(오른쪽 아래), 반대각(왼쪽 아래) 순으로, 각 방향 안에서는 시작 칸 번호 순.
// 칸 값 0 = 빔, 1 = 갑, 2 = 을. 한 줄이 K 칸 모두 같은 0 이 아닌 값이면 그 값이 줄의 승자, 아니면 0. 판 승자 = 줄 승자의 최대.
// 줄이 서로 다른 두 승자를 내는 판(갑 줄과 을 줄이 동시에)은 실제 대국에서 안 나오고, 나오면 큰 값(2)이 이긴다고 약속한다.
function lines(W, H, K) {
  const dirs = [[0, 1], [1, 0], [1, 1], [1, -1]], out = [];
  for (const [dr, dc] of dirs) for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
    const er = r + dr * (K - 1), ec = c + dc * (K - 1);
    if (er < 0 || er >= H || ec < 0 || ec >= W) continue;
    out.push(Array.from({length: K}, (_, i) => (r + dr * i) * W + (c + dc * i)));
  }
  return out;
}
function hwt(W, H, K) {
  const L = lines(W, H, K), cell = i => `칸읽기(판, ${Math.floor(i / W)}, ${i % W})`, text = [];
  text.push(`# 라인 테이블 생성기가 만든 회로: ${W}x${H} 판, ${K}칸 줄 ${L.length}개. 고치지 말고 gen_lines.js 를 다시 돌리세요.`);
  text.push(`제목 "줄 승자 ${W}x${H} K${K}"`, `입력묶음(판, ${H}, ${W}, 최소=0, 최대=2, 처음=0, 정수=참)`);
  L.forEach((line, j) => {
    const same = line.slice(1).map((c, i) => `같다(${cell(line[i])}, ${cell(c)})`).reduce((a, b) => `그리고(${a}, ${b})`);
    text.push(`정하기 줄${j} = 고르기(${same}, ${cell(line[0])}, 0)`);
  });
  const fold = (a, b) => a === b ? `줄${a}` : (() => { const m = (a + b) >> 1; return `최대(${fold(a, m)}, ${fold(m + 1, b)})`; })();
  text.push(`출력 승자 = ${fold(0, L.length - 1)}`);
  return text.join('\n') + '\n';
}
module.exports = {lines, hwt};
if (require.main === module) {
  const [W, H, K] = process.argv.slice(2, 5).map(Number);
  if (![W, H, K].every(v => Number.isInteger(v) && v >= 2) || K > Math.max(W, H)) { console.error('사용: node gen_lines.js <가로 W> <세로 H> <줄 길이 K> [--table]'); process.exit(2); }
  process.stdout.write(process.argv.includes('--table') ? JSON.stringify(lines(W, H, K)) + '\n' : hwt(W, H, K));
}
