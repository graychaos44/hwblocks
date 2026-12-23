#!/usr/bin/env node
'use strict';
// 라우터 알리기(broadcast)·이름 맞춤(match) 시험(시제품, 2026-12-21).
// 정답은 이 파일에서 회로 뜻을 직접 계산한다(라우터·hwcore 를 쓰지 않음). 정답 계산은 이 독립 시험에만 둔다.
// 사용자 진입점(node tools/hw.js)과 실제 MCP 표준 입출력(node tools/hw_mcp.js)으로만 부른다.
// node tools/check_route_wiring.js [새 결과 폴더] [masks.bin(선택, 64x64 바이트 틱들)] [starts.txt(선택)]
const fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process'), crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const W = require('./route_test_dir.js')(process.argv[2], 'out/route_wiring');
process.env.TMPDIR = fs.mkdtempSync(path.join(W, 'tmp-'));
const MASKS = process.argv[3], MASK_STARTS = process.argv[4];
const EX = path.join(ROOT, 'examples/chunks_wiring');

const cases = [];
let failures = 0;
function rec(name, pass, info = {}) {
  cases.push({case: name, pass: !!pass, ...info});
  if (!pass) failures++;
  console.log(`${pass ? '통과' : '실패'}  ${name}  ${info.verdict || ''}  ${info.why ? String(info.why).slice(0, 140) : ''}`);
}
function hw(args, env = {}) {
  const r = cp.spawnSync('node', [path.join(ROOT, 'tools/hw.js'), ...args], {cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 29, env: {...process.env, ...env}, timeout: 600000});
  let j; try { j = JSON.parse(r.stdout); } catch (e) { j = {nonJson: (r.stdout + r.stderr).slice(0, 400)}; }
  j._rc = r.status; return j;
}
// ---- MCP 서버 하나(실제 stdio)
const mcpChild = cp.spawn('node', [path.join(ROOT, 'tools/hw_mcp.js')], {cwd: ROOT, stdio: ['pipe', 'pipe', 'inherit']});
const waiting = new Map(); let mbuf = '', mid = 0;
mcpChild.stdout.setEncoding('utf8');
mcpChild.stdout.on('data', d => { mbuf += d; let i; while ((i = mbuf.indexOf('\n')) >= 0) { const l = mbuf.slice(0, i); mbuf = mbuf.slice(i + 1); if (!l.trim()) continue; const m = JSON.parse(l); const w = waiting.get(m.id); if (w) { waiting.delete(m.id); w(m); } } });
const rpc = (method, params) => new Promise((res, rej) => { const id = ++mid; const t = setTimeout(() => rej(new Error('시간 초과')), 600000); waiting.set(id, m => { clearTimeout(t); res(m); }); mcpChild.stdin.write(JSON.stringify({jsonrpc: '2.0', id, method, params}) + '\n'); });
async function mcp(tool, args) { const m = await rpc('tools/call', {name: tool, arguments: args}); const text = m.result.content[0].text; let j; try { j = JSON.parse(text); } catch (e) { j = {nonJson: text}; } j._isError = !!m.result.isError; return j; }

const snap = dir => Object.fromEntries(fs.readdirSync(dir).sort().filter(f => fs.statSync(path.join(dir, f)).isFile()).map(f => [f, crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, f))).digest('hex').slice(0, 16)]));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function setup(name, mutate) {
  const d = path.join(W, name); fs.mkdirSync(d);
  for (const f of fs.readdirSync(EX)) fs.copyFileSync(path.join(EX, f), path.join(d, f));
  const mf = path.join(d, 'relay.hwm.json');
  if (mutate) { const m = JSON.parse(fs.readFileSync(mf, 'utf8')); mutate(m, d); fs.writeFileSync(mf, JSON.stringify(m, null, 2)); }
  return {d, mf};
}

