#!/usr/bin/env node
'use strict';
// 라우터 관문 CLI·MCP 대조 시험(시제품, 2026-12-21).
// 같은 사례를 터미널(node tools/hw.js)과 실제 MCP 표준 입출력(node tools/hw_mcp.js)에서 각자의 모델 사본으로 돌려
// 판정, 성공 여부, 부착 기록, 출력, 원본 보존을 비교한다. 작은 고정 예제(64x64 원천 40틱)만 쓴다.
// node tools/check_route_mcp.js [작업폴더]   결과: <작업폴더>/RESULT_mcp.json
const fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process'), crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const W = require('./route_test_dir.js')(process.argv[2], 'out/route_mcp');
// 시험 프로세스와 자식 프로세스만 사용하는 임시 폴더를 살핀다.
process.env.TMPDIR = fs.mkdtempSync(path.join(W, 'tmp-'));
const EX = path.join(ROOT, 'examples/chunks');


// ---- 작은 고정 원천 입력: 64x64, 40틱, 결정적 의사 난수(약 6% 가 1), 판 시작 0·20
const FR = path.join(W, 'frames40.bin'), ST = path.join(W, 'starts.txt');
{
  const b = Buffer.alloc(40 * 4096); let x = 12345;
  for (let i = 0; i < b.length; i++) { x = (Math.imul(x, 1103515245) + 12345) >>> 0; b[i] = (x >>> 16) % 16 === 0 ? 1 : 0; }
  fs.writeFileSync(FR, b); fs.writeFileSync(ST, '0 20\n');
  fs.writeFileSync(path.join(W, 'frames_bad_size.bin'), Buffer.alloc(4095));
  const big = Buffer.from(b.subarray(0, 4096)); big[77] = 5; fs.writeFileSync(path.join(W, 'frames_bad_range.bin'), big);
}

// ---- MCP: 환경별로 서버 하나씩 띄워 실제 표준 입출력으로 대화
const servers = new Map();
function server(envKey, env) {
  if (servers.has(envKey)) return servers.get(envKey);
  const child = cp.spawn('node', [path.join(ROOT, 'tools/hw_mcp.js')], {cwd: ROOT, stdio: ['pipe', 'pipe', 'inherit'], env: {...process.env, ...env}});
  const s = {child, waiting: new Map(), buf: '', id: 0};
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', d => {
    s.buf += d; let i;
    while ((i = s.buf.indexOf('\n')) >= 0) { const l = s.buf.slice(0, i); s.buf = s.buf.slice(i + 1); if (!l.trim()) continue; const m = JSON.parse(l); const w = s.waiting.get(m.id); if (w) { s.waiting.delete(m.id); w(m); } }
  });
  s.rpc = (method, params) => new Promise((res, rej) => {
    const id = ++s.id; const t = setTimeout(() => rej(new Error('시간 초과 ' + method)), 600000);
    s.waiting.set(id, m => { clearTimeout(t); res(m); });
    child.stdin.write(JSON.stringify({jsonrpc: '2.0', id, method, params}) + '\n');
  });
  s.ready = s.rpc('initialize', {protocolVersion: '2025-03-26', capabilities: {}, clientInfo: {name: 'route-mcp-check', version: '0'}})
    .then(() => child.stdin.write(JSON.stringify({jsonrpc: '2.0', method: 'notifications/initialized'}) + '\n'));
  servers.set(envKey, s);
  return s;
}
async function mcp(tool, args, env = {}) {
  const s = server(JSON.stringify(env), env); await s.ready;
  const m = await s.rpc('tools/call', {name: tool, arguments: args});
  const text = m.result.content[0].text;
  let j; try { j = JSON.parse(text); } catch (e) { j = {nonJson: text}; }
  return {j, isError: !!m.result.isError};
}
// ---- CLI: MCP 인자를 같은 뜻의 터미널 인자로 바꿔 부른다
function cli(tool, args, env = {}) {
  const a = [tool.replace(/^hw_/, ''), args.path];
  if (args.route) a.push('--route');
  for (const k of ['frames', 'starts', 'workers', 'ticks']) if (args[k] !== undefined) a.push('--' + k, String(args[k]));
  if (args.inputs !== undefined) a.push('--inputs', JSON.stringify(args.inputs));
  if (args.out !== undefined) a.push('-o', args.out);
  if (args.to !== undefined) a.push('--to', args.to);
  const r = cp.spawnSync('node', [path.join(ROOT, 'tools/hw.js'), ...a], {cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28, env: {...process.env, ...env}, timeout: 600000});
  let j; try { j = JSON.parse(r.stdout); } catch (e) { j = {nonJson: (r.stdout + r.stderr).slice(0, 400)}; }
  return {j, isError: r.status !== 0};
}

