#!/usr/bin/env node
'use strict';
// shoot_dodge 위협 밀도 실험 시험(2026-12-21). 기존 판단 경로(templates/shoot_dodge)는 바꾸지 않고 별도로 돌린다.
// 칸별 탄 위협(3x3) -> 8x8 구역 밀도(모으기) -> 위험 칸에 되돌림(이름 맞춤·알리기 같은 틱, 알리기 직전 틱).
// 정답은 이 파일에서 회로 뜻을 직접 계산한다(라우터·hwcore·변환기를 쓰지 않음). 사용자 진입점(node tools/hw.js)과 실제 MCP 표준 입출력으로만 부른다.
// node tools/check_route_dodge.js [새 결과 폴더] [masks.bin(선택)] [starts.txt(선택)]
const fs = require('fs'), path = require('path'), cp = require('child_process'), crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const W = require('./route_test_dir.js')(process.argv[2], 'out/route_dodge');
process.env.TMPDIR = fs.mkdtempSync(path.join(W, 'tmp-'));
const MASKS = process.argv[3], MASK_STARTS = process.argv[4];
const EX = path.join(ROOT, 'examples/chunks_dodge');
const N = 64, CELLS = N * N;

const cases = [], skipped = [], timing = [];
let failures = 0;
function rec(name, pass, info = {}) {
  cases.push({case: name, pass: !!pass, ...info});
  if (!pass) failures++;
  console.log(`${pass ? '통과' : '실패'}  ${name}  ${info.verdict || ''}  ${info.why ? String(info.why).slice(0, 160) : ''}`);
}
function sh(cmd, args, env = {}) {
  const t0 = process.hrtime.bigint();
  const r = cp.spawnSync(cmd, args, {cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 30, env: {...process.env, ...env}, timeout: 600000});
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  let j; try { j = JSON.parse(r.stdout); } catch (e) { j = {nonJson: (r.stdout + r.stderr).slice(0, 400)}; }
  j._rc = r.status; j._ms = ms; return j;
}
const hw = (args, env) => sh('node', [path.join(ROOT, 'tools/hw.js'), ...args], env);
const conv = args => sh('node', [path.join(ROOT, 'tools/dodge_frames.js'), ...args]);
// ---- MCP 서버 하나(실제 stdio)
const mcpChild = cp.spawn('node', [path.join(ROOT, 'tools/hw_mcp.js')], {cwd: ROOT, stdio: ['pipe', 'pipe', 'inherit']});
const waiting = new Map(); let mbuf = '', mid = 0;
mcpChild.stdout.setEncoding('utf8');
mcpChild.stdout.on('data', d => { mbuf += d; let i; while ((i = mbuf.indexOf('\n')) >= 0) { const l = mbuf.slice(0, i); mbuf = mbuf.slice(i + 1); if (!l.trim()) continue; const m = JSON.parse(l); const w = waiting.get(m.id); if (w) { waiting.delete(m.id); w(m); } } });
const rpc = (method, params) => new Promise((res, rej) => { const id = ++mid; const t = setTimeout(() => rej(new Error('시간 초과')), 600000); waiting.set(id, m => { clearTimeout(t); res(m); }); mcpChild.stdin.write(JSON.stringify({jsonrpc: '2.0', id, method, params}) + '\n'); });
async function mcp(tool, args) { const m = await rpc('tools/call', {name: tool, arguments: args}); const text = m.result.content[0].text; let j; try { j = JSON.parse(text); } catch (e) { j = {nonJson: text}; } j._isError = !!m.result.isError; return j; }

