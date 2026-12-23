'use strict';
// 라우터 관문(시제품, 2026-12-20). hw.js 의 작업 명령이 들어오면 요청과 모델을 먼저 검사한다.
// - 라우터가 필요 없는 평범한 모델: null 을 돌려 원래 경로를 그대로 탄다.
// - 덩어리 모델(.hwm.json): 원본은 읽기만 하고 임시 계획 -> 필수 검증(기존 check·review·run·verify + 라우터 대조)
//   -> 모두 '통과' 일 때만 부착 기록(<모델>.route.json)을 한 번에 쓴다. 건너뛴 필수 단계가 있으면 '검증 미완료' 로 막는다.
// - 결정할 수 없거나 실패하면 아무것도 쓰지 않고 원인과 고칠 곳을 알린다. 요청한 라우팅 실패를 원래 경로로 숨기지 않는다.
const fs = require('fs');
const path = require('path');
const os = require('os');
const cp = require('child_process');

const ROOT = path.join(__dirname, '..');
const FORMAT = 'hwblocks-chunk-model/1';
const REQUIRED = ['plan', 'check', 'review', 'run', 'verify', 'route-verify'];
// 진입점별 덩어리 모델 지원 여부. CLI(hw.js)와 MCP(hw_mcp.js)가 이 표 하나를 같이 쓴다.
const SUPPORT = {
  check: '지원(읽기만, 부착 안 함)', review: '지원(읽기만, 부착 안 함)', verify: '지원(읽기만, 부착 안 함)',
  build: '지원(필수 단계 모두 통과 때만 부착)', run: '지원(부착 기록이 맞을 때만 실행, --frames 필요)',
  export: '지원 안 함', convert: '지원 안 함', knobs: '지원 안 함', crosscheck: '지원 안 함'
};

function hwroutePath() {
  const p = process.env.HW_HWROUTE || path.join(ROOT, 'rust/hwroute/target/release/hwroute');
  return fs.existsSync(p) ? p : null;
}
function attachPath(file) { return file + '.route.json'; }

function callRoute(args) {
  const exe = hwroutePath();
  if (!exe) return {ok: false, missing: true, error: `hwroute 실행 파일이 없습니다 (${process.env.HW_HWROUTE || 'rust/hwroute/target/release/hwroute'}). 만들려면: cargo build --offline --release --manifest-path rust/hwroute/Cargo.toml`};
  const r = cp.spawnSync(exe, args, {encoding: 'utf8', maxBuffer: 1 << 28, timeout: 600000});
  try { return JSON.parse(r.stdout); } catch (e) { return {ok: false, error: `hwroute 출력을 읽을 수 없습니다: ${(r.stderr || r.stdout || '').slice(0, 300)}`}; }
}

