#!/usr/bin/env node
'use strict';
// 신경망툴 터미널 도구. 웹 편집기 없이 만들고(.hwt) · 검사하고 · 돌리고 · 내보낸다.
// 기본 출력은 JSON 한 덩어리, --표 는 사람용 글. 실패는 0 이 아닌 종료 코드(1 = 검사 실패, 2 = 쓰는 법 틀림).
// 정본 문법: docs/HWT.md
const fs = require('node:fs'), path = require('node:path');
const H = require('../web/hwcore.js'), B = require('./block_state.js');
const P = require('../web/ports.js');
const HWT = require('./hwt.js'), L = require('./hw_lib.js'), R = require('./hw_review.js');

const FLAGS_WITH_VALUE = new Set(['--frames', '--starts', '--workers', '--n', '--seed', '--tol', '--edge', '-o', '--inputs', '--inputs-file', '--ticks', '--opt', '--to', '--width', '--out-dir', '--compare', '--trace', '--trace-names', '--knob']);
const FLAGS_BOOL = new Set(['--route', '--outputs', '--표', '--풀어쓰기', '--정의', '--help', '-h', '--hold-last', '--trace-why', '--keep-names', '--keep-input-keys', '--names-path', '--fast-adapters', '--packed', '--clip-warn', '--functions']);
const FLAG_ALIAS = {'--table': '--표', '--expand': '--풀어쓰기', '--def': '--정의'};   // 한글 옵션의 영문 별칭(ssh 한 줄에서 오타 방지)

const HELP = {
  main: `신경망툴 터미널 도구 (tools/hw.js)

쓰는 법: node tools/hw.js <명령> [인자] [옵션]

  lib [목록|보기 <id>]     라이브러리 부품(이름·분류·포트·설명·가중치)
  adapters                 맞춤 연결(포트 변환) 시험 목록
  presets                  프리셋 목록
  check <파일>             컴파일 오류 · 망 통계 · 범위 자르기 경고
  review <파일>            정적 리뷰(안 쓰는 것·자르기·중복·상수 조건·최적화 숫자)
  run <파일>               틱별 출력·기억 칸  [--inputs JSON|--inputs-file f] [--ticks N] [--hold-last] [--trace-why]
  export <파일> -o f.hwc   .hwc 내보내기     [--opt cse,incr,table]
  verify <파일>            JS 실행과 러스트 hwrun 실행의 f32 비트 대조
  crosscheck <파일> <ref.py:함수>  회로와 파이썬 판을 같은 무작위 입력으로 대조  [--n 10000] [--seed N] [--tol 0] [--edge 값,값]
  convert <입력> -o <출력> .hwt <-> 블록 JSON <-> 회로 JSON  [--to hwt|blocks|circuit] [--풀어쓰기] [--keep-names]
  knobs <파일>             .hwt 의 손잡이(이름·기본값·범위) 목록. 값은 모든 명령에서 --knob 이름=값 으로 바꿈
  build <파일> [-o f.hwc]  check -> review -> run -> verify -> export 한 번에
  help [명령]              도움말

<파일> 은 .hwt 글, 편집기 저장 형식(블록 JSON), 낮은 단계 회로 JSON(parts/cells), 라이브러리 부품 JSON 모두 됩니다.
공통 옵션: --표 또는 --table (사람용 표)   --help   --fast-adapters (기본 꺼짐: 맞춤 연결을 얕은 망으로, 값은 같음)
        --packed (기본 꺼짐: 압축 조립. .hwt 의 사용 id 와 convert 결과 블록 JSON 에 라이브러리 몸체 대신 {id, 내용 해시} 참조만 둠. 컴파일은 풀기->해시 검사->연결->연결 뒤 검사)
종료 코드: 0 통과 · 1 검사/실행 실패 · 2 쓰는 법 틀림
환경: HW_PYTHON(파이썬), HW_HWRUN(hwrun 실행 파일)`,
  lib: 'lib [목록]            라이브러리 목록(일반 부품 + 회로 부품)\nlib 보기 <id|이름>   포트·설명·가중치·.hwt 사용법  (--정의: 정의를 .hwt 로도 보여 줌)',
  adapters: 'adapters   adapters/*.test.json 의 맞춤 연결(포트 종류 자동 변환) 시험 목록',
  presets: 'presets   presets/index.json 의 프리셋(입력 묶음·시작 틀) 목록',
  check: 'check <파일> [--compare 다른파일[,또다른파일]]\n  (--functions: 함수별 부름 횟수·부품 수·한 번 부를 때 드는 몫을 functions 로 덧붙임, 기본 꺼짐)\n  컴파일하고 오류, 망 통계(가중치·연산 수·층·clippedConnections), 범위 자르기 경고를 낸다. 조건이 막아 줘서 받는 범위 안임이 증명되는 자르기(의도된 포화)는 경고 없이 stats.clippedProven 과 자동 변환 목록의 proven 으로 알린다.\n  --compare (기본 꺼짐): 같은 일을 하는 다른 형태(.hwt·블록 JSON·회로 JSON 아무거나)의 통계를 나란히 놓고, 항목마다 차이와 비율(다른 쪽/첫 파일)을 JSON compare 와 --표 의 표로 냅니다. 이 옵션이 없으면 출력은 예전과 같습니다.\n  --clip-warn (기본 꺼짐): 범위 자르기 경고에 처음 잘린 틱·값을 덧붙입니다(횟수는 observed.clippedTicks).',
  review: 'review <파일>   정적 리뷰. 오류가 있으면 종료 코드 1.\n  찾는 것: 안 쓰이는 칸·부품·함수 / 범위 자르기·자동 변환 / 같은 식 반복(cse)·최적화 전후 숫자 /\n  기억 칸 처음값 범위 밖·다음값 없음 / 항상 같은 조건 / 라이브러리와 같은 일을 하는 손 함수',
  run: 'run <파일> [--inputs JSON | --inputs-file f] [--ticks N] [--hold-last] [--trace-why [--names-path]] [--clip-warn] [--trace 파일.jsonl [--trace-names a,b]]\n  --trace <파일> (기본 꺼짐): 이름 붙은 중간값(정하기 이름·출력·기억 칸·입력 칸)을 틱마다 한 줄 JSON 으로 파일에 씁니다({tick,input,names,outputs,memory}). --trace-names a,b 이면 그 이름만. 계산은 그대로.\n  --clip-warn (기본 꺼짐): 실행 중 자르기가 값을 처음 자르는 틱에 경고를 stderr 에 자리마다 한 번 내고, 결과에 clips(자리·횟수·처음 틱·값·범위)를 붙입니다.\n  --hold-last (기본 꺼짐): --ticks 가 입력 틱보다 크면 마지막 입력을 되풀이합니다(.hwt 의 `틱 [...] * N` 과 같은 효과).\n  --trace-why (기본 꺼짐): 틱마다 출력 칸 값을 가장 크게 정한 부품 사슬을 ticks[].why 에 냅니다(관찰만, 계산은 그대로).\n  --names-path (기본 꺼짐, --trace-why 와 같이): 반복·내 블록 호출로 펼친 부품의 label 에 경로 전체를 붙입니다.\n  틱별 출력과 기억 칸. 입력은 파일의 틱 목록, 없으면 입력 칸 처음값 1틱.\n  --inputs 는 [[1,0],[0,1]] (틱 목록) · [1,0] (한 틱) · {"칸이름":값} 모두 됩니다.\n  덩어리 모델(.hwm.json, 부착 뒤): run <모델> --frames 원천바이트파일 [--starts 판시작파일] [--workers N] [--outputs(틱마다 모든 무리 출력)]',
  export: 'export <파일> -o out.hwc [--opt cse,incr,table] [--inputs ..]\n  JS 실행을 파이썬 기준 구현과 비트 대조한 뒤 .hwc 로 내보낸다. --opt 는 hwrun 으로 전·후 크기와 비트 대조를 함께 낸다(.hwc 자체는 최적화 전 정본).',
  verify: 'verify <파일> [--inputs ..] [--ticks N]\n  JS 실행과 러스트 hwrun 실행의 매 틱 현재 칸·다음 칸·출력 f32 비트를 대조한다. hwrun 이 없으면 건너뜀으로 표시한다.',
  convert: 'convert <입력> -o <출력> [--to hwt|blocks|circuit] [--풀어쓰기] [--keep-names [--names-path]] [--keep-input-keys]\n  --keep-input-keys (기본 꺼짐, .hwt -> 블록 JSON) 입력 선언 위치와 입력묶음에 쓴 키를 남겨 review 경고를 유지합니다.\n  --keep-names (기본 꺼짐, .hwt -> 회로 JSON): 회로 JSON 에 partNames(부품 id -> 정하기 이름과 줄:칸)를 덧붙입니다.\n  --names-path (기본 꺼짐, --keep-names 와 같이): 반복·내 블록 호출로 펼친 부품에 경로 전체(예 `정하기 x (3:5) [반복 I=2,J=1] #2`)를 달아 부품마다 이름이 다르게 합니다.\n  출력 이름이 .hwt 이면 글, .circuit.json 이거나 --to circuit 이면 낮은 단계 회로 JSON, 그 밖의 .json 은 블록 JSON.\n  블록 JSON -> .hwt 는 라이브러리 정의와 똑같은 함수를 `사용 id` 한 줄로 줄입니다. --풀어쓰기 는 줄이지 않습니다.',
  crosscheck: 'crosscheck <파일> <ref.py:함수> [--n 10000] [--seed 1] [--tol 0] [--edge 999,0.8]\n  같은 무작위 입력(처음값·양 끝·0·±1·반 칸·f32 바로 옆 값 같은 경계값을 일부러 섞음)을 회로와 파이썬 판에 넣고 출력 일치율을 잰다.\n  입력 칸 이름 순서 맞추기와 f32 변환은 도구가 한다. 일치 100% 가 아니면 종료 코드 1 과 어긋난 예(틱·입력·두 쪽 값)를 낸다.\n  파이썬 판: def 함수(inp) 또는 def 함수(inp, state)  (inp = {입력 칸 이름: f32 값}, state = 틱 사이에 이어지는 dict).\n  돌려주는 것: {출력 이름 또는 기억 칸 이름: 값} 또는 회로 출력 순서의 목록. 돌려준 이름만 비교한다.\n  --tol 은 허용 오차(기본 0 = f32 로 맞춘 값이 정확히 같아야 함). --edge 는 모든 입력 칸에 더할 경계값 목록.',
  knobs: 'knobs <파일> [--knob 이름=값]\n  .hwt 의 `손잡이 이름 = 기본값 [최소..최대]` 선언 목록(JSON knobs: 이름·기본값·최소·최대·지금 값·설명·줄:칸). 대조기·심판 도구가 이 목록을 읽어 값을 흔듭니다.\n  값을 바꾸려면 check·run·crosscheck·build 등 모든 명령에 --knob 이름=값[,이름=값] (여러 번 가능). 안 주면 기본값이고 회로는 손잡이 대신 그 숫자를 쓴 것과 같습니다.',
  build: 'build <파일> [-o out.hwc] [--out-dir 폴더] [--opt ..] [--inputs ..]\n  --out-dir (기본 out): 기본 출력 파일 <폴더>/<이름>.hwc 의 폴더. -o 가 있으면 -o 가 우선입니다.\n  hwrun 이 없으면 시작할 때 한 줄로 알리고 verify·--opt 가 건너뜀이 됩니다. check -> review -> run -> verify -> export. 앞 단계가 실패하면 뒤 단계는 건너뜀. 기본 출력 파일: out/<이름>.hwc'
};