// ---- 비교 도구
const VOLATILE = new Set(['time', 'seconds', 'attached_at', 'ms', 'elapsed', 'jsMs', 'rustMs', 'durationMs', 'timing']);
function norm(v, dir) {
  if (typeof v === 'string') return v.split(dir).join('<D>').split(W).join('<W>');
  if (Array.isArray(v)) return v.map(x => norm(x, dir));
  if (v && typeof v === 'object') { const o = {}; for (const k of Object.keys(v).sort()) if (!VOLATILE.has(k) && !/Ms$|_ms$/.test(k)) o[k] = norm(v[k], dir); return o; }
  return v;
}
function snap(dir) {
  const o = {};
  if (!fs.existsSync(dir)) return o;
  for (const f of fs.readdirSync(dir).sort()) { const p = path.join(dir, f); if (fs.statSync(p).isFile()) o[f] = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex').slice(0, 16); }
  return o;
}
function record(dir, model) {
  const p = path.join(dir, model + '.route.json');
  if (!fs.existsSync(p)) return null;
  const r = JSON.parse(fs.readFileSync(p, 'utf8')); delete r.attached_at; return r;
}
const tmpLeft = () => fs.readdirSync(os.tmpdir()).filter(f => f.startsWith('hw_mcp_') || f.startsWith('hwroute-')).sort();
const verdictOf = j => j.router ? (j.router.verdict || j.router.decision) : (j.ok === false ? '오류' : '원래 경로');
function firstDiff(a, b, at = '') {
  if (JSON.stringify(a) === JSON.stringify(b)) return null;
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) { const d = firstDiff(a[k], b[k], at + '.' + k); if (d) return d; }
  }
  return `${at || '(전체)'}: CLI ${JSON.stringify(a).slice(0, 120)} / MCP ${JSON.stringify(b).slice(0, 120)}`;
}

function setup(name, files = 'chunks') {
  const out = {};
  for (const side of ['cli', 'mcp']) {
    const d = path.join(W, name, side); fs.mkdirSync(d, {recursive: true});
    if (files === 'chunks') for (const f of fs.readdirSync(EX)) fs.copyFileSync(path.join(EX, f), path.join(d, f));
    else fs.copyFileSync(path.join(ROOT, 'examples/hwt/toggle.hwt'), path.join(d, 'toggle.hwt'));
    out[side] = d;
  }
  return out;
}
const mutateModel = (d, fn, model = 'tile8.hwm.json') => { const f = path.join(d, model); const m = JSON.parse(fs.readFileSync(f, 'utf8')); fn(m, d); fs.writeFileSync(f, JSON.stringify(m, null, 2)); };

