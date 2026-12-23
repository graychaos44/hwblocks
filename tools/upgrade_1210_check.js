#!/usr/bin/env node
'use strict';
// 12-10 남은 업그레이드(docs/UPGRADE_1210.md) 항목 검사. 항목마다 바뀐 부분만 본다. 결과 파일은 임시 폴더에만 쓴다.
// 실행: node tools/upgrade_1210_check.js   (무거운 일 없음)
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), cp = require('node:child_process'), assert = require('node:assert/strict');
const ROOT = path.join(__dirname, '..');
const H = require('../web/hwcore.js'), B = require('./block_state.js'), L = require('./hw_lib.js'), {run} = require('./run_node.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'up1210-'));
const hw = (...a) => { const r = cp.spawnSync('node', [path.join(__dirname, 'hw.js'), ...a], {encoding: 'utf8', cwd: ROOT, maxBuffer: 1 << 30}); return {rc: r.status, out: r.stdout, err: r.stderr, json: (() => { try { return JSON.parse(r.stdout); } catch (e) { return null; } })()}; };
const write = (n, t) => { const f = path.join(tmp, n); fs.writeFileSync(f, t); return f; };
let n = 0; const ok = (name, fn) => { fn(); n++; console.log('통과 ' + name); };
const only = process.argv.slice(2).filter(a => /^\d+$/.test(a));
const on = k => !only.length || only.includes(String(k));

// 1) 반복 블록 안 펼친 부품 이름 부여(--names-path)
if (on(1)) {
  const fifo = path.join(ROOT, 'recipes/fifo4/circuit.hwt');
  ok('1 --names-path 없으면 partNames 도 회로도 예전 그대로', () => {
    const a = path.join(tmp, 'a.circuit.json'), b = path.join(tmp, 'b.circuit.json');
    hw('convert', fifo, '-o', a, '--to', 'circuit', '--keep-names'); hw('convert', fifo, '-o', b, '--to', 'circuit', '--keep-names', '--names-path');
    const ca = JSON.parse(fs.readFileSync(a)), cb = JSON.parse(fs.readFileSync(b));
    assert.equal(ca.partInst, undefined); assert.equal(cb.partInst, undefined);
    assert.deepEqual({...cb, partNames: 0}, {...ca, partNames: 0}); // 부품·선은 같고 partNames 값만 다르다
    assert.ok(Object.keys(ca.partNames).length === Object.keys(cb.partNames).length);
  });
  ok('1 반복 부품은 반복 번호까지 달라지고 부품마다 이름이 유일', () => {
    const b = path.join(tmp, 'b.circuit.json'), v = Object.values(JSON.parse(fs.readFileSync(b)).partNames);
    assert.equal(new Set(v).size, v.length);
    for (const i of [0, 1, 2, 3]) assert.ok(v.some(x => x.includes(`[반복 i=${i}]`)), '반복 i=' + i);
    const base = JSON.parse(fs.readFileSync(path.join(tmp, 'a.circuit.json'))).partNames, shared = Object.values(base).filter(x => /값위치\[i\]/.test(x));
    assert.ok(new Set(shared).size < shared.length, '옵션 없으면 반복 부품이 같은 이름을 공유(이전 동작)');
  });
  ok('1 compile 코어: instanceNames 꺼지면 바이트 동일, 켜도 partInst 만 늘어남', () => {
    const loaded = L.load(path.join(ROOT, 'recipes/ring_traffic/circuit.hwt'));
    const off = L.compile(loaded, {ids: true}).circuit, on_ = L.compile(loaded, {ids: true, instances: true}).circuit;
    assert.equal(off.partInst, undefined); assert.ok(on_.partInst && Object.keys(on_.partInst).length > 0);
    const {partInst, ...rest} = on_; assert.equal(JSON.stringify(rest), JSON.stringify(off));
  });
  ok('1 run --trace-why --names-path 가 돌고 사슬 label 에 경로가 붙음(계산은 그대로)', () => {
    const f = write('chain.hwt', '정하기 a = 입력(a, 최소=0, 최대=3, 정수=참)\n반복 i = 0..1\n  정하기 y[i] = 더하기(a, 정수식(i))\n끝\n출력 o = 더하기(y[0], y[1])\n');
    const p = hw('run', f, '--trace-why', '--names-path', '--inputs', '[[2]]'), q = hw('run', f, '--trace-why', '--inputs', '[[2]]');
    assert.equal(p.rc, 0); assert.deepEqual(p.json.ticks[0].outputs, q.json.ticks[0].outputs);
    const lab = p.json.ticks[0].why.o.chain.map(e => e.label || '').join('|');
    assert.match(lab, /\[반복 i=[01]\]/, lab);
  });
}

// 2) check --compare
if (on(2)) {
  const A = path.join(ROOT, 'examples/hwt/counter.hwt'), Bf = path.join(ROOT, 'examples/counter.json');
  ok('2 check --compare 없으면 출력이 예전과 같고, 있으면 compare 표만 늘어남', () => {
    const base = hw('check', A), cmp = hw('check', A, '--compare', Bf);
    assert.equal(base.json.compare, undefined); const {compare, ...rest} = cmp.json; assert.deepEqual(rest, base.json);
    const w = compare.rows.find(r => r.key === 'weights'), o = compare.rows.find(r => r.key === 'ops');
    assert.equal(w.base, base.json.stats.weights); assert.equal(o.others[0].value, hw('check', Bf).json.stats.ops);
    assert.equal(o.others[0].delta, o.others[0].value - o.base); assert.equal(o.others[0].ratio, Math.round(o.others[0].value / o.base * 1000) / 1000);
  });
  ok('2 --표 표에 형태 간 열(차이·비율), 둘 이상·없는 파일·빈 값 처리', () => {
    const t = hw('check', A, '--compare', Bf + ',' + A, '--표'); assert.equal(t.rc, 0); assert.match(t.out, /형태 비교/); assert.match(t.out, /차이 \| 비율 .*차이 \| 비율/);
    assert.equal(hw('check', A, '--compare', path.join(tmp, 'none.json')).rc, 1);
    assert.equal(hw('check', A, '--compare').rc, 2);
    assert.equal(hw('check', A, '--compare', A).json.compare.rows.every(r => r.others[0].delta === 0), true); // 자기 자신과는 전부 0
  });
}

// 3) 학습 연결 최소 형식
if (on(3)) {
  const LS = require('./learned_schema.js');
  ok('3 저장소의 학습 연결 항목 전부(connections 아래 회로 JSON)가 최소 형식을 통과', () => {
    let files = 0, items = 0; const walk = d => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else if (/\.circuit\.json$/.test(f)) { const j = JSON.parse(fs.readFileSync(p, 'utf8')); if (!j.learnedConnections) continue; const r = LS.validate(j.learnedConnections); assert.deepEqual(r.errors, [], p); files++; items += r.count; } } };
    walk(path.join(ROOT, 'connections')); assert.ok(files >= 100 && items === files, `파일 ${files} 항목 ${items}`);
  });
  ok('3 틀린 예 5종은 각각 오류 1건으로 잡히고 review 도 오류(종료 1)', () => {
    const want = {no_id: /식별 값/, accuracy_percent: /accuracy/, test_states_float: /test_states/, not_object: /객체/, no_scene: /scene/};
    for (const [k, re] of Object.entries(want)) {
      const f = path.join(ROOT, 'tools/fixtures/learned_bad', k + '.circuit.json'), r = LS.validate(LS.itemsOf(L.load(f)));
      assert.equal(r.errors.length, 1, k); assert.match(r.errors[0], re, k);
      const rv = hw('review', f); assert.equal(rv.rc, 1, k); assert.ok(rv.json.findings.some(x => x.kind === '학습 연결 형식' && x.severity === '오류'), k);
    }
  });
  ok('3 .hwt 학습연결·경고·형식 밖 목록, 맞는 파일 review 는 학습 연결 지적 없음', () => {
    const f = write('lc.hwt', '정하기 a = 입력(a, 최소=0, 최대=1, 정수=참)\n출력 o = a\n학습연결 {"items":[{"id":"x","scene":"state","accuracy":0.9}]}\n');
    const r = hw('review', f); assert.ok(r.json.findings.some(x => x.kind === '학습 연결 형식' && x.severity === '경고' && /test_states/.test(x.message)));
    assert.equal(LS.validate({items: []}).errors.length, 1); assert.equal(LS.validate(undefined).count, 0);
    const good = hw('review', path.join(ROOT, 'connections/connect4_linear_input_11.circuit.json')); assert.ok(!good.json.findings.some(x => x.kind === '학습 연결 형식'));
    assert.equal(hw('review', path.join(ROOT, 'examples/toggle.json')).json.findings.some(x => x.kind === '학습 연결 형식'), false);
  });
}