function parseArgs(argv) {
  const pos = [], opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = FLAG_ALIAS[argv[i]] || argv[i];
    if (a === '--knob') {   // 손잡이 값: --knob 이름=값[,이름=값] (여러 번 써도 됨)
      if (i + 1 >= argv.length) throw usage('--knob 뒤에 이름=값 이 필요합니다');
      opts.knob = opts.knob || {};
      for (const kv of String(argv[++i]).split(',').filter(Boolean)) {
        const m = /^(.+?)=(.+)$/.exec(kv);
        if (!m) throw usage(`--knob 은 이름=값 꼴입니다 (받은 것: ${kv})`);
        opts.knob[m[1].trim()] = m[2].trim();
      }
    }
    else if (FLAGS_WITH_VALUE.has(a)) { if (i + 1 >= argv.length) throw usage(`${a} 뒤에 값이 필요합니다`); opts[a === '-o' ? 'o' : a.slice(2)] = argv[++i]; }
    else if (FLAGS_BOOL.has(a)) opts[a === '-h' ? 'help' : a.slice(2)] = true;
    else if (a.startsWith('--') || (a.startsWith('-') && a.length > 1 && !/^-\d/.test(a))) throw usage(`모르는 옵션 ${a}`);
    else pos.push(a);
  }
  return {pos, opts};
}
const usage = m => { const e = new Error(m); e.usage = true; return e; };

// ---------------------------------------------------------------- 명령
const CAT = () => HWT.library().index.categories;
function portSpec(s) { return {...s, text: R.portText(s)}; }

