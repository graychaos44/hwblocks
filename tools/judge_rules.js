'use strict';
// 심판의 기준 규칙(12-06, 작업자). 망·블록을 부르지 않는 일반 코드다. 회로로 옮기기 전에 "심판이 실력을 올리는가" 를 먼저 잰다.
// 세 축 역할(규약 6-2, 사용자 10-12):
//  추론 = 선택지 생산: 안전한 열(두어도 상대가 바로 못 이기는 열)과 쌍수 열(두면 내 이길 자리 2개+)을 만든다.
//  심판 = 추리기: 선택지 중 지금 판에 맞는 것을 점수로 골라 반사에 준다. 맞는 것이 없으면 추론에 새 선택지를 요청한다.
//  반사 = 급한 수(이기기·막기)는 스스로, 아니면 심판이 추린 것 중 맨 앞을 실행한다.
// 심판 점수 = 판 평가(사목에서 널리 쓰는 창 세기): 네 칸 창마다 내 돌 3+빈 1 = +5, 내 2+빈 2 = +2, 상대 3+빈 1 = -4,
//   가운데 열 돌 하나당 +3. 한 틱 안에 7열을 나란히 잰다(폭으로 계산, 깊이 없음).
const {legal, drop, winCols, R, C} = require('./think_rules.js');
const ME = -1, OPP = 1;
const DIRS = [[0, 1], [1, 0], [1, 1], [-1, 1]];
const W = {me3: 5, me2: 2, opp3: -4, center: 3};

// w(기본 W)를 인자로 줄 수 있어 가중치를 바꾼 회로(대국 W)도 같은 기준 구현과 매 수 대조할 수 있다.
function evalBoard(b, w = W) {
  let s = 0;
  for (let r = 0; r < R; r++) if (b[r * C + 3] === ME) s += w.center;
  for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) for (const [dr, dc] of DIRS) {
    const er = r + dr * 3, ec = c + dc * 3;
    if (er < 0 || er >= R || ec < 0 || ec >= C) continue;
    let me = 0, opp = 0, emp = 0;
    for (let i = 0; i < 4; i++) { const v = b[(r + dr * i) * C + c + dc * i]; if (v === ME) me++; else if (v === OPP) opp++; else emp++; }
    if (me === 3 && emp === 1) s += w.me3; else if (me === 2 && emp === 2) s += w.me2;
    if (opp === 3 && emp === 1) s += w.opp3;
  }
  return s;
}

// 추론이 내는 선택지(안전·쌍수 표시가 붙은 열 목록)
function options(b) {
  const out = [];
  for (const c of legal(b)) {
    const t = drop(b, c, ME);
    out.push({col: c, safe: winCols(t, OPP).length === 0, fork: winCols(t, ME).length >= 2});
  }
  return out;
}

// 심판: 선택지를 추려 순서를 매긴다. 맞는 것이 없으면 요청(request=true)
function judge(b, opts, w = W) {
  const ok = opts.filter(o => o.safe);
  if (!ok.length) return {picks: [], request: true};
  const scored = ok.map(o => ({col: o.col, score: (o.fork ? 1000 : 0) + evalBoard(drop(b, o.col, ME), w), mid: -Math.abs(o.col - 3)}));
  scored.sort((x, y) => y.score - x.score || y.mid - x.mid || x.col - y.col);
  return {picks: scored.map(x => x.col), request: false};
}

// 세 축 한 바퀴: 반사 급한 수 -> 아니면 심판이 추린 맨 앞 -> 요청이면(안전한 수 없음) 합법 수 중 판 평가 최고
// 요청 켬(opts.request): 안전한 열이 없어 심판이 추론에 요청하면, 추론이 새 선택지를 만든다 =
//  합법 열 중 '두면 상대가 바로 이기는 자리 수'가 가장 적은 열(같으면 가운데에 가까운 열, 그다음 작은 열).
function newOption(b) {
  const l = legal(b); if (!l.length) return -1;
  return l.map(c => ({c, n: winCols(drop(b, c, ME), OPP).length, mid: -Math.abs(c - 3)})).sort((x, y) => x.n - y.n || y.mid - x.mid || x.c - y.c)[0].c;
}
// opts.stat 이 있으면 요청이 급한 수 없이 실제로 쓰인 횟수를 stat.fired 에 센다.
function play(b, opts = {}) {
  const win = winCols(b, ME); if (win.length) return win[0];
  const block = winCols(b, OPP); if (block.length) return block[0];
  const j = judge(b, options(b), opts.W || W); // opts.W: 평가 가중치(기본 W)
  if (!j.request) return j.picks[0];
  if (opts.request) { if (opts.stat) opts.stat.fired++; return newOption(b); }
  const l = legal(b); if (!l.length) return -1;
  // 같은 점수면 가운데에 가까운 열, 그다음 작은 열(심판 고르기와 같은 순서 - 회로와 비트 대조하려고 맞춤)
  return l.map(c => ({c, s: evalBoard(drop(b, c, ME), opts.W || W), mid: -Math.abs(c - 3)})).sort((x, y) => y.s - x.s || y.mid - x.mid || x.c - y.c)[0].c;
}

module.exports = {evalBoard, options, judge, play, newOption, W};