/** 요청과 모델로 라우터 필요 여부를 정한다. 파일은 읽기만 한다. */
function decide(cmd, file, opts) {
  let text = null;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { /* 원래 경로가 파일 오류를 알린다 */ }
  const wantRoute = opts.route !== undefined;
  const byName = file.endsWith('.hwm.json');
  let doc = null;
  if (text !== null && /^\s*\{/.test(text)) { try { doc = JSON.parse(text); } catch (e) { doc = null; } }
  const looksChunk = !!(doc && (doc.groups || doc.wires || doc.kinds));
  const declared = !!(doc && doc.format === FORMAT);
  if (declared || byName) {
    if (!declared) return {decision: '결정 불가', why: `파일 이름은 덩어리 모델(.hwm.json)인데 format 이 ${FORMAT} 이 아닙니다`, at: `${file}#format`, fix: `"format": "${FORMAT}" 을 넣거나 평범한 회로 파일 이름으로 바꾸세요`};
    return {decision: '라우터 필요', why: '모델에 덩어리 종류·복제·연결 규칙이 있습니다'};
  }
  if (looksChunk) return {decision: '결정 불가', why: 'groups·wires·kinds 가 있지만 덩어리 모델 형식 표시가 없어 라우터가 필요한지 정할 수 없습니다', at: `${file}#format`, fix: `덩어리 모델이면 "format": "${FORMAT}" 과 .hwm.json 이름을 쓰고, 아니면 그 키를 빼세요`};
  if (wantRoute) return {decision: '결정 불가', why: '라우팅을 요청했지만 모델에 덩어리 구조(groups·wires)가 없습니다. 원래 경로로 대신 돌리지 않습니다', at: file, fix: '덩어리 모델(.hwm.json)을 주거나 --route 를 빼세요'};
  return {decision: '라우터 불필요', why: '덩어리 구조가 없는 평범한 모델입니다'};
}

function attachState(file, planSummary) {
  const p = attachPath(file);
  if (!fs.existsSync(p)) return {state: '없음', file: p};
  let rec;
  try { rec = JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return {state: '읽기 실패', file: p}; }
  if (!planSummary) return {state: '확인 못함(계획 실패)', file: p};
  if (rec?.format !== 'hwroute-attach/1' || rec.status !== '부착' ||
      REQUIRED.some(step => rec.steps?.[step] !== '통과')) return {state: '검증 미완료', file: p};
  if (rec.model !== path.basename(file)) return {state: '다른 모델의 기록', file: p};
  if (rec.structure_hash !== planSummary.structure_hash) return {state: '낡음(구조 바뀜)', file: p};
  if (rec.lane_hash !== planSummary.lane_hash) return {state: '낡음(연결 바뀜)', file: p};
  return {state: '부착됨', file: p, rec};
}

function blocked(cmd, file, d, extra = {}) {
  return {ok: false, command: cmd, file, router: {decision: d.decision, why: d.why}, findings: [{severity: '오류', kind: d.decision, at: d.at || file, message: d.why, fix: d.fix || ''}], ...extra};
}

/** 임시 폴더에 계획과 덩어리 회로 사본을 만든다. */
function tempPlan(file) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hwroute-'));
  const r = callRoute(['plan', file, '--emit', dir]);
  return {dir, r};
}

/**
 * ctx.transient: 모델이 호출이 끝나면 지워지는 임시 파일(MCP 의 source)인 경우. 부착 기록을 남길 곳이 없고
 * 덩어리 회로 상대 경로도 풀 수 없으므로 덩어리 모델이면 막는다(검증 결과가 임시 폴더와 함께 사라지거나 남에게 쓰이지 않게).
 */
