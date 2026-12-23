#!/usr/bin/env node
'use strict';
// 압축 조립(packedAssembly, 기본 꺼짐) 검사. 규칙 본체 web/packlink.js, 도구 tools/pack_link.js, 파이썬 py/hwblocks_packlink.py. 설명 docs/PACK_LINK.md.
//   (a) 예제·부품·프리셋·글 회로 전부: 통째 복사 판 -> 참조만 둔 판으로 저장 -> 다시 열기 -> 컴파일한 회로 해시가 복사 판과 같다(맞춤 연결 빠른 판과 함께도)
//   (b) 심은 결함 5건(부품 파일 한 글자, 참조 해시 틀림, 목록 해시 틀림, 없는 부품 id, 끊긴 $ref)이 전부 오류로 멈춘다(정상 대조 포함)
//   (c) 자바스크립트 해시 = 파이썬 해시 = 목록 해시, 순수 sha256 = node crypto
//   node tools/check_packed.js           검사
//   node tools/check_packed.js --bench   저장 파일 크기·컴파일 시간 전/후 표도 낸다(검사는 그대로)
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), cp = require('node:child_process'), assert = require('node:assert/strict');
const ROOT = path.join(__dirname, '..');
const B = require('./block_state.js'), store = require('./lib_store.js'), PK = require('./pack_link.js'), PL = PK.PL, Pack = require('../web/libpack.js'), HWT = require('./hwt.js'), L = require('./hw_lib.js');
const BENCH = process.argv.includes('--bench');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hwpack-'));
process.on('exit', () => fs.rmSync(tmp, {recursive: true, force: true}));
const log = (...a) => console.log(...a);
const ms = f => { const t = process.hrtime.bigint(); const r = f(); return [r, Number(process.hrtime.bigint() - t) / 1e6]; };
const walkFiles = (dir, re, out = []) => { for (const f of fs.readdirSync(dir, {withFileTypes: true})) { const p = path.join(dir, f.name); if (f.isDirectory()) { if (!/^(bad|defect|planted|broken|out|node_modules)$/.test(f.name)) walkFiles(p, re, out); } else if (re.test(f.name)) out.push(p); } return out; };
const rel = p => path.relative(ROOT, p);

