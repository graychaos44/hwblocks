#!/usr/bin/env node
'use strict';
// 터미널 도구(tools/hw.js) 시험. 결과를 out/HW_CLI_RESULT.md 와 docs/HW_CLI_RESULT.md 에 쓴다.
// 어긋남이 하나라도 있으면 종료 코드 1.
const fs = require('node:fs'), path = require('node:path'), {runNode} = require('./hw_env.js');
const ROOT = path.join(__dirname, '..');
process.chdir(ROOT);
const H = require('../web/hwcore.js'), B = require('./block_state.js'), HWT = require('./hwt.js'), L = require('./hw_lib.js'), R = require('./hw_review.js');
const {workspace} = require('./make_library.js');
const OUT = 'out/hw_cli';
fs.mkdirSync(OUT, {recursive: true});
const HW = path.join(__dirname, 'hw.js');
const md = [];
let failures = 0;
const fail = (msg) => { failures++; console.error('실패: ' + msg); };

const bitsOf = r => r.ticks.map(t => t.bits);
function compareBits(ra, rb) {
  let mism = Math.abs(ra.ticks.length - rb.ticks.length);
  for (let i = 0; i < Math.min(ra.ticks.length, rb.ticks.length); i++) {
    for (const key of ['cells', 'nextCells', 'outputs']) {
      const a = ra.ticks[i].bits[key], b = rb.ticks[i].bits[key];
      const ka = Object.keys(a).sort(), kb = Object.keys(b).sort();
      if (JSON.stringify(ka) !== JSON.stringify(kb)) { mism++; continue; }
      for (const k of ka) if (a[k] !== b[k]) mism++;
    }
  }
  return mism;
}
const canon = o => JSON.stringify(o, function (k, v) {
  if (k === 'x' || k === 'y' || k === 'languageVersion' || k === '__pos') return undefined;
  if (k === 'extraState' && v && typeof v === 'object') return Object.fromEntries(Object.entries(v).sort(([a], [b]) => a < b ? -1 : 1));
  if (k === 'fields' && v && typeof v === 'object') return Object.fromEntries(Object.entries(v).sort(([a], [b]) => a < b ? -1 : 1).map(([a, x]) => [a, typeof x === 'boolean' ? (x ? 'TRUE' : 'FALSE') : (typeof x === 'string' && x !== '' && !isNaN(Number(x)) ? Number(x) : x)]));
  return v;
});

// ---------------------------------------------------------------- 1) 왕복
const round = [];
function roundTrip(name, state, ticks, collapse) {
  const t0 = Date.now();
  const row = {name, form: collapse ? '줄임(사용)' : '풀어쓰기'};
  const origCircuit = B.compileState(state, state.inputs || []);
  const w = HWT.write(state, {collapse});
  row.lines = w.text.split('\n').length - 1;
  const parsed = HWT.parse(w.text);
  const back = HWT.clean(parsed.state);
  const backCircuit = B.compileState(back, back.inputs || []);
  row.circuitSame = JSON.stringify(origCircuit) === JSON.stringify(backCircuit);
  const sa = H.statistics(H.compile(origCircuit)), sb = H.statistics(H.compile(backCircuit));
  row.statsSame = JSON.stringify(sa) === JSON.stringify(sb);
  row.weights = sa.weights; row.layers = sa.layers;
  const ra = L.runCircuit(origCircuit, ticks), rb = L.runCircuit(backCircuit, ticks);
  row.ticks = ticks.length;
  row.bitMismatches = compareBits(ra, rb);
  row.blocksSame = canon(state.blocks.blocks.map(b => ({...b}))) === canon(back.blocks.blocks);
  row.ms = Date.now() - t0;
  row.mismatches = (row.circuitSame ? 0 : 1) + (row.statsSame ? 0 : 1) + row.bitMismatches;
  round.push(row);
  if (row.mismatches) fail(`왕복 ${name} (${row.form}): 어긋남 ${row.mismatches}`);
}
const lib = HWT.library();
for (const it of lib.index.items) {
  const test = JSON.parse(fs.readFileSync(path.join('library', it.path.replace(/\.json$/, '.test.json')), 'utf8'));
  const ticks = test.pairs.map(p => p.input), ws = workspace(require('./lib_store.js').item(it));
  for (const collapse of [false, true]) roundTrip(it.id, ws, ticks, collapse);
}
{
  const c4 = JSON.parse(fs.readFileSync('examples/connect4_blocks.json', 'utf8'));
  for (const collapse of [false, true]) roundTrip('examples/connect4_blocks', c4, c4.inputs, collapse);
}
const totalRoundMism = round.reduce((s, r) => s + r.mismatches, 0);