// 부품 하나를 써 보는 .hwt 글. 입력 포트마다 같은 규격의 입력 칸을 만들어 넘긴다(그대로 컴파일된다).
function usageHwt(it) {
  const lines = [`사용 ${it.id}`], args = [];
  it.ports.inputs.forEach((s, i) => {
    const n = 'x' + i;
    args.push(n);
    if (s.kind === 'onehot') lines.push(`정하기 ${n} = 값묶음(${Array.from({length: s.n}, (_, k) => `방향(${n}, ${s.n}, ${k})`).join(', ')})`);
    else {
      const q = P.normalize(s), kw = [`최소=${q.min}`, `최대=${q.max}`];
      if (q.default !== undefined) kw.push(`처음=${q.default}`); else if (q.min > 0 || q.max < 0) kw.push(`처음=${q.min}`);
      if (['int', 'bool', 'index'].includes(q.kind)) kw.push('정수=참');
      lines.push(`정하기 ${n} = 입력(${n}, ${kw.join(', ')})`);
    }
  });
  lines.push(`출력 결과 = 호출(${[it.id, ...args].join(', ')})`);   // 입력이 없는 부품(sc_flag)은 호출(id) 한 개
  return lines.join('\n');
}
function cmdLib(pos) {
  const lib = HWT.library(), sub = pos[0];
  if (!sub || sub === '목록') {
    const items = lib.index.items.map(it => ({
      id: it.id, name: it.name, category: it.category, categoryName: lib.index.categories[it.category], description: it.description,
      inputs: it.ports.inputs.map(portSpec), output: portSpec(it.ports.output), weights: it.network.weights, layers: it.network.layers
    }));
    const circuits = (lib.index.circuitItems || []).map(c => ({id: c.id, name: c.name, format: c.format, path: c.path, note: '회로 JSON 부품: `사용` 으로 끌어올 수 없고 check/run 에 파일로 넘깁니다'}));
    return {ok: true, command: 'lib', count: items.length, items, circuitItems: circuits};
  }
  const id = sub === '보기' ? pos[1] : sub;
  if (!id) throw usage('lib 보기 <id> 처럼 부품 id 를 주세요');
  const it = HWT.findLibraryItem(id);
  if (!it) {
    const c = (lib.index.circuitItems || []).find(c => c.id === id);
    if (c) return {ok: true, command: 'lib', circuitItem: c, note: `파일 library/${c.path} 를 check/run 에 직접 넘기세요`};
    L.fail('라이브러리', `없는 라이브러리 부품 '${id}' 입니다 (목록: lib 목록)`);
  }
  const args = it.ports.inputs.map((_, i) => 'x' + i);
  const flat = it.ports.inputs.reduce((n, s) => n + (s.kind === 'onehot' ? s.n : 1), 0);
  return {
    ok: true, command: 'lib', id: it.id, name: it.name, category: it.category, categoryName: lib.index.categories[it.category], description: it.description,
    inputs: it.ports.inputs.map(portSpec), output: portSpec(it.ports.output),
    network: {layers: it.network.layers, weights: it.network.weights, kinds: it.network.byLayer.reduce((a, l) => { for (const [k, v] of Object.entries(l.kinds)) a[k] = (a[k] || 0) + v; return a; }, {})},
    usage: usageHwt(it),
    flatInputCells: flat,
    testFile: 'library/' + it.path.replace(/\.json$/, '.test.json')
  };
}
function cmdLibDefinition(id) { const it = HWT.findLibraryItem(id); return HWT.write({blocks: {blocks: [it.definition]}}, {collapse: false, order: false}).text; }

function cmdAdapters() {
  const dir = path.join(L.ROOT, 'adapters');
  const items = fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort().map(f => {
    const j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    return {file: 'adapters/' + f, name: f.replace('.test.json', ''), from: portSpec(j.from), to: portSpec(j.to), pairs: (j.pairs || []).length};
  });
  return {ok: true, command: 'adapters', count: items.length, items};
}
function cmdPresets() {
  const idx = JSON.parse(fs.readFileSync(path.join(L.ROOT, 'presets/index.json'), 'utf8'));
  const items = idx.items.map(p => ({id: p.id, category: p.category, name: p.name, blocks: (p.blocks.blocks || []).length, file: 'presets/' + p.id + '.json'}));
  return {ok: true, command: 'presets', count: items.length, items};
}

function cmdKnobs(file) {
  const loaded = L.load(file);
  const knobs = (loaded.state && loaded.state.knobs) || [];
  return {ok: true, command: 'knobs', file, kind: loaded.kind, count: knobs.length, knobs, ...(knobs.length ? {} : {note: '이 파일에는 손잡이가 없습니다 (.hwt 에 `손잡이 이름 = 기본값 [최소..최대]` 줄로 선언)'})};
}
function format(loaded) { return {hwt: '.hwt 글', blocks: '블록 JSON', circuit: '회로 JSON', libitem: '라이브러리 부품 JSON'}[loaded.kind]; }

// 압축 조립: 참조를 풀었거나 --packed 이면 풀어낸 부품 해시·컴파일 회로 해시를 결과에 남긴다(둘 다 아니면 출력은 예전 그대로).
function packLinkOf(circuit) {
  if (circuit.packLink) return {packLink: circuit.packLink};
  if (require('./block_state.js').packedAssembly) return {packLink: {refs: 0, parts: [], circuitHash: require('../web/packlink.js').circuitHash(circuit)}};
  return {};
}
function cmdCheck(file, opts = {}) {
  const loaded = L.load(file), c = L.compile(loaded, {ids: true});
  const obs = L.observeClips(c, {detail: !!opts['clip-warn']}); // --clip-warn(기본 꺼짐): 처음 잘린 틱·값을 observed 에 덧붙임
  const proofs = L.clipProofs(c); // 조건이 막아 줘서 받는 범위 안임이 증명되는 자르기(의도된 포화)는 경고하지 않는다
  const warnings = (c.circuit.adapters || []).filter(a => a.kind === '범위 자르기').map((a, i) => {
    if (proofs[i]) return null;
    const p = HWT.posOfId(a.blockId);
    return {kind: '범위 자르기', ...(p ? {where: p, at: `${p.line}:${p.col}`} : (a.blockId ? {block: a.blockId} : {})),
      message: `값 범위 ${R.portText(a.from)} 이(가) 받는 쪽 ${R.portText(a.to)} 로 잘립니다` + L.clipText(obs[i]) + (obs[i] && obs[i].firstTick !== undefined ? ` [첫 잘림: 틱 ${obs[i].firstTick} 값 ${obs[i].firstValue}, 모두 ${obs[i].clippedTicks}틱]` : ''), ...(obs[i] ? {observed: obs[i]} : {})};
  }).filter(Boolean);
  let clipAt = 0;   // 범위 자르기 어댑터는 proofs 와 같은 순서다
  const adapters = (c.circuit.adapters || []).map(a => ({kind: a.kind, from: R.portText(a.from), to: R.portText(a.to), ...(HWT.posOfId(a.blockId) ? {at: `${HWT.posOfId(a.blockId).line}:${HWT.posOfId(a.blockId).col}`} : {}), ...(a.kind === '범위 자르기' && proofs[clipAt++] ? {proven: true} : {})}));
  const provenCount = adapters.filter(a => a.proven).length;
  const t = L.resolveTicks(c.circuit, c.program, {});
  const functions = !opts.functions || loaded.kind === 'circuit' ? [] : R.functionCosts(loaded.state, c.circuit);   // 함수별 부품 수(부르는 곳마다 몸이 펼쳐지므로 한 번 부를 때 드는 몫도)
  return {ok: true, command: 'check', file, format: format(loaded), stats: {...L.stats(c.program, c.circuit), ...(provenCount ? {clippedProven: provenCount} : {})}, inputTicks: Array.isArray(c.circuit.inputs) ? c.circuit.inputs.length : 0, warnings, adapters, ...(functions.length ? {functions} : {}), ...packLinkOf(c.circuit)};
}