// ---------------------------------------------------------------- (c) 해시
function hashChecks() {
  // 순수 sha256 = node crypto (빈 글·경계 길이·한글·긴 글)
  const crypto = require('node:crypto');
  for (const s of ['', 'abc', 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(63), 'x'.repeat(64), '한글 라이브러리 é \u{1F600}'.repeat(7), JSON.stringify(Array.from({length: 20000}, (_, i) => i))])
    assert.equal(PL.sha256(s, true), crypto.createHash('sha256').update(s, 'utf8').digest('hex'), '순수 sha256 이 node crypto 와 다릅니다');
  // 목록 해시 = 부품 파일을 푼 트리의 해시
  assert.deepEqual(PK.verifyListing(), [], '목록(index.json)의 hash 가 부품 파일과 다릅니다(node tools/library_repack.js)');
  // 키 순서·들여쓰기는 해시에 영향이 없고, 값이 바뀌면 달라진다
  assert.equal(PL.treeHash({b: 1, a: [1, {d: 2, c: 3}]}), PL.treeHash(JSON.parse('{"a":[1,{"c":3,"d":2}],"b":1}')));
  assert.notEqual(PL.treeHash({a: 1}), PL.treeHash({a: 2}));
  // 파이썬이 같은 해시를 낸다
  const py = require('./hw_env.js').python();
  const code = `import sys,json;sys.path.insert(0,${JSON.stringify(path.join(ROOT, 'py'))});import hwblocks_packlink as P;from hwblocks_libpack import listing,part
v = [None, True, False, -0.0, 1e-7]
for _ in range(1500):
    v = {'a': v}
assert P.canon(v) == '{"a":' * 1500 + '[null,true,false,0,1e-7]' + '}' * 1500
print(json.dumps({e['id']:P.tree_hash(part(e)['definition']) for e in listing()['items']}))`;
  const r = cp.spawnSync(py, ['-I', '-c', code], {stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', env: {...process.env, OMP_NUM_THREADS: '1'}, maxBuffer: 1 << 24});
  if (r.error?.code === 'ENOENT') { log('파이썬 해시 대조 건너뜀(실행 파일 없음): ' + py); return {py: false}; }
  assert.equal(r.status, 0, '파이썬 해시 대조 실패: ' + (r.stderr || r.error || r.signal));
  const hs = JSON.parse(r.stdout);
  for (const e of store.listing().items) assert.equal(hs[e.id], e.hash, `${e.id}: 파이썬 해시가 목록 해시와 다릅니다`);
  return {py: true, n: Object.keys(hs).length};
}

// ---------------------------------------------------------------- (a) 복사 판 == 참조 판
const stateInputs = s => Array.isArray(s.inputs) ? s.inputs : [];
function openSaved(state, name) {   // 저장 -> 다시 열기(실제 파일을 거친다)
  const f = path.join(tmp, name + '.json'); fs.writeFileSync(f, JSON.stringify(state, null, 2) + '\n');
  return {file: f, size: fs.statSync(f).size, loaded: L.load(f)};
}
function hashOf(loaded, opts) {
  const [c, t] = ms(() => {
    if (loaded.kind === 'circuit') return {circuit: loaded.circuit};
    return {circuit: B.compileState(loaded.state, stateInputs(loaded.state), opts || {})};
  });
  return {hash: PL.circuitHash(c.circuit), ms: t, circuit: c.circuit};
}
const bench = [];   // {name, copyBytes, packedBytes, copyMs, packedMs}
function roundtrip(name, state, {requireRefs = true} = {}) {
  const copy = openSaved(state, name + '.copy'), p = PK.packState(state);
  if (requireRefs) assert(p.report.replaced >= 1, `${name}: 라이브러리 몸체 복사를 참조로 바꾼 것이 없습니다`);
  const packed = openSaved(p.state, name + '.packed');
  assert(PL.hasRefs(packed.loaded.state) === (p.report.replaced > 0), name + ': 다시 연 저장 파일의 참조 유무가 다릅니다');
  const a = hashOf(copy.loaded), b = hashOf(packed.loaded);
  assert.equal(b.hash, a.hash, `${name}: 참조 판의 컴파일 회로 해시가 복사 판과 다릅니다`);
  assert.equal(JSON.stringify(b.circuit), JSON.stringify(a.circuit), `${name}: 회로가 바이트까지 같지 않습니다`);
  if (p.report.replaced) {
    const pl = b.circuit.packLink; assert(pl && pl.ok, name + ': 연결 뒤 검사 결과(packLink)가 없습니다'); assert.equal(pl.circuitHash, a.hash, name + ': packLink 회로 해시가 다릅니다');
    assert.equal(pl.adapters, (a.circuit.adapters || []).length, name + ': 맞춤 연결 수가 다릅니다');
    assert(!('packLink' in JSON.parse(JSON.stringify(b.circuit))), name + ': packLink 가 회로 글에 새어 나갑니다');
  }
  // 맞춤 연결 빠른 판(fastAdapters)과 함께
  const af = hashOf(copy.loaded, {fastAdapters: true}), bf = hashOf(packed.loaded, {fastAdapters: true});
  assert.equal(bf.hash, af.hash, `${name}: fastAdapters 와 함께일 때 회로 해시가 다릅니다`);
  bench.push({name, copyBytes: copy.size, packedBytes: packed.size, copyMs: a.ms, packedMs: b.ms, refs: p.report.replaced});
  return p.report.replaced;
}
function partChecks() {
  let n = 0, refs = 0;
  for (const e of store.listing().items) {
    const part = store.part(e);
    refs += roundtrip('part_' + e.id, B.libraryWorkspace({...part}));
    n++;
  }
  return {n, refs};
}
function fileChecks() {
  const out = {json: 0, hwt: 0, hwtRefs: 0, presets: 0};
  // 블록 JSON 예제(저장 파일)
  for (const f of walkFiles(path.join(ROOT, 'examples'), /\.json$/)) {
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (!(j && j.blocks && Array.isArray(j.blocks.blocks))) continue;
    roundtrip('ex_' + path.basename(f, '.json'), j, {requireRefs: false}); out.json++;
  }
  // 프리셋
  for (const it of JSON.parse(fs.readFileSync(path.join(ROOT, 'presets/index.json'), 'utf8')).items) { roundtrip('preset_' + it.id, it, {requireRefs: false}); out.presets++; }
  // 글 회로(.hwt): 사용 줄은 참조로 읽고, 참조를 글로 되쓰고 다시 읽어도 같은 회로
  const hwts = [...walkFiles(path.join(ROOT, 'examples'), /\.hwt$/), ...walkFiles(path.join(ROOT, 'scratch'), /\.hwt$/), ...walkFiles(path.join(ROOT, 'recipes'), /\.hwt$/)];
  for (const f of hwts) {
    let copy, packed, text;
    try {
      HWT.packedAssembly = false; copy = L.load(f);
      HWT.packedAssembly = true; packed = L.load(f);
    } finally { HWT.packedAssembly = false; }
    const a = hashOf(copy), b = hashOf(packed);
    assert.equal(b.hash, a.hash, `${rel(f)}: 글 회로의 참조 판 회로 해시가 복사 판과 다릅니다`);
    const refs = PL.hasRefs(packed.state);
    if (refs) {
      out.hwtRefs++;
      const state = HWT.clean(packed.state);
      const saved = openSaved(state, 'hwt_' + out.hwt);   // 참조 판을 블록 JSON 으로 저장 -> 다시 열기
      assert.equal(hashOf(saved.loaded).hash, a.hash, `${rel(f)}: 참조 판 블록 JSON 저장 뒤 해시가 다릅니다`);
      text = HWT.write(state, {collapse: true}).text;   // 참조 판을 글로 되쓰기 -> 다시 읽기
      assert(/^\s*사용 /m.test(text), `${rel(f)}: 참조가 사용 줄로 쓰이지 않았습니다`);
      const f2 = path.join(tmp, 'again_' + out.hwt + '.hwt'); fs.writeFileSync(f2, text);
      try { HWT.packedAssembly = true; assert.equal(hashOf(L.load(f2)).hash, a.hash, `${rel(f)}: 참조 글 되쓰기 뒤 해시가 다릅니다`); } finally { HWT.packedAssembly = false; }
    }
    out.hwt++;
  }
  return out;
}

// ---------------------------------------------------------------- (b) 심은 결함
// 라이브러리 사본(임시 폴더)을 읽는 해석기. 원본 library/ 는 건드리지 않는다.
function copyLibrary(dst) { fs.cpSync(path.join(ROOT, 'library'), dst, {recursive: true}); }
function dirResolver(dir) {
  const listing = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'));
  return id => { const e = listing.items.find(i => i.id === id); return e ? {definition: Pack.unpack(JSON.parse(fs.readFileSync(path.join(dir, e.path), 'utf8'))).definition, listingHash: e.hash} : null; };
}
function defectChecks() {
  const results = [];
  const entry = id => store.listing().items.find(i => i.id === id);
  const mkState = id => PK.packState(B.libraryWorkspace({...store.part(entry(id))})).state;   // 참조 판 작업판
  const run = (state, resolver) => B.compileState(state, [], resolver ? {libraryResolver: resolver} : {});
  const expectStop = (label, fn, re) => {
    let err = null; try { fn(); } catch (e) { err = e; }
    assert(err, `${label}: 심은 결함이 잡히지 않았습니다(조용히 진행됨)`);
    assert(re.test(err.message), `${label}: 오류 내용이 다릅니다: ${err.message.slice(0, 300)}`);
    results.push({label, caught: true, message: err.message.slice(0, 200)});
  };
  const SMALL = 'in_range', PACKED_PART = 'connect4_move';
  // 정상 대조: 사본 폴더 해석기도 정상이면 통과(사본 자체가 문제가 아님을 보인다)
  const clean = path.join(tmp, 'lib_clean'); copyLibrary(clean);
  assert.doesNotThrow(() => run(mkState(SMALL), dirResolver(clean)), '정상 대조가 실패합니다');
  results.push({label: '정상 대조(사본 폴더 해석기)', caught: false, message: '통과'});

  // 1. 부품 파일 한 글자 바꿈(in_range.json: 매개 x0 -> y0 한 글자)
  const d1 = path.join(tmp, 'lib_1'); copyLibrary(d1);
  const f1 = path.join(d1, entry(SMALL).path), t1 = fs.readFileSync(f1, 'utf8'); assert(t1.includes('"x0"'));
  fs.writeFileSync(f1, t1.replace('"x0"', '"y0"')); JSON.parse(fs.readFileSync(f1, 'utf8'));   // 글은 여전히 올바른 JSON
  expectStop('1 부품 파일 한 글자 바꿈', () => run(mkState(SMALL), dirResolver(d1)), /in_range.*부품 파일 내용이 목록·참조와 다릅니다/);
  // 1b. 압축 부품(connect4_move 는 hwpack 형식)의 한 글자 바꿈
  const d1b = path.join(tmp, 'lib_1b'); copyLibrary(d1b);
  const f1b = path.join(d1b, entry(PACKED_PART).path), t1b = fs.readFileSync(f1b, 'utf8'); assert(/"hwpack":1/.test(t1b));
  const at = t1b.indexOf('"x1"'); assert(at > 0); fs.writeFileSync(f1b, t1b.slice(0, at) + '"y1"' + t1b.slice(at + 4));
  expectStop('1b 압축 부품 파일 한 글자 바꿈', () => run(mkState(PACKED_PART), dirResolver(d1b)), /connect4_move.*부품 파일 내용이 목록·참조와 다릅니다/);
  // 2. 참조 해시 틀림(저장 파일의 hash 한 글자)
  const s2 = mkState(SMALL), ref2 = s2.blocks.blocks.find(b => PL.isRef(b)).extraState.libraryRef;
  ref2.hash = (ref2.hash[0] === '0' ? '1' : '0') + ref2.hash.slice(1);
  expectStop('2 참조 해시 틀림', () => run(s2), /in_range.*참조 해시가 목록·부품 파일과 다릅니다/);
  // 3. 목록 해시 틀림(index.json 의 hash 한 글자)
  const d3 = path.join(tmp, 'lib_3'); copyLibrary(d3);
  const idx3 = JSON.parse(fs.readFileSync(path.join(d3, 'index.json'), 'utf8')), e3 = idx3.items.find(i => i.id === SMALL); e3.hash = (e3.hash[0] === '0' ? '1' : '0') + e3.hash.slice(1);
  fs.writeFileSync(path.join(d3, 'index.json'), JSON.stringify(idx3));
  expectStop('3 목록 해시 틀림', () => run(mkState(SMALL), dirResolver(d3)), /in_range.*목록 해시가 부품 파일·참조와 다릅니다/);
  // 4. 없는 부품 id
  const s4 = mkState(SMALL); s4.blocks.blocks.find(b => PL.isRef(b)).extraState.libraryRef.id = 'no_such_part';
  expectStop('4 없는 부품 id', () => run(s4), /no_such_part.*목록에 없는 부품/);
  // 5. 끊긴 $ref(압축 부품 파일의 참조 번호를 범위 밖으로)
  const d5 = path.join(tmp, 'lib_5'); copyLibrary(d5);
  const f5 = path.join(d5, entry(PACKED_PART).path), t5 = fs.readFileSync(f5, 'utf8'), m5 = /\{"\$ref":(\d+)\}/.exec(t5); assert(m5);
  fs.writeFileSync(f5, t5.replace(m5[0], '{"$ref":99999}')); JSON.parse(fs.readFileSync(f5, 'utf8'));
  expectStop('5 끊긴 $ref', () => run(mkState(PACKED_PART), dirResolver(d5)), /connect4_move.*없는 참조 99999/);
  // 파이썬 쪽도 같은 오류로 멈춘다(참조 해시 틀림)
  const py = require('./hw_env.js').python(), bad = path.join(tmp, 'bad_ref.json'); fs.writeFileSync(bad, JSON.stringify(s2));
  const r = cp.spawnSync(py, ['-I', '-c', `import sys,json;sys.path.insert(0,${JSON.stringify(path.join(ROOT, 'py'))});import hwblocks_packlink as P
try:
    P.resolve(json.load(open(${JSON.stringify(bad)})));print('NOERR')
except P.PackLinkError as e:
    print('ERR', e)`], {stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', env: {...process.env, OMP_NUM_THREADS: '1'}});
  if (r.status === 0) { assert(/^ERR .*in_range.*참조 해시가 목록·부품 파일과 다릅니다/.test(r.stdout.trim()), '파이썬 resolve 가 참조 해시 틀림을 못 잡습니다: ' + r.stdout.slice(0, 200)); results.push({label: '2p 파이썬 resolve 도 같은 오류', caught: true, message: r.stdout.trim().slice(0, 120)}); }
  // 명령줄도 멈춘다(종료 코드 1, 오류 종류 무결성)
  for (const [label, st] of [['2 참조 해시 틀림', s2], ['4 없는 부품 id', s4]]) {
    const f = path.join(tmp, 'cli_' + label[0] + '.json'); fs.writeFileSync(f, JSON.stringify(st));
    const c = require('./hw_env.js').runNode([path.join(__dirname, 'hw.js'), 'check', f]), o = JSON.parse(c.stdout);
    assert.equal(c.status, 1, `명령줄 ${label}: 종료 코드가 1 이 아닙니다`); assert.equal(o.error.kind, '무결성', `명령줄 ${label}: 오류 종류가 무결성이 아닙니다`);
    results.push({label: '명령줄 ' + label, caught: true, message: '종료 코드 1, 무결성'});
  }
  return results;
}

// ---------------------------------------------------------------- 진행
const h = hashChecks(); log(`해시: 순수 sha256 = node crypto, 목록 해시 = 부품 파일 풀어낸 해시 ${store.listing().items.length}개, 파이썬 ${h.py ? '같음(' + h.n + '개)' : '건너뜀'}`);
const p = partChecks(); log(`(a) 부품 ${p.n}개(참조로 바뀐 몸체 ${p.refs}개): 저장 -> 다시 열기 -> 회로 해시 복사 판과 같음, fastAdapters 와 함께도 같음`);
const f = fileChecks(); log(`(a) 예제 블록 JSON ${f.json}개 · 프리셋 ${f.presets}개 · 글 회로 ${f.hwt}개(그중 사용 줄 있는 것 ${f.hwtRefs}개): 같음`);
const d = defectChecks(); for (const r of d) log(`(b) ${r.caught ? '잡힘' : '통과'} ${r.label}${r.caught ? ' -> ' + r.message.replace(/\s+/g, ' ').slice(0, 150) : ''}`);
if (BENCH) {
  const tot = (k, rows) => rows.reduce((s, r) => s + r[k], 0);
  const withRefs = bench.filter(r => r.refs > 0);
  const top = [...withRefs].sort((a, b) => b.copyBytes - a.copyBytes).slice(0, 3);
  log('\n저장 파일 크기(작업판 저장 형식, 들여쓰기 2칸) 전/후, 컴파일 시간 전/후(ms, 한 번 잼)');
  log(`참조가 있는 판 ${withRefs.length}개 합계: ${tot('copyBytes', withRefs)} -> ${tot('packedBytes', withRefs)} 바이트, 컴파일 ${tot('copyMs', withRefs).toFixed(0)} -> ${tot('packedMs', withRefs).toFixed(0)} ms`);
  for (const r of top) log(`  ${r.name}: ${r.copyBytes} -> ${r.packedBytes} 바이트, ${r.copyMs.toFixed(0)} -> ${r.packedMs.toFixed(0)} ms`);
  for (const r of bench.filter(r => r.name.startsWith('ex_') && r.refs)) log(`  예제 ${r.name}: ${r.copyBytes} -> ${r.packedBytes} 바이트, ${r.copyMs.toFixed(0)} -> ${r.packedMs.toFixed(0)} ms`);
}
log(`check_packed 통과: 부품 ${p.n} · 예제/프리셋/글 ${f.json + f.presets + f.hwt} · 심은 결함 ${d.filter(r => r.caught).length}건 전부 잡힘`);