// 4) 상태 부품 타이밍 문서: 표의 예와 경고 항을 라이브러리·review 로 다시 대조
if (on(4)) {
  const {workspace} = require('./make_library.js'), store = require('./lib_store.js'), cat = Object.fromEntries(store.listing().items.map(i => [i.id, store.item(i)]));
  const doc = fs.readFileSync(path.join(ROOT, 'docs/MANUAL.md'), 'utf8'), tsec = doc.slice(doc.indexOf('## 상태 부품 타이밍'), doc.indexOf('## 포트 규격과 맞춤 연결'));
  const probes = {
    toggle: [[[1], [0], [0], [1], [1], [0]], '1,1,1,0,1,1'], counter: [[[1, 3], [1, 3], [1, 3], [0, 3], [1, 3], [1, 3], [1, 1]], '1,2,3,3,3,3,1'],
    cooldown: [[[1, 3], [0, 3], [0, 3], [0, 3], [0, 3], [1, 3], [1, 0], [0, 3]], '1,1,1,0,0,1,0,0'], rising: [[[0], [1], [1], [0], [1]], '0,1,0,0,1'],
    falling: [[[1], [1], [0], [0], [1], [0]], '0,0,1,0,0,1'], changed: [[[0], [0], [2], [2], [3], [0]], '0,0,1,0,1,1'], latch: [[[0, 0], [1, 0], [0, 0], [0, 1], [0, 0], [1, 1]], '0,1,1,0,0,1'],
    hold_timer: [[[1, 3], [1, 3], [1, 3], [1, 3], [0, 3], [1, 3], [1, 3]], '0,0,1,1,0,0,0'], peak: [[[3, 0], [5, 0], [2, 0], [2, 1], [1, 0], [4, 0]], '3,5,5,0,1,4'],
    delay2: [[[1], [2], [3], [4], [5]], '0,0,1,2,3'], recent_count: [[[1], [1], [0], [0], [0], [1]], '1,2,2,1,0,1']};
  ok('4 표의 11개 부품 예가 라이브러리 실행과 같고 문서에 같은 출력이 적혀 있음', () => {
    for (const [id, [ticks, want]] of Object.entries(probes)) {
      const c = B.compileState(workspace(cat[id])); c.inputs = ticks; const got = run(c).ticks.map(t => Object.values(t.outputs)[0]).join(',');
      assert.equal(got, want, id); assert.ok(tsec.includes('`' + id + '`') && tsec.includes('-> ' + want), id + ' 문서 행');
    }
  });
  ok('4 항상 같은 조건: 표에 적은 항(고르기·and·not·비교 >=)만 걸리고 안 걸린다 한 곳은 안 걸림', () => {
    const IN = {b: '입력(x%, 최소=0, 최대=1, 정수=참)', c: '입력(c%, 최소=0, 최대=16, 정수=참)', v: '입력(v%, 최소=0, 최대=8, 정수=참)', d: '입력(d%, 최소=-4, 최대=4, 정수=참)'};
    const kinds = {toggle: 'b', counter: 'bc', cooldown: 'bc', rising: 'b', falling: 'b', changed: 'd', latch: 'bb', hold_timer: 'bc', peak: 'vb', delay2: 'v', recent_count: 'b'};
    const warn = (id, pos, val) => { const a = [...kinds[id]].map((k, i) => i === pos ? String(val) : IN[k].replace('%', i)).join(', ');
      const f = write('w.hwt', `사용 ${id}\n출력 o = 호출(${id}, ${a})\n`); return hw('review', f).json.findings.filter(x => x.kind === '항상 같은 조건').map(x => x.message); };
    const has = (m, re) => m.some(x => re.test(x));
    for (const v of [0, 1]) { assert.ok(has(warn('toggle', 0, v), /고르기 조건/)); assert.ok(has(warn('cooldown', 0, v), /고르기 조건/)); assert.ok(has(warn('latch', 0, v), /고르기 조건/)); assert.ok(has(warn('latch', 1, v), /고르기 조건/)); assert.ok(has(warn('hold_timer', 0, v), /고르기 조건/)); assert.ok(has(warn('peak', 1, v), /고르기 조건/)); assert.ok(has(warn('rising', 0, v), /'and' 의 입력 앞쪽/)); assert.ok(has(warn('falling', 0, v), /'not' 의 입력 앞쪽/)); }
    assert.ok(has(warn('hold_timer', 1, 0), /비교 '>='/)); assert.equal(warn('hold_timer', 1, 3).length, 0);
    for (const [id, pos, val] of [['counter', 0, 1], ['counter', 1, 5], ['cooldown', 1, 4], ['changed', 0, 0], ['peak', 0, 8], ['delay2', 0, 8], ['recent_count', 0, 1]]) assert.equal(warn(id, pos, val).length, 0, id + ' ' + pos);
  });
}