// check --compare: 첫 파일(기준)과 다른 파일들의 망 통계 숫자 항목을 나란히 놓는다. 비율 = 다른 쪽 / 기준(기준이 0 이면 null).
const COMPARE_KEYS = ['parts', 'inputCells', 'memoryCells', 'outputs', 'ops', 'layers', 'weights', 'clippedConnections', 'automaticConnections', 'approximateComparisons'];
function cmdCompare(base, files) {
  const others = files.map(f => ({file: f, stats: cmdCheck(f).stats}));
  const rows = COMPARE_KEYS.filter(k => typeof base.stats[k] === 'number').map(k => ({
    key: k, base: base.stats[k],
    others: others.map(o => ({file: o.file, value: o.stats[k], delta: o.stats[k] - base.stats[k], ratio: base.stats[k] ? Math.round(o.stats[k] / base.stats[k] * 1000) / 1000 : null}))
  }));
  return {base: base.file, files, rows};
}
function runResult(loaded, opts, forRun = false) {
  if (forRun && opts['trace-names'] && !opts.trace) throw usage('--trace-names 는 --trace <파일> 과 같이 써야 합니다');
  const c = L.compile(loaded, {ids: !!(opts['trace-why'] || opts['clip-warn']), instances: !!(opts['trace-why'] && opts['names-path']), traceNames: forRun && !!opts.trace}); // --trace-why 일 때만 줄:칸 이름표용 id 를 단다(망·결과는 같다)
  const t = L.resolveTicks(c.circuit, c.program, opts);
  const js = L.runCircuit(c.circuit, t.ticks);
  return {c, t, js};
}
const num = v => Number.isFinite(v) ? v : String(v);
function cmdRun(file, opts) {
  const loaded = L.load(file), {c, t, js} = runResult(loaded, opts, true);
  const memNames = c.program.cells.filter(x => x.policy === 3).map(x => x.name);
  const ticks = js.ticks.map((r, i) => ({
    tick: r.tick, input: t.ticks[i],
    outputs: Object.fromEntries(Object.entries(r.outputs).map(([k, v]) => [k, num(v)])),
    memory: Object.fromEntries(memNames.map(n => [n, {현재: num(r.cells[n]), 다음: num(r.nextCells[n])}])),
    bits: r.bits
  }));
  if (opts['trace-why']) traceWhy(c.program, t.ticks, labelsOf(loaded, c.circuit, !!opts['names-path'])).forEach((w, i) => { ticks[i].why = w; });
  const res = {ok: true, command: 'run', file, inputSource: t.source, tickCount: ticks.length, memoryCells: memNames, stats: L.stats(c.program, c.circuit), ticks};
  if (opts.trace) { // 기본 꺼짐(--trace <파일> [--trace-names a,b]): 이름 붙은 중간값을 틱마다 한 줄 JSON 으로 파일에 씀. 계산은 그대로.
    const wanted = opts['trace-names'] ? String(opts['trace-names']).split(',').map(x => x.trim()).filter(Boolean) : null;
    res.trace = L.writeTrace(c, t.ticks, opts.trace, wanted);
  }
  if (opts['clip-warn']) { // 기본 꺼짐: 같은 입력으로 실행기를 한 번 더 돌려 자르기 자리마다 첫 잘림에 경고(stderr) 한 번, 횟수는 clips 에 요약
    const mon = L.clipMonitor(c, labelsOf(loaded, c.circuit), msg => process.stderr.write(msg + '\n')), runner = H.createRunner(c.program);
    t.ticks.forEach((input, i) => { runner.step(input); mon.step(runner, i + 1); });
    res.clips = mon.summary(); res.clippedSites = res.clips.filter(x => x.count).length;
  }
  return res;
}