const sha = b => crypto.createHash('sha256').update(b).digest('hex').slice(0, 16);
const snap = dir => Object.fromEntries(fs.readdirSync(dir).sort().filter(f => fs.statSync(path.join(dir, f)).isFile()).map(f => [f, sha(fs.readFileSync(path.join(dir, f)))]));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function setup(name, mutate) {
  const d = path.join(W, name); fs.mkdirSync(d);
  for (const f of fs.readdirSync(EX)) fs.copyFileSync(path.join(EX, f), path.join(d, f));
  const mf = path.join(d, 'dodge.hwm.json');
  if (mutate) { const m = JSON.parse(fs.readFileSync(mf, 'utf8')); mutate(m, d); fs.writeFileSync(mf, JSON.stringify(m, null, 2)); }
  return {d, mf};
}

// ---- 합성 장면(60틱). 값: 탄환 1, 포탄 2. 판 시작 0, 8, 22, 36
//  0~7 빈 화면 / 8~21 경계(네 귀퉁이·가장자리·구역 경계, 가장자리를 따라 가는 포탄) /
//  22~35 밀집(가운데 구역을 포탄으로 가득 채움, 28 에 갑자기 비움, 35 다시 가득) / 36~59 움직이는 탄환 12개·포탄 4개
//  일부 줄에 행동·다음 관측·숨은 값 열쇠를 넣어 변환기가 읽지 않는지 본다.
const T = 60, STARTS = [0, 8, 22, 36];
const scene = [];
{
  let s = 99; const rnd = () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return (s >>> 16) / 65536; };
  const movers = Array.from({length: 16}, (_, k) => ({x: rnd() * 64, y: rnd() * 64, vx: (rnd() - 0.5) * 6, vy: (rnd() - 0.5) * 6, shell: k >= 12}));
  for (let t = 0; t < T; t++) {
    const b = [], sh_ = [];
    if (t >= 8 && t < 22) {
      for (const p of [[0, 0], [63, 0], [0, 63], [63, 63], [31, 0], [0, 31], [7, 7], [8, 8], [63.9, 40.2]]) b.push(p);
      sh_.push([(t - 8) * 4.5, 63], [63, (t - 8) * 4.5]);
      b.push([-1, 5], [64, 5], [10, 64.5]);            // 화면 밖: 변환기가 버림
    }
    if ((t >= 22 && t < 28) || t === 35 || t === 36 || t === 37) for (let y = 23; y <= 32; y++) for (let x = 23; x <= 32; x++) sh_.push([x + 0.5, y + 0.5]);
    if (t >= 29 && t < 35) for (let k = 0; k < 6; k++) b.push([40 + k, 10 + t - 29]);
    if (t >= 36) for (const m of movers) { (m.shell ? sh_ : b).push([m.x, m.y]); m.x += m.vx; m.y += m.vy; if (m.x < -3 || m.x > 67) m.vx = -m.vx; if (m.y < -3 || m.y > 67) m.vy = -m.vy; }
    const line = {bullets: b, shells: sh_};
    if (STARTS.includes(t)) line.start = true;
    if (t % 7 === 3) { line.action = 4; line.next_bullets = [[1, 1]]; line.hidden_seed = 12345; line.label_safe_move = 2; }
    scene.push(line);
  }
}
// 직접 칠하기(변환기와 따로): 같은 칸에 탄환·포탄이 같이 있으면 포탄
function paint(sc) {
  return sc.map(l => {
    const f = Array(CELLS).fill(0);
    for (const [k, v] of [['bullets', 1], ['shells', 2]]) for (const [x0, y0] of l[k] || []) { const x = Math.floor(x0), y = Math.floor(y0); if (x >= 0 && y >= 0 && x < N && y < N) f[y * N + x] = Math.max(f[y * N + x], v); }
    return f;
  });
}
// ---- 직접 계산한 정답
// 칸.위협 = 3x3(화면 밖 0) 값 합, 칸.포탄 = 3x3 안 값 2 칸 수, 구역.밀도 = 8x8 구역 칸 위협 합(같은 틱)
// 위험.구역밀도 = 자기 구역 밀도, 위험.위험 = 8*위협 + 구역밀도, 위험.붐빔 = 구역밀도 > 17, 위험.늘어남 = 구역밀도 - 직전 틱 구역밀도 > 0(판 시작 직전 값 0)
const reg = i => Math.floor(Math.floor(i / N) / 8) * 8 + Math.floor((i % N) / 8);
function truth(fr, starts) {
  const out = []; let prev = null;
  for (let t = 0; t < fr.length; t++) {
    const x = fr[t], th = Array(CELLS).fill(0), sh_ = Array(CELLS).fill(0), dens = Array(64).fill(0);
    for (let y = 0; y < N; y++) for (let xx = 0; xx < N; xx++) {
      let s = 0, c = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const yy = y + dy, x2 = xx + dx; if (yy >= 0 && x2 >= 0 && yy < N && x2 < N) { const v = x[yy * N + x2]; s += v; if (v === 2) c++; } }
      th[y * N + xx] = s; sh_[y * N + xx] = c;
    }
    for (let i = 0; i < CELLS; i++) dens[reg(i)] += th[i];
    const pd = starts.includes(t) || !prev ? Array(64).fill(0) : prev;
    out.push({
      '칸.위협': th, '칸.포탄': sh_, '구역.밀도': dens.slice(),
      '위험.구역밀도': th.map((_, i) => dens[reg(i)]), '위험.위험': th.map((v, i) => 8 * v + dens[reg(i)]),
      '위험.붐빔': th.map((_, i) => dens[reg(i)] > 17 ? 1 : 0), '위험.늘어남': th.map((_, i) => dens[reg(i)] - pd[reg(i)] > 0 ? 1 : 0),
    });
    prev = dens;
  }
  return out;
}
function compare(got, want, rename = {}) {
  if (!got || !got.outputs) return {bad: -1, n: 0, first: '출력 없음: ' + JSON.stringify(got).slice(0, 200)};
  let bad = 0, first = null, n = 0;
  for (let t = 0; t < want.length; t++) {
    for (const [k, arr] of Object.entries(want[t])) {
      const g = got.outputs.ticks[t] && got.outputs.ticks[t].values[rename[k] || k];
      for (let i = 0; i < arr.length; i++) { n++; if (!g || g[i] !== arr[i]) { bad++; if (!first) first = `틱 ${t} ${k}[${i}] 정답 ${arr[i]} 실행 ${g && g[i]}`; } }
    }
  }
  return {bad, first, n};
}
// 두 실행 결과가 어느 틱·어느 출력에서 다른지
function diffTicks(a, b) {
  const d = [];
  a.ticks.forEach((tk, t) => { for (const k of Object.keys(tk.values)) if (!same(tk.values[k], b.ticks[t].values[k])) d.push(`${t}:${k}`); });
  return d;
}

