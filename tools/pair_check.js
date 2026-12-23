#!/usr/bin/env node
'use strict';
// 반사+추론 한 묶음(think_pair.json) 검사. 세 가지를 잰다.
//  1) 격리 검사기: R_ 부품은 R_ 만, T_ 부품은 T_ 와 판 입력(R_b..)만 읽는다. 기억 칸의 다음 값도 제 쪽에서만 온다.
//     결함을 일부러 심어(서로 읽기·서로 쓰기·행동을 추론이 씀) 검사기가 잡는지도 본다.
//  2) 비트 대조: 같은 입력열을 한 묶음 / 반사 혼자 / 추론 혼자에 넣어 매 틱 비교. 어긋남 0 이어야 한다.
//  3) 지난 판 후보: 생각 도중 판이 바뀐 틱에 후보가 행동으로 쓰였는지 센다. 0 이어야 한다.
const fs = require('node:fs'), path = require('node:path');
const H = require('../web/hwcore.js');
const S = require('./think_states.js');
const {buildPair, buildCycle} = require('./make_pair.js');
const Rl = require('./think_rules.js');
const root = path.resolve(__dirname, '..');
const load = f => JSON.parse(fs.readFileSync(path.join(root, f), 'utf8'));
const REF_KEYS = ['a', 'b', 'condition', 'yes', 'no'];

function isolation(c) {
  const bad = [];
  const side = id => id.slice(0, 2);
  const inputs = new Set(c.cells.filter(x => x.policy === 1).map(x => x.id));
  const okRef = (from, to) => from === 'J_' || side(to) === from || (from === 'T_' && inputs.has(to));
  for (const p of c.parts) {
    const refs = REF_KEYS.map(k => p[k]).filter(v => typeof v === 'string').concat((p.terms || []).map(t => t[0]));
    for (const r of refs) if (!okRef(side(p.id), r)) bad.push(`읽기 ${p.id} <- ${r}`);
  }
  // 받은편지함(X_in_*): 다음 값은 상대가 밝힌 포트(c.ports)만 가리킬 수 있다. 다른 기억 칸은 제 쪽에서만.
  const ports = c.ports || {};
  const other = {R_: 'T', T_: 'R'};
  for (const x of c.cells) {
    if (x.policy !== 3) continue;
    const sd = side(x.id), mailbox = /^[RT]_in_/.test(x.id);
    const ok = mailbox ? (side(x.next) === sd || (ports[other[sd]] || []).includes(x.next)) : okRef(sd, x.next);
    if (!ok) bad.push(`쓰기 ${x.id} <- ${x.next}${mailbox ? ' (밝히지 않은 포트)' : ''}`);
  }
  const act = c.outputs.find(o => o.name === '행동');
  if (!act || side(act.value) !== 'J_') bad.push(`행동 출력이 이음(J_) 밖: ${act && act.value}`);
  return bad;
}