// ---------------------------------------------------------------- 2) 손으로 쓴 .hwt 3개
const hand = [];
for (const [hwt, target, desc] of [
  ['examples/hwt/toggle.hwt', 'examples/toggle.json', '토글'],
  ['examples/hwt/counter.hwt', 'examples/counter.json', '카운터 상한'],
  ['examples/hwt/connect4_move.hwt', 'examples/connect4_blocks.json', '사목 한 수(라이브러리 부품 호출)']
]) {
  const a = L.compile(L.load(hwt)), t = L.compile(L.load(target));
  const ticks = Array.isArray(t.circuit.inputs) && t.circuit.inputs.length ? t.circuit.inputs : (JSON.parse(fs.readFileSync(target, 'utf8')).inputs);
  const ra = L.runCircuit(a.circuit, ticks), rb = L.runCircuit(t.circuit, ticks);
  const own = a.circuit.inputs || [];
  const row = {hwt, target, desc, ticks: ticks.length, ownTicks: own.length, ownTicksSame: JSON.stringify(own) === JSON.stringify(ticks),
    weightsHwt: H.statistics(a.program).weights, weightsTarget: H.statistics(t.program).weights, bitMismatches: compareBits(ra, rb)};
  hand.push(row);
  if (row.bitMismatches) fail(`손 예제 ${hwt}: 비트 어긋남 ${row.bitMismatches}`);
  if (!row.ownTicksSame) fail(`손 예제 ${hwt}: 파일 안의 틱이 ${target} 와 다름`);
}

// ---------------------------------------------------------------- 3) 일부러 틀린 .hwt
const bad = [];
for (const f of fs.readdirSync('examples/hwt/bad').filter(f => f.endsWith('.hwt')).sort()) {
  const file = 'examples/hwt/bad/' + f;
  const r = runNode([HW, 'check', file]);
  let j = null; try { j = JSON.parse(r.stdout); } catch (e) { /* 아래에서 실패로 센다 */ }
  const e = j && j.error;
  const ok = r.status === 1 && e && Number.isInteger(e.line) && Number.isInteger(e.col) && e.line > 0 && e.col > 0 && e.message;
  bad.push({file, rc: r.status, at: e ? `${e.line}:${e.col}` : '-', kind: e ? e.kind : '-', message: e ? e.message : (r.stdout + r.stderr).slice(0, 120), ok: !!ok});
  if (!ok) fail('틀린 .hwt ' + file + ' 가 줄:칸 오류로 거부되지 않음');
  // --표 에서도 0 이 아닌 코드와 줄:칸이 나오는지
  const t = runNode([HW, 'check', file, '--표']);
  if (t.status === 0 || !/\d+:\d+/.test(t.stdout + t.stderr)) fail('--표 오류 출력에 줄:칸이 없음: ' + file);
}

