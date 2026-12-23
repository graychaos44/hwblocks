#!/usr/bin/env node
'use strict';
// 신경망툴 MCP 서버(의존성 0). stdio 로 줄 단위 JSON-RPC 2.0 을 주고받는다.
// 명령 본체는 tools/hw.js 가 내보내는 함수를 그대로 쓴다(자식 프로세스 없음).
// 작은 로컬 모델이 배열·객체·수를 글자열로 줘도 받는다. 모르는 인자·빠진 인자는 칸 이름을 적어 알린다.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const HW = require('./hw.js'), L = require('./hw_lib.js');

const CIRCUIT = {
  path: {type: 'string', description: '회로 파일 경로(.hwt, 블록 JSON, 회로 JSON). source 와 둘 중 하나'},
  source: {type: 'string', description: '.hwt 글 내용 그대로. path 와 둘 중 하나'},
  route: {type: 'boolean', description: '참이면 라우터(덩어리 모델) 경로를 요청. 덩어리 모델이 아니면 원래 경로로 대신 돌리지 않고 막음(기본 꺼짐)'}
};
// 덩어리 모델(.hwm.json) 실행용. CLI 의 --frames·--starts·--workers 와 같다.
const ROUTE_RUN = {
  frames: {type: 'string', description: '덩어리 모델: 틱마다 원천 바이트를 이어 붙인 파일 경로'},
  starts: {type: 'string', description: '덩어리 모델: 판 시작 틱 번호 파일 경로(선택)'},
  workers: {type: 'integer', description: '덩어리 모델: 작업자 수(기본 1)'},
  outputs: {type: 'boolean', description: '덩어리 모델: 참이면 틱마다 모든 무리 출력 값을 결과 outputs 에 실음(예제용, 값 400만 개까지)'}
};
const INPUTS = {type: 'array', description: '입력 틱 목록 예 [[1,0],[0,1]]. 객체 {"칸이름":값} 도 됨'};
const TICKS = {type: 'integer', description: '앞에서 N 틱만 돌림'};
const HOLD = {type: 'boolean', description: '참이면 ticks 가 입력 틱 수보다 클 때 마지막 입력을 되풀이(기본 꺼짐, .hwt 의 `틱 [...] * N` 과 같은 효과)'};
const TRACE = {type: 'boolean', description: '참이면 틱마다 출력 칸 값을 가장 크게 정한 부품 사슬을 ticks[].why 에 냄(기본 꺼짐, 관찰만)'};
const OPT = {type: 'array', description: '최적화 목록. cse, incr, table 중에서', items: {type: 'string'}};
const OUT = {type: 'string', description: '출력 파일 경로(생략하면 임시 파일에 만들고 지움)'};