// 서브 옵션 --trace-why: 출력 칸마다 값을 가장 크게 정한 부품 사슬(출력 쪽 -> 칸 쪽). 계산은 바꾸지 않고
// 같은 입력으로 실행기를 한 번 더 돌려 틱마다 모든 선의 값을 읽기만 한다.
// 고르는 규칙: 가중합·곱렐루 본행은 |계수*값| 이 가장 큰 항(같으면 앞 항), 비트반올림은 그 항, 표읽기는 뽑힌 후보.
// 곱렐루의 문이 닫혀(<=0) 값이 0 이면 거기서 끝(이유 '문 닫힘'), 기여가 모두 0 이어도 끝(이유 '기여 0').
// 부품 id -> '정하기 이름 (줄:칸)'. .hwt 글에서 온 회로만 채워진다(아니면 빈 표).
// pathNames=true(--names-path, 기본 꺼짐): 반복 번호·내 블록 호출로 펼친 부품은 '이름 (줄:칸) [반복 I=2 / 호출 호출3 함수]' 처럼
// 경로 전체를 달고, 같은 경로에 부품이 여럿이면 #번호 를 붙여 부품마다 이름이 달라지게 한다. 회로에는 compile 의 instances 로 얻은 partInst 가 있어야 한다.
function labelsOf(loaded, circuit, pathNames = false) {
  const lab = L.blockLabeler(loaded), out = new Map();
  if (!lab.size) return out;
  const inst = (pathNames && circuit.partInst) || {}, seen = new Map();
  for (const p of circuit.parts) {
    let t = lab.text(p.blockId); if (!t) continue;
    if (inst[p.id] !== undefined) t += ' [' + inst[p.id] + ']';
    if (pathNames) { const n = (seen.get(t) || 0) + 1; seen.set(t, n); if (n > 1) t += ' #' + n; }
    out.set(p.id, t);
  }
  return out;
}
function traceWhy(program, ticks, labels = new Map()) {
  const runner = H.createRunner(program), ncell = program.cells.length, f = Math.fround;
  const partOf = new Map();
  for (const [id, w] of program.wire) if (w >= ncell && !partOf.has(w)) partOf.set(w, id);
  const nameOf = w => w < ncell ? program.cells[w].name : (partOf.get(w) || '연산#' + (w - ncell));
  const rowSum = (terms, bias, v) => { let x = f(bias); for (const [w, k] of terms) x = f(x + f(f(k) * v[w])); return x; };
  const best = (terms, v) => { let b = null, bc = 0; for (const [w, k] of terms) { const c = Math.abs(f(f(k) * v[w])); if (c > bc) { bc = c; b = w; } } return b; };
  return ticks.map(input => {
    runner.step(input);
    const v = runner.values, why = {};
    for (const o of program.outputs) {
      const chain = []; let w = o.wire, end = null;
      for (let guard = 0; guard < 100000; guard++) {
        const e = {wire: w, name: nameOf(w), value: num(v[w])}; if (labels.has(e.name)) e.label = labels.get(e.name); // .hwt 이름표(있을 때만)
        if (w < ncell) { e.kind = program.cells[w].policy === 1 ? 'input' : 'memory'; chain.push(e); end = e.kind === 'input' ? '입력 칸' : '기억 칸'; break; }
        const op = program.ops[w - ncell]; e.kind = op.kind; chain.push(e);
        let nx = null;
        if (op.kind === 'index') {
          const n = Math.floor(rowSum(op.gate, op.gateBias, v));
          nx = Number.isNaN(n) ? null : op.candidates[Math.max(0, Math.min(op.candidates.length - 1, n))];
          e.picked = Number.isNaN(n) ? null : Math.max(0, Math.min(op.candidates.length - 1, n));
        } else {
          if (op.kind === 'reglu' && !(rowSum(op.gate, op.gateBias, v) > 0)) { e.gate = 'closed'; end = '문 닫힘'; break; }
          nx = best(op.terms, v);
        }
        if (nx === null) { end = op.kind !== 'index' && op.terms.length === 0 ? '상수' : op.bias !== 0 && op.kind === 'affine' ? '편향만' : '기여 0'; break; }
        w = nx;
      }
      why[o.name] = {value: num(v[o.wire]), ends: end, source: chain[chain.length - 1].name, chain};
    }
    return why;
  });
}

function parseOpt(opts) {
  if (!opts.opt) return null;
  const list = String(opts.opt).split(',').map(s => s.trim()).filter(Boolean);
  const bad = list.filter(x => !['cse', 'incr', 'table'].includes(x));
  if (bad.length) throw usage(`--opt 은 cse,incr,table 중에서 고르세요 (모르는 값: ${bad.join(',')})`);
  return list;
}
function cmdExport(file, opts) {
  if (!opts.o) throw usage('export 에는 -o <출력.hwc> 가 필요합니다');
  const opt = parseOpt(opts), loaded = L.load(file), {c, t, js} = runResult(loaded, opts);
  const py = L.pythonExport(c.circuit, t.ticks, js, opts.o);
  const out = {ok: py.ok && py.mismatches === 0, command: 'export', file, out: opts.o, bytes: fs.existsSync(opts.o) ? fs.statSync(opts.o).size : 0, ticks: t.ticks.length, stats: L.stats(c.program, c.circuit), python: {path: py.python, rc: py.rc, mismatches: py.mismatches, log: py.log}};
  if (opt) {
    const hw = L.hwrunCompare(c.circuit, t.ticks, js, {opt});
    out.opt = hw.skipped ? {skipped: true, reason: hw.reason} : hw.error ? {error: hw.error} : {passes: opt, bitMismatches: hw.mismatches, ticks: hw.ticks, ...(hw.opt || {}), note: '.hwc 파일은 최적화 전 정본입니다. opt 숫자는 hwrun 이 다시 써서 잰 크기입니다'};
    if (hw.error || (hw.mismatches || 0) > 0) out.ok = false;
  }
  if (!out.ok && !py.ok) out.error = {kind: '내보내기', message: py.log || '파이썬 내보내기 실패'};
  return out;
}
function cmdVerify(file, opts) {
  const loaded = L.load(file), {c, t, js} = runResult(loaded, opts);
  const hw = L.hwrunCompare(c.circuit, t.ticks, js, {});
  if (hw.skipped) return {ok: true, command: 'verify', file, skipped: true, reason: hw.reason, jsTicks: js.ticks.length};
  if (hw.error) return {ok: false, command: 'verify', file, error: {kind: 'hwrun', message: hw.error}};
  return {ok: hw.mismatches === 0, command: 'verify', file, skipped: false, ticks: hw.ticks, mismatches: hw.mismatches, detail: hw.detail, hwrun: hw.hwrun};
}

function cmdConvert(file, opts) {
  if (!opts.o) throw usage('convert 에는 -o <출력파일> 이 필요합니다');
  const loaded = L.load(file);
  let to = opts.to;
  if (!to) to = opts.o.endsWith('.hwt') ? 'hwt' : /\.circuit\.json$/.test(opts.o) ? 'circuit' : 'blocks';
  if (!['hwt', 'blocks', 'circuit'].includes(to)) throw usage('--to 는 hwt, blocks, circuit 중 하나입니다');
  const keepInputKeys = !!opts['keep-input-keys'];
  if (keepInputKeys && (loaded.kind !== 'hwt' || to !== 'blocks'))
    throw usage('--keep-input-keys 는 .hwt 를 블록 JSON 으로 바꿀 때만 쓸 수 있습니다');
  // 원본을 블록 상태로 맞춘다.
  let state, circuit;
  if (loaded.kind === 'circuit') {
    if (to === 'circuit') circuit = loaded.circuit;
    else { const ws = {}; B.fromCircuit(ws, loaded.circuit); state = ws.state; if (loaded.circuit.title) state.title = loaded.circuit.title; if (Array.isArray(loaded.circuit.inputs)) state.inputs = loaded.circuit.inputs; }
  } else state = loaded.kind === 'hwt' ? HWT.clean(loaded.state, {keepInputKeys}) : loaded.state;
  let packReport;
  if (state && opts.packed && to !== 'circuit') { const PK = require('./pack_link.js'); const r = PK.packState(state); state = r.state; packReport = r.report; }   // --packed: 몸체 복사를 참조로
  if (state && opts.풀어쓰기 && to === 'hwt') { const PL = require('../web/packlink.js'); if (PL.hasRefs(state)) state = require('./pack_link.js').unpackState(state).state; }   // 풀어쓰기는 몸체가 필요하다
  let text, warnings = [];
  if (to === 'circuit') {
    if (opts['keep-names'] && !circuit && loaded.kind === 'hwt') { // 기본 꺼짐: 회로에 partNames(부품 id -> '정하기 이름 (줄:칸)') 를 덧붙인다
      const cc = L.compile(loaded, {ids: true, instances: !!opts['names-path']});
      const {partInst, ...plain} = cc.circuit; // partInst 는 이름 만들 때만 쓰고 회로 JSON 에는 남기지 않는다
      circuit = {...plain, partNames: Object.fromEntries([...labelsOf(loaded, cc.circuit, !!opts['names-path'])])};
    }
    circuit = circuit || L.compile(loaded.kind === 'hwt' ? {...loaded, state: loaded.state} : loaded).circuit;
    text = JSON.stringify(circuit, null, 2) + '\n';
  } else if (to === 'blocks') text = JSON.stringify(state, null, 2) + '\n';
  else { const w = HWT.write(state, {collapse: !opts.풀어쓰기, width: opts.width ? Number(opts.width) : undefined}); text = w.text; warnings = w.warnings; }
  fs.mkdirSync(path.dirname(path.resolve(opts.o)), {recursive: true});
  fs.writeFileSync(opts.o, text);
  return {ok: true, command: 'convert', from: format(loaded), to: {hwt: '.hwt 글', blocks: '블록 JSON', circuit: '회로 JSON'}[to], out: opts.o, bytes: Buffer.byteLength(text), warnings, ...(packReport ? {packed: packReport} : {})};
}

