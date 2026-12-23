#!/usr/bin/env node
'use strict';
// 반사 메인 + 추론 보조 + 배우는 심판 (examples/think/reflex_main.json) 검사 (12-08).
//  1) 격리: 구역(R_ T_ S_)은 자기 구역과 판 입력만 읽는다. 받은편지함(X_in_*)만 남이 밝힌 포트를 가리킨다. 심은 결함이 다 잡혀야 한다.
//  2) 규칙 대조: 판마다 회로를 TICKS 틱 돌려 마지막 틱 행동 == reflexmain_rules.act (항상 받음·배운 심판 둘 다). 어긋남 0.
//     일찍 쓰지 않음(물은 판은 TICKS-1 틱 전에 제안을 쓰지 않음), 묻지 않은 판은 생각 틱 1 이하, 더 돌려도 행동이 그대로.
//  3) 대국(한 수 규칙 상대, 판 GAMES x 씨앗 3, 선후 번갈아, 시작 2수 무작위): (a) 반사 단독 (b) 항상 받음 (c) 배운 심판 (d) 기존 think_trio.
//     회로 대국과 같은 씨앗의 규칙 대국(회로 없이)이 승·무·패와 센 값까지 같은지도 본다.
const fs = require('node:fs'), path = require('node:path');
const H = require('../web/hwcore.js');
const S = require('./think_states.js');
const Rl = require('./think_rules.js');
const M = require('./reflexmain_rules.js');
const {buildReflexMain, loadWeights, alwaysWeights, TICKS} = require('./make_reflexmain.js');
const {buildTrio} = require('./make_trio.js');
const root = path.resolve(__dirname, '..');
const REF_KEYS = ['a', 'b', 'condition', 'yes', 'no'];
const GAMES = +(process.env.GAMES || 1000);