const TOOLS = [
  {name: 'hw_lib', description: '라이브러리 부품 목록(id, 이름, 분류, 포트, 가중치)', props: {}},
  {name: 'hw_lib_show', description: '부품 하나의 포트·설명·가중치·.hwt 사용법', props: {id: {type: 'string', description: '부품 id 또는 이름'}, definition: {type: 'boolean', description: '참이면 정의를 .hwt 로도 보여 줌'}}, required: ['id']},
  {name: 'hw_adapters', description: '맞춤 연결(포트 종류 자동 변환) 시험 목록', props: {}},
  {name: 'hw_presets', description: '프리셋(입력 묶음·시작 틀) 목록', props: {}},
  {name: 'hw_check', description: '회로를 컴파일해 오류·망 통계·범위 자르기 경고를 낸다', props: {...CIRCUIT}, circuit: true},
  {name: 'hw_review', description: '정적 리뷰(안 쓰는 것·자르기·중복·상수 조건·최적화 숫자)', props: {...CIRCUIT}, circuit: true},
  {name: 'hw_run', description: '틱별 출력과 기억 칸을 낸다', props: {...CIRCUIT, inputs: INPUTS, ticks: TICKS, hold_last: HOLD, trace_why: TRACE, ...ROUTE_RUN}, circuit: true},
  {name: 'hw_build', description: 'check, review, run, verify, export 를 한 번에', props: {...CIRCUIT, inputs: INPUTS, ticks: TICKS, hold_last: HOLD, opt: OPT, out: OUT}, circuit: true},
  {name: 'hw_export', description: '.hwc 로 내보낸다(파이썬 기준 구현과 비트 대조)', props: {...CIRCUIT, inputs: INPUTS, ticks: TICKS, hold_last: HOLD, opt: OPT, out: OUT}, circuit: true},
  {name: 'hw_convert', description: '.hwt, 블록 JSON, 회로 JSON 끼리 바꾼다. out 이 없으면 결과 글을 text 로 돌려줌', props: {...CIRCUIT, to: {type: 'string', description: 'hwt, blocks, circuit 중 하나'}, out: OUT, expand: {type: 'boolean', description: '참이면 라이브러리 함수를 줄이지 않고 풀어 씀'}, width: {type: 'integer', description: '글 폭'}}, circuit: true},
  {name: 'recipes_list', description: '기술 모음(recipes) 목록: 이름, 설명, 쓰는 곳, 입출력, 부품 수, 층 수, 기억 칸, 검사 명령', props: {}},
  {name: 'recipe_get', description: '기술 하나의 README, 회로(.hwt), 기준 구현(ref.js), 검사(check.js) 내용을 읽는다', props: {name: {type: 'string', description: 'recipes_list 의 이름'}}, required: ['name']},
  {name: 'hw_verify', description: 'JS 실행과 러스트 hwrun 실행의 f32 비트 대조(hwrun 없으면 건너뜀)', props: {...CIRCUIT, inputs: INPUTS, ticks: TICKS, hold_last: HOLD}, circuit: true}
];
for (const t of TOOLS) {
  t.inputSchema = {type: 'object', properties: t.props, additionalProperties: false, ...(t.circuit ? {} : {}), ...(t.required ? {required: t.required} : {})};
}

class ArgError extends Error {}

// 글자열로 온 배열·객체·수·불을 한 번 풀어 본다.
function coerce(name, v, type) {
  if (v === null || v === undefined) return v;
  const isStr = typeof v === 'string';
  if (type === 'string') { if (!isStr) throw new ArgError(`인자 ${name} 은 글자열이어야 합니다`); return v; }
  let x = v;
  if (isStr) { try { x = JSON.parse(v); } catch (e) { x = v; } }
  if (type === 'array') {
    if (typeof x === 'string' && name === 'opt') return x.split(',').map(s => s.trim()).filter(Boolean);
    if (!Array.isArray(x)) throw new ArgError(`인자 ${name} 은 배열이어야 합니다 (받은 값: ${JSON.stringify(v)})`);
    return x;
  }
  if (type === 'integer') { if (typeof x !== 'number' || !Number.isInteger(x)) throw new ArgError(`인자 ${name} 은 정수여야 합니다 (받은 값: ${JSON.stringify(v)})`); return x; }
  if (type === 'boolean') { if (x === 'true' || x === 1) x = true; if (x === 'false' || x === 0) x = false; if (typeof x !== 'boolean') throw new ArgError(`인자 ${name} 은 true/false 여야 합니다 (받은 값: ${JSON.stringify(v)})`); return x; }
  return v;
}
function parseArgs(tool, raw) {
  let args = raw === undefined || raw === null ? {} : raw;
  if (typeof args === 'string') { try { args = JSON.parse(args); } catch (e) { throw new ArgError('arguments 는 JSON 객체여야 합니다'); } }
  if (typeof args !== 'object' || Array.isArray(args)) throw new ArgError('arguments 는 JSON 객체여야 합니다');
  const names = Object.keys(tool.props), out = {};
  for (const k of Object.keys(args)) {
    if (!names.includes(k)) throw new ArgError(`모르는 인자 ${k}, 받는 인자는 ${names.length ? names.join(',') : '(없음)'}`);
    // inputs 는 배열 또는 객체 둘 다 허용
    if (k === 'inputs') {
      let x = args[k];
      if (typeof x === 'string') { try { x = JSON.parse(x); } catch (e) { throw new ArgError(`인자 inputs 는 JSON 이어야 합니다 (받은 값: ${JSON.stringify(args[k])})`); } }
      if (typeof x !== 'object' || x === null) throw new ArgError('인자 inputs 는 배열 또는 객체여야 합니다');
      out[k] = x;
    } else out[k] = coerce(k, args[k], tool.props[k].type);
  }
  for (const r of tool.required || []) if (out[r] === undefined) throw new ArgError(`필수 인자 ${r} 가 빠졌습니다, 받는 인자는 ${names.join(',')}`);
  if (tool.circuit) {
    const has = out.path !== undefined, hs = out.source !== undefined;
    if (!has && !hs) throw new ArgError('필수 인자 path 또는 source 가 빠졌습니다 (둘 중 하나), 받는 인자는 ' + names.join(','));
    if (has && hs) throw new ArgError('path 와 source 는 둘 중 하나만 주세요');
  }
  return out;
}