const cases = [];
let failures = 0;
// 한 단계: 양쪽에서 돌리고 판정·성공 여부·부착 기록·출력·폴더 변화를 비교, 기대 판정을 확인
async function step(caseName, dirs, tool, argsOf, expect, env = {}, model = 'tile8.hwm.json') {
  const res = {};
  for (const side of ['cli', 'mcp']) {
    const d = dirs[side], args = argsOf(d);
    const s0 = snap(d), t0 = tmpLeft();
    const r = side === 'cli' ? cli(tool, args, env) : await mcp(tool, args, env);
    const s1 = snap(d), t1 = tmpLeft();
    res[side] = {r, verdict: verdictOf(r.j), ok: r.j.ok, isError: r.isError, wrote: r.j.router ? r.j.router.wrote : undefined,
      rec: record(d, model), changed: Object.keys({...s0, ...s1}).filter(k => s0[k] !== s1[k]), tmpLeak: t1.filter(x => !t0.includes(x)), out: norm(r.j, d)};
  }
  const c = res.cli, m = res.mcp;
  const outDiff = firstDiff(c.out, m.out);
  const checks = {
    '판정 같음': c.verdict === m.verdict,
    '성공 여부 같음': c.ok === m.ok && c.isError === m.isError,
    '부착 기록 같음': JSON.stringify(norm(c.rec, dirs.cli)) === JSON.stringify(norm(m.rec, dirs.mcp)),
    '폴더 변화 같음': JSON.stringify(c.changed) === JSON.stringify(m.changed),
    '출력 같음': outDiff === null,
    '임시 폴더 남지 않음': c.tmpLeak.length === 0 && m.tmpLeak.length === 0,
  };
  const exp = expect(c, dirs.cli);
  for (const [k, v] of Object.entries(exp)) checks['기대: ' + k] = !!v;
  const pass = Object.values(checks).every(Boolean);
  if (!pass) failures++;
  const row = {case: caseName, tool, pass, verdict: c.verdict, mcp_verdict: m.verdict, ok: c.ok, attached: !!c.rec, changed: c.changed,
    why: (c.r.j.router && c.r.j.router.why) || c.r.j.error || (c.r.j.findings && c.r.j.findings[0] && c.r.j.findings[0].message) || '',
    at: c.r.j.findings && c.r.j.findings[0] ? c.r.j.findings[0].at : undefined,
    failed_checks: Object.entries(checks).filter(([, v]) => !v).map(([k]) => k), ...(outDiff ? {out_diff: outDiff} : {}),
    bits_hash: c.r.j.bits_hash};
  cases.push(row);
  console.log(`${pass ? '통과' : '실패'}  ${caseName} / ${tool}  ${c.verdict}${m.verdict !== c.verdict ? ' (MCP ' + m.verdict + ')' : ''}  ${String(row.why).slice(0, 90)}${pass ? '' : '  <- ' + row.failed_checks.join(', ') + (outDiff ? ' ' + outDiff : '')}`);
  return res;
}
const P = model => d => ({path: path.join(d, model)});
const M8 = P('tile8.hwm.json');
const RUN = (extra = {}) => d => ({path: path.join(d, 'tile8.hwm.json'), frames: FR, starts: ST, workers: 2, ...extra});
const noWrite = c => ({'쓰기 없음': c.changed.length === 0});