// ---- 고정 원천: 8x8, 값 0..3, 60틱. 판 시작 0, 25, 40
const N = 8, T = 60, STARTS = [0, 25, 40];
const frames = []; { let x = 7; for (let t = 0; t < T; t++) { const f = []; for (let i = 0; i < N * N; i++) { x = (Math.imul(x, 1103515245) + 12345) >>> 0; const r = (x >>> 16) % 7; f.push(r < 3 ? 0 : r - 3 > 3 ? 3 : r - 3); } frames.push(f); } }
const FR = path.join(W, 'relay60.bin'), ST = path.join(W, 'relay_starts.txt');
fs.writeFileSync(FR, Buffer.from(frames.flat())); fs.writeFileSync(ST, STARTS.join(' ') + '\n');

// ---- 직접 계산한 정답(회로 뜻을 손으로 옮김)
// 칸.값 = x, 칸.신호 = (직전 틱 자기 구역 합 > 10), 판 시작 틱은 직전 값 0
// 구역.합 = 4x4 칸 값 합(같은 틱), 비교.위 = (16*값 - 합 > 0)
function truth(fr, starts) {
  const out = []; let prevSum = null;
  for (let t = 0; t < fr.length; t++) {
    const x = fr[t];
    const sum = [0, 0, 0, 0];
    for (let i = 0; i < 64; i++) sum[Math.floor(Math.floor(i / 8) / 4) * 2 + Math.floor((i % 8) / 4)] += x[i];
    const reg = i => Math.floor(Math.floor(i / 8) / 4) * 2 + Math.floor((i % 8) / 4);
    const fb = starts.includes(t) || !prevSum ? Array(4).fill(0) : prevSum;
    out.push({'칸.값': x.slice(), '칸.신호': x.map((_, i) => fb[reg(i)] > 10 ? 1 : 0), '구역.합': sum.slice(), '비교.위': x.map((v, i) => 16 * v - sum[reg(i)] > 0 ? 1 : 0)});
    prevSum = sum;
  }
  return out;
}
function compare(got, want, rename = {}) {
  if (!got || !got.outputs) return {bad: -1, first: '출력 없음: ' + JSON.stringify(got).slice(0, 200)};
  let bad = 0, first = null, n = 0;
  for (let t = 0; t < want.length; t++) {
    for (const [k, arr] of Object.entries(want[t])) {
      const g = got.outputs.ticks[t].values[rename[k] || k];
      for (let i = 0; i < arr.length; i++) { n++; if (!g || g[i] !== arr[i]) { bad++; if (!first) first = `틱 ${t} ${k}[${i}] 정답 ${arr[i]} 실행 ${g && g[i]}`; } }
    }
  }
  return {bad, first, n};
}