function hwOpts(a) {
  const o = {};
  if (a.inputs !== undefined) o.inputs = JSON.stringify(a.inputs);
  if (a.ticks !== undefined) o.ticks = String(a.ticks);
  if (a.hold_last) o['hold-last'] = true;
  if (a.trace_why) o['trace-why'] = true;
  if (a.opt !== undefined && a.opt.length) o.opt = a.opt.join(',');
  if (a.expand) o.풀어쓰기 = true;
  if (a.width !== undefined) o.width = String(a.width);
  if (a.to !== undefined) o.to = a.to;
  if (a.route) o.route = true;
  if (a.frames !== undefined) o.frames = a.frames;
  if (a.starts !== undefined) o.starts = a.starts;
  if (a.workers !== undefined) o.workers = String(a.workers);
  if (a.outputs) o.outputs = true;
  return o;
}

const RECIPES = path.join(__dirname, '..', 'recipes');
function recipesList() {
  const items = JSON.parse(fs.readFileSync(path.join(RECIPES, 'index.json'), 'utf8'));
  return {ok: true, command: 'recipes_list', count: items.length, items};
}
function recipeGet(n) {
  const items = JSON.parse(fs.readFileSync(path.join(RECIPES, 'index.json'), 'utf8'));
  const item = items.find(x => x.name === n);
  if (!item) throw new ArgError(`모르는 기술 ${n}, 받는 이름은 ${items.map(x => x.name).join(',')}`);
  const files = {};
  for (const f of fs.readdirSync(path.join(RECIPES, n))) {
    if (/\.(hwt|js|md)$/.test(f)) files[f] = fs.readFileSync(path.join(RECIPES, n, f), 'utf8');
  }
  return {ok: true, command: 'recipe_get', name: n, item, files};
}