(async () => {
  const t0 = tmpLeft();
  // 1. 평범한 회로: 원래 경로(관문은 null), 양쪽 출력 같음
  {
    const D = setup('1_plain', 'plain');
    for (const tool of ['hw_check', 'hw_review', 'hw_run', 'hw_verify'])
      await step('1 평범한 회로', D, tool, P('toggle.hwt'), c => ({'원래 경로': c.r.j.router === undefined && c.ok === true}), {}, 'toggle.hwt');
    await step('1 평범한 회로', D, 'hw_build', d => ({path: path.join(d, 'toggle.hwt'), out: path.join(d, 'toggle.hwc')}), c => ({'원래 경로 build': c.r.j.router === undefined && c.ok === true}), {}, 'toggle.hwt');
  }
  // 2. 열기만(check·review·verify): 부착하지 않음
  {
    const D = setup('2_open');
    for (const tool of ['hw_check', 'hw_review', 'hw_verify'])
      await step('2 열기만', D, tool, M8, c => ({...noWrite(c), '성공': c.ok === true, 'wrote=false': c.wrote === false, '기록 없음': c.rec === null}));
  }
  // 3. 부착 전 실행 -> 막음, build -> 부착, 다시 build -> 이미 부착됨(중복 없음), check -> 부착됨, run -> 실행
  const hash = {};
  {
    const D = setup('3_attach');
    await step('3 부착 전 실행', D, 'hw_run', RUN(), c => ({...noWrite(c), '막음': c.ok === false && /부착 기록.*없습니다/.test(c.r.j.error)}));
    await step('3 정상 부착', D, 'hw_build', M8, c => ({'부착': c.verdict === '부착' && c.wrote === true, '기록만 새로 생김': JSON.stringify(c.changed) === JSON.stringify(['tile8.hwm.json.route.json']), '필수 6단계 통과': c.rec && Object.values(c.rec.steps).every(s => s === '통과') && Object.keys(c.rec.steps).length === 6}));
    await step('3 다시 build', D, 'hw_build', M8, c => ({...noWrite(c), '이미 부착됨': c.verdict === '이미 부착됨' && c.wrote === false}));
    await step('3 재검사 check', D, 'hw_check', M8, c => ({...noWrite(c), '부착됨': c.r.j.router.attached === '부착됨'}));
    const r = await step('3 부착 뒤 실행', D, 'hw_run', RUN(), c => ({...noWrite(c), '실행': c.ok === true && c.r.j.ticks === 40}));
    hash[8] = r.cli.r.j.bits_hash;
    cases[cases.length - 1].bits_same_cli_mcp = r.cli.r.j.bits_hash === r.mcp.r.j.bits_hash;
    if (!cases[cases.length - 1].bits_same_cli_mcp) { failures++; cases[cases.length - 1].pass = false; console.log('실패  CLI·MCP 실행 비트 해시 다름'); }
    // 3x. 실행 입력 오류(부착은 됨): 원인과 위치
    await step('3 실행 입력: 원천 크기', D, 'hw_run', RUN({frames: path.join(W, 'frames_bad_size.bin')}), c => ({...noWrite(c), '입력 오류': c.verdict === '입력 오류' && /배수/.test(c.r.j.error)}));
    await step('3 실행 입력: 원천 범위', D, 'hw_run', RUN({frames: path.join(W, 'frames_bad_range.bin')}), c => ({...noWrite(c), '입력 오류(위치)': c.verdict === '입력 오류' && /틱0:화면:\(1,13\)/.test(c.r.j.findings[0].at)}));
    await step('3 실행 입력: 작업자 0', D, 'hw_run', RUN({workers: 0}), c => ({...noWrite(c), '입력 오류': c.verdict === '입력 오류'}));
    await step('3 실행 입력: frames 없음', D, 'hw_run', M8, c => ({...noWrite(c), '막음': c.ok === false && /frames/.test(c.r.j.router.why)}));
    await step('3 요청 변경: 덩어리 모델에 inputs', D, 'hw_run', RUN({inputs: [[1]]}), c => ({...noWrite(c), '입력 오류': c.verdict === '입력 오류' && /inputs/.test(c.r.j.router.why)}));
  }
  // 4. 모델 변경: 예전 통과 기록에 기대지 않음 -> 실행 막음 -> 다시 build -> 다시 부착 -> 실행
  {
    const D = setup('4_change');
    await step('4 처음 부착', D, 'hw_build', M8, c => ({'부착': c.verdict === '부착'}));
    for (const d of Object.values(D)) mutateModel(d, m => { m.groups['구역'].tile = [4, 4]; });
    await step('4 모델 변경 뒤 실행', D, 'hw_run', RUN(), c => ({...noWrite(c), '막음': c.ok === false && /구조가 바뀌었습니다/.test(c.r.j.error)}));
    await step('4 모델 변경 뒤 check', D, 'hw_check', M8, c => ({...noWrite(c), '낡음': c.r.j.router.attached === '낡음(구조 바뀜)'}));
    await step('4 다시 build', D, 'hw_build', M8, c => ({'다시 부착': c.verdict.startsWith('다시 부착')}));
    const r = await step('4 다시 부착 뒤 실행', D, 'hw_run', RUN(), c => ({'실행': c.ok === true}));
    hash[4] = r.cli.r.j.bits_hash;
    for (const d of Object.values(D)) fs.appendFileSync(path.join(d, 'cell.hwt'), '\n# 주석 한 줄\n');
    await step('4 덩어리 회로만 변경 뒤 실행', D, 'hw_run', RUN(), c => ({...noWrite(c), '막음': c.ok === false && /구조가 바뀌었습니다/.test(c.r.j.error)}));
  }
  // 5. 잘못된 포트: 입력 오류, 쓰기 없음, 직전 정상 부착 보존
  {
    const D = setup('5_port');
    await step('5 처음 부착', D, 'hw_build', M8, c => ({'부착': c.verdict === '부착'}));
    const keep = {}; for (const [s, d] of Object.entries(D)) keep[s] = fs.readFileSync(path.join(d, 'tile8.hwm.json.route.json'));
    const good = fs.readFileSync(path.join(D.cli, 'tile8.hwm.json'), 'utf8');
    for (const d of Object.values(D)) mutateModel(d, m => { m.wires[0].to = '칸.m'; });
    await step('5 없는 포트 build', D, 'hw_build', M8, c => ({...noWrite(c), '입력 오류': c.verdict === '입력 오류' && c.wrote === false, '포트 위치': (c.r.j.findings || []).some(f => f.kind === '포트' && /wires\[0\]/.test(f.at))}));
    await step('5 없는 포트 check', D, 'hw_check', M8, c => ({...noWrite(c), '실패': c.ok === false}));
    await step('5 고장 모델 실행', D, 'hw_run', RUN(), c => ({...noWrite(c), '막음': c.ok === false}));
    for (const d of Object.values(D)) fs.writeFileSync(path.join(d, 'tile8.hwm.json'), good);
    await step('5 되돌린 뒤 실행(직전 부착)', D, 'hw_run', RUN(), c => ({'실행': c.ok === true && c.r.j.bits_hash === hash[8]}));
    const kept = Object.entries(D).every(([s, d]) => Buffer.compare(keep[s], fs.readFileSync(path.join(d, 'tile8.hwm.json.route.json'))) === 0);
    cases.push({case: '5 직전 부착 기록 바이트 그대로', pass: kept}); if (!kept) failures++;
    console.log(`${kept ? '통과' : '실패'}  5 직전 부착 기록 바이트 그대로`);
  }
  // 6. hwrun 누락 / hwroute 누락: 검증 미완료, 새 기록 없음, 기존 기록 보존
  {
    const D = setup('6_missing');
    await step('6 hwrun 없음(새 모델)', D, 'hw_build', M8, c => ({...noWrite(c), '검증 미완료': c.verdict === '검증 미완료' && c.rec === null, 'verify 건너뜀': c.r.j.steps.find(s => s.step === 'verify').status === '건너뜀'}), {HW_HWRUN: '/nonexistent/hwrun'});
    await step('6 hwroute 없음(새 모델)', D, 'hw_build', M8, c => ({...noWrite(c), '검증 미완료': c.verdict === '검증 미완료' && c.rec === null}), {HW_HWROUTE: '/nonexistent/hwroute'});
    await step('6 정상 부착', D, 'hw_build', M8, c => ({'부착': c.verdict === '부착'}));
    await step('6 hwrun 없음(부착된 모델)', D, 'hw_build', M8, c => ({...noWrite(c), '검증 미완료, 기록 유지': c.verdict === '검증 미완료' && c.rec !== null}), {HW_HWRUN: '/nonexistent/hwrun'});
    await step('6 그 뒤 실행(직전 부착)', D, 'hw_run', RUN(), c => ({'실행': c.ok === true && c.r.j.bits_hash === hash[8]}));
  }
  // 7. 요청 변경: 평범한 회로에 라우팅 요청 -> 결정 불가, 원래 경로로 대신 돌리지 않음(출력 파일 없음)
  {
    const D = setup('7_request', 'plain');
    await step('7 평범한 회로 route build', D, 'hw_build', d => ({path: path.join(d, 'toggle.hwt'), route: true, out: path.join(d, 'x.hwc')}), c => ({...noWrite(c), '결정 불가': c.verdict === '결정 불가'}), {}, 'toggle.hwt');
    await step('7 평범한 회로 route run', D, 'hw_run', d => ({path: path.join(d, 'toggle.hwt'), route: true}), c => ({...noWrite(c), '결정 불가': c.verdict === '결정 불가'}), {}, 'toggle.hwt');
  }
  // 8. 지원 안 하는 진입점: export·convert 는 원래 경로로도 돌리지 않음(출력 파일 없음)
  {
    const D = setup('8_unsupported');
    await step('8 export', D, 'hw_export', d => ({path: path.join(d, 'tile8.hwm.json'), out: path.join(d, 'x.hwc')}), c => ({...noWrite(c), '지원 안 함': c.verdict === '지원 안 함'}));
    await step('8 convert', D, 'hw_convert', d => ({path: path.join(d, 'tile8.hwm.json'), out: path.join(d, 'x.hwt'), to: 'hwt'}), c => ({...noWrite(c), '지원 안 함': c.verdict === '지원 안 함'}));
  }
  // 9. 다른 모델 재사용: A 의 부착 기록을 같은 내용의 B 옆에 복사해도 쓰지 않음. 임시 폴더가 사라진 뒤에도 A 의 기록으로 실행
  {
    const D = setup('9_reuse');
    await step('9 A 부착', D, 'hw_build', M8, c => ({'부착': c.verdict === '부착'}));
    for (const d of Object.values(D)) { fs.copyFileSync(path.join(d, 'tile8.hwm.json'), path.join(d, 'b.hwm.json')); fs.copyFileSync(path.join(d, 'tile8.hwm.json.route.json'), path.join(d, 'b.hwm.json.route.json')); }
    await step('9 B 실행(A 기록 복사)', D, 'hw_run', d => ({path: path.join(d, 'b.hwm.json'), frames: FR, starts: ST}), c => ({...noWrite(c), '막음': c.ok === false && /다른 모델/.test(c.r.j.error)}), {}, 'b.hwm.json');
    await step('9 B check', D, 'hw_check', P('b.hwm.json'), c => ({...noWrite(c), '다른 모델의 기록': c.r.j.router.attached === '다른 모델의 기록'}), {}, 'b.hwm.json');
    await step('9 A 실행(임시 폴더 없어진 뒤)', D, 'hw_run', RUN(), c => ({'실행': c.ok === true && c.r.j.bits_hash === hash[8]}));
  }
  // 10. MCP 전용: source 로 받은 덩어리 모델은 막음, 임시 폴더 남지 않음, 어디에도 부착 기록 없음
  {
    const src = fs.readFileSync(path.join(EX, 'tile8.hwm.json'), 'utf8');
    const before = tmpLeft();
    const rows = [];
    for (const tool of ['hw_check', 'hw_build', 'hw_run']) {
      const r = await mcp(tool, {source: src});
      rows.push(`${tool}:${verdictOf(r.j)}`);
      const pass = r.isError && verdictOf(r.j) === '결정 불가' && r.j.file === '(source)';
      cases.push({case: '10 MCP source 덩어리 모델', tool, pass, verdict: verdictOf(r.j), why: r.j.router && r.j.router.why}); if (!pass) failures++;
    }
    const after = tmpLeft();
    const recs = fs.readdirSync(os.tmpdir(), {recursive: true})
      .filter(f => f.endsWith('.route.json')).join('\n');
    const pass = JSON.stringify(before) === JSON.stringify(after) && recs === '';
    cases.push({case: '10 source 뒤 임시 폴더·기록 없음', pass, left: after.filter(x => !before.includes(x)), stray_records: recs}); if (!pass) failures++;
    console.log(`${cases.slice(-4).every(c => c.pass) ? '통과' : '실패'}  10 MCP source 덩어리 모델 ${rows.join(' ')} / 임시 폴더 남음 ${after.length - before.length}, 떠도는 기록 ${recs ? recs : '없음'}`);
    // 기존 인자 제한 유지: frames 는 hw_run 에만
    const r2 = await mcp('hw_check', {path: path.join(EX, 'tile8.hwm.json'), frames: FR});
    const p2 = r2.isError && /모르는 인자 frames/.test(r2.j.nonJson || '');
    cases.push({case: '10 MCP 인자 제한(hw_check 에 frames)', pass: p2}); if (!p2) failures++;
    console.log(`${p2 ? '통과' : '실패'}  10 MCP 인자 제한(hw_check 에 frames 거부)`);
  }
  for (const s of servers.values()) s.child.stdin.end();
  const leak = tmpLeft().filter(x => !t0.includes(x));
  cases.push({case: '끝 임시 폴더 정리', pass: leak.length === 0, left: leak}); if (leak.length) failures++;
  const passed = cases.filter(c => c.pass).length;
  fs.writeFileSync(path.join(W, 'RESULT_mcp.json'), JSON.stringify({passed, total: cases.length, bits_hash: hash, cases}, null, 2));
  console.log(`\n${passed}/${cases.length} 통과 -> ${path.join(W, 'RESULT_mcp.json')}`);
  process.exitCode = failures === 0 ? 0 : 1;
})().catch(e => { console.error(e); for (const s of servers.values()) s.child.kill(); process.exitCode = 1; });