// ---------------------------------------------------------------- 4) 결함을 심은 .hwt 6종과 review
const defects = [
  ['01_안쓰는_칸', '안 쓰이는 칸', 0], ['02_범위_자르기', '범위 자르기', 0], ['03_같은_식_반복', '같은 식 반복', 0],
  ['04_처음값_범위_밖', '처음값 범위 밖', 1], ['05_상수_조건', '항상 같은 조건', 0], ['06_다음_없는_기억', '다음값 없는 기억 칸', 1],
  ['07_라이브러리_중복', '라이브러리와 같은 일', 0]
].map(([n, kind, errRc]) => {
  const file = `examples/hwt/defect/${n}.hwt`;
  const r = runNode([HW, 'review', file]);
  let j = null; try { j = JSON.parse(r.stdout); } catch (e) { /* 아래 */ }
  const hit = j && j.findings.find(f => f.kind === kind);
  const ok = !!hit && r.status === errRc && !!hit.fix;
  if (!ok) fail(`결함 ${n}: ${kind} 를 못 잡았거나 종료 코드가 ${errRc} 가 아님(rc=${r.status})`);
  return {file, kind, rc: r.status, expectedRc: errRc, at: hit ? (hit.at || '(위치 없음)') : '-', severity: hit ? hit.severity : '-', message: hit ? hit.message : '-', fix: hit ? hit.fix : '-', ok};
});

// ---------------------------------------------------------------- 5) 정상 예제 3개 + library 44개 review
const reviews = [];
const reviewTargets = [...hand.map(h => ({name: h.hwt, file: h.hwt})), ...lib.index.items.map(it => ({name: 'library/' + it.path, file: 'library/' + it.path})), {name: 'examples/connect4_blocks.json', file: 'examples/connect4_blocks.json'}];
for (const t of reviewTargets) {
  const r = R.review(L.load(t.file));
  reviews.push({name: t.name, errors: r.counts.오류, warnings: r.counts.경고, notes: r.counts.참고, kinds: [...new Set(r.findings.filter(f => f.severity === '경고').map(f => f.kind))]});
  if (r.counts.오류) fail(`정상 부품 ${t.name} 에서 review 오류 ${r.counts.오류}: ` + r.findings.filter(f => f.severity === '오류').map(f => f.message).join('; '));
}
const reviewTotals = reviews.reduce((a, r) => ({errors: a.errors + r.errors, warnings: a.warnings + r.warnings, notes: a.notes + r.notes}), {errors: 0, warnings: 0, notes: 0});