function gate(cmd, file, opts, H, ctx = {}) {
  const d = decide(cmd, file, opts);
  if (d.decision === '라우터 불필요') return null;               // 원래 경로 그대로
  if (d.decision === '결정 불가') return blocked(cmd, file, d);
  // 라우터 필요
  if (!SUPPORT[cmd] || SUPPORT[cmd] === '지원 안 함')
    return blocked(cmd, file, {decision: '지원 안 함', why: `덩어리 모델의 '${cmd}' 는 지원하지 않습니다. 검사를 건너뛴 실행·내보내기를 막기 위해 원래 경로로도 돌리지 않습니다`, at: cmd,
      fix: `지원하는 진입점: ${Object.entries(SUPPORT).filter(([, v]) => v !== '지원 안 함').map(([k]) => k).join('·')}`}, {support: SUPPORT});
  if (ctx.transient)
    return blocked(cmd, file, {decision: '결정 불가', why: '덩어리 모델을 글 내용(source)으로 받았습니다. 부착 기록을 남길 모델 파일이 없고 덩어리 회로 경로를 풀 수 없어 검사·부착하지 않습니다', at: 'source',
      fix: '덩어리 모델은 path 로 .hwm.json 파일 경로를 주세요'});
  if (cmd === 'check') {                                         // 열기·검사만: 아무것도 쓰지 않는다
    const r = callRoute(['plan', file]);
    const att = attachState(file, r.ok ? r.plan : null);
    return {ok: !!r.ok, command: 'check', file, format: '덩어리 모델', router: {decision: d.decision, why: d.why, attached: att.state, wrote: false},
      ...(r.ok ? {plan: r.plan, time: r.time} : {}), findings: r.findings || (r.error ? [{severity: '오류', kind: '라우터', message: r.error}] : [])};
  }
  if (cmd === 'review') {
    const {dir, r} = tempPlan(file);
    try {
      if (!r.ok) return {ok: false, command: 'review', file, router: {decision: d.decision, wrote: false}, findings: r.findings || [{severity: '오류', kind: '라우터', message: r.error}]};
      const findings = [...(r.plan.notes || [])];
      let counts = {오류: 0, 경고: 0, 참고: 0};
      for (const e of r.emitted) {
        const rv = H.cmdReview(e.file);
        for (const f of rv.findings) findings.push({...f, at: `덩어리 ${e.group}: ${f.at || ''}`});
        for (const k of Object.keys(counts)) counts[k] += rv.counts[k] || 0;
      }
      counts.참고 += (r.plan.notes || []).length;
      return {ok: counts.오류 === 0, command: 'review', file, router: {decision: d.decision, wrote: false, connections: r.plan.connections}, counts, findings};
    } finally { fs.rmSync(dir, {recursive: true, force: true}); }
  }
  if (cmd === 'verify') { const r = callRoute(['verify', file]); return {ok: !!r.ok, command: 'verify', file, router: {decision: d.decision, wrote: false}, ...r}; }
  if (cmd === 'build') return build(file, opts, H, d);
  if (cmd === 'run') {
    const extra = ['inputs', 'inputs-file', 'ticks', 'hold-last', 'trace-why', 'trace'].filter(k => opts[k] !== undefined);
    if (extra.length) return blocked('run', file, {decision: '입력 오류', why: `덩어리 모델 실행은 원천 입력(--frames)만 받습니다. ${extra.join(', ')} 는 쓰지 않습니다`, at: extra.join(','), fix: `${extra.join(', ')} 를 빼고 --frames 를 주세요`});
    if (!opts.frames) return blocked('run', file, {decision: '결정 불가', why: '덩어리 모델 실행에는 원천 입력(--frames)이 필요합니다', fix: '--frames <바이트 파일> [--starts <판 시작 틱 목록>] 을 주세요'});
    const args = ['run', file, '--frames', String(opts.frames)];
    if (opts.starts) args.push('--starts', String(opts.starts));
    if (opts.workers) args.push('--workers', String(opts.workers));
    if (opts.outputs) args.push('--outputs');
    const r = callRoute(args);
    return {command: 'run', file, router: {decision: r.ok ? '라우터 부착 실행' : (r.decision || '막음'), why: r.ok ? '검증을 통과한 부착 기록과 구조가 맞습니다' : r.error}, ...r};
  }
}