// 6) 기억묶음 리셋값 목록
if (on(6)) {
  ok('6 리셋값=[..] 칸별 리셋: 독립 기준 구현과 매 틱 출력·기억 칸 대조', () => {
    const r = hw('run', path.join(ROOT, 'examples/options/memgroup_list.hwt')).json, rv = [0, 5, 9]; let s = [0, 0, 0], compared = 0;
    for (const t of r.ticks) {
      const [inc, clr] = t.input, next = s.map((v, i) => clr ? rv[i] : Math.min(v + inc * (i + 1), 9));
      for (let c = 0; c < 3; c++) { const m = t.memory[`레지[${c}]`]; assert.equal(m.현재, s[c]); assert.equal(m.다음, next[c]); assert.equal(t.outputs['r' + c], s[c]); compared += 3; }
      s = next;
    }
    assert.ok(compared >= 90);
  });
  ok('6 숫자 하나 리셋값은 예전과 같고(목록 [0,0,0] 과 출력 동일), 목록 오류는 문법 오류', () => {
    const one = fs.readFileSync(path.join(ROOT, 'examples/options/memgroup.hwt'), 'utf8');
    const a = hw('run', path.join(ROOT, 'examples/options/memgroup.hwt')).json, b = hw('run', write('z.hwt', one.replace('리셋값=0)', '리셋값=[0, 0, 0])'))).json;
    assert.deepEqual(a.ticks, b.ticks); assert.deepEqual(a.stats, b.stats);
    const c0 = L.compile(L.load(path.join(ROOT, 'examples/options/memgroup.hwt'))).circuit, c1 = L.compile(L.load(write('z.hwt', one.replace('리셋값=0)', '리셋값=[0, 0, 0])')))).circuit;
    assert.equal(JSON.stringify(c0), JSON.stringify(c1));
    const bad = (t, re) => { const x = hw('check', write('e.hwt', t)); assert.equal(x.rc, 1); assert.match(x.json.error.message, re); };
    bad(one.replace('리셋값=0)', '리셋값=[0, 5])'), /리셋값 목록의 수\(2\)가 기억묶음 개수\(3\)/);
    bad(one.replace('리셋=지움, 리셋값=0)', '리셋값=[0, 1, 2])'), /리셋=식 과 같이/);
    bad(one.replace('리셋값=0)', '리셋값=[0, 5, 9')+'\n', /닫히지 않은|리셋값 목록/);
  });
}