// ---------------------------------------------------------------- 6) 셸에서 실제로 돌린 명령
const shell = [];
function sh(args, expectRc = 0, note = '', env = {}) {
  const t0 = Date.now();
  const r = runNode([HW, ...args], {env: {...process.env, ...env}});
  let summary = '';
  try { const j = JSON.parse(r.stdout); summary = summarizeJson(j); } catch (e) { summary = (r.stdout + r.stderr).split('\n').slice(0, 2).join(' / '); }
  const ok = r.status === expectRc;
  shell.push({cmd: (Object.keys(env).length ? Object.entries(env).map(([k, v]) => k + '=' + v + ' ').join('') : '') + 'node tools/hw.js ' + args.join(' '), rc: r.status, expectRc, summary: summary.slice(0, 200), ms: Date.now() - t0, note});
  if (!ok) fail(`셸 명령 rc 가 ${expectRc} 가 아님: ${args.join(' ')} (rc=${r.status})`);
  return r;
}
function summarizeJson(j) {
  switch (j.command) {
    case 'check': return j.ok ? `통과 가중치 ${j.stats.weights} 연산 ${j.stats.ops} 층 ${j.stats.layers} 자르기 ${j.stats.clippedConnections}` : `실패 ${j.error.line || ''}:${j.error.col || ''} ${j.error.message}`;
    case 'run': return `${j.tickCount}틱, 마지막 출력 ${JSON.stringify(j.ticks[j.ticks.length - 1].outputs)}`;
    case 'export': return `${j.ok ? '내보냄' : '실패'} ${j.out} ${j.bytes}바이트, 파이썬 어긋남 ${j.python.mismatches}${j.opt && j.opt.cse ? `, cse 연산 ${j.opt.cse.ops_before}->${j.opt.cse.ops_after}` : ''}`;
    case 'verify': return j.skipped ? '건너뜀 ' + j.reason : `${j.ticks}틱 hwrun 어긋남 ${j.mismatches}`;
    case 'review': return `오류 ${j.counts.오류} 경고 ${j.counts.경고} 참고 ${j.counts.참고}`;
    case 'convert': return `${j.from} -> ${j.to} ${j.bytes}바이트`;
    case 'build': return `통과 ${j.counts.통과} 실패 ${j.counts.실패} 건너뜀 ${j.counts.건너뜀}: ` + j.steps.map(s => `${s.step}=${s.status}`).join(' ');
    case 'lib': return j.items ? `${j.count}개 부품` : `${j.name}`;
    default: return JSON.stringify(j).slice(0, 120);
  }
}
sh(['lib', '목록'], 0);
sh(['lib', '보기', 'connect4_move'], 0);
sh(['adapters'], 0);
sh(['presets'], 0);
sh(['check', 'examples/hwt/counter.hwt']);
sh(['run', 'examples/hwt/toggle.hwt', '--ticks', '6']);
sh(['run', 'examples/hwt/counter.hwt', '--inputs', '[[1],[2],[3]]']);
sh(['review', 'examples/hwt/counter.hwt']);
sh(['export', 'examples/hwt/counter.hwt', '-o', OUT + '/counter.hwc', '--opt', 'cse,incr,table']);
sh(['verify', 'examples/hwt/connect4_move.hwt']);
sh(['verify', 'examples/hwt/counter.hwt'], 0, 'hwrun 있음');
sh(['verify', 'examples/hwt/counter.hwt'], 0, 'hwrun 없을 때: 건너뜀 표시', {HW_HWRUN: '/nonexistent/hwrun'});
sh(['convert', 'examples/connect4_blocks.json', '-o', OUT + '/c4.hwt']);
sh(['convert', OUT + '/c4.hwt', '-o', OUT + '/c4.blocks.json']);
sh(['convert', OUT + '/c4.blocks.json', '-o', OUT + '/c4.circuit.json', '--to', 'circuit']);
sh(['build', 'examples/hwt/counter.hwt', '-o', OUT + '/build_counter.hwc'], 0, '정상');
sh(['build', 'examples/hwt/defect/04_처음값_범위_밖.hwt', '-o', OUT + '/build_bad.hwc'], 1, '실패(앞 단계 실패면 뒤 단계 건너뜀)');
sh(['check', 'examples/hwt/bad/01_괄호_안_닫힘.hwt'], 1, '문법 오류');
sh(['frobnicate'], 2, '모르는 명령');
sh(['run', 'examples/hwt/counter.hwt', '--표', '--ticks', '4'].filter(Boolean), 0, '--표');
// build 정상/실패 단계 확인
{
  const ok = JSON.parse(runNode([HW, 'build', 'examples/hwt/counter.hwt', '-o', OUT + '/build_counter.hwc']).stdout);
  const ng = JSON.parse(runNode([HW, 'build', 'examples/hwt/defect/04_처음값_범위_밖.hwt', '-o', OUT + '/build_bad.hwc']).stdout);
  // hwrun 이 없으면 verify 하나만 건너뜀이 맞다(hw.js 약속). 그 밖의 건너뜀·실패는 실패다.
  const vSkip = ok.steps.find(s => s.step === 'verify' && s.status === '건너뜀');
  const okCounts = ok.counts.통과 === 5 || (vSkip && ok.counts.통과 === 4 && ok.counts.건너뜀 === 1 && ok.counts.실패 === 0);
  if (!okCounts) fail('정상 build 가 5단계 모두 통과하지 않음: ' + JSON.stringify(ok.counts));
  if (vSkip) console.log('참고: hwrun 이 없어 build 의 verify 는 건너뜀(HW_HWRUN 으로 알려 주면 5단계 모두 돈다)');
  if (!(ng.counts.실패 === 1 && ng.counts.건너뜀 >= 3 && ng.steps[0].status === '실패')) fail('실패 build 가 첫 단계 실패 + 뒤 단계 건너뜀이 아님: ' + JSON.stringify(ng.counts));
  shell.buildSteps = {ok: ok.steps.map(s => `${s.step}=${s.status}`).join(' '), ng: ng.steps.map(s => `${s.step}=${s.status}`).join(' ')};
}
// 변환 산출물의 회로가 원본과 같은지(셸 경로)
{
  const a = fs.readFileSync(OUT + '/c4.circuit.json', 'utf8');
  const orig = JSON.stringify(B.compileState(JSON.parse(fs.readFileSync('examples/connect4_blocks.json', 'utf8')), JSON.parse(fs.readFileSync('examples/connect4_blocks.json', 'utf8')).inputs), null, 2) + '\n';
  shell.c4Same = a === orig;
  if (!shell.c4Same) fail('셸 convert 왕복 회로가 원본과 다름');
}
const hwrunInfo = L.hwrunPath();
const skipRow = shell.find(s => s.cmd.startsWith('HW_HWRUN=')); if (!skipRow || !/건너뜀/.test(skipRow.summary)) fail('hwrun 없을 때 verify 가 건너뜀으로 표시되지 않음');
const verifyRow = shell.find(s => s.cmd.includes(' verify '));
if (verifyRow && /건너뜀/.test(verifyRow.summary)) console.error('참고: hwrun 이 없어 verify 는 건너뜀 표시');

