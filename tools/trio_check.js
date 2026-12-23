#!/usr/bin/env node
'use strict';
// 반사+추론+심판 한 통(think_trio.json) 검사 (12-06, 작업자).
//  1) 격리: 구역(R_ T_ S_)은 자기 구역과 판 입력만 읽는다. 기억 칸의 다음 값도 자기 구역·판 입력에서만.
//     받은편지함(X_in_*)만 다른 구역이 밝힌 포트를 가리킬 수 있다. 행동은 이음(J_)이 낸다. 심은 결함 5개가 다 잡혀야 한다.
//  2) 규칙 대조: 실제 대국 판마다 판을 4틱 머물게 하고 셋째 틱부터 행동 == judge_rules.play(판). 어긋남 0.
//  3) 대국: 회로가 직접 둔다(판마다 3틱 생각) 1000판 x 씨앗 3, 상대 = 한 수 규칙. 규칙 값(judge_play.js)과 같아야 한다.
//  4) 요청 켬(기본): 심판 요청 -> 추론 받은편지함(T_in_request) -> 새 선택지(T_qnew) -> 심판 받은편지함(S_in_new). 5틱째부터 행동 == play(판, {request}).  buildTrio({request:false}) 가 옛 3틱 판.
const fs = require('node:fs'), path = require('node:path');
const H = require('../web/hwcore.js');
const S = require('./think_states.js');
const Rl = require('./think_rules.js');
const J = require('./judge_rules.js');
const {buildTrio} = require('./make_trio.js');
const root = path.resolve(__dirname, '..');
const REF_KEYS = ['a', 'b', 'condition', 'yes', 'no'];
const GAMES = +(process.env.GAMES || 1000);

function isolation(c) {
  const bad = [], side = id => id.slice(0, 2);
  const inputs = new Set(c.cells.filter(x => x.policy === 1).map(x => x.id));
  const sides = new Set(Object.values(c.sides || Object.fromEntries(c.parts.map(p => [side(p.id), side(p.id)])))); // sides 가 없는 일반 회로는 부품 id 앞 두 글자를 구역으로 본다
  const okRef = (from, to) => from === 'J_' || side(to) === from || inputs.has(to);
  for (const p of c.parts) {
    if (!sides.has(side(p.id))) { bad.push(`구역 없는 부품 ${p.id}`); continue; }
    const refs = REF_KEYS.map(k => p[k]).filter(v => typeof v === 'string').concat((p.terms || []).map(t => t[0]));
    for (const r of refs) if (!okRef(side(p.id), r)) bad.push(`읽기 ${p.id} <- ${r}`);
  }
  const declared = new Set(Object.values(c.ports || {}).flat());
  for (const x of c.cells) {
    if (x.policy !== 3) continue;
    const sd = side(x.id), mailbox = /^[A-Z]_in_/.test(x.id);
    const ok = okRef(sd, x.next) || (mailbox && declared.has(x.next) && side(x.next) !== sd);
    if (!ok) bad.push(`쓰기 ${x.id} <- ${x.next}${mailbox ? ' (밝히지 않은 포트)' : ''}`);
  }
  for (const [sd, list] of Object.entries(c.ports || {})) for (const id of list) if (side(id) !== sd + '_') bad.push(`남의 부품을 포트로 밝힘 ${sd}: ${id}`);
  const act = c.outputs.find(o => o.name === '행동');
  if (!act || side(act.value) !== 'J_') bad.push(`행동 출력이 이음 밖: ${act && act.value}`);
  return bad;
}