// 5) 예제 3개: MCP 대조 하네스, 공유 LCG, 라인 테이블 생성기
if (on(5)) {
  const EX = path.join(ROOT, 'examples');
  ok('5 MCP 대조 하네스: 통과하고, 기준 구현을 일부러 틀리게 한 사본은 어긋남을 잡음', () => {
    const r = cp.spawnSync('node', [path.join(EX, 'harness/mcp_harness.js')], {encoding: 'utf8'}); assert.equal(r.status, 0, r.stdout + r.stderr); assert.match(r.stdout, /8틱 대조, 어긋남 0/);
    const src = fs.readFileSync(path.join(EX, 'harness/mcp_harness.js'), 'utf8').replace("path.join(__dirname, '../..')", JSON.stringify(ROOT)).replace('p ? 1 - on : on', 'p ? on : on'); // 심은 결함: 토글이 안 뒤집힘
    const bad = cp.spawnSync('node', [write('bad_harness.js', src)], {encoding: 'utf8'}); assert.equal(bad.status, 1); assert.match(bad.stdout, /어긋남 [1-9]/);
  });
  ok('5 공유 LCG: JS 와 파이썬이 첫 값·합·출력열까지 같고, 러스트 조각이 낸 값(문서)과도 같음', () => {
    const j = cp.spawnSync('node', [path.join(EX, 'embed_lcg/lcg.js')], {encoding: 'utf8'}), p = cp.spawnSync('python3', [path.join(EX, 'embed_lcg/lcg.py')], {encoding: 'utf8'});
    assert.equal(j.status, 0, j.stderr); assert.equal(p.status, 0, p.stderr); assert.equal(j.stdout, p.stdout);
    const j2 = cp.spawnSync('node', [path.join(EX, 'embed_lcg/lcg.js'), '7', '40'], {encoding: 'utf8'}), p2 = cp.spawnSync('python3', [path.join(EX, 'embed_lcg/lcg.py'), '7', '40'], {encoding: 'utf8'}); assert.equal(j2.stdout, p2.stdout);
    const doc = fs.readFileSync(path.join(ROOT, 'docs/EMBED.md'), 'utf8'); assert.ok(doc.includes('2219606756 951873779 985432502 4269149597 2251240024') && doc.includes('x.wrapping_mul(1664525).wrapping_add(1013904223)'));
    assert.ok(j.stdout.includes('2219606756 951873779 985432502 4269149597 2251240024'));
  });
  ok('5 라인 테이블: 줄 수(3x3=8, 사목 6행 7열=69), 판 승자 회로가 모든 3x3 판 19683개에서 독립 기준과 같음, 생성 결과 파일이 재현됨', () => {
    const G = require('../examples/line_table/gen_lines.js');
    assert.equal(G.lines(3, 3, 3).length, 8); assert.equal(G.lines(7, 6, 4).length, 69); assert.equal(G.lines(5, 5, 4).length, 28);
    assert.deepEqual(G.lines(3, 3, 3)[0], [0, 1, 2]); assert.deepEqual(G.lines(3, 3, 3)[7], [2, 4, 6]);
    const file = path.join(EX, 'line_table/tictactoe3.hwt'); assert.equal(fs.readFileSync(file, 'utf8'), G.hwt(3, 3, 3));
    const boards = []; for (let v = 0; v < 19683; v++) { const b = []; let x = v; for (let i = 0; i < 9; i++) { b.push(x % 3); x = Math.floor(x / 3); } boards.push(b); }
    const winner = b => { let w = 0; for (const [dr, dc] of [[0, 1], [1, 0], [1, 1], [1, -1]]) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) { const cells = [0, 1, 2].map(i => [r + dr * i, c + dc * i]); if (cells.some(([y, x]) => y < 0 || y > 2 || x < 0 || x > 2)) continue; const v = cells.map(([y, x]) => b[y * 3 + x]); if (v[0] && v[0] === v[1] && v[1] === v[2]) w = Math.max(w, v[0]); } return w; };
    const f = write('boards.json', JSON.stringify(boards)), r = hw('run', file, '--inputs-file', f); assert.equal(r.rc, 0, r.err);
    let bad = 0, wins = 0; r.json.ticks.forEach((t, i) => { const want = winner(boards[i]); if (t.outputs['승자'] !== want) bad++; if (want) wins++; });
    assert.equal(r.json.tickCount, 19683); assert.equal(bad, 0); assert.ok(wins > 3000 && wins < 19683);
    // 심은 결함: 줄 하나(반대각)를 빠뜨린 생성기는 잡혀야 한다
    const g2 = write('broken.hwt', fs.readFileSync(file, 'utf8').replace('줄6, 줄7', '줄6, 줄6'));
    const r2 = hw('run', g2, '--inputs-file', f); assert.ok(r2.json.ticks.some((t, i) => t.outputs['승자'] !== winner(boards[i])), '빠뜨린 줄을 못 잡음');
    // 6행 7열 사목 69줄 회로도 컴파일되고 무작위 판에서 같다
    const c4 = write('c4.hwt', G.hwt(7, 6, 4)); let seed = 7; const rnd = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 30;
    const cb = Array.from({length: 300}, () => Array.from({length: 42}, () => rnd() % 3)); const w4 = b => { let w = 0; for (const [dr, dc] of [[0, 1], [1, 0], [1, 1], [1, -1]]) for (let r = 0; r < 6; r++) for (let c = 0; c < 7; c++) { const cells = [0, 1, 2, 3].map(i => [r + dr * i, c + dc * i]); if (cells.some(([y, x]) => y < 0 || y > 5 || x < 0 || x > 6)) continue; const v = cells.map(([y, x]) => b[y * 7 + x]); if (v[0] && v.every(q => q === v[0])) w = Math.max(w, v[0]); } return w; };
    const r4 = hw('run', c4, '--inputs-file', write('c4b.json', JSON.stringify(cb))); assert.equal(r4.rc, 0, r4.err); assert.equal(r4.json.ticks.filter((t, i) => t.outputs['승자'] !== w4(cb[i])).length, 0);
  });
}

