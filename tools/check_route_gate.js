'use strict';
// 라우터 관문 시나리오 시험(시제품). 사용자가 쓰는 진입점 node tools/hw.js 로만 부른다.
// node tools/check_route_gate.js <작업폴더> [원본 저장소(불필요 경우 대조용)] [프레임] [판 시작]
// 각 경우: 판정, 이유, 쓰인 파일, 원본 보존(해시) 을 남긴다. 결과: <작업폴더>/RESULT_gate.json
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const W = require('./route_test_dir.js')(process.argv[2], 'out/route_gate');
const ORIG = process.argv[3] || null;
const FRAMES = process.argv[4], STARTS = process.argv[5];
const EX = path.join(ROOT, 'examples/chunks');


function hw(args, env = {}, root = ROOT) {
  const r = cp.spawnSync('node', [path.join(root, 'tools/hw.js'), ...args], {encoding: 'utf8', maxBuffer: 1 << 28, env: {...process.env, ...env}, timeout: 900000});
  let j; try { j = JSON.parse(r.stdout); } catch (e) { j = {parseError: (r.stdout + r.stderr).slice(0, 400)}; }
  j._rc = r.status; return j;
}
function snap(dir) {
  const o = {};
  for (const f of fs.readdirSync(dir).sort()) { const p = path.join(dir, f); if (fs.statSync(p).isFile()) o[f] = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex').slice(0, 16); }
  return o;
}
function setup(name, mutate) {
  const d = path.join(W, name); fs.mkdirSync(d, {recursive: true});
  for (const f of fs.readdirSync(EX)) fs.copyFileSync(path.join(EX, f), path.join(d, f));
  const mf = path.join(d, 'tile8.hwm.json');
  if (mutate) { const m = JSON.parse(fs.readFileSync(mf, 'utf8')); mutate(m, d); fs.writeFileSync(mf, JSON.stringify(m, null, 2)); }
  return {d, mf};
}
const cases = [];
function rec(name, pass, info) { cases.push({case: name, pass: !!pass, ...info}); console.log(`${pass ? '통과' : '실패'}  ${name}  ${info.verdict || ''}  ${info.why ? String(info.why).slice(0, 110) : ''}`); }
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const added = (a, b) => Object.keys(b).filter(k => !(k in a));
const changed = (a, b) => Object.keys(a).filter(k => k in b && a[k] !== b[k]);

// 1. 열기만 (check·review·verify): 쓰기 없음
{
  const {d, mf} = setup('1_open_only');
  const s0 = snap(d);
  const rs = ['check', 'review', 'verify'].map(c => [c, hw([c, mf])]);
  const s1 = snap(d);
  rec('1 열기만(check·review·verify)', rs.every(([, r]) => r.ok && r.router && r.router.wrote === false) && same(s0, s1),
    {verdict: rs.map(([c, r]) => `${c}:${r.ok}`).join(' '), why: `파일 변화 없음 ${same(s0, s1)}, 부착 상태 ${rs[0][1].router && rs[0][1].router.attached}, 연결 ${rs[0][1].plan && rs[0][1].plan.connections}`, files_added: added(s0, s1)});
}
// 2. 라우터 불필요: 평범한 모델은 원래 경로 그대로(원본 저장소 hw.js 와 결과 같음)
{
  const d = path.join(W, '2_plain'); fs.mkdirSync(d);
  const f = path.join(d, 'toggle.hwt'); fs.copyFileSync(path.join(ROOT, 'examples/hwt/toggle.hwt'), f);
  const s0 = snap(d);
  const norm = r => JSON.parse(JSON.stringify(r).split(ROOT).join('<ROOT>').split(ORIG || '\u0000').join('<ROOT>'));
  const outs = [];
  for (const args of [['check', f], ['review', f], ['run', f], ['verify', f], ['build', f, '-o', path.join(W, '2_plain_out/a.hwc')]]) {
    const mine = hw(args);
    const theirs = ORIG ? hw(args.map(a => a.endsWith('a.hwc') ? path.join(W, '2_plain_out/b.hwc') : a), {}, ORIG) : null;
    const a = norm(mine), b = theirs ? norm(theirs) : null;
    if (b) { delete a._rc; delete b._rc; if (a.out) a.out = '<OUT>'; if (b.out) b.out = '<OUT>'; for (const s of [...(a.steps || []), ...(b.steps || [])]) if (s.out) s.out = '<OUT>'; }
    outs.push({cmd: args[0], ok: mine.ok, router: mine.router || null, same_as_original: b ? same(a, b) : '원본 없음'});
  }
  const s1 = snap(d);
  rec('2 라우터 불필요(평범한 .hwt)', outs.every(o => o.router === null && o.same_as_original === true) && same(s0, s1),
    {verdict: '원래 경로', why: outs.map(o => `${o.cmd}:원본과 같음=${o.same_as_original}`).join(' '), files_added: added(s0, s1)});
}
// 3. 정상 부착(64구역·256구역), 다시 build 해도 중복 부착 없음, run
const attachedHash = {};
for (const [name, tile] of [['3a 정상 부착 64구역', [8, 8]], ['3b 정상 부착 256구역', [4, 4]]]) {
  const {d, mf} = setup(name.slice(0, 2) + '_attach', m => { m.groups['구역'].tile = tile; });
  const s0 = snap(d);
  const b1 = hw(['build', mf]);
  const s1 = snap(d);
  const b2 = hw(['build', mf]);
  const s2 = snap(d);
  const c = hw(['check', mf]);
  const r = FRAMES ? hw(['run', mf, '--frames', FRAMES, '--starts', STARTS, '--workers', '2']) : {ok: true, bits_hash: '(프레임 없음)'};
  attachedHash[tile[0]] = r.bits_hash;
  const onlyRecord = same(added(s0, s1), ['tile8.hwm.json.route.json']) && changed(s0, s1).length === 0;
  rec(name, b1.ok && b1.router.verdict === '부착' && b2.router.verdict === '이미 부착됨' && b2.router.wrote === false && same(s1, s2) && onlyRecord && c.router.attached === '부착됨' && r.ok,
    {verdict: `${b1.router.verdict} -> ${b2.router.verdict}`, why: `연결 ${b1.router.connections}, 단계 ${b1.steps.map(s => s.step + ':' + s.status).join(' ')}, 새 파일 ${added(s0, s1)}, 원본 변경 ${changed(s0, s1)}, run ${r.ok} ${r.bits_hash}`});
}
// 4. 입력 오류: 부착·부분 변경 없이 덩어리·포트·예상·실제를 알린다
const relay = '제목 "전달"\n출력 b = 입력(a0, 최소=0, 최대=1, 정수=참)\n';
const bad = [
  ['4a 포트 입력 수', (m, d) => { fs.writeFileSync(path.join(d, 'region64.hwt'), '제목 "고정 64"\n출력 개수 = 가중합(' + Array.from({length: 64}, (_, i) => `입력(c${i}, 정수=참)`).join(', ') + ')\n'); m.kinds['구역합'].circuit = 'region64.hwt'; m.groups['구역'].tile = [4, 4]; }, '포트'],
  ['4b 없는 포트', m => { m.wires[0].to = '칸.m'; }, '포트'],
  ['4c 중복 연결', m => { m.wires.push({...m.wires[0]}); }, '중복 연결'],
  ['4d 같은 틱 순환', (m, d) => { fs.writeFileSync(path.join(d, 'relay.hwt'), relay); m.kinds['전달'] = {circuit: 'relay.hwt'}; m.groups['가'] = {kind: '전달', over: '화면', tile: [8, 8]}; m.groups['나'] = {kind: '전달', over: '화면', tile: [8, 8]};
      m.wires.push({rule: 'neighbor', from: '가.b', to: '나.a', radius: 0, pad: 0, timing: 'now'}, {rule: 'neighbor', from: '나.b', to: '가.a', radius: 0, pad: 0, timing: 'now'}); }, '순환'],
  ['4e 원천 범위', m => { m.sources['화면'].max = 255; }, '범위'],
  ['4f 바깥 채움값', m => { m.wires[0].pad = 2; }, '범위'],
  ['4g 모양(나누어떨어지지 않음)', m => { m.groups['구역'].tile = [5, 5]; }, '모양'],
  ['4h 없는 출력', m => { m.wires[1].from = '칸.없음'; }, '포트'],
  ['4i 틀 입력 수 결정 불가', m => { m.wires.splice(1, 1); }, '결정 불가'],
  ['4j 이웃 단위 불일치 결정 불가', m => { m.wires[1].rule = 'neighbor'; m.wires[1].radius = 0; }, '결정 불가'],
  ['4k 아직 없는 규칙', m => { m.wires[1].rule = 'teleport'; }, '규칙'],
  // 예전 4k 의 연결(칸.위협 -> 구역.c 를 broadcast 로): 이제 알리기는 지원하지만 하위 -> 상위 방향이라 따로 막는다
  ['4o 알리기 방향 잘못(하위->상위)', m => { m.wires[1].rule = 'broadcast'; }, '방향'],
  ['4l 덩어리 회로 컴파일 오류', (m, d) => { fs.appendFileSync(path.join(d, 'cell.hwt'), '\n정하기 = = \n'); }, '회로'],
];
for (const [name, mut, kind] of bad) {
  const {d, mf} = setup(name.slice(0, 2) + '_bad', mut);
  const s0 = snap(d);
  const b = hw(['build', mf]);
  const s1 = snap(d);
  const f = (b.findings || []).find(x => x.kind === kind) || (b.steps && b.steps[0] && (b.steps[0].findings || []).find(x => x.kind === kind));
  rec(name, b.ok === false && b.router && b.router.verdict === '입력 오류' && b.router.wrote === false && same(s0, s1) && !!f,
    {verdict: b.router && b.router.verdict, why: f ? `[${f.kind}] ${f.at} ${f.message}` : JSON.stringify(b.findings || b).slice(0, 200), fix: f && f.fix, files_added: added(s0, s1)});
}
// 4m 형식 표시 없는 덩어리 구조, 4n 평범한 모델에 라우팅 요청: 결정 불가, 원래 경로로 대신 돌리지 않음
{
  const d = path.join(W, '4m_unmarked'); fs.mkdirSync(d);
  const m = JSON.parse(fs.readFileSync(path.join(EX, 'tile8.hwm.json'), 'utf8')); delete m.format;
  fs.writeFileSync(path.join(d, 'model.json'), JSON.stringify(m)); for (const f of ['cell.hwt', 'region.tpl.hwt']) fs.copyFileSync(path.join(EX, f), path.join(d, f));
  const s0 = snap(d); const b = hw(['build', path.join(d, 'model.json')]); const s1 = snap(d);
  rec('4m 형식 표시 없음(결정 불가)', b.ok === false && b.router.decision === '결정 불가' && same(s0, s1), {verdict: b.router.decision, why: b.router.why, fix: b.findings[0].fix});
  const d2 = path.join(W, '4n_plain_route'); fs.mkdirSync(d2);
  const f2 = path.join(d2, 'toggle.hwt'); fs.copyFileSync(path.join(ROOT, 'examples/hwt/toggle.hwt'), f2);
  const s2 = snap(d2); const b2 = hw(['build', f2, '--route', '-o', path.join(d2, 'x.hwc')]); const r2 = hw(['run', f2, '--route']); const s3 = snap(d2);
  rec('4n 평범한 모델에 라우팅 요청(숨기지 않음)', b2.ok === false && r2.ok === false && b2.router.decision === '결정 불가' && same(s2, s3) && !fs.existsSync(path.join(d2, 'x.hwc')),
    {verdict: b2.router.decision, why: b2.router.why, files_added: added(s2, s3)});
}
// 5. 검증 누락: 필수 단계가 건너뛰어지면 '검증 미완료' 로 막는다. 기존 build 는 같은 상황에서 ok=true
{
  const {d, mf} = setup('5a_skip');
  const tmp = fs.mkdtempSync(path.join(W, 'emit-'));
  cp.spawnSync(path.join(ROOT, 'rust/hwroute/target/release/hwroute'), ['plan', mf, '--emit', tmp]);
  const orig = hw(['build', path.join(tmp, '칸.hwt'), '-o', path.join(tmp, 'x.hwc')], {HW_HWRUN: '/nonexistent/hwrun'});
  fs.rmSync(tmp, {recursive: true, force: true});
  const s0 = snap(d);
  const b = hw(['build', mf], {HW_HWRUN: '/nonexistent/hwrun'});
  const s1 = snap(d);
  const v = b.steps.find(s => s.step === 'verify');
  rec('5a 검증 누락(hwrun 없음, 새 모델)', b.ok === false && b.router.verdict === '검증 미완료' && !fs.existsSync(mf + '.route.json') && same(s0, s1),
    {verdict: b.router.verdict, why: `${b.router.why} / 같은 상황 기존 build: ok=${orig.ok}, verify=${(orig.steps.find(s => s.step === 'verify') || {}).status}`, verify_step: v && v.status});
}
{
  const {d, mf} = setup('5b_skip_keep');
  const b0 = hw(['build', mf]);
  const r0 = fs.readFileSync(mf + '.route.json');
  const s0 = snap(d);
  const b = hw(['build', mf], {HW_HWRUN: '/nonexistent/hwrun'});
  const b2 = hw(['build', mf], {HW_HWROUTE: '/nonexistent/hwroute'});
  const s1 = snap(d);
  const r = FRAMES ? hw(['run', mf, '--frames', FRAMES, '--starts', STARTS]) : {ok: true};
  rec('5b 검증 누락 뒤 직전 정상 부착 유지', b0.ok && b.router.verdict === '검증 미완료' && b2.ok === false && b2.router.verdict === '검증 미완료' && b2.router.wrote === false && same(s0, s1) && Buffer.compare(r0, fs.readFileSync(mf + '.route.json')) === 0 && r.ok,
    {verdict: `${b0.router.verdict} -> ${b.router.verdict} / hwroute 없음: ${b2.router.verdict}`, why: `부착 기록 바이트 그대로 ${Buffer.compare(r0, fs.readFileSync(mf + '.route.json')) === 0}, 직전 기록으로 run ${r.ok}`});
}
// 6. 구조 변경: 예전 통과 기록에 기대지 않는다
{
  const {d, mf} = setup('6_change');
  hw(['build', mf]);
  const m = JSON.parse(fs.readFileSync(mf, 'utf8')); m.groups['구역'].tile = [4, 4]; fs.writeFileSync(mf, JSON.stringify(m, null, 2));
  const r1 = FRAMES ? hw(['run', mf, '--frames', FRAMES, '--starts', STARTS]) : {ok: false, error: '(프레임 없음)'};
  const c1 = hw(['check', mf]);
  const b = hw(['build', mf]);
  const r2 = FRAMES ? hw(['run', mf, '--frames', FRAMES, '--starts', STARTS]) : {ok: true};
  fs.appendFileSync(path.join(d, 'cell.hwt'), '\n# 주석 한 줄\n');                  // 덩어리 회로만 바뀌어도 다시 검사
  const r3 = FRAMES ? hw(['run', mf, '--frames', FRAMES, '--starts', STARTS]) : {ok: false};
  rec('6 구조 변경 뒤 재검사', r1.ok === false && c1.router.attached === '낡음(구조 바뀜)' && b.ok && b.router.verdict.startsWith('다시 부착') && r2.ok && r2.bits_hash === attachedHash[4] && r3.ok === false,
    {verdict: `run 막음 -> ${b.router.verdict} -> 회로 바꾸면 다시 막음`, why: `${r1.error} / 다시 부착 뒤 비트 해시 ${r2.bits_hash} (256구역 정상 부착과 같음 ${r2.bits_hash === attachedHash[4]}) / ${r3.error}`});
}
// 7. 실패 후 원본·직전 정상 상태 보존
{
  const {d, mf} = setup('7_fail_keep');
  hw(['build', mf]);
  const good = fs.readFileSync(mf, 'utf8'), recBytes = fs.readFileSync(mf + '.route.json');
  const m = JSON.parse(good); m.wires[0].to = '칸.m'; fs.writeFileSync(mf, JSON.stringify(m, null, 2));
  const s0 = snap(d);
  const b = hw(['build', mf]);
  const s1 = snap(d);
  const r1 = FRAMES ? hw(['run', mf, '--frames', FRAMES, '--starts', STARTS]) : {ok: false};
  fs.writeFileSync(mf, good);
  const r2 = FRAMES ? hw(['run', mf, '--frames', FRAMES, '--starts', STARTS]) : {ok: true};
  rec('7 실패 후 원본·직전 부착 보존', b.ok === false && same(s0, s1) && Buffer.compare(recBytes, fs.readFileSync(mf + '.route.json')) === 0 && r1.ok === false && r2.ok,
    {verdict: b.router.verdict, why: `실패 build 뒤 파일 변화 없음 ${same(s0, s1)}, 고장난 모델 run 막음 ${!r1.ok}, 되돌리면 직전 부착으로 run ${r2.ok}`});
}
// 8. 고장 주입: 연결 선이 틀리면 독립 기준 대조가 잡아 부착하지 않는다
{
  const {d, mf} = setup('8_fault');
  const s0 = snap(d);
  const b = hw(['build', mf], {HWROUTE_TEST_FAULT: 'lane'});
  const s1 = snap(d);
  const rv = b.steps.find(s => s.step === 'route-verify');
  rec('8 연결 고장 주입', b.ok === false && b.router.verdict === '검증 실패' && same(s0, s1) && rv.status === '실패',
    {verdict: b.router.verdict, why: `route-verify ${rv.status}: ${JSON.stringify(rv.runs && rv.runs[0]).slice(0, 160)}`});
}
const passed = cases.filter(c => c.pass).length;
fs.writeFileSync(path.join(W, 'RESULT_gate.json'), JSON.stringify({passed, total: cases.length, cases}, null, 2));
console.log(`\n${passed}/${cases.length} 통과 -> ${path.join(W, 'RESULT_gate.json')}`);
process.exitCode = passed === cases.length ? 0 : 1;