// 쓰는 법
//   node tools/trio_check.js                          전체 검사(기본, 결과는 out/judge/trio_check.json)
//   node tools/trio_check.js --out-dir <폴더>         결과 파일을 그 폴더에 쓴다(저장소 out/ 를 건드리지 않음)
//   node tools/trio_check.js --isolation <회로.json>  다른 회로의 격리 검사만(구역 접두어는 부품 id 앞 두 글자). 위반 목록을 JSON 으로 낸다.
// require 로 불러오면 아무것도 돌지 않고 {isolation} 만 쓸 수 있다.
function main(argv) {
  const argOf = k => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
  const isoFile = argOf('--isolation'), outDirArg = argOf('--out-dir') || process.env.HW_OUT_DIR || null;
  if (isoFile) {
    const bad = isolation(JSON.parse(fs.readFileSync(isoFile, 'utf8')));
    console.log(JSON.stringify({file: isoFile, violations: bad.length, bad}));
    process.exit(bad.length ? 1 : 0);
  }

  const out = {};
  const trio = buildTrio();
  const trioOff = buildTrio({request: false});
  out.isolation_clean_off = isolation(trioOff);
  out.isolation_clean = isolation(trio);
  const plant = (name, f) => { const c = JSON.parse(JSON.stringify(trio)); f(c); out['planted_' + name] = isolation(c).length > 0; };
  const firstOp = (c, pre, op) => c.parts.find(p => p.id.startsWith(pre) && p.op === op);
  plant('S_reads_T_directly', c => { firstOp(c, 'S_', 'and').a = trio.ports.T[0]; });           // 받은편지함 없이 추론 칸 읽기
  plant('R_writes_from_S_inner', c => { c.cells.find(x => x.id === 'R_in_pick').next = firstOp(c, 'S_', 'select').id; }); // 밝히지 않은 심판 칸
  plant('T_reads_S_mailbox', c => { firstOp(c, 'T_', 'and').a = 'S_in_safe0'; });                  // 남의 받은편지함 읽기
  plant('S_acts', c => { c.outputs.find(o => o.name === '행동').value = 'S_port_pick'; });          // 심판이 직접 행동
  plant('T_reads_S_request_directly', c => { firstOp(c, 'T_q', 'and').a = 'S_request'; });          // 요청 받은편지함 없이 바로 읽기
  plant('T_declares_S_port', c => { c.ports.T.push('S_port_pick'); });                             // 남의 칸을 제 포트로 밝힘
  out.planted_all_caught = Object.keys(out).filter(k => k.startsWith('planted_') && k !== 'planted_all_caught').every(k => out[k]);
  
  const mk = () => ({tick: 0, cells: Object.create(null), nextCells: Object.create(null), outputs: Object.create(null)});
  const run = H.createRunner(H.compile(trio)), o = mk();
  const runOff = H.createRunner(H.compile(trioOff)), oOff = mk();
  // 2) 규칙 대조. 요청 끔: 4틱 머물고 3틱째부터 = play(판). 요청 켬: 6틱 머물고 5틱째부터 = play(판, {request}).
  //    요청 켬 회로가 요청 안 울린 판에서 요청 끔 회로와 같은 행동을 내는지도 본다.
  {
    const boards = S.realStates(300, 20261206);
    let n = 0, miss = 0, early = 0, req = 0, judged = 0;
    let nOn = 0, missOn = 0, reqOn = 0, quiet = 0, quietDiff = 0, ruleDiffBoards = 0, earlyOn = 0;
    const ex = [], exOn = [];
    run.reset(); runOff.reset();
    for (const v of boards) {
      const want = J.play(v), wantOn = J.play(v, {request: true});
      if (want !== wantOn) ruleDiffBoards++;
      for (let t = 0; t < 4; t++) {
        const r = runOff.step(v, oOff).outputs;
        if (t < 2) { if (r['행동'] !== r['반사'] && r['반사'] >= 0) early++; continue; }
        n++;
        if (r['행동'] !== want) { miss++; if (ex.length < 5) ex.push({t, got: r['행동'], want, refl: r['반사'], judge: r['심판'], ok: r['심판믿음']}); }
        if (t === 3) { if (r['요청'] === 1) req++; if (r['반사'] < 0) judged++; }
      }
      run.reset();
      let offFinal = null;
      for (let t = 0; t < 6; t++) {
        const r = run.step(v, o).outputs;
        if (t < 2) { if (r['행동'] !== r['반사'] && r['반사'] >= 0) earlyOn++; continue; }
        if (t < 4) continue;
        nOn++;
        if (r['행동'] !== wantOn) { missOn++; if (exOn.length < 5) exOn.push({t, got: r['행동'], want: wantOn, refl: r['반사'], judge: r['심판'], ok: r['심판믿음']}); }
        if (t === 5) {
          if (r['요청'] === 1) reqOn++;
          else { quiet++; if (r['행동'] !== want) quietDiff++; }
        }
      }
    }
    Object.assign(out, {boards: boards.length, checked_ticks: n, rule_mismatch: miss, examples: ex, urgent_ignored_early: early,
      boards_judge_decided: judged, boards_request: req});
    out.request_on = {checked_ticks: nOn, rule_mismatch: missOn, examples: exOn, urgent_ignored_early: earlyOn, boards_request_fired: reqOn,
      boards_no_request: quiet, no_request_differs_from_off: quietDiff, rule_on_off_differs_boards: ruleDiffBoards};
  }
  // 2b) 요청이 울리는 판 모으기: 무작위 중력 판에서 안전한 열이 하나도 없는 판(급한 수 있는 판 포함)만 400개. 실제 대국에선 드물어서 따로 만든다.
  {
    const rand = S.xorshift(20261208), found = [];
    let tried = 0;
    while (found.length < 600 && tried < 1500000) {
      tried++;
      const v = Array(42).fill(0), h = Array(7).fill(0), n = 28 + Math.floor(rand() * 12);
      let p = 1, okb = true;
      for (let i = 0; i < n; i++) { const cols = [0, 1, 2, 3, 4, 5, 6].filter(c => h[c] < 6); if (!cols.length) { okb = false; break; } const c = cols[Math.floor(rand() * cols.length)]; v[(5 - h[c]) * 7 + c] = p; h[c]++; p = -p; }
      if (!okb || Rl.hasLine(v, 1) || Rl.hasLine(v, -1)) continue;
      if (!J.judge(v, J.options(v)).request || !Rl.legal(v).length) continue;
      const urg = Rl.winCols(v, -1).length || Rl.winCols(v, 1).length;
      if (urg && found.filter(x => x.urg).length >= 300) continue;
      v.urg = !!urg; found.push(v);
    }
    let missR = 0, urgentN = 0, diffOff = 0, nt = 0, calm = 0, calmReq = 0; const ex = [];
    for (const v of found) {
      run.reset(); const want = J.play(v, {request: true});
      if (v.urg) urgentN++; else calm++;
      if (want !== J.play(v)) diffOff++;
      let r; for (let t = 0; t < 6; t++) r = run.step(v, o).outputs;
      nt++; if (!v.urg && r['요청'] === 1) calmReq++;
      if (r['행동'] !== want || (!v.urg && r['요청'] !== 1)) { missR++; if (ex.length < 5) ex.push({got: r['행동'], want}); }
    }
    out.request_boards = {tried, found: found.length, urgent: urgentN, calm_no_urgent: calm, calm_request_fired: calmReq, rule_on_differs_from_off: diffOff, mismatch: missR, examples: ex};
  }
  // 3) 대국
  {
    const rOne = H.createRunner(H.compile(JSON.parse(fs.readFileSync(path.join(root, 'examples/connect4.json'), 'utf8')))), o1 = mk();
    const oneNet = (v, rand) => { rOne.reset(); const c = rOne.step(v, o1).outputs['열']; return c >= 0 ? c : S.pick(rand, Rl.legal(v)); };
    const mkPlayer = (rn, oo, ticks, st) => v => { rn.reset(); let r; for (let t = 0; t < ticks; t++) { r = rn.step(v, oo).outputs; if (r['요청'] === 1 && t === ticks - 1) { st.moves++; st.cur = true; } } return r['행동']; };
    const play = (rn, oo, ticks) => {
      const st = {moves: 0, games: 0, cur: false};
      const net = mkPlayer(rn, oo, ticks, st);
      let w = 0, d = 0, l = 0; const t0 = Date.now(), per = [];
      for (const seed of [11, 22, 33]) {
        const rand = S.xorshift(20261210 + seed * 7919 + 1); let sw = 0;
        for (let g = 0; g < GAMES; g++) { st.cur = false; const res = S.playGame({1: net, [-1]: oneNet}, g % 2 ? 1 : -1, rand, null, 2); if (st.cur) st.games++; if (res === 1) { w++; sw++; } else if (res === -1) l++; else d++; }
        per.push(+(100 * sw / GAMES).toFixed(1));
      }
      const n = 3 * GAMES;
      return {games: n, win_pct: +(100 * w / n).toFixed(2), draw_pct: +(100 * d / n).toFixed(2), loss_pct: +(100 * l / n).toFixed(2), seed_win_pct: per,
        request_moves: st.moves, request_games: st.games, seconds: (Date.now() - t0) / 1000};
    };
    out.play_vs_one_step = play(runOff, oOff, 3);
    out.play_vs_one_step_request_on = play(run, o, 5);
  }
  out.parts_off = trioOff.parts.length; out.memory_cells_off = trioOff.cells.filter(x => x.policy === 3).length;
  out.parts = trio.parts.length; out.memory_cells = trio.cells.filter(x => x.policy === 3).length;
  out.parts_by_side = Object.fromEntries(Object.values(trio.sides).map(p => [p, trio.parts.filter(x => x.id.startsWith(p)).length]));
  const outDir = outDirArg ? path.resolve(outDirArg) : path.join(root, 'out/judge');
  fs.mkdirSync(outDir, {recursive: true});
  fs.writeFileSync(path.join(outDir, 'trio_check.json'), JSON.stringify(out, null, 1));
  console.log(JSON.stringify(out));
  process.exit(out.isolation_clean.length === 0 && out.isolation_clean_off.length === 0 && out.planted_all_caught && out.rule_mismatch === 0 && out.request_on.rule_mismatch === 0 && out.request_on.no_request_differs_from_off === 0 && out.request_boards.mismatch === 0 && out.request_boards.calm_no_urgent > 0 ? 0 : 1);
  
}
if (require.main === module) main(process.argv.slice(2));
module.exports = {isolation};