function runTool(tool, a) {
  const name = tool.name;
  if (name === 'hw_lib') return HW.cmdLib([]);
  if (name === 'hw_lib_show') { const r = HW.cmdLib(['보기', a.id]); if (a.definition && r.id) r.definitionHwt = HW.cmdLibDefinition(r.id); return r; }
  if (name === 'hw_adapters') return HW.cmdAdapters();
  if (name === 'hw_presets') return HW.cmdPresets();
  if (name === 'recipes_list') return recipesList();
  if (name === 'recipe_get') return recipeGet(a.name);
  let dir = null, file = a.path;
  try {
    if (a.source !== undefined) {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hw_mcp_'));
      file = path.join(dir, 'source.hwt');
      fs.writeFileSync(file, a.source);
    }
    const o = hwOpts(a);
    let outFile = a.out;
    const needOut = name === 'hw_export' || name === 'hw_convert';
    if (needOut && !outFile) {
      dir = dir || fs.mkdtempSync(path.join(os.tmpdir(), 'hw_mcp_'));
      const to = a.to || 'hwt';
      outFile = path.join(dir, name === 'hw_export' ? 'out.hwc' : to === 'hwt' ? 'out.hwt' : to === 'circuit' ? 'out.circuit.json' : 'out.json');
    }
    if (name === 'hw_build' && !outFile && a.source !== undefined) outFile = path.join(dir, 'out.hwc');
    if (outFile) o.o = outFile;
    // 라우터 관문: hw.js main 과 같은 함수. source 는 호출 뒤 지워지는 임시 파일이라 transient 로 알린다.
    // 사용자가 준 out 만 관문에 넘긴다(위의 임시 out 은 원래 경로용).
    const g = HW.routeGate(name.slice(3), file, {...o, ...(a.out === undefined ? {o: undefined} : {})}, {transient: a.source !== undefined});
    if (g) { if (a.source !== undefined && g.file) g.file = '(source)'; return g; }
    let r;
    switch (name) {
      case 'hw_check': r = HW.cmdCheck(file); break;
      case 'hw_review': r = HW.cmdReview(file); break;
      case 'hw_run': r = HW.cmdRun(file, o); break;
      case 'hw_verify': r = HW.cmdVerify(file, o); break;
      case 'hw_export': r = HW.cmdExport(file, o); break;
      case 'hw_build': r = HW.cmdBuild(file, o); break;
      case 'hw_convert':
        r = HW.cmdConvert(file, o);
        if (!a.out && fs.existsSync(outFile)) r.text = fs.readFileSync(outFile, 'utf8');
        break;
    }
    if (a.source !== undefined && r && r.file) r.file = '(source)';
    return r;
  } finally {
    if (dir) fs.rmSync(dir, {recursive: true, force: true});
  }
}

function callTool(params) {
  const tool = TOOLS.find(t => t.name === (params || {}).name);
  if (!tool) return errResult(`모르는 도구 ${(params || {}).name}, 받는 도구는 ${TOOLS.map(t => t.name).join(',')}`);
  try {
    const a = parseArgs(tool, params.arguments);
    const r = runTool(tool, a);
    return {content: [{type: 'text', text: JSON.stringify(r)}], ...(r && r.ok === false ? {isError: true} : {})};
  } catch (e) {
    if (e instanceof ArgError || e.usage) return errResult(e.message);
    if (e instanceof L.CliError) return errResult(JSON.stringify({ok: false, error: e.info}));
    return errResult('내부 오류: ' + (e.stack || e.message));
  }
}
const errResult = m => ({content: [{type: 'text', text: m}], isError: true});

function handle(msg) {
  const {id, method, params} = msg;
  const isNote = id === undefined || id === null;
  if (isNote) return null;
  const ok = result => ({jsonrpc: '2.0', id, result});
  switch (method) {
    case 'initialize':
      return ok({protocolVersion: (params && params.protocolVersion) || '2024-11-05', capabilities: {tools: {}}, serverInfo: {name: 'hwblocks', version: '1.0.0'}});
    case 'ping': return ok({});
    case 'tools/list': return ok({tools: TOOLS.map(t => ({name: t.name, description: t.description, inputSchema: t.inputSchema}))});
    case 'tools/call': return ok(callTool(params));
    default: return {jsonrpc: '2.0', id, error: {code: -32601, message: `모르는 메서드 ${method}`}};
  }
}

function send(o) { process.stdout.write(JSON.stringify(o) + '\n'); }
function onLine(line) {
  if (!line.trim()) return;
  let msg;
  try { msg = JSON.parse(line); } catch (e) { return send({jsonrpc: '2.0', id: null, error: {code: -32700, message: 'JSON 을 읽지 못했습니다'}}); }
  if (Array.isArray(msg)) { const rs = msg.map(handle).filter(Boolean); if (rs.length) send(rs); return; }
  try { const r = handle(msg); if (r) send(r); }
  catch (e) { if (msg.id !== undefined) send({jsonrpc: '2.0', id: msg.id, error: {code: -32603, message: e.message}}); }
}
let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { onLine(buf.slice(0, i)); buf = buf.slice(i + 1); } });
process.stdin.on('end', () => { if (buf.trim()) onLine(buf); });