// ---------------------------------------------------------------- 7) 블록 22종 예제
const all22 = {};
{
  const text1 = fs.readFileSync('examples/hwt/all22.hwt', 'utf8');
  const st1 = HWT.clean(HWT.parse(text1).state);
  const types = new Set();
  const walkAll = b => { if (!b || typeof b !== 'object') return; types.add(b.type); for (const io of Object.values(b.inputs || {})) walkAll(io.block); if (b.next) walkAll(b.next.block); for (const d of b.extraState?.definitions || []) walkAll(d); if (b.extraState?.setup) walkAll(b.extraState.setup); };
  st1.blocks.blocks.forEach(walkAll);
  const want = ['hw_arg', 'hw_arithmetic', 'hw_call', 'hw_cell', 'hw_decision', 'hw_direction', 'hw_fold', 'hw_function', 'hw_get', 'hw_group', 'hw_input', 'hw_integer', 'hw_lane', 'hw_let', 'hw_loop', 'hw_many', 'hw_memory', 'hw_number', 'hw_output', 'hw_port', 'hw_table', 'hw_vector'];
  all22.missing = want.filter(t => !types.has(t));
  all22.types = types.size;
  const text2 = HWT.write(st1).text, st2 = HWT.clean(HWT.parse(text2).state), text3 = HWT.write(st2).text;
  const c1 = B.compileState(st1, st1.inputs || []), c2 = B.compileState(st2, st2.inputs || []);
  all22.circuitSame = JSON.stringify(c1) === JSON.stringify(c2);
  all22.textStable = text2 === text3;
  all22.blocksSame = canon(st1.blocks.blocks) === canon(st2.blocks.blocks);
  all22.bitMismatches = compareBits(L.runCircuit(c1, c1.inputs), L.runCircuit(c2, c2.inputs));
  all22.ticks = c1.inputs.length; all22.outputs = c1.outputs.length;
  if (all22.missing.length) fail('all22.hwt 에 빠진 블록: ' + all22.missing.join(','));
  if (!all22.circuitSame || !all22.textStable || !all22.blocksSame || all22.bitMismatches) fail('all22 왕복 어긋남: ' + JSON.stringify(all22));
}

// ---------------------------------------------------------------- 7b) lib 보기 의 쓰는 법이 실제로 컴파일되는가
const usage = {ok: 0, bad: []};
{
  const {usageHwt} = require('./hw.js');
  for (const it of lib.index.items) {
    try {
      const parsed = HWT.parse(usageHwt(it)), c = B.compileState(HWT.clean(parsed.state), []);
      // 부품 몸체 안에서 조건이 막아 줘서 범위 안임이 증명된 자르기(의도된 포화, 예: explore_shake_delay 의 d-1)는 사용자가 쓴 자동 변환이 아니다. check 가 증명됨으로 표시하는 것과 같은 기준.
      const proofs = L.clipProofs(L.compile({kind: 'blocks', file: it.id, state: HWT.clean(parsed.state)}));
      let clipAt = 0;
      const open = c.adapters.filter(a => !(a.kind === '범위 자르기' && proofs[clipAt++]));
      if (open.length) throw new Error('자동 변환이 끼어듦');
      usage.ok++;
    } catch (e) { usage.bad.push(it.id + ': ' + e.message); fail('lib 보기 쓰는 법이 컴파일되지 않음 ' + it.id + ': ' + e.message); }
  }
}