// 쓰는 법
//   node tools/pair_check.js                          전체 검사(기본, 결과는 out/think/pair_check.json)
//   node tools/pair_check.js --out-dir <폴더>         결과 파일을 그 폴더에 쓴다(저장소 out/ 를 건드리지 않음)
//   node tools/pair_check.js --isolation <회로.json>  다른 회로의 격리 검사만(구역 접두어는 부품 id 앞 두 글자). 위반 목록을 JSON 으로 낸다.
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
  const pair = buildPair();
  out.isolation_clean = isolation(pair).length;
  const plant = (name, f) => { const c = JSON.parse(JSON.stringify(pair)); f(c); out['planted_' + name + '_caught'] = isolation(c).length > 0; };
  plant('cross_read', c => { c.parts.find(p => p.id.startsWith('R_') && p.op === 'and').a = 'T_mbc'; });
  plant('cross_write', c => { c.cells.find(x => x.id === 'T_mk').next = c.parts.find(p => p.id.startsWith('R_') && p.op === 'select').id; });
  plant('think_acts', c => { c.outputs.find(o => o.name === '행동').value = 'T_mbc'; });
  
  // 비트 대조: 실제 대국 판을 이어 붙인 입력열. 판마다 머무는 틱 수를 1~9 로 섞어 생각 도중 판이 바뀌는 경우를 만든다.
  const mk = () => ({tick: 0, cells: Object.create(null), nextCells: Object.create(null), outputs: Object.create(null)});
  const rP = H.createRunner(H.compile(pair)), rR = H.createRunner(H.compile(load('examples/connect4.json')));
  const rT = H.createRunner(H.compile(load('examples/think/think_ticks.json')));
  const oP = mk(), oR = mk(), oT = mk();
  const boards = S.realStates(300, 20261206), rand = S.xorshift(777);
  let ticks = 0, miss = {반사: 0, 후보: 0, 준비됨: 0, 행동: 0}, stale = 0, used = 0, changedMid = 0;
  for (const run of [0, 1, 2]) {
    rP.reset(); rR.reset(); rT.reset();
    let prev = null, since = 0;
    for (let i = run; i < boards.length; i += 3) {
      const v = boards[i], stay = 1 + Math.floor(rand() * 9);
      for (let t = 0; t < stay; t++) {
        const p = rP.step(v, oP).outputs, r = rR.step(v, oR).outputs, q = rT.step(v, oT).outputs;
        ticks++;
        if (p['반사'] !== r['열']) miss.반사++;
        if (p['후보'] !== q['열']) miss.후보++;
        if (p['준비됨'] !== q['준비됨']) miss.준비됨++;
        const want = (q['준비됨'] === 1 && q['열'] >= 0) ? q['열'] : r['열'];
        if (p['행동'] !== want) miss.행동++;
        const fresh = t + 1; // 이 판을 본 틱 수
        if (p['준비됨'] === 1 && p['행동'] === p['후보'] && p['후보'] !== p['반사']) used++;
        if (p['준비됨'] === 1 && fresh < 7) stale++; // 7틱이 안 됐는데 준비됨 = 지난 판 결과가 새는 것
      }
      if (stay < 7) changedMid++;
      prev = v; since = 0;
    }
  }
  Object.assign(out, {boards: boards.length, ticks, mismatch: miss, stale_ready: stale, changed_mid_think: changedMid, think_changed_action: used});
  // ---- 순환(think_cycle): 반사 -> 추론 받은편지함 ----
  const cyc = buildCycle(), cycB = buildCycle({block: true});
  out.cycle_isolation_clean = isolation(cyc).length;
  const plantC = (name, f) => { const c = JSON.parse(JSON.stringify(cyc)); f(c); out['cycle_planted_' + name + '_caught'] = isolation(c).length > 0; };
  plantC('direct_read', c => { c.parts.find(p => p.id === 'T_skip').a = 'R_port_urgent'; });       // 편지함 없이 바로 읽기
  plantC('undeclared_port', c => { c.cells.find(x => x.id === 'T_in_urgent').next = rCol(c); });   // 밝히지 않은 칸
  plantC('read_others_mailbox', c => { c.parts.find(p => p.id === 'R_port_urgent').a = 'T_in_urgent'; }); // 남의 편지함 읽기
  function rCol(c) { return c.outputs.find(o => o.name === '반사').value; }
  {
    const rC = H.createRunner(H.compile(cyc)), rB = H.createRunner(H.compile(cycB)), rPp = H.createRunner(H.compile(pair));
    const o1 = mk(), o2 = mk(), o3 = mk(), rnd2 = S.xorshift(778);
    let n = 0, missB = 0, missJ = 0, missR = 0, busyP = 0, busyC = 0, skips = 0, held = 0, ruleP = 0, ruleC = 0;
    for (const run of [0, 1, 2]) {
      rC.reset(); rB.reset(); rPp.reset();
      for (let i = run; i < boards.length; i += 3) {
        const v = boards[i], stay = 1 + Math.floor(rnd2() * 9);
        let doneP = 0, doneC = 0, lastP, lastC;
        for (let t = 0; t < stay; t++) {
          const c = rC.step(v, o1).outputs, b = rB.step(v, o2).outputs, p = rPp.step(v, o3).outputs;
          n++;
          for (const k of ['행동', '반사', '후보', '준비됨']) if (b[k] !== p[k]) { missB++; break; }
          if (c['행동'] !== ((c['준비됨'] === 1 && c['후보'] >= 0) ? c['후보'] : c['반사'])) missJ++;
          if (c['반사'] !== p['반사']) missR++;
          if (!doneP && p['준비됨'] === 1) doneP = t + 1;
          if (!doneC && c['준비됨'] === 1) doneC = t + 1;
          lastP = p['행동']; lastC = c['행동'];
        }
        if (stay >= 7) {
          held++; busyP += doneP; busyC += doneC; if (doneC < doneP) skips++;
          const want = Rl.think(v);
          if (lastP !== want) ruleP++;
          if (lastC !== want) ruleC++;
        }
      }
    }
    Object.assign(out, {cycle: {ticks: n, closed_vs_pair_mismatch: missB, join_rule_mismatch: missJ, reflex_mismatch: missR,
      boards_held_7plus: held, think_ticks_avg_pair: +(busyP / held).toFixed(3), think_ticks_avg_cycle: +(busyC / held).toFixed(3),
      boards_skipped: skips, rule_mismatch_pair: ruleP, rule_mismatch_cycle: ruleC}});
  }
  const ws = H.compile(pair);
  out.parts = pair.parts.length; out.memory_cells = pair.cells.filter(x => x.policy === 3).length;
  const outDir = outDirArg ? path.resolve(outDirArg) : path.join(root, 'out/think');
  fs.mkdirSync(outDir, {recursive: true});
  fs.writeFileSync(path.join(outDir, 'pair_check.json'), JSON.stringify(out, null, 1));
  console.log(JSON.stringify(out));
  const ok = out.isolation_clean === 0 && out.planted_cross_read_caught && out.planted_cross_write_caught && out.planted_think_acts_caught
    && Object.values(miss).every(x => x === 0) && stale === 0
    && out.cycle_isolation_clean === 0 && out.cycle_planted_direct_read_caught && out.cycle_planted_undeclared_port_caught && out.cycle_planted_read_others_mailbox_caught
    && out.cycle.closed_vs_pair_mismatch === 0 && out.cycle.join_rule_mismatch === 0 && out.cycle.reflex_mismatch === 0 && out.cycle.rule_mismatch_cycle === 0;
  process.exit(ok ? 0 : 1);
  
}
if (require.main === module) main(process.argv.slice(2));
module.exports = {isolation};