function build(file, opts, H, d) {
  const steps = [];
  const {dir, r} = tempPlan(file);
  try {
    return verifyParts(file, opts, H, d, steps, dir, r);
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
}

function verifyParts(file, opts, H, d, steps, dir, r) {
  if (!r.ok) {
    steps.push({step: 'plan', status: r.missing ? '건너뜀' : '실패', ...(r.missing ? {why: r.error} : {}), findings: r.findings || [{severity: '오류', kind: '라우터', message: r.error}]});
    return result(file, d, steps, null, r.findings || [{severity: '오류', kind: '라우터', at: file, message: r.error, fix: ''}]);
  }
  steps.push({step: 'plan', status: '통과', connections: r.plan.connections, groups: r.plan.groups.map(g => `${g.name} ${g.count}개`), stages: r.plan.stages, time: r.time});
  // 덩어리 회로마다 기존 build(임시 사본, 내보내기도 임시 폴더로)
  const expected = new Set(r.plan.groups.map(g => g.name));
  const per = {};
  for (const e of r.emitted) {
    const b = H.cmdBuild(e.file, {...opts, o: path.join(dir, e.group + '.hwc')});
    for (const s of b.steps) (per[s.step] = per[s.step] || []).push({group: e.group, status: s.status, why: s.why || (s.error && s.error.message) || (s.top && s.top.filter(x => x.severity === '오류').map(x => x.message).join('; ')) || undefined});
    if (b.notice) (per.notice = per.notice || []).push(b.notice);
  }
  for (const name of ['check', 'review', 'run', 'verify', 'export']) {
    const list = per[name] || [];
    const seen = new Set(list.map(x => x.group));
    const complete = expected.size > 0 && list.length === expected.size && seen.size === expected.size &&
      list.every(x => expected.has(x.group) && x.status === '통과');
    const status = list.some(x => x.status === '실패') ? '실패' : complete ? '통과' : '건너뜀';
    steps.push({step: name, status, required: REQUIRED.includes(name), groups: list});
  }
  const failedEarly = steps.some(s => s.status === '실패');
  if (failedEarly) steps.push({step: 'route-verify', status: '건너뜀', required: true, why: '앞 단계 실패'});
  else {
    const v = callRoute(['verify', file]);
    steps.push({step: 'route-verify', status: v.ok ? '통과' : '실패', required: true, runs: v.runs, ticks: v.ticks, ...(v.error ? {why: v.error} : {})});
  }
  const res = result(file, d, steps, r.plan, [], per.notice);
  if (opts.o) res.router.out_ignored = `${opts.o}: 덩어리 모델 build 는 덩어리별 내보내기를 임시 폴더에서만 하고 지웁니다(.hwc 를 만들지 않음)`;
  return res;
}

function result(file, d, steps, plan, findings, notice) {
  const req = REQUIRED.map(n => steps.find(s => s.step === n) || {step: n, status: '건너뜀', why: '실행 안 됨'});
  const failed = req.filter(s => s.status === '실패').map(s => s.step);
  const skipped = req.filter(s => s.status !== '통과' && s.status !== '실패').map(s => s.step);
  const counts = {통과: 0, 실패: 0, 건너뜀: 0};
  for (const s of steps) counts[s.status]++;
  let verdict, wrote = false, attach = null;
  if (failed.includes('plan')) verdict = '입력 오류';
  else if (failed.length) verdict = '검증 실패';
  else if (skipped.length) verdict = '검증 미완료';
  else {
    const rec = {format: 'hwroute-attach/1', status: '부착', model: path.basename(file), structure_hash: plan.structure_hash, lane_hash: plan.lane_hash,
      connections: plan.connections, groups: plan.groups.map(g => ({name: g.name, count: g.count, inputs: g.inputs})), stages: plan.stages,
      steps: Object.fromEntries(req.map(s => [s.step, s.status]))};
    const p = attachPath(file);
    const att = attachState(file, plan);
    if (att.state === '부착됨' && JSON.stringify(att.rec.steps) === JSON.stringify(rec.steps)) { verdict = '이미 부착됨'; attach = p; }
    else {
      rec.attached_at = new Date().toISOString();
      const tmp = p + '.tmp-' + require('node:crypto').randomUUID();
      const fd = fs.openSync(tmp, 'wx', 0o600);
      try {
        try { fs.writeFileSync(fd, JSON.stringify(rec, null, 2) + '\n'); }
        finally { fs.closeSync(fd); }
        fs.renameSync(tmp, p);
      } finally {
        fs.rmSync(tmp, {force: true});
      }
      verdict = att.state === '없음' ? '부착' : `다시 부착(이전 기록: ${att.state})`; wrote = true; attach = p;
    }
  }
  const ok = verdict === '부착' || verdict.startsWith('다시 부착') || verdict === '이미 부착됨';
  const why = failed.length ? `필수 단계 실패: ${failed.join(', ')}` : skipped.length ? `필수 단계가 통과하지 않음(건너뜀): ${skipped.join(', ')}. 기존 build 의 ok 와 별개로 부착하지 않습니다` : '필수 단계 모두 통과';
  return {ok, command: 'build', file, router: {decision: d.decision, verdict, why, wrote, attach, connections: plan ? plan.connections : null}, counts, ...(notice ? {notice: notice.join(' ')} : {}), steps,
    findings: findings.length ? findings : (ok ? [] : [{severity: '오류', kind: verdict, at: file, message: why, fix: failed.length ? '실패한 단계의 내용을 보고 덩어리 회로나 모델을 고치세요' : '건너뛴 단계가 돌 수 있게 하세요(예: hwrun 빌드)'}])};
}

module.exports = {gate, decide, REQUIRED, SUPPORT, attachPath};