// ---------------------------------------------------------------- 8) 낮은 단계 회로 JSON -> .hwt -> 회로 (참고용)
const lowRows = [];
for (const name of ['toggle', 'counter', 'counter_full', 'table', 'duel', 'duel_env', 'duel_approx', 'connect4']) {
  const row = {name, ok: false, note: ''};
  try {
    const orig = JSON.parse(fs.readFileSync(`examples/${name}.json`, 'utf8'));
    const ws = {}; B.fromCircuit(ws, orig);
    const text = HWT.write(ws.state).text;
    const back = HWT.clean(HWT.parse(text).state), c2 = B.compileState(back, []);
    const p1 = H.compile(orig), p2 = H.compile(c2);
    const inCells = p1.cells.filter(c => c.policy === 1);
    const named = (orig.inputs || []).map(r => Object.fromEntries(inCells.map((c, i) => [c.name, r[i]])));
    const r1 = L.runCircuit(orig, named), r2 = L.runCircuit(c2, named);
    row.ticks = named.length; row.bitMismatches = compareBits(r1, r2);
    row.weights = [H.statistics(p1).weights, H.statistics(p2).weights];
    row.ok = row.bitMismatches === 0;
  } catch (e) { row.note = e.message.slice(0, 100); }
  lowRows.push(row);
}
const lowBad = lowRows.filter(r => !r.ok).length;

// ---------------------------------------------------------------- 결과 문서
const roundFull = round.filter(r => r.form === '풀어쓰기'), roundShort = round.filter(r => r.form !== '풀어쓰기');
const blocksSame = round.filter(r => r.blocksSame).length;
md.push('# 터미널 도구(hw.js) 시험 결과', '');
md.push(`실행 날짜: ${new Date().toISOString().replace('T', ' ').slice(0, 19)} UTC · Node ${process.version} · hwrun: ${hwrunInfo.path || '없음'}`, '');
md.push('명령: `node tools/hw_cli_check.js` (tools/check_all.sh 에 한 항목으로 들어 있음)', '');
md.push(`**결과: 어긋남 ${failures === 0 ? 0 : failures + '건 이상'}** (왕복 어긋남 ${totalRoundMism}, 손 예제 비트 어긋남 ${hand.reduce((s, h) => s + h.bitMismatches, 0)}, 틀린 .hwt 거부 ${bad.filter(b => b.ok).length}/${bad.length}, 결함 review ${defects.filter(d => d.ok).length}/${defects.length}(6종+덤 1), 정상 review 오류 ${reviewTotals.errors})`, '');

md.push('## 1. 왕복: 블록 JSON -> .hwt -> 블록 JSON', '');
md.push(`library ${lib.index.items.length}개 정의(\`make_library.js\` 의 \`workspace\`)와 \`examples/connect4_blocks.json\` 을 두 가지 글 모양으로 돌렸습니다. 풀어쓰기는 정의를 줄이지 않고 모두 글로 쓴 것이고, 줄임은 라이브러리 정의와 똑같은 함수를 \`사용 id\` 한 줄로 쓴 것입니다.`, '');
md.push('각 줄은 (a) compileState 가 낸 회로 JSON 이 글자 그대로 같은가, (b) hwcore 통계가 같은가, (c) 입력 틱으로 run 한 f32 비트(H.hex)의 틀린 개수를 셉니다. library 는 `library/*.test.json` 의 입력 쌍(32~64틱), connect4_blocks 는 파일의 40틱을 썼습니다.', '');
md.push('| 부품 | 모양 | 글 줄 수 | 가중치 | 층 | 틱 | 회로 JSON 같음 | 통계 같음 | 비트 어긋남 |', '|---|---|---:|---:|---:|---:|---|---|---:|');
for (const r of round) md.push(`| ${r.name} | ${r.form} | ${r.lines} | ${r.weights} | ${r.layers} | ${r.ticks} | ${r.circuitSame ? '같음' : '**다름**'} | ${r.statsSame ? '같음' : '**다름**'} | ${r.bitMismatches} |`);
md.push('', `합계: ${round.length}건(45 부품 x 2 모양) 어긋남 **${totalRoundMism}**. 참고로 블록 JSON 구조(x, y 와 languageVersion 제외, 숫자·문자 표기 같게 본 비교)까지 같은 것은 ${blocksSame}/${round.length}건입니다. 입력 칸 순서를 정하는 입력 키 순서는 \`순서="A,B,C"\` 꼬리표로 보존합니다.`, '');