function cmdReview(file) {
  const loaded = L.load(file);
  const r = R.review(loaded);
  return {command: 'review', file, format: format(loaded), ...r};
}

function cmdBuild(file, opts) {
  const steps = [];
  let failed = false;
  const stem = path.basename(file).replace(/(\.circuit)?\.(hwt|json)$/, '');
  const outFile = opts.o || path.join(opts['out-dir'] || 'out', stem + '.hwc'); // --out-dir (기본 out)
  const skip = (name, why) => steps.push({step: name, status: '건너뜀', why});
  const hwr = L.hwrunPath();
  const notice = hwr.path ? null : `hwrun 이 없어 verify(러스트 비트 대조)와 --opt 는 건너뜁니다. ${hwr.missing}`;
  const step = (name, fn) => {
    if (failed) return skip(name, '앞 단계 실패');
    try { const r = fn(); steps.push({step: name, ...r}); if (r.status === '실패') failed = true; }
    catch (e) { if (!(e instanceof L.CliError)) throw e; steps.push({step: name, status: '실패', error: e.info}); failed = true; }
  };
  step('check', () => { const r = cmdCheck(file); return {status: '통과', format: r.format, ...r.stats, clippedWarnings: r.warnings.length}; });
  step('review', () => { const r = cmdReview(file); return {status: r.ok ? '통과' : '실패', counts: r.counts, top: r.findings.slice(0, 5).map(f => ({severity: f.severity, kind: f.kind, at: f.at, message: f.message}))}; });
  let hasInputs = false;
  try { const l = L.load(file); const c = L.compile(l); hasInputs = (Array.isArray(c.circuit.inputs) && c.circuit.inputs.length > 0) || opts.inputs !== undefined || opts['inputs-file'] !== undefined; } catch (e) { /* 앞 단계가 이미 보고한다 */ }
  if (!hasInputs && !failed) skip('run', '파일에 입력 틱이 없습니다 (--inputs 로 줄 수 있습니다)');
  else step('run', () => { const r = cmdRun(file, opts); return {status: '통과', ticks: r.tickCount, inputSource: r.inputSource, lastOutputs: r.ticks[r.ticks.length - 1].outputs}; });
  step('verify', () => {
    const r = cmdVerify(file, opts);
    if (r.skipped) return {status: '건너뜀', why: r.reason};
    return {status: r.ok ? '통과' : '실패', ticks: r.ticks, mismatches: r.mismatches, ...(r.error ? {error: r.error} : {})};
  });
  step('export', () => {
    const r = cmdExport(file, {...opts, o: outFile});
    return {status: r.ok ? '통과' : '실패', out: r.out, bytes: r.bytes, pythonMismatches: r.python.mismatches, ...(r.opt ? {opt: r.opt} : {})};
  });
  const counts = {통과: 0, 실패: 0, 건너뜀: 0};
  for (const s of steps) counts[s.status]++;
  return {ok: counts.실패 === 0, command: 'build', file, out: outFile, counts, ...(notice ? {notice} : {}), steps};
}