(async () => {
  await rpc('initialize', {protocolVersion: '2025-03-26', capabilities: {}, clientInfo: {name: 'route-wiring', version: '0'}});
  const want = truth(frames, STARTS);
  // 정답이 뜻 있는 시험인지(피드백 1 이 실제로 나오고, 판 시작 틱엔 0)
  rec('0 정답 자체 확인', want.some(w => w['칸.신호'].includes(1)) && STARTS.every(s => want[s]['칸.신호'].every(v => v === 0)) && want.some(w => w['비교.위'].includes(1)) && want.some(w => w['비교.위'].includes(0)),
    {why: `신호 1 인 틱 ${want.filter(w => w['칸.신호'].includes(1)).length}/${T}`});

  // 1. check 는 읽기만: 계획·이름 맞춤 결과를 보여 주고 아무것도 쓰지 않음
  const A = setup('1_relay');
  {
    const s0 = snap(A.d); const c = hw(['check', A.mf]); const mc = await mcp('hw_check', {path: A.mf}); const s1 = snap(A.d);
    const m = c.plan && c.plan.matched || [];
    rec('1 check 읽기만(이름 맞춤 표시)', c.ok && mc.ok && same(s0, s1) && c.router.attached === '없음' && m.length === 2 &&
      m.some(x => x.from === '칸.값' && x.to === '비교.값' && x.via === '같은 자리') && m.some(x => x.from === '구역.합' && x.to === '비교.합' && x.via === '알리기' && x.range.max === 48) &&
      same(c.plan.matched, mc.plan.matched) && c.plan.lane_hash === mc.plan.lane_hash,
    {verdict: c.router && c.router.decision, why: `matched ${m.map(x => `${x.from}->${x.to}(${x.via})`).join(', ')}, 단계 ${JSON.stringify(c.plan && c.plan.stages)}, 쓰기 없음 ${same(s0, s1)}`});
  }
  // 2. 부착 전 실행 막음, build 부착
  {
    const r0 = hw(['run', A.mf, '--frames', FR, '--starts', ST]);
    const b = hw(['build', A.mf]);
    const b2 = await mcp('hw_build', {path: A.mf});
    rec('2 부착 전 실행 막음 -> build 부착 -> MCP 다시 build 이미 부착됨', r0.ok === false && b.ok && b.router.verdict === '부착' && b2.router.verdict === '이미 부착됨' && b.steps.every(s => s.status === '통과'),
      {verdict: `${r0.router && r0.router.decision} -> ${b.router.verdict} -> ${b2.router.verdict}`, why: b.steps.map(s => s.step + ':' + s.status).join(' ')});
  }
  // 3. 틱별 정답 대조: CLI 작업자 1·2·3, MCP 작업자 1·2·3
  const hashes = new Set();
  let cliOut = null;
  for (const w of [1, 2, 3]) {
    const r = hw(['run', A.mf, '--frames', FR, '--starts', ST, '--workers', String(w), '--outputs']);
    const c = compare(r, want); hashes.add(r.bits_hash); if (w === 1) cliOut = r.outputs;
    rec(`3 CLI 작업자 ${w} 틱별 정답 대조`, r.ok && c.bad === 0, {verdict: `${c.n} 값 어긋남 ${c.bad}`, why: c.first || `bits ${r.bits_hash}`});
    const m = await mcp('hw_run', {path: A.mf, frames: FR, starts: ST, workers: w, outputs: true});
    const cm = compare(m, want); hashes.add(m.bits_hash);
    rec(`3 MCP 작업자 ${w} 틱별 정답 대조(CLI 와 출력 같음)`, m.ok && cm.bad === 0 && same(m.outputs, cliOut), {verdict: `${cm.n} 값 어긋남 ${cm.bad}`, why: cm.first || `bits ${m.bits_hash}`});
  }
  rec('3 작업자 수·진입점과 상관없이 비트 해시 하나', hashes.size === 1, {why: [...hashes].join(',')});
  // 4. 재시작: 같은 실행 두 번 같은 값, 25틱부터 따로 돌린 결과가 전체 실행의 25틱 이후와 같음(판 시작에서 직전 값이 초기화됨)
  {
    const r1 = hw(['run', A.mf, '--frames', FR, '--starts', ST, '--outputs']);
    const r2 = hw(['run', A.mf, '--frames', FR, '--starts', ST, '--outputs']);
    const tail = path.join(W, 'relay_tail.bin'), tailSt = path.join(W, 'relay_tail_starts.txt');
    fs.writeFileSync(tail, Buffer.from(frames.slice(25).flat())); fs.writeFileSync(tailSt, '0 15\n');
    const r3 = hw(['run', A.mf, '--frames', tail, '--starts', tailSt, '--outputs']);
    const tailSame = r3.ok && r3.outputs.ticks.every((tk, i) => same(tk.values, r1.outputs.ticks[25 + i].values));
    const c3 = compare(r3, truth(frames.slice(25), [0, 15]));
    rec('4 재시작(두 번 실행·중간 판부터 실행)', same(r1.outputs, r2.outputs) && tailSame && c3.bad === 0, {why: `두 번 같음 ${same(r1.outputs, r2.outputs)}, 25틱부터 따로 = 전체의 25틱 이후 ${tailSame}, 정답 어긋남 ${c3.bad}`});
  }
  // 5. 배치 순서 변경: 규칙 순서 뒤집기, 무리 이름을 바꿔 내부 무리 순서를 바꿈 -> 같은 정답
  {
    const B = setup('5a_reversed', m => { m.wires.reverse(); });
    const C = setup('5b_renamed', m => {
      const ren = {'칸': '가칸', '구역': '하구역', '비교': '나비교'};
      m.groups = Object.fromEntries(Object.entries(m.groups).map(([k, v]) => [ren[k], v]));
      for (const w of m.wires) for (const k of ['from', 'to']) { const [g, p] = w[k].split('.'); if (ren[g]) w[k] = ren[g] + (p !== undefined ? '.' + p : ''); }
    });
    const ren = {'칸.값': '가칸.값', '칸.신호': '가칸.신호', '구역.합': '하구역.합', '비교.위': '나비교.위'};
    for (const [X, name, rn] of [[B, '5a 규칙 순서 뒤집음', {}], [C, '5b 무리 이름·순서 바꿈', ren]]) {
      const b = hw(['build', X.mf]); const r = hw(['run', X.mf, '--frames', FR, '--starts', ST, '--workers', '3', '--outputs']);
      const c = compare(r, want, rn);
      rec(name, b.ok && r.ok && c.bad === 0, {verdict: b.router && b.router.verdict, why: `${c.n} 값 어긋남 ${c.bad} ${c.first || ''} 단계 ${JSON.stringify(b.steps && b.steps[0].stages)}`});
    }
  }
  // 6. 오류 사례: 부착하지 않고 위치와 이유를 알림. 부착된 사본에서 고쳐도 원본 모델·직전 정상 기록 보존
  const bad = [
    ['6a 같은 틱 순환(알리기 now)', m => { m.wires[2].timing = 'now'; }, '순환', '입력 오류'],
    ['6b 알리기 방향(하위->상위)', m => { m.wires.push({rule: 'broadcast', from: '칸.값', to: '구역.d', timing: 'now'}); }, '방향', '입력 오류'],
    ['6c 알리기 같은 단위', m => { m.wires.splice(3, 1, {rule: 'broadcast', from: '칸.값', to: '비교.값', timing: 'now'}); }, '결정 불가', '입력 오류'],
    ['6d 알리기 범위 모호(radius)', m => { m.wires[2].radius = 1; }, '결정 불가', '입력 오류'],
    ['6e 알리기 원천에서', m => { m.wires[2] = {rule: 'broadcast', from: '화면', to: '칸.fb', timing: 'now'}; }, '방향', '입력 오류'],
    ['6f 이름 맞춤 명시 연결과 충돌', m => { m.wires.push({rule: 'neighbor', from: '칸.값', to: '비교.값', radius: 0, pad: 0, timing: 'now'}); }, '명시 연결과 충돌', '입력 오류'],
    ['6g 이름 맞춤 중복', m => { m.wires.push({...m.wires[4]}); }, '중복 연결', '입력 오류'],
    ['6h 이름 맞춤 누락(맞는 이름 없음)', m => { m.wires.push({rule: 'match', from: '구역', to: '칸', timing: 'prev'}); }, '누락 연결', '입력 오류'],
    ['6i 이름 맞춤 요청 이름 없음', m => { m.wires[4].names = ['합', '평균']; }, '누락 연결', '입력 오류'],
    ['6j 이름 맞춤 범위 불일치', (m, d) => { fs.writeFileSync(path.join(d, 'cell_cmp.hwt'), fs.readFileSync(path.join(d, 'cell_cmp.hwt'), 'utf8').replace('최대=48', '최대=40')); }, '범위', '입력 오류'],
    ['6k 이름 맞춤 자료형 불일치', (m, d) => { fs.writeFileSync(path.join(d, 'cell_fb.hwt'), fs.readFileSync(path.join(d, 'cell_fb.hwt'), 'utf8').replace('출력 값 = 가중합(1*x0, 편향=0)', '출력 값 = 가중합(0.5*x0, 편향=0)')); }, '자료형', '입력 오류'],
    ['6l 이름 맞춤 방향(하위->상위)', m => { m.wires.push({rule: 'match', from: '칸', to: '구역', timing: 'now'}); }, '방향', '입력 오류'],
    ['6m 이름 맞춤 범위 모호(pad)', m => { m.wires[3].pad = 0; }, '결정 불가', '입력 오류'],
    ['6n 아직 없는 규칙', m => { m.wires[2].rule = 'teleport'; }, '규칙', '입력 오류'],
  ];
  for (const [name, mut, kind, verdict] of bad) {
    // 먼저 정상 부착한 사본을 만든 뒤 고장을 넣는다
    const X = setup(name.slice(0, 2) + '_bad');
    const b0 = hw(['build', X.mf]);
    const recBytes = fs.readFileSync(X.mf + '.route.json');
    const m = JSON.parse(fs.readFileSync(X.mf, 'utf8')); mut(m, X.d); fs.writeFileSync(X.mf, JSON.stringify(m, null, 2));
    const s0 = snap(X.d);
    const c = hw(['check', X.mf]);
    const b = hw(['build', X.mf]);
    const mb = await mcp('hw_build', {path: X.mf});
    const r = hw(['run', X.mf, '--frames', FR, '--starts', ST]);
    const s1 = snap(X.d);
    const fs_ = [...(b.findings || []), ...((b.steps && b.steps[0] && b.steps[0].findings) || [])];
    const f = fs_.find(x => x.kind === kind);
    const kept = same(s0, s1) && Buffer.compare(recBytes, fs.readFileSync(X.mf + '.route.json')) === 0;
    rec(name, b0.ok && c.ok === false && b.ok === false && b.router.verdict === verdict && b.router.wrote === false && mb.router && mb.router.verdict === verdict && !!f && kept && r.ok === false,
      {verdict: b.router && b.router.verdict, why: f ? `[${f.kind}] ${String(f.at).replace(W, '<W>')} ${f.message}` : JSON.stringify(fs_).slice(0, 200), fix: f && f.fix, 보존: kept});
  }
  // 7. 이름 맞춤 names 로 범위 좁히기: 요청한 이름만 잇고, 빠진 입력은 누락으로 알림
  {
    const X = setup('7_names', m => { m.wires[3].names = ['값']; m.wires[4].names = ['합']; });
    const b = hw(['build', X.mf]); const r = hw(['run', X.mf, '--frames', FR, '--starts', ST, '--outputs']); const c = compare(r, want);
    const Y = setup('7b_names_partial', m => { m.wires.splice(4, 1); });
    const by = hw(['build', Y.mf]); const fy = (by.findings || []).find(x => x.kind === '누락 연결');
    rec('7 names 범위 지정·빠진 입력 누락 알림', b.ok && c.bad === 0 && by.ok === false && !!fy && /합/.test(fy.message), {why: `names 지정 어긋남 ${c.bad}; 합 규칙 뺌 -> ${fy && fy.message}`});
  }
  // 8. 필수 검증 누락: hwrun 없으면 검증 미완료, 기록 없음
  {
    const X = setup('8_missing');
    const s0 = snap(X.d); const b = hw(['build', X.mf], {HW_HWRUN: '/nonexistent/hwrun'}); const s1 = snap(X.d);
    rec('8 hwrun 없음 -> 검증 미완료', b.ok === false && b.router.verdict === '검증 미완료' && same(s0, s1), {verdict: b.router && b.router.verdict, why: b.router && b.router.why});
  }
  // 9. (선택) 저장된 실제 입력 일부: microchunk_c2_1220 masks.bin 의 60틱을 기존 tile8 모델로 돌려 직접 계산과 대조
  if (MASKS && fs.existsSync(MASKS)) {
    const X = path.join(W, '9_masks'); fs.mkdirSync(X);
    for (const f of ['cell.hwt', 'region.tpl.hwt', 'tile8.hwm.json']) fs.copyFileSync(path.join(ROOT, 'examples/chunks', f), path.join(X, f));
    const mf = path.join(X, 'tile8.hwm.json');
    const t0 = 500, tn = 60;
    const all = fs.readFileSync(MASKS);
    const fr = []; for (let t = 0; t < tn; t++) fr.push([...all.subarray((t0 + t) * 4096, (t0 + t + 1) * 4096)]);
    const st = [0, ...((MASK_STARTS ? fs.readFileSync(MASK_STARTS, 'utf8') : '').split(/\s+/).filter(Boolean).map(Number).filter(s => s > t0 && s < t0 + tn).map(s => s - t0))];
    fs.writeFileSync(path.join(X, 'f.bin'), Buffer.from(fr.flat())); fs.writeFileSync(path.join(X, 's.txt'), st.join(' '));
    // 정답: 위협 = 3x3 이웃(바깥 0) 중 하나라도 > 0, 지속 = 위협이면 min(지속+1, 255) 아니면 0(판 시작 0), 개수 = 직전 틱 8x8 구역 위협 합(판 시작 0)
    const wantM = []; let per = null, prevThreat = null;
    for (let t = 0; t < tn; t++) {
      const x = fr[t], start = st.includes(t);
      if (start || !per) per = Array(4096).fill(0);
      const th = Array(4096).fill(0);
      for (let y = 0; y < 64; y++) for (let xx = 0; xx < 64; xx++) { let s = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const yy = y + dy, x2 = xx + dx; if (yy >= 0 && x2 >= 0 && yy < 64 && x2 < 64) s += x[yy * 64 + x2]; } th[y * 64 + xx] = s > 0 ? 1 : 0; }
      // 지속은 기억 칸: 출력은 이번 틱의 기억 값(틱 시작 값), 다음 값은 위협에 따라 바뀜
      const cnt = Array(64).fill(0);
      if (!start && prevThreat) for (let i = 0; i < 4096; i++) cnt[Math.floor(Math.floor(i / 64) / 8) * 8 + Math.floor((i % 64) / 8)] += prevThreat[i];
      wantM.push({'칸.위협': th, '칸.지속': per.slice(), '구역.개수': cnt});
      per = per.map((p, i) => th[i] ? Math.min(p + 1, 255) : 0);
      prevThreat = th;
    }
    const b = hw(['build', mf]);
    const r = hw(['run', mf, '--frames', path.join(X, 'f.bin'), '--starts', path.join(X, 's.txt'), '--workers', '3', '--outputs']);
    const c = compare(r, wantM);
    rec('9 저장 입력(masks.bin 500~559틱) 직접 계산 대조', b.ok && r.ok && c.bad === 0, {verdict: `${c.n} 값 어긋남 ${c.bad}`, why: c.first || `판 시작 ${st.join(',')}`});
  } else rec('9 저장 입력 대조(건너뜀: masks.bin 경로 없음)', true, {why: '인자로 masks.bin 을 주면 실행'});

  // 10. 겹 알리기: 12x12, 상위 구역(tile 6, 2x2) 합을 하위 중간 칸(tile 3, 4x4)에 같은 틱 알리기
  //  중간.합 = 3x3 칸 합, 구역.합 = 6x6 칸 합, 중간.진함 = (4*중간.합 - 자기 구역.합 > 0)
  //  중간 칸 (mx,my) 의 구역 = (floor(mx/2), floor(my/2)) 이다(3*mx 가 6 단위 몇 번째인지).
  const NN = 12;
  const nestTruth = fr => fr.map(x => {
    const mid = Array(16).fill(0), reg = Array(4).fill(0);
    for (let i = 0; i < NN * NN; i++) { const r = Math.floor(i / NN), c = i % NN; mid[Math.floor(r / 3) * 4 + Math.floor(c / 3)] += x[i]; reg[Math.floor(r / 6) * 2 + Math.floor(c / 6)] += x[i]; }
    return {'중간.합': mid, '구역.합': reg, '중간.진함': mid.map((v, m) => 4 * v - reg[Math.floor(Math.floor(m / 4) / 2) * 2 + Math.floor((m % 4) / 2)] > 0 ? 1 : 0)};
  });
  // 손으로 정한 세 틱과 그 기대 출력(근거를 주석에 적음)
  const z = () => Array(NN * NN).fill(0);
  const h1 = z(); for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) h1[r * NN + c] = 1;   // 왼쪽 위 중간 칸 하나만 1 아홉 개
  const h2 = z(); h2[11 * NN + 11] = 3;                                                          // 오른쪽 아래 끝 칸 하나만 3
  const h3 = Array(NN * NN).fill(1);                                                             // 모두 1
  const hand = [
    // h1: 중간0 합 9, 구역0 합 9, 4*9-9=27>0 -> 진함 1. 같은 구역의 중간1·4·5 는 4*0-9<0 -> 0. 다른 구역은 0-0=0 -> 0
    {'중간.합': [9, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], '구역.합': [9, 0, 0, 0], '중간.진함': [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]},
    // h2: 중간15 합 3, 구역3 합 3, 4*3-3=9>0 -> 진함 1. 나머지 0
    {'중간.합': [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3], '구역.합': [0, 0, 0, 3], '중간.진함': [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]},
    // h3: 중간 합 모두 9, 구역 합 모두 36, 4*9-36=0 -> 크다 아님 -> 진함 모두 0(같을 때 경계)
    {'중간.합': Array(16).fill(9), '구역.합': Array(4).fill(36), '중간.진함': Array(16).fill(0)},
  ];
  const nestFr = [h1, h2, h3]; { let x = 11; for (let t = 0; t < 27; t++) { const f = []; for (let i = 0; i < NN * NN; i++) { x = (Math.imul(x, 1103515245) + 12345) >>> 0; f.push((x >>> 16) % 4); } nestFr.push(f); } }
  const nestWant = nestTruth(nestFr);
  rec('10 겹 알리기 손 계산 근거 = 직접 계산', same(nestWant.slice(0, 3), hand) && nestWant.some(w => w['중간.진함'].includes(1)) && nestWant.some(w => w['중간.진함'].includes(0)), {why: '손으로 적은 세 틱 기대 출력과 직접 계산 함수가 같음'});
  const NF = path.join(W, 'nest30.bin'), NS = path.join(W, 'nest_starts.txt');
  fs.writeFileSync(NF, Buffer.from(nestFr.flat())); fs.writeFileSync(NS, '0 10\n');
  const Nst = setup('10_nest'); const nmf = path.join(Nst.d, 'nest.hwm.json');
  {
    const c = hw(['check', nmf]); const b = hw(['build', nmf]);
    const bw = (b.steps && b.steps[0] && b.steps[0].wires) || (c.plan && c.plan.wires) || [];
    const bc = (c.plan && c.plan.wires || []).find(w => w.rule === 'broadcast');
    rec('10 겹 알리기 계획(상위 2x2 -> 하위 4x4, 같은 틱)', c.ok && b.ok && b.router.verdict === '부착' && !!bc && bc.connections === 16 && bc.fan === 1 && bc.to === '중간.fb' && same(c.plan.stages, [['칸'], ['구역'], ['중간']]),
      {verdict: b.router && b.router.verdict, why: `알리기 연결 ${bc && bc.connections}, 단계 ${JSON.stringify(c.plan && c.plan.stages)} ${bw.length}`});
    const hs = new Set(); let first = null;
    for (const w of [1, 2, 3]) {
      const r = hw(['run', nmf, '--frames', NF, '--starts', NS, '--workers', String(w), '--outputs']);
      const m = await mcp('hw_run', {path: nmf, frames: NF, starts: NS, workers: w, outputs: true});
      const cr = compare(r, nestWant), cm = compare(m, nestWant); hs.add(r.bits_hash); hs.add(m.bits_hash); if (!first) first = r.outputs;
      rec(`10 겹 알리기 CLI·MCP 작업자 ${w} 틱별 대조`, r.ok && m.ok && cr.bad === 0 && cm.bad === 0 && same(m.outputs, first), {verdict: `${cr.n} 값 어긋남 ${cr.bad}/${cm.bad}`, why: cr.first || cm.first || `bits ${r.bits_hash}`});
    }
    rec('10 겹 알리기 비트 해시 하나', hs.size === 1, {why: [...hs].join(',')});
  }
  // 11. 배수가 맞지 않는 크기 거부: 정상 부착한 뒤 tile 을 바꿔 다시 build -> 결정 불가, 쓰기 없음, 원본·직전 정상 기록 보존
  const nonMult = [
    ['11a 상위 tile 4 / 하위 tile 3(4 는 3 의 배수 아님)', m => { m.groups['구역'].tile = [4, 4]; }],
    ['11b 상위 tile 6 / 하위 tile 4(6 은 4 의 배수 아님)', m => { m.groups['중간'].tile = [4, 4]; }],
    ['11c 한 축만 배수 아님(상위 [6,4] / 하위 [3,3])', m => { m.groups['구역'].tile = [6, 4]; }],
  ];
  for (const [name, mut] of nonMult) {
    const X = setup(name.slice(0, 3) + '_nonmult'); const mf = path.join(X.d, 'nest.hwm.json');
    const b0 = hw(['build', mf]); const recBytes = fs.readFileSync(mf + '.route.json');
    const run0 = hw(['run', mf, '--frames', NF, '--starts', NS]);
    const m = JSON.parse(fs.readFileSync(mf, 'utf8')); mut(m); fs.writeFileSync(mf, JSON.stringify(m, null, 2));
    const s0 = snap(X.d);
    const c = hw(['check', mf]); const b = hw(['build', mf]); const mb = await mcp('hw_build', {path: mf}); const r = hw(['run', mf, '--frames', NF, '--starts', NS]);
    const s1 = snap(X.d);
    const f = [...(b.findings || [])].find(x => x.kind === '결정 불가' && /배수/.test(x.message));
    const kept = same(s0, s1) && Buffer.compare(recBytes, fs.readFileSync(mf + '.route.json')) === 0;
    // 원래 모델로 되돌리면 직전 정상 기록이 그대로 인정되고 같은 결과를 낸다
    fs.copyFileSync(path.join(EX, 'nest.hwm.json'), mf);
    const back = hw(['run', mf, '--frames', NF, '--starts', NS]);
    rec(name, b0.ok && run0.ok && c.ok === false && b.ok === false && b.router.verdict === '입력 오류' && b.router.wrote === false && mb.router && mb.router.verdict === '입력 오류' && !!f && kept && r.ok === false && back.ok && back.bits_hash === run0.bits_hash,
      {verdict: b.router && b.router.verdict, why: f ? `[${f.kind}] ${String(f.at).replace(W, '<W>')} ${f.message}` : JSON.stringify(b.findings || b).slice(0, 200), 보존: kept, 되돌림: back.bits_hash === run0.bits_hash});
  }

  mcpChild.stdin.end();
  const passed = cases.filter(c => c.pass).length;
  fs.writeFileSync(path.join(W, 'RESULT_wiring.json'), JSON.stringify({passed, total: cases.length, cases}, null, 2));
  console.log(`\n${passed}/${cases.length} 통과 -> ${path.join(W, 'RESULT_wiring.json')}`);
  process.exitCode = failures === 0 ? 0 : 1;
})().catch(e => { console.error(e); mcpChild.kill(); process.exitCode = 1; });