md.push('## 2. 손으로 쓴 .hwt 예제 3개', '');
md.push('| 예제 | 대응하는 기존 회로 | 틱 | 파일 안 틱 = 대응 회로 틱 | 가중치(글/기존) | run 비트 어긋남 |', '|---|---|---:|---|---|---:|');
for (const h of hand) md.push(`| ${h.hwt} (${h.desc}) | ${h.target} | ${h.ticks} | ${h.ownTicksSame ? '같음' : '다름'} | ${h.weightsHwt} / ${h.weightsTarget} | ${h.bitMismatches} |`);
md.push('', '비트 대조는 칸 이름·출력 이름 목록이 같은지와 매 틱 현재 칸·다음 칸·출력의 f32 비트를 모두 봅니다.', '');

md.push('## 3. 일부러 틀린 .hwt', '');
md.push(`\`node tools/hw.js check <파일>\` 이 종료 코드 1 과 줄:칸이 든 오류를 내는지, \`--표\` 에서도 줄:칸이 나오는지 봅니다. ${bad.length}종.`, '');
md.push('| 파일 | rc | 줄:칸 | 종류 | 메시지 |', '|---|---:|---|---|---|');
for (const b of bad) md.push(`| ${path.basename(b.file)} | ${b.rc} | ${b.at} | ${b.kind} | ${b.message.replace(/\|/g, '/')} |`);
md.push('');

md.push('## 4. 결함을 심은 .hwt 6종(+ 덤 1종)과 review', '');
md.push('| 파일 | 심은 결함 | review rc | 심각도 | 위치 | 메시지 | 고치는 법 |', '|---|---|---:|---|---|---|---|');
for (const d of defects) md.push(`| ${path.basename(d.file)} | ${d.kind} | ${d.rc} | ${d.severity} | ${d.at} | ${d.message.replace(/\|/g, '/')} | ${d.fix.replace(/\|/g, '/')} |`);
md.push('', '오류가 나와야 하는 두 종(처음값 범위 밖, 다음값 없는 기억 칸)은 rc 1, 나머지 넷은 경고로 잡고 rc 0 입니다. 07 은 요구한 6종 밖의 덤으로, 라이브러리 abs 를 손으로 다시 짠 함수를 시험 쌍 대조로 잡습니다.', '');

md.push(`## 5. 정상 예제 3개 + library ${lib.index.items.length}개 + connect4_blocks 의 review`, '');
md.push(`오류 합계 **${reviewTotals.errors}** · 경고 합계 ${reviewTotals.warnings}건 · 참고 합계 ${reviewTotals.notes}건 (같은 자리 같은 종류는 한 건으로 묶은 개수).`, '');
md.push('| 대상 | 오류 | 경고 | 참고 | 경고 종류 |', '|---|---:|---:|---:|---|');
for (const r of reviews) md.push(`| ${r.name} | ${r.errors} | ${r.warnings} | ${r.notes} | ${r.kinds.join(', ')} |`);
md.push('');