// ---------------------------------------------------------------- 사람용 표
const pad = (s, n) => { s = String(s); return s + ' '.repeat(Math.max(0, n - [...s].length - ([...s].filter(c => /[ㄱ-힝]/.test(c)).length))); };
function table(rows, cols) {
  const w = cols.map(c => Math.max(...[c.h, ...rows.map(r => String(c.f(r)))].map(s => [...s].length + [...s].filter(ch => /[ㄱ-힝]/.test(ch)).length)));
  const line = r => cols.map((c, i) => pad(String(c.f(r)), w[i])).join(' | ').trimEnd();
  return [cols.map((c, i) => pad(c.h, w[i])).join(' | '), w.map(n => '-'.repeat(n)).join('-+-'), ...rows.map(line)].join('\n');
}
function renderText(r) {
  const out = [];
  if (r.ok === false && r.error) { out.push(`실패 [${r.error.kind}] ${r.error.line ? r.error.line + ':' + r.error.col + ' ' : ''}${r.error.message}`); return out.join('\n'); }
  switch (r.command) {
    case 'lib':
      if (r.items) {
        out.push(table(r.items, [{h: 'id', f: x => x.id}, {h: '분류', f: x => x.categoryName}, {h: '이름', f: x => x.name}, {h: '입력', f: x => x.inputs.map(s => s.text).join(', ').slice(0, 44)}, {h: '출력', f: x => x.output.text}, {h: '층', f: x => x.layers}, {h: '가중치', f: x => x.weights}]));
        out.push(`\n일반 부품 ${r.count}개` + (r.circuitItems.length ? ` + 회로 부품 ${r.circuitItems.length}개(${r.circuitItems.map(c => c.id).join(', ')})` : ''));
      } else if (r.id) {
        out.push(`${r.name} (${r.id}, ${r.categoryName})`, r.description, `입력: ${r.inputs.map(s => s.text).join(' | ')}`, `출력: ${r.output.text}`, `망: 층 ${r.network.layers}, 가중치 ${r.network.weights}, 종류 ${JSON.stringify(r.network.kinds)}`, '', '쓰는 법:', r.usage);
      } else out.push(JSON.stringify(r));
      break;
    case 'adapters': out.push(table(r.items, [{h: '이름', f: x => x.name}, {h: '에서', f: x => x.from.text}, {h: '로', f: x => x.to.text}, {h: '시험 쌍', f: x => x.pairs}])); break;
    case 'presets': out.push(table(r.items, [{h: 'id', f: x => x.id}, {h: '분류', f: x => x.category}, {h: '이름', f: x => x.name}, {h: '블록', f: x => x.blocks}])); break;
    case 'check':
      out.push(`${r.file} (${r.format}) 컴파일 통과`);
      out.push(Object.entries(r.stats).filter(([k]) => k !== 'clippedProven').map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}${k === 'clippedConnections' && r.stats.clippedProven ? ` (그 중 증명됨 ${r.stats.clippedProven}: 조건이 막아 줘서 받는 범위 안이라 경고 아님, 경고 ${r.warnings.length})` : ''}`).join('\n'));
      if (r.warnings.length) out.push('\n범위 자르기 경고:', ...r.warnings.map(w => `  ${w.at || w.block || ''} ${w.message}`));
      if (r.functions) out.push('\n함수별 부품 수(부를 때마다 몸이 한 번씩 펼쳐짐):', table(r.functions, [{h: '함수', f: x => x.name}, {h: '줄:칸', f: x => x.at || ''}, {h: '부름', f: x => x.calls}, {h: '부품', f: x => x.parts}, {h: '한 번에', f: x => x.partsPerCall === undefined ? '-' : x.partsPerCall}, {h: '전체 비중', f: x => (x.parts / Math.max(1, r.stats.parts) * 100).toFixed(1) + '%'}]));
      if (r.adapters.length) out.push('\n자동 변환:', ...r.adapters.map(a => `  ${a.at || ''} ${a.kind}: ${a.from} -> ${a.to}${a.proven ? ' [증명됨: 조건이 막아 줘서 받는 범위 안, 경고 아님]' : ''}`));
      if (r.compare) {
        out.push('\n형태 비교(차이 = 다른 쪽 - 기준, 비율 = 다른 쪽 / 기준):');
        const cols = [{h: '항목', f: x => x.key}, {h: '기준 ' + r.compare.base, f: x => x.base}];
        r.compare.files.forEach((f, i) => cols.push({h: f, f: x => x.others[i].value}, {h: '차이', f: x => (x.others[i].delta > 0 ? '+' : '') + x.others[i].delta}, {h: '비율', f: x => x.others[i].ratio === null ? '-' : x.others[i].ratio}));
        out.push(table(r.compare.rows, cols));
      }
      break;
    case 'review':
      out.push(`${r.file}: 오류 ${r.counts.오류} · 경고 ${r.counts.경고} · 참고 ${r.counts.참고}`);
      for (const f of r.findings) out.push(`[${f.severity}] ${f.at ? f.at + ' ' : ''}${f.kind}: ${f.message}\n    고치는 법: ${f.fix}`);
      if (r.opt && !r.opt.skipped && !r.opt.error) out.push(`최적화(${r.opt.opt}): 연산 ${r.opt.opsBefore} -> ${r.opt.opsAfter}, 가중치 ${r.opt.weightsBefore} -> ${r.opt.weightsAfter}`);
      break;
    case 'run':
      out.push(`${r.file}: ${r.tickCount}틱 (입력: ${r.inputSource})`);
      if (r.clips) out.push(r.clips.length ? '범위 넘침(자르기) 자리: ' + r.clips.map(x => `${x.name} ${x.count}틱` + (x.count ? ` (처음 틱 ${x.firstTick} 값 ${x.firstValue}, 범위 ${x.range.join('..')})` : '')).join(' / ') : '범위 넘침(자르기) 자리 없음');
      out.push(table(r.ticks, [{h: '틱', f: x => x.tick}, {h: '입력', f: x => JSON.stringify(x.input).slice(0, 40)}, {h: '출력', f: x => Object.entries(x.outputs).map(([k, v]) => `${k}=${v}`).join(' ').slice(0, 70)}, {h: '기억(현재>다음)', f: x => Object.entries(x.memory).map(([k, v]) => `${k}=${v.현재}>${v.다음}`).join(' ').slice(0, 50)}]));
      if (r.ticks.length && r.ticks[0].why) {
        const rows = [];
        for (const x of r.ticks) for (const [k, w] of Object.entries(x.why)) rows.push({tick: x.tick, k, w});
        out.push('\n결정 근거(출력 <- 가장 크게 정한 부품 ... 끝):');
        out.push(table(rows, [{h: '틱', f: x => x.tick}, {h: '출력', f: x => x.k + '=' + x.w.value}, {h: '사슬', f: x => x.w.chain.map(e => e.label || e.name).join(' <- ')}, {h: '끝', f: x => x.w.ends}]));
      }
      break;
    case 'export': out.push(`${r.ok ? '내보냄' : '실패'}: ${r.out} (${r.bytes} 바이트, ${r.ticks}틱 대조, 파이썬 어긋남 ${r.python.mismatches})`); if (r.opt) out.push('opt: ' + JSON.stringify(r.opt)); break;
    case 'verify': out.push(r.skipped ? `건너뜀: ${r.reason}` : `${r.ok ? '통과' : '실패'}: ${r.ticks}틱 hwrun 대조 어긋남 ${r.mismatches}`); break;
    case 'crosscheck':
      out.push(`${r.file} 대 ${r.ref}: ${r.ok ? '통과' : '어긋남'}: 일치 ${r.matched}/${r.n} = ${r.matchPercent}% (seed ${r.seed}, 허용오차 ${r.tol})`);
      out.push(table(Object.entries(r.perName), [{h: '이름', f: x => x[0]}, {h: '어긋남', f: x => x[1].mismatches}, {h: '서로 다른 값', f: x => x[1].distinct}, {h: '가장 흔한 값(몫)', f: x => `${x[1].topValue} (${(100 * x[1].topShare).toFixed(1)}%)`}]));
      if (r.notCompared.length) out.push('비교 안 함(파이썬 판이 안 돌려줌): ' + r.notCompared.join(', '));
      for (const w of r.warnings || []) out.push('주의: ' + w);
      for (const e of r.examples) out.push(`어긋난 예 틱 ${e.tick}: 입력 ${JSON.stringify(e.input)} 차이 ${JSON.stringify(e.diffs)}`);
      break;
    case 'knobs':
      out.push(`${r.file}: 손잡이 ${r.count}개`);
      if (r.count) out.push(table(r.knobs, [{h: '이름', f: x => x.name}, {h: '기본값', f: x => x.default}, {h: '지금 값', f: x => x.value}, {h: '범위', f: x => `${x.min === null ? '-' : x.min}..${x.max === null ? '-' : x.max}`}, {h: '줄:칸', f: x => x.line + ':' + x.col}, {h: '설명', f: x => x.note}]));
      else out.push(r.note);
      break;
    case 'convert': out.push(`${r.from} -> ${r.to}: ${r.out} (${r.bytes} 바이트)`, ...r.warnings); break;
    case 'build':
      if (r.notice) out.push('안내: ' + r.notice);
      out.push(`${r.file}: 통과 ${r.counts.통과} · 실패 ${r.counts.실패} · ` + (r.counts.건너뜀 ? `**건너뜀 ${r.counts.건너뜀}**` : `건너뜀 0`));
      out.push(table(r.steps, [{h: '단계', f: s => s.step}, {h: '결과', f: s => s.status}, {h: '내용', f: s => s.error ? `${s.error.line ? s.error.line + ':' + s.error.col + ' ' : ''}${s.error.message}` : s.why || summarize(s)}]));
      break;
    default: out.push(JSON.stringify(r));
  }
  return out.join('\n');
}
function summarize(s) {
  if (s.step === 'check') return `가중치 ${s.weights}, 연산 ${s.ops}, 층 ${s.layers}, 자르기 ${s.clippedConnections}` + (s.clippedProven ? `(증명됨 ${s.clippedProven}, 경고 ${s.clippedWarnings})` : '');
  if (s.step === 'review') return `오류 ${s.counts.오류} 경고 ${s.counts.경고} 참고 ${s.counts.참고}`;
  if (s.step === 'run') return `${s.ticks}틱`;
  if (s.step === 'verify') return `${s.ticks}틱 어긋남 ${s.mismatches}`;
  if (s.step === 'export') return `${s.out} 파이썬 어긋남 ${s.pythonMismatches}`;
  return '';
}

// ---------------------------------------------------------------- 진입
// 라우터 관문(시제품): 파일을 받는 작업 명령은 CLI·MCP 모두 여기를 먼저 지난다. null 이면 원래 경로.
const ROUTED = ['check', 'review', 'run', 'export', 'verify', 'build', 'convert', 'knobs', 'crosscheck'];
function routeGate(cmd, file, opts, ctx) {
  if (!ROUTED.includes(cmd)) return null;
  return require('./hw_route.js').gate(cmd, file, opts, {cmdBuild, cmdReview}, ctx);
}
function main(argv) {
  let parsed;
  try { parsed = parseArgs(argv); } catch (e) { return fin(2, {ok: false, error: {kind: '쓰는 법', message: e.message}}, {}); }
  const {pos, opts} = parsed, cmd = pos.shift();
  if (opts['fast-adapters']) require('./block_state.js').fastAdapters = true; // 기본 꺼짐. 켜면 이 실행의 모든 컴파일에 적용된다.
  if (opts.knob) HWT.knobOverrides = opts.knob; // 기본 꺼짐. .hwt 의 `손잡이` 값을 이 실행에서만 바꾼다.
  if (opts.packed) { require('./block_state.js').packedAssembly = true; HWT.packedAssembly = true; } // 기본 꺼짐. 압축 조립: 참조만 두고, 컴파일 때 풀어 검사한다.
  if (!cmd || cmd === 'help' || cmd === '--help' || (opts.help && !cmd)) {
    const topic = pos[0];
    process.stdout.write((topic && HELP[topic] ? HELP[topic] : HELP.main) + '\n'); return 0;
  }
  if (!HELP[cmd]) return fin(2, {ok: false, error: {kind: '쓰는 법', message: `모르는 명령 '${cmd}' (help 로 목록을 보세요)`}}, opts);
  if (opts.help) { process.stdout.write(HELP[cmd] + '\n'); return 0; }
  try {
    let r;
    const file = () => { if (!pos[0]) throw usage(`${cmd} 에는 <파일> 이 필요합니다`); return pos[0]; };
    // 라우터 관문(시제품): 요청과 모델을 먼저 검사한다. 라우터가 필요 없으면 null 이라 아래 원래 경로를 그대로 탄다.
    if (pos[0]) { const g = routeGate(cmd, pos[0], opts); if (g) return fin(g.ok === false ? 1 : 0, g, opts); }
    switch (cmd) {
      case 'lib': r = cmdLib(pos); break;
      case 'adapters': r = cmdAdapters(); break;
      case 'presets': r = cmdPresets(); break;
      case 'check': r = cmdCheck(file(), opts); if (opts.compare !== undefined) r.compare = cmdCompare(r, String(opts.compare).split(',').map(x => x.trim()).filter(Boolean)); break;
      case 'review': r = cmdReview(file()); break;
      case 'run': r = cmdRun(file(), opts); break;
      case 'export': r = cmdExport(file(), opts); break;
      case 'verify': r = cmdVerify(file(), opts); break;
      case 'convert': r = cmdConvert(file(), opts); break;
      case 'crosscheck': if (!pos[1]) throw usage('crosscheck 에는 <파일> <ref.py:함수> 두 개가 필요합니다'); r = require('./hw_crosscheck.js').crosscheck(file(), pos[1], opts); break;
      case 'build': r = cmdBuild(file(), opts); break;
      case 'knobs': r = cmdKnobs(file()); break;
    }
    if (opts.정의 && cmd === 'lib' && r.id) r.definitionHwt = cmdLibDefinition(r.id);
    return fin(r.ok === false ? 1 : 0, r, opts);
  } catch (e) {
    if (e instanceof L.CliError) return fin(1, {ok: false, command: cmd, error: e.info}, opts);
    if (e.usage) return fin(2, {ok: false, command: cmd, error: {kind: '쓰는 법', message: e.message}}, opts);
    return fin(1, {ok: false, command: cmd, error: {kind: '내부 오류', message: e.stack || e.message}}, opts);
  }
}
function fin(rc, r, opts) {
  if (opts.표) {
    const text = renderText(r) + (opts.정의 && r.definitionHwt ? '\n\n정의(.hwt):\n' + r.definitionHwt : '');
    (rc === 0 ? process.stdout : process.stdout).write(text + '\n');
    if (rc !== 0 && r.error) process.stderr.write(`오류: ${r.error.line ? r.error.line + ':' + r.error.col + ' ' : ''}${r.error.message}\n`);
  } else process.stdout.write(JSON.stringify(r) + '\n');
  return rc;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = {usageHwt, main, routeGate, cmdLib, cmdLibDefinition, cmdAdapters, cmdPresets, cmdCheck, cmdRun, cmdReview, cmdBuild, cmdConvert, cmdVerify, cmdExport, parseArgs};