(async () => {
  await rpc('initialize', {protocolVersion: '2025-03-26', capabilities: {}, clientInfo: {name: 'route-dodge', version: '0'}});
  const frames = paint(scene);
  const want = truth(frames, STARTS);
  // 0. 정답이 뜻 있는 시험인지
  {
    const empty = want.slice(0, 8).every(w => Object.values(w).every(a => a.every(v => v === 0)));
    // 8틱: (0,0) 탄환만 -> 1, (63,0) 은 탄환과 포탄이 같은 칸이라 포탄 2, (63,63) 탄환만 -> 1. 화면 밖 이웃은 0
    const corner = want[8]['칸.위협'][0] === 1 && want[8]['칸.위협'][63] === 2 && want[8]['칸.포탄'][63] === 1 && want[8]['칸.위협'][63 * 64 + 63] === 1;
    const dense = want[22]['구역.밀도'][3 * 8 + 3] === 1152 && want[22]['칸.포탄'][27 * 64 + 27] === 9;
    const noReset = truth(frames, STARTS.filter(s => s !== 36));
    const resid = !same(want[36]['위험.늘어남'], noReset[36]['위험.늘어남']) && want[36]['위험.늘어남'][27 * 64 + 27] === 1 && noReset[36]['위험.늘어남'][27 * 64 + 27] === 0;
    const drop = want[28]['위험.늘어남'].every(v => v === 0) && want[28]['구역.밀도'][27] === 0;   // 28: 갑자기 비움, 직전 1152 가 남아 늘어남 0
    const crowd = want.some(w => w['위험.붐빔'].includes(1)) && want.slice(36).some(w => w['칸.포탄'].some(v => v > 0) && w['칸.위협'].some((v, i) => v > 0 && w['칸.포탄'][i] === 0));
    rec('0 정답 자체 확인(빈 화면·귀퉁이·밀집 최대·판 시작 초기화·직전 틱 잔류·탄환/포탄 섞임)', empty && corner && dense && resid && drop && crowd,
      {why: `빈 ${empty} 귀퉁이 ${corner} 밀집 1152 ${dense} 초기화가 36틱 늘어남을 바꿈 ${resid} 비운 틱 늘어남 0 ${drop} 섞임 ${crowd}`});
  }
  // 1. 변환기: 직접 칠한 바이트와 같음, 행동·미래·숨은 열쇠는 읽지 않음, 기존 폴더 거부
  const SC = path.join(W, 'scene.jsonl'); fs.writeFileSync(SC, scene.map(l => JSON.stringify(l)).join('\n') + '\n');
  const SC2 = path.join(W, 'scene_clean.jsonl'); fs.writeFileSync(SC2, scene.map(l => JSON.stringify({start: l.start, bullets: l.bullets, shells: l.shells})).join('\n') + '\n');
  const cv = conv(['scene', SC, path.join(W, 'syn'), '--label', '합성']);
  const cv2 = conv(['scene', SC2, path.join(W, 'syn_clean'), '--label', '합성']);
  const cvDup = conv(['scene', SC, path.join(W, 'syn')]);
  const FR = path.join(W, 'syn/frames.bin'), ST = path.join(W, 'syn/starts.txt');
  {
    const bytes = cv.ok && fs.readFileSync(FR);
    const ex = (cv.excluded || []).map(e => e.key).sort();
    rec('1 변환기(직접 칠함과 같음·행동/미래/숨은 값 제외·기존 폴더 거부)', cv.ok && Buffer.compare(bytes, Buffer.from(frames.flat())) === 0 && same(cv.starts, STARTS) && cv2.ok && cv2.frames_sha256 === cv.frames_sha256 &&
      same(ex, ['action', 'hidden_seed', 'label_safe_move', 'next_bullets']) && cv.dropped_outside >= 3 * 14 && cvDup.ok === false && cvDup._rc === 2 && cv.label === '합성',
      {why: `frames ${cv.frames_sha256} 열쇠 지운 장면 ${cv2.frames_sha256}, 제외 ${ex.join(',')}, 화면 밖 버림 ${cv.dropped_outside}(경계 고정 42 + 움직이다 나간 탄), 기존 폴더 -> ${cvDup.error}`});
  }
  // 2. check 읽기만 -> 부착 전 실행 막음 -> build 부착 -> MCP build 이미 부착됨
  const A = setup('2_dodge');
  {
    const s0 = snap(A.d); const c = hw(['check', A.mf]); const mc = await mcp('hw_check', {path: A.mf}); const s1 = snap(A.d);
    const m = c.plan && c.plan.matched || [];
    const r0 = hw(['run', A.mf, '--frames', FR, '--starts', ST]);
    const b = hw(['build', A.mf]); const b2 = await mcp('hw_build', {path: A.mf});
    rec('2 check 읽기만·부착 전 실행 막음·build 부착', c.ok && mc.ok && same(s0, s1) && m.length === 2 && m.some(x => x.from === '칸.위협' && x.to === '위험.위협' && x.via === '같은 자리') &&
      m.some(x => x.from === '구역.밀도' && x.to === '위험.밀도' && x.via === '알리기' && x.range.max === 1152) && same(c.plan.matched, mc.plan.matched) &&
      r0.ok === false && b.ok && b.router.verdict === '부착' && b2.router.verdict === '이미 부착됨' && same(c.plan.stages, [['칸'], ['구역'], ['위험']]),
    {verdict: `${r0.router && r0.router.decision} -> ${b.router && b.router.verdict} -> ${b2.router && b2.router.verdict}`, why: `matched ${m.map(x => `${x.from}->${x.to}(${x.via})`).join(', ')} 단계 ${JSON.stringify(c.plan && c.plan.stages)}`});
  }
  // 3. 틱별 정답 대조: CLI·MCP × 작업자 1·2·3
  const hashes = new Set(); let cliOut = null;
  for (const w of [1, 2, 3]) {
    const r = hw(['run', A.mf, '--frames', FR, '--starts', ST, '--workers', String(w), '--outputs']);
    const c = compare(r, want); hashes.add(r.bits_hash); if (w === 1) cliOut = r.outputs;
    rec(`3 CLI 작업자 ${w} 틱별 정답 대조`, r.ok && c.bad === 0, {verdict: `${c.n} 값 어긋남 ${c.bad}`, why: c.first || `bits ${r.bits_hash}`});
    const m = await mcp('hw_run', {path: A.mf, frames: FR, starts: ST, workers: w, outputs: true});
    const cm = compare(m, want); hashes.add(m.bits_hash);
    rec(`3 MCP 작업자 ${w} 틱별 정답 대조(CLI 와 출력 같음)`, m.ok && cm.bad === 0 && same(m.outputs, cliOut), {verdict: `${cm.n} 값 어긋남 ${cm.bad}`, why: cm.first || `bits ${m.bits_hash}`});
  }
  rec('3 작업자 수·진입점과 상관없이 비트 해시 하나', hashes.size === 1, {why: [...hashes].join(',')});
  // 4. 초기화와 직전 틱 잔류: 36 을 판 시작에서 빼면 36틱의 위험.늘어남만 달라지고(직전 1152 가 남음), 정답과도 같음
  {
    const ST2 = path.join(W, 'starts_no36.txt'); fs.writeFileSync(ST2, '0 8 22\n');
    const r = hw(['run', A.mf, '--frames', FR, '--starts', ST2, '--outputs']);
    const c = compare(r, truth(frames, [0, 8, 22]));
    const d = r.ok ? diffTicks(cliOut, r.outputs) : ['실행 실패'];
    rec('4 판 시작 초기화·직전 틱 잔류', r.ok && c.bad === 0 && same(d, ['36:위험.늘어남']), {why: `정답 어긋남 ${c.bad}, 달라진 곳 ${d.join(' ')}`});
  }
  // 5. 입력 나열 순서: 규칙 순서 뒤집기, 무리 이름을 바꿔 내부 무리 순서 바꾸기
  {
    const B = setup('5a_reversed', m => { m.wires.reverse(); });
    const ren = {'칸': '하칸', '구역': '가구역', '위험': '나위험'};
    const C = setup('5b_renamed', m => {
      m.groups = Object.fromEntries(Object.entries(m.groups).map(([k, v]) => [ren[k], v]));
      for (const w of m.wires) for (const k of ['from', 'to']) { const [g, p] = w[k].split('.'); if (ren[g]) w[k] = ren[g] + (p !== undefined ? '.' + p : ''); }
    });
    const rn = Object.fromEntries(Object.keys(want[0]).map(k => { const [g, o] = k.split('.'); return [k, ren[g] + '.' + o]; }));
    for (const [X, name, r_] of [[B, '5a 규칙 순서 뒤집음', {}], [C, '5b 무리 이름·순서 바꿈', rn]]) {
      const b = hw(['build', X.mf]); const r = hw(['run', X.mf, '--frames', FR, '--starts', ST, '--workers', '3', '--outputs']);
      const c = compare(r, want, r_);
      rec(name, b.ok && r.ok && c.bad === 0 && r.bits_hash === [...hashes][0], {verdict: b.router && b.router.verdict, why: `${c.n} 값 어긋남 ${c.bad} ${c.first || ''} 단계 ${JSON.stringify(b.steps && b.steps[0] && b.steps[0].stages)}`});
    }
  }
  // 6. 재시작: 22틱부터 따로 돌린 결과가 전체 실행의 22틱 이후와 같음
  {
    const tail = path.join(W, 'tail.bin'), tailSt = path.join(W, 'tail_starts.txt');
    fs.writeFileSync(tail, Buffer.from(frames.slice(22).flat())); fs.writeFileSync(tailSt, '0 14\n');
    const r = hw(['run', A.mf, '--frames', tail, '--starts', tailSt, '--outputs']);
    const ok = r.ok && r.outputs.ticks.every((tk, i) => same(tk.values, cliOut.ticks[22 + i].values));
    rec('6 재시작(중간 판부터 실행 = 전체 실행의 해당 구간)', ok, {why: `같음 ${ok}`});
  }
  // 7. 원천 값 범위 밖(3) -> 입력 오류, 위치 표시, 원본·부착 기록 보존
  {
    const bad = Buffer.from(frames.flat()); bad[5 * CELLS + 10 * 64 + 20] = 3;
    const BF = path.join(W, 'bad_frames.bin'); fs.writeFileSync(BF, bad);
    const s0 = snap(A.d); const r = hw(['run', A.mf, '--frames', BF, '--starts', ST]); const m = await mcp('hw_run', {path: A.mf, frames: BF, starts: ST}); const s1 = snap(A.d);
    const f = (r.findings || [])[0] || {};
    rec('7 원천 값 범위 밖 -> 입력 오류(위치·보존)', r.ok === false && m.ok === false && /틱5/.test(String(f.at)) && /\(10,20\)/.test(String(f.at)) && same(s0, s1),
      {verdict: r.router && r.router.verdict, why: `${String(f.at).replace(W, '<W>')} ${f.message}`});
  }
  // 8. 저장된 실제 관측(masks.bin): 출처·정보 확인 후 세 구간(판 시작, 판 경계 걸침, 끝)을 직접 계산과 대조
  if (MASKS && fs.existsSync(MASKS) && MASK_STARTS && fs.existsSync(MASK_STARTS)) {
    const realStarts = fs.readFileSync(MASK_STARTS, 'utf8').split(/\s+/).filter(Boolean).map(Number);
    const all = fs.readFileSync(MASKS); const TT = all.length / CELLS;
    for (const [from, cnt, what] of [[0, 150, '첫 판 시작'], [450, 150, '판 경계 526 걸침'], [TT - 150, 150, '마지막 150틱(판 중간에서 자름)']]) {
      const dir = path.join(W, `real_${from}`);
      const cm = conv(['masks', MASKS, MASK_STARTS, String(from), String(cnt), dir]);
      const fr = []; for (let t = 0; t < cnt; t++) fr.push([...all.subarray((from + t) * CELLS, (from + t + 1) * CELLS)].map(v => v ? 1 : 0));
      const st = [0, ...realStarts.filter(s => s > from && s < from + cnt).map(s => s - from)];
      const r = hw(['run', A.mf, '--frames', path.join(dir, 'frames.bin'), '--starts', path.join(dir, 'starts.txt'), '--workers', '3', '--outputs']);
      const wantR = truth(fr, st); const c = compare(r, wantR);
      const busy = wantR.filter(w => w['위험.붐빔'].includes(1)).length;
      rec(`8 실제 관측 ${from}~${from + cnt - 1}틱(${what}) 직접 계산 대조`, cm.ok && same(cm.starts, st) && cm.missing.includes('탄환·포탄 종류 구분(값 2 없음)') && cm.cut_mid_episode === !realStarts.includes(from) && r.ok && c.bad === 0 && wantR.every(w => w['칸.포탄'].every(v => v === 0)),
        {verdict: `${c.n} 값 어긋남 ${c.bad}`, why: c.first || `판 시작 ${st.join(',')}, 탄 화소 ${cm.pixels}, 붐빔 있는 틱 ${busy}/${cnt}, 출처 sha ${cm.source_sha256}`, 없는정보: cm.missing});
    }
    // 9. 처리 시간: 저장 관측 전체를 작업자 1·2·3 으로(출력 싣지 않음). 비트 해시가 같아야 함
    const full = path.join(W, 'real_full');
    const cf = conv(['masks', MASKS, MASK_STARTS, '0', String(TT), full]);
    const hs = new Set();
    for (const w of [1, 2, 3]) {
      const r = hw(['run', A.mf, '--frames', path.join(full, 'frames.bin'), '--starts', path.join(full, 'starts.txt'), '--workers', String(w)]);
      hs.add(r.bits_hash);
      timing.push({what: `실제 관측 ${TT}틱 작업자 ${w}(hw.js 전체 왕복)`, ms: Math.round(r._ms), us_per_tick: Math.round(r._ms * 1000 / TT), ok: r.ok});
    }
    rec('9 실제 관측 전체 작업자 1·2·3 비트 해시 하나', cf.ok && hs.size === 1 && !hs.has(undefined), {why: `${[...hs].join(',')} / ${timing.map(t => `${t.us_per_tick}µs/틱`).join(' ')}`});
  } else skipped.push({case: '8·9 실제 관측', why: 'masks.bin·starts.txt 경로를 인자로 주면 실행'});
  // 10. 기존 판단 경로 보존과 비교 가능 여부
  {
    const g = cp.spawnSync('git', ['diff', '--stat', '502336a', '--', 'templates/shoot_dodge'], {cwd: ROOT, encoding: 'utf8'});
    const st = cp.spawnSync('git', ['status', '--porcelain', '--', 'templates/shoot_dodge'], {cwd: ROOT, encoding: 'utf8'});
    rec('10 기존 판단 경로(templates/shoot_dodge) 바뀌지 않음', g.status === 0 && g.stdout.trim() === '' && st.stdout.trim() === '', {why: `기준 502336a 와 차이 ${g.stdout.trim() || '없음'}`});
    const np = cp.spawnSync('python3', ['-c', 'import numpy'], {encoding: 'utf8'});
    if (np.status !== 0) skipped.push({case: '기존 회피 판단과 행동 비교', why: '이 가상머신의 python3 에 numpy 가 없어 decide.py(new_cards.escape_cost) 를 돌릴 수 없음. 설치하지 않음. 저장 관측에는 기체 위치·적·행동도 없어 같은 상태를 다시 만들 수 없음'});
    else skipped.push({case: '기존 회피 판단과 행동 비교', why: 'numpy 는 있으나 저장 관측에 기체 위치·적·행동이 없어 같은 상태를 만들 수 없음(합성 판단 상태 생성기는 아직 없음)'});
  }

  mcpChild.stdin.end();
  const passed = cases.filter(c => c.pass).length;
  fs.writeFileSync(path.join(W, 'RESULT_dodge.json'), JSON.stringify({passed, total: cases.length, cases, skipped, timing}, null, 2));
  for (const s of skipped) console.log(`건너뜀  ${s.case}  ${s.why}`);
  for (const t of timing) console.log(`시간  ${t.what}  ${t.ms}ms  ${t.us_per_tick}µs/틱`);
  console.log(`\n${passed}/${cases.length} 통과 -> ${path.join(W, 'RESULT_dodge.json')}`);
  process.exitCode = failures === 0 ? 0 : 1;
})().catch(e => { console.error(e); mcpChild.kill(); process.exitCode = 1; });