md.push('## 6. 셸에서 실제로 돌린 명령', '');
md.push('| 명령 | rc | 기대 rc | 결과 | 비고 |', '|---|---:|---:|---|---|');
for (const s of shell) md.push(`| \`${s.cmd}\` | ${s.rc} | ${s.expectRc} | ${s.summary.replace(/\|/g, '/')} | ${s.note} |`);
md.push('', `build 정상 단계: ${shell.buildSteps.ok}`, '', `build 실패 단계: ${shell.buildSteps.ng}`, '', `셸 convert 로 만든 회로 JSON 이 원본과 글자 그대로 같은가: ${shell.c4Same ? '같음' : '다름'}`, '');


md.push('## 7. 블록 22종을 모두 쓴 예제 (examples/hwt/all22.hwt)', '');
md.push(`블록 종류 ${all22.types}종 사용(빠진 것: ${all22.missing.length ? all22.missing.join(', ') : '없음'}). .hwt -> 블록 JSON -> .hwt -> 블록 JSON 을 돌렸습니다.`, '');
md.push('| 시험 | 결과 |', '|---|---|', `| 회로 JSON 글자 그대로 같음 | ${all22.circuitSame ? '같음' : '다름'} |`, `| 글을 두 번 써도 같음(안정) | ${all22.textStable ? '같음' : '다름'} |`, `| 블록 JSON 구조 같음 | ${all22.blocksSame ? '같음' : '다름'} |`, `| run ${all22.ticks}틱 x 출력 ${all22.outputs}개 비트 어긋남 | ${all22.bitMismatches} |`, '');

md.push('## 7b. `lib 보기` 의 쓰는 법', '', `library ${lib.index.items.length}개 부품마다 \`lib 보기\` 가 보여 주는 \`사용 id\` + 입력 칸 + \`호출\` 글을 그대로 컴파일했습니다: ${usage.ok}/${lib.index.items.length} 통과(자동 변환 끼어듦 없음).`, '');
md.push('## 8. 참고: 낮은 단계 회로 JSON -> .hwt -> 회로', '');
md.push('`examples/*.json`(낮은 단계 회로)를 `fromCircuit` 으로 블록으로 펼쳐 .hwt 로 쓰고 다시 컴파일해, 입력 칸 이름으로 준 입력 틱의 출력 비트를 원본과 대조합니다. 요구 사항 밖의 참고 시험이며 어긋남 합계에 넣지 않습니다.', '');
md.push('| 예제 | 틱 | 가중치(원본/글 거침) | 비트 어긋남 | 비고 |', '|---|---:|---|---:|---|');
for (const r of lowRows) md.push(`| ${r.name} | ${r.ticks ?? '-'} | ${r.weights ? r.weights.join(' / ') : '-'} | ${r.bitMismatches ?? '-'} | ${r.ok ? '같음' : '**다름** ' + r.note} |`);
md.push('');

fs.mkdirSync('out', {recursive: true});
const text = md.join('\n') + '\n';
fs.writeFileSync('out/HW_CLI_RESULT.md', text);
fs.writeFileSync('docs/HW_CLI_RESULT.md', text);
fs.writeFileSync('out/hw_cli.summary.json', JSON.stringify({failures, roundMismatches: totalRoundMism, roundCases: round.length, handMismatches: hand.reduce((s, h) => s + h.bitMismatches, 0), bad: bad.length, badRejected: bad.filter(b => b.ok).length, defects: defects.length, defectsCaught: defects.filter(d => d.ok).length, reviewErrors: reviewTotals.errors, reviewWarnings: reviewTotals.warnings, reviewNotes: reviewTotals.notes, shellCommands: shell.length}, null, 2) + '\n');
console.log(`hw_cli_check: 왕복 ${round.length}건 어긋남 ${totalRoundMism}, 손 예제 ${hand.length}개, 틀린 .hwt ${bad.filter(b => b.ok).length}/${bad.length}, 결함 ${defects.filter(d => d.ok).length}/${defects.length}, review 오류 ${reviewTotals.errors}/경고 ${reviewTotals.warnings}, 셸 ${shell.length}개, 실패 ${failures}`);
process.exitCode = failures ? 1 : 0;