// 8) 바깥(rl_server) 의존 줄이기
if (on(8)) {
  ok('8 저장소 코드(py·tools·reference·rust)에 바깥 절대 경로(/home/..., rl_server)가 박혀 있지 않음(설명 글·환경변수 이름 제외)', () => {
    const hits = []; const skip = new Set(['node_modules', '.git', 'out', 'target', '__pycache__']);
    const walk = d => { for (const f of fs.readdirSync(d)) { if (skip.has(f)) continue; const p = path.join(d, f), st = fs.statSync(p); if (st.isDirectory()) { walk(p); continue; }
      if (!/\.(py|js|sh|rs|toml)$/.test(f) || p === __filename) continue;
      fs.readFileSync(p, 'utf8').split('\n').forEach((l, i) => { if (/['"`=]\s*\/home\/|\$\{?[A-Z_]+:-\/home\/|:-\/home\//.test(l) || /\/home\/[A-Za-z0-9_.-]+\//.test(l) && !/^\s*(#|\/\/)/.test(l)) hits.push(`${path.relative(ROOT, p)}:${i + 1}`); }); } };
    for (const d of ['tools', 'py', 'reference', 'rust/hwcore/src', 'rust/hwcore/examples', 'web']) walk(path.join(ROOT, d));
    assert.deepEqual(hits, [], '바깥 절대 경로: ' + hits.join(', '));
  });
  ok('8 실행에 필요한 모듈이 모두 저장소 안에서 열림: 사목·듀얼 검사 가져오기 사슬이 rl_server 를 열지 않음(감사 훅)', () => {
    const code = "import sys,os\nhits=[]\nsys.addaudithook(lambda e,a: hits.append(str(a[0])) if e in ('open','import') and a and 'rl_server' in os.path.normpath(str(a[0])).split(os.sep) and '/venv' not in str(a[0]) else None)\n" +
      "R=sys.argv[1]; sys.path[:0]=[R+'/reference/rules',R+'/py']\nimport hwblocks_load, connect_four_env, duel_env, duel_oracle, duel_net, handwired_core\nprint(len(hits), hits[:3])";
    const r = cp.spawnSync(L.pythonPath(), ['-c', code, ROOT], {encoding: 'utf8', env: {...process.env, HW_RL_SERVER: ''}});
    if (/ModuleNotFoundError/.test(r.stderr)) { console.log('  (numpy·torch 없는 파이썬이라 가져오기 건너뜀: ' + r.stderr.trim().split('\n').pop() + ')'); return; }
    assert.equal(r.status, 0, r.stderr); assert.match(r.stdout.trim(), /^0 \[\]$/, r.stdout);
  });
  ok('8 원본 대조 도구: 원본이 있으면 사본과 같은 입력 같은 출력(사목 60판·듀얼 6판), 없으면 건너뜀(종료 0)', () => {
    const cfg = (() => { try { return fs.readFileSync(path.join(os.homedir(), '.config/hwblocks/rl_server'), 'utf8').split('\n')[0].trim(); } catch (e) { return ''; } })(), orig = process.env.HW_RL_SERVER || cfg;
    const none = cp.spawnSync(L.pythonPath(), [path.join(__dirname, 'outside_copy_equiv.py')], {encoding: 'utf8', env: {...process.env, HW_RL_SERVER: '/nonexistent'}});
    assert.equal(none.status, 0, none.stderr); assert.equal((none.stdout.match(/원본 없음, 건너뜀/g) || []).length, 2);
    if (!orig || !fs.existsSync(orig)) { console.log('  (원본 폴더 없음: 같은 입력 같은 출력 대조는 건너뜀)'); return; }
    const r = cp.spawnSync(L.pythonPath(), [path.join(__dirname, 'outside_copy_equiv.py')], {encoding: 'utf8', env: {...process.env, HW_RL_SERVER: orig}});
    if (/ModuleNotFoundError/.test(r.stdout + r.stderr)) { console.log('  (numpy 없는 파이썬이라 건너뜀)'); return; }
    assert.equal(r.status, 0, r.stdout + r.stderr); assert.equal((r.stdout.match(/-> 같음/g) || []).length, 2, r.stdout);
  });
  ok('8 ladder_run.sh·mario_judge_mid_run.sh: HW_BOARD_PYTHON 이 없으면 안내하고 종료 코드 2(옛 하드코딩 기본 경로 없음)', () => {
    const env = {...process.env, HOME: tmp}; delete env.HW_BOARD_PYTHON;
    for (const sh of ['ladder_run.sh pong', 'mario_judge_mid_run.sh']) { const [f, ...a] = sh.split(' '); const r = cp.spawnSync('bash', [path.join(__dirname, f), ...a], {encoding: 'utf8', env, cwd: ROOT}); assert.equal(r.status, 2, f); assert.match(r.stderr, /HW_BOARD_PYTHON 이 없습니다/); }
  });
}

// 9) report_library 가 옛 판으로 덮어쓰지 않는다
if (on(9)) {
  ok('9 report_library: 요약이 없으면 멈춤, LIBRARY.md 에는 안 쓰고 --out 은 됨', () => {
    const run9 = (cwd, ...a) => cp.spawnSync('node', [path.join(__dirname, 'report_library.js'), ...a], {encoding: 'utf8', cwd});
    const sandbox = path.join(tmp, 'rl'); fs.mkdirSync(path.join(sandbox, 'out'), {recursive: true}); fs.mkdirSync(path.join(sandbox, 'docs')); fs.mkdirSync(path.join(sandbox, 'library'));
    fs.copyFileSync(path.join(ROOT, 'library/index.json'), path.join(sandbox, 'library/index.json'));
    let r = run9(sandbox); assert.equal(r.status, 2); assert.match(r.stderr, /check_library/);
    const cat = JSON.parse(fs.readFileSync(path.join(ROOT, 'library/index.json')));
    const rows = cat.items.map(i => ({category: i.category, name: i.name, layers: 1, weights: 1, pairs: 20, js: 0, python: 0}));
    fs.writeFileSync(path.join(sandbox, 'out/library.summary.json'), JSON.stringify(rows.slice(1))); // 한 개 빠진 낡은 요약
    r = run9(sandbox); assert.equal(r.status, 2); assert.match(r.stderr, /library\/index\.json 과 다릅니다/);
    fs.writeFileSync(path.join(sandbox, 'out/library.summary.json'), JSON.stringify(rows));
    for (const f of ['connect4.summary.json', 'ui.summary.json']) fs.copyFileSync(path.join(ROOT, 'out', f), path.join(sandbox, 'out', f));
    fs.copyFileSync(path.join(ROOT, 'out/connect4_blocks.make.json'), path.join(sandbox, 'out/connect4_blocks.make.json'));
    fs.copyFileSync(path.join(ROOT, 'docs/CHECK_RESULT.md'), path.join(sandbox, 'docs/CHECK_RESULT.md'));
    fs.writeFileSync(path.join(sandbox, 'docs/LIBRARY.md'), '# x\n\n## v18 현재 목록\n');
    r = run9(sandbox); assert.equal(r.status, 2); assert.match(r.stderr, /덮어쓰지 않습니다/);
    assert.equal(fs.readFileSync(path.join(sandbox, 'docs/LIBRARY.md'), 'utf8'), '# x\n\n## v18 현재 목록\n');
    r = run9(sandbox, '--out', path.join(sandbox, 'out/v7.md')); assert.equal(r.status, 0, r.stderr);
    assert.ok(fs.readFileSync(path.join(sandbox, 'out/v7.md'), 'utf8').includes(`라이브러리 ${rows.length}개`));
  });
}

fs.rmSync(tmp, {recursive: true, force: true});
console.log(`upgrade_1210_check: ${n}건 통과`);