function isolation(c) {
  const bad = [], side = id => id.slice(0, 2);
  const inputs = new Set(c.cells.filter(x => x.policy === 1).map(x => x.id));
  const sides = new Set(Object.values(c.sides));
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

const out = {};
const wt = loadWeights(), always = alwaysWeights();
const cJudge = buildReflexMain({weights: wt}), cAlways = buildReflexMain({weights: always});
out.weights = wt;
out.isolation_clean = isolation(cJudge).concat(isolation(cAlways));
const plant = (name, f) => { const c = JSON.parse(JSON.stringify(cJudge)); f(c); out['planted_' + name] = isolation(c).length > 0; };
const firstOp = (c, pre, op) => c.parts.find(p => p.id.startsWith(pre) && p.op === op);
plant('T_reads_R_ask_directly', c => { firstOp(c, 'T_', 'and').a = 'R_port_ask'; });               // 받은편지함 없이 반사의 모름을 바로 읽기
plant('R_inbox_reads_undeclared_S', c => { c.cells.find(x => x.id === 'R_in_trust').next = firstOp(c, 'S_', 'select') ? firstOp(c, 'S_', 'select').id : firstOp(c, 'S_', 'and').id; }); // 밝히지 않은 심판 칸
plant('T_inbox_reads_undeclared_R', c => { c.cells.find(x => x.id === 'T_in_ask').next = 'R_j0'; }); // 반사의 밝히지 않은 칸
plant('R_reads_S_trust_directly', c => { firstOp(c, 'R_', 'and').a = 'S_port_trust'; });          // 받은편지함 없이 심판 결정을 바로 읽기
plant('S_reads_T_inbox', c => { firstOp(c, 'S_', 'and').a = 'T_in_ask'; });                        // 남의 받은편지함 읽기
plant('S_acts', c => { c.outputs.find(o => o.name === '행동').value = 'S_port_trust'; });          // 심판이 직접 행동
plant('T_declares_R_port', c => { c.ports.T.push('R_port_ask'); });                               // 남의 부품을 제 포트로 밝힘
// 거짓 경보 없음 확인: 심판 받은편지함이 반사가 밝힌 포트(R_port_ask)를 읽는 것은 규칙상 합법이라 잡히면 안 된다.
plant('legal_S_inbox_reads_R_ask', c => { c.cells.find(x => x.id === 'S_in_sugg').next = 'R_port_ask'; });
out.legal_mailbox_not_flagged = !out.planted_legal_S_inbox_reads_R_ask; delete out.planted_legal_S_inbox_reads_R_ask;
out.planted_all_caught = Object.keys(out).filter(k => k.startsWith('planted_') && k !== 'planted_all_caught').every(k => out[k]);

const mk = () => ({tick: 0, cells: Object.create(null), nextCells: Object.create(null), outputs: Object.create(null)});
const rJ = H.createRunner(H.compile(cJudge)), rA = H.createRunner(H.compile(cAlways)), oJ = mk(), oA = mk();
// 2) 규칙 대조
{
  const boards = S.realStates(300, 20261208).concat(S.thinkStates(60, 20261209), S.randomLegal(300, 20261210), S.fullBoards(5, 20261211));
  const modes = [['always', rA, oA, null], ['judge', rJ, oJ, wt]];
  const res = {boards: boards.length, asked_boards: 0, urgent_boards: 0};
  for (const [name, rn, oo, w] of modes) {
    let miss = 0, early = 0, drift = 0, quiet_think = 0, urgentWrong = 0, askMiss = 0, ex = [], accepted = 0, asked = 0, busyAsked = 0, busyUrgent = 0, nU = 0;
    for (const v of boards) {
      const want = M.act(v, name, w), u = M.urgent(v), hasLegal = Rl.legal(v).length > 0;
      rn.reset(); let busy = 0, r, acts = [];
      for (let t = 0; t < TICKS + 3; t++) { r = rn.step(v, oo).outputs; acts.push(r['행동']); if (t < TICKS) busy += r['생각중']; if (t === TICKS - 1 && (r['물음'] === 1) !== (u < 0)) askMiss++; }
      const final = acts[TICKS - 1];
      if (final !== want) { miss++; if (ex.length < 5) ex.push({want, got: final, acts}); }
      if (acts[TICKS + 2] !== final) drift++;
      if (u >= 0) { nU++; busyUrgent += busy; if (acts.slice(0, TICKS).some(a => a !== u)) urgentWrong++; }
      else { if (hasLegal) { asked++; busyAsked += busy; if (want >= 0) accepted++; } if (acts.slice(0, TICKS - 1).some(a => a >= 0)) early++; }
    }
    res[name] = {rule_mismatch: miss, examples: ex, drift_after_more_ticks: drift, early_use: early, urgent_wrong: urgentWrong, ask_flag_wrong: askMiss,
      asked_with_legal: asked, accepted, mean_busy_asked: +(busyAsked / asked).toFixed(3), urgent: nU, mean_busy_urgent: +(busyUrgent / nU).toFixed(3)};
  }
  res.asked_boards = res.always.asked_with_legal; res.urgent_boards = res.always.urgent;
  out.rule_check = res;
}
// 3) 대국
const o1 = mk();
const rOne = H.createRunner(H.compile(JSON.parse(fs.readFileSync(path.join(root, 'examples/connect4.json'), 'utf8'))));
const oneNet = (v, rand) => { rOne.reset(); const c = rOne.step(v, o1).outputs['열']; return c >= 0 ? c : S.pick(rand, Rl.legal(v)); };
const SEEDS = [11, 22, 33];
function tally(makeNet, stat) {
  let w = 0, d = 0, l = 0; const t0 = Date.now(), per = [];
  for (const seed of SEEDS) {
    const rand = S.xorshift(20261210 + seed * 7919 + 1); let sw = 0;
    for (let g = 0; g < GAMES; g++) { const res = S.playGame({1: makeNet(), [-1]: oneNet}, g % 2 ? 1 : -1, rand, null, 2); if (res === 1) { w++; sw++; } else if (res === -1) l++; else d++; }
    per.push(+(100 * sw / GAMES).toFixed(1));
  }
  const n = SEEDS.length * GAMES;
  const o = {games: n, win_pct: +(100 * w / n).toFixed(2), draw_pct: +(100 * d / n).toFixed(2), loss_pct: +(100 * l / n).toFixed(2), seed_win_pct: per, seconds: (Date.now() - t0) / 1000};
  if (stat) Object.assign(o, {my_moves: stat.moves, asked_pct: stat.moves ? +(100 * stat.asked / stat.moves).toFixed(2) : null,
    accepted_of_asked_pct: stat.asked ? +(100 * stat.accepted / stat.asked).toFixed(2) : null, mean_think_ticks_per_move: stat.moves ? +(stat.busy / stat.moves).toFixed(3) : null});
  return o;
}
const newStat = () => ({moves: 0, asked: 0, accepted: 0, busy: 0});
const circuitNet = (rn, oo, stat) => () => (v, rand) => {
  rn.reset(); let r, busy = 0;
  for (let t = 0; t < TICKS; t++) { r = rn.step(v, oo).outputs; busy += r['생각중']; }
  stat.moves++; stat.busy += busy;
  if (r['물음'] === 1) { stat.asked++; if (r['신뢰'] === 1 && r['제안'] >= 0) stat.accepted++; }
  return r['행동'] >= 0 ? r['행동'] : S.pick(rand, Rl.legal(v));
};
const ruleNet = (mode, w, stat) => () => (v, rand) => { const c = M.act(v, mode, w, stat); return c >= 0 ? c : S.pick(rand, Rl.legal(v)); };
const play = {};
{ const st = newStat(); play.a_reflex_only = tally(() => (v, rand) => { const u = M.urgent(v); st.moves++; if (u < 0) st.asked++; return oneNet(v, rand); }, st); play.a_reflex_only.mean_think_ticks_per_move = 0; delete play.a_reflex_only.accepted_of_asked_pct; }
{ const st = newStat(); play.b_always_accept = tally(circuitNet(rA, oA, st), st); }
{ const st = newStat(); play.c_learned_judge = tally(circuitNet(rJ, oJ, st), st); }
{
  const trio = buildTrio(), rT = H.createRunner(H.compile(trio)), oT = mk();
  play.d_think_trio = tally(() => (v, rand) => { rT.reset(); let r; for (let t = 0; t < 5; t++) r = rT.step(v, oT).outputs; return r['행동']; }, null);
}
out.play_vs_one_step = play;
// 규칙만으로 같은 대국: 회로 대국과 같은 값이어야 한다
{
  const same = (x, y) => x.win_pct === y.win_pct && x.draw_pct === y.draw_pct && x.loss_pct === y.loss_pct;
  const sb = newStat(), sc = newStat();
  const rb = tally(ruleNet('always', null, sb), sb), rc = tally(ruleNet('judge', wt, sc), sc);
  out.rule_play_equals_circuit = {always: same(rb, play.b_always_accept), judge: same(rc, play.c_learned_judge),
    asked_equal: sb.asked === ((play.b_always_accept.asked_pct * play.b_always_accept.my_moves / 100) | 0) || Math.abs(sb.asked - play.b_always_accept.asked_pct * play.b_always_accept.my_moves / 100) < 1,
    rule_judge: {win_pct: rc.win_pct, draw_pct: rc.draw_pct, loss_pct: rc.loss_pct}};
}
out.parts = cJudge.parts.length; out.memory_cells = cJudge.cells.filter(x => x.policy === 3).length;
out.parts_by_side = Object.fromEntries(Object.values(cJudge.sides).map(p => [p, cJudge.parts.filter(x => x.id.startsWith(p)).length]));
fs.mkdirSync(path.join(root, 'out/reflexmain'), {recursive: true});
fs.writeFileSync(path.join(root, 'out/reflexmain/reflexmain_check.json'), JSON.stringify(out, null, 1));
console.log(JSON.stringify(out));
const rc = out.rule_check;
const ok = out.isolation_clean.length === 0 && out.planted_all_caught && out.legal_mailbox_not_flagged &&
  ['always', 'judge'].every(k => rc[k].rule_mismatch === 0 && rc[k].drift_after_more_ticks === 0 && rc[k].early_use === 0 && rc[k].urgent_wrong === 0 && rc[k].ask_flag_wrong === 0) &&
  out.rule_play_equals_circuit.always && out.rule_play_equals_circuit.judge && rc.always.asked_with_legal > 0;
process.exit(ok ? 0 : 1);
