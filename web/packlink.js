'use strict';
/* 압축 조립(packedAssembly, 기본 꺼짐): 작업판·저장 파일에는 라이브러리 부품을 {id, 내용 해시} 참조로만 두고,
   컴파일할 때 "풀기 -> 무결성 검사 -> 연결 -> 연결 뒤 검사" 를 거친다. 브라우저(file://)와 node 가 같은 파일을 쓴다.
   참조 블록(stub): {"type":"hw_function","fields":{NAME,PARAMS},"inputs":{},"extraState":{"libraryRef":{"id":..,"hash":..}}}  (+ id·x·y 는 그대로)
   내용 해시: 부품의 definition(hw_function 몸체 트리)을 키 정렬·공백 없는 JSON 으로 쓴 글의 sha256(소문자 16진 64자). 파이썬(py/hwblocks_packlink.py)도 같은 값.
   resolve(state, resolver) 는 참조를 몸체로 풀어 옛 통째 복사 판과 같은 상태를 돌려준다(풀 때 해시 세 개를 맞춰 본다). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(); else root.HWPackLink = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const isObj = v => v !== null && typeof v === 'object';

  // ---- 정규 글(키 정렬, 공백 없음) · sha256
  function canon(v) {
    if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
    if (isObj(v)) return '{' + Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
    return JSON.stringify(v);
  }
  const K = new Uint32Array([0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2]);
  function sha256Pure(bytes) {   // 순수 자바스크립트(브라우저에서도 동기로 돈다)
    const n = bytes.length, padded = new Uint8Array(((n + 9 + 63) >> 6) << 6);
    padded.set(bytes); padded[n] = 0x80;
    const dv = new DataView(padded.buffer), bits = n * 8;
    dv.setUint32(padded.length - 8, Math.floor(bits / 4294967296)); dv.setUint32(padded.length - 4, bits >>> 0);
    const h = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]), w = new Uint32Array(64);
    const rr = (x, k) => (x >>> k) | (x << (32 - k));
    for (let off = 0; off < padded.length; off += 64) {
      for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4);
      for (let i = 16; i < 64; i++) { const s0 = rr(w[i-15],7) ^ rr(w[i-15],18) ^ (w[i-15] >>> 3), s1 = rr(w[i-2],17) ^ rr(w[i-2],19) ^ (w[i-2] >>> 10); w[i] = (w[i-16] + s0 + w[i-7] + s1) | 0; }
      let [a,b,c,d,e,f,g,hh] = h;
      for (let i = 0; i < 64; i++) {
        const t1 = (hh + (rr(e,6) ^ rr(e,11) ^ rr(e,25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0, t2 = ((rr(a,2) ^ rr(a,13) ^ rr(a,22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
        hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
    }
    return Array.from(h, x => x.toString(16).padStart(8, '0')).join('');
  }
  let nodeCrypto = null;
  try { if (typeof require === 'function') nodeCrypto = require('node:crypto'); } catch (e) { nodeCrypto = null; }
  const utf8 = s => new TextEncoder().encode(s);
  const sha256 = (s, pure) => (nodeCrypto && !pure) ? nodeCrypto.createHash('sha256').update(s, 'utf8').digest('hex') : sha256Pure(utf8(s));
  const treeHash = tree => sha256(canon(tree));

  // ---- 참조 블록
  const isRef = b => isObj(b) && !Array.isArray(b) && b.type === 'hw_function' && isObj(b.extraState) && isObj(b.extraState.libraryRef);
  // 목록 항목(entry: id·name·params·hash)에서 참조 블록을 만든다. 이름·매개는 목록에서 읽는다(몸체 없음).
  function makeRef(entry, place) {
    if (!entry.hash) throw new Error('목록 항목에 내용 해시가 없습니다: ' + entry.id);
    return {...(place || {}), type: 'hw_function', fields: {NAME: entry.name, PARAMS: entry.params || ''}, inputs: {}, extraState: {libraryRef: {id: entry.id, hash: entry.hash}}};
  }
  function hasRefs(v) {
    if (Array.isArray(v)) { for (const x of v) if (hasRefs(x)) return true; return false; }
    if (!isObj(v)) return false;
    if (isRef(v)) return true;
    for (const k in v) if (hasRefs(v[k])) return true;
    return false;
  }

  class PackLinkError extends Error {
    constructor(message, problems) { super(message); this.name = 'PackLinkError'; this.problems = problems || []; }
  }
  const short = h => h ? String(h).slice(0, 12) : '(없음)';

  // 해시 세 개(참조·목록·풀어낸 트리)를 맞춰 보고, 어떻게 다른지 말로 돌려준다. 맞으면 null.
  function diagnose(ref, listingHash, treeH) {
    if (ref === listingHash && listingHash === treeH) return null;
    const s = `풀어낸 트리 ${short(treeH)} · 참조 ${short(ref)} · 목록 ${short(listingHash)}`;
    if (!ref) return `참조에 해시가 없습니다(${s})`;
    if (!listingHash) return `목록에 해시가 없습니다(${s})`;
    if (ref === listingHash) return `부품 파일 내용이 목록·참조와 다릅니다 = 부품 파일이 바뀌었거나 풀기가 틀렸습니다(${s})`;
    if (treeH === listingHash) return `참조 해시가 목록·부품 파일과 다릅니다 = 저장 파일의 참조가 틀렸거나 부품이 그 뒤에 바뀌었습니다(${s})`;
    if (treeH === ref) return `목록 해시가 부품 파일·참조와 다릅니다 = 목록(index.json)이 바뀌었습니다(${s})`;
    return `세 해시가 모두 다릅니다(${s})`;
  }

  /* 참조를 몸체로 푼다. resolver(id) -> {definition, listingHash} 또는 null(없는 부품).
     같은 부품은 한 번만 풀고 해시를 한 번만 맞춘다(쓸 때마다 복사본을 만든다). 틀린 것이 하나라도 있으면 전부 모아 한 번에 멈춘다. */
  function resolve(state, resolver) {
    if (typeof resolver !== 'function') throw new PackLinkError('라이브러리 해석기가 없습니다(HWBlocks.libraryResolver). 참조된 부품을 풀 수 없습니다.', []);
    const cache = new Map(), problems = [];
    function load(ref) {
      const id = ref && ref.id;
      if (cache.has(id)) return cache.get(id);
      const rec = {id, refHash: ref && ref.hash, uses: 0, ok: false};
      cache.set(id, rec);
      let got;
      try { got = resolver(id); } catch (e) { problems.push({id, kind: '풀기실패', message: `'${id}' 부품 파일을 풀 수 없습니다: ${e.message}`}); return rec; }
      if (!got || !got.definition) { problems.push({id, kind: '없는부품', message: `'${id}' 는 라이브러리 목록에 없는 부품입니다`}); return rec; }
      rec.listingHash = got.listingHash; rec.treeHash = treeHash(got.definition); rec.definitionJson = JSON.stringify(got.definition);
      const why = diagnose(rec.refHash, rec.listingHash, rec.treeHash);
      if (why) problems.push({id, kind: '해시불일치', message: `'${id}' ${why}`}); else rec.ok = true;
      return rec;
    }
    function walk(v) {
      if (Array.isArray(v)) return v.map(walk);
      if (!isObj(v)) return v;
      if (isRef(v)) {
        const rec = load(v.extraState.libraryRef); rec.uses++;
        if (!rec.ok) return v;
        const body = JSON.parse(rec.definitionJson);
        for (const k of ['id', 'x', 'y', 'disabled', 'enabled', 'collapsed']) if (k in v) body[k] = v[k];
        return body;
      }
      const o = {}; for (const k in v) o[k] = walk(v[k]); return o;
    }
    const out = walk(state);
    if (problems.length) throw new PackLinkError('라이브러리 압축 조립 무결성 오류 ' + problems.length + '건: ' + problems.map(p => p.message).join(' / '), problems);
    const parts = [...cache.values()].map(r => ({id: r.id, hash: r.treeHash, uses: r.uses}));
    return {state: out, report: {parts, refs: parts.reduce((s, p) => s + p.uses, 0)}};
  }

  // 통째 복사 판 -> 참조 판. 몸체(id·x·y 뺀 것)가 목록의 부품과 똑같은 hw_function(libraryId 있음)만 참조로 바꾼다(고친 복사본은 그대로 둔다).
  // lookup(id) -> {entry, definition}. 바뀐 개수를 report.replaced 로 돌려준다.
  const stripIds = (k, v) => (k === 'id' || k === 'x' || k === 'y' || k === '__pos') ? undefined : v;
  const cleanKey = def => canon(JSON.parse(JSON.stringify(def, stripIds)));
  function toPacked(state, lookup) {
    const keyCache = new Map();
    let replaced = 0, kept = 0;
    function walk(v) {
      if (Array.isArray(v)) return v.map(walk);
      if (!isObj(v)) return v;
      if (v.type === 'hw_function' && isObj(v.extraState) && v.extraState.libraryId && !v.extraState.libraryRef) {
        const found = lookup(v.extraState.libraryId);
        if (found) {
          if (!keyCache.has(found.entry.id)) keyCache.set(found.entry.id, cleanKey(found.definition));
          if (cleanKey(v) === keyCache.get(found.entry.id)) {
            replaced++;
            const place = {}; for (const k of ['id', 'x', 'y', 'disabled', 'enabled', 'collapsed']) if (k in v) place[k] = v[k];
            return makeRef(found.entry, place);
          }
        }
        kept++;
      }
      const o = {}; for (const k in v) o[k] = walk(v[k]); return o;
    }
    const out = walk(state);
    return {state: out, report: {replaced, kept}};
  }

  // 연결 뒤 검사: 회로가 서고, 부품마다 포트 규격이 있고, 블록 포트가 빠짐없고, 맞춤 연결 목록과 망 통계가 같다. 회로 해시를 돌려준다.
  function circuitHash(circuit) { const {packLink, ...rest} = circuit; return treeHash(rest); }
  function checkLinked(circuit, H, resolvedState) {
    const problems = [];
    let stats = null;
    try { stats = H.statistics(H.compile(circuit)); } catch (e) { problems.push('회로가 서지 않습니다: ' + e.message); }
    const ports = circuit.ports || {};
    const noPort = circuit.parts.filter(p => !ports[p.id]).map(p => p.id);
    if (noPort.length) problems.push(`포트 규격이 없는 부품 ${noPort.length}개(예 ${noPort.slice(0, 3).join(', ')})`);
    let badBlockPorts = 0;
    for (const bp of circuit.blockPorts || []) { if (bp.output === undefined && bp.type !== 'hw_output') badBlockPorts++; for (const v of Object.values(bp.inputs || {})) if (v === undefined) badBlockPorts++; }
    if (badBlockPorts) problems.push(`규격이 없는 블록 포트 ${badBlockPorts}개`);
    const adapters = circuit.adapters || [];
    if (stats) {
      if (stats.automaticConnections !== adapters.length) problems.push(`맞춤 연결 목록 ${adapters.length}개 != 망 통계 ${stats.automaticConnections}개`);
      const kinds = {}; for (const a of adapters) kinds[a.kind] = (kinds[a.kind] || 0) + 1;
      if (canon(kinds) !== canon(stats.connectionKinds || {})) problems.push(`맞춤 연결 종류별 개수가 망 통계와 다릅니다: ${canon(kinds)} != ${canon(stats.connectionKinds || {})}`);
    }
    // 푼 부품을 부르는 곳: 매개 수 = 포트 입력 수, 입력이 비지 않음
    if (resolvedState) {
      const defs = new Map();
      (function collect(v) { if (Array.isArray(v)) return v.forEach(collect); if (!isObj(v)) return; if (v.type === 'hw_function' && isObj(v.extraState) && v.extraState.ports) defs.set(v.fields && v.fields.NAME, v); for (const k in v) collect(v[k]); })(resolvedState);
      (function calls(v) {
        if (Array.isArray(v)) return v.forEach(calls); if (!isObj(v)) return;
        if (v.type === 'hw_call' && v.fields && defs.has(v.fields.NAME)) {
          const d = defs.get(v.fields.NAME), n = d.extraState.ports.inputs.length, count = (v.extraState && v.extraState.count) ?? 2;
          if (count !== n) problems.push(`'${v.fields.NAME}' 부름의 입력 ${count}개 != 포트 입력 ${n}개`);
          for (let i = 0; i < n; i++) { const io = v.inputs && v.inputs['V' + i]; if (!io || !(io.block || io.shadow)) problems.push(`'${v.fields.NAME}' 부름의 입력 ${i} 이 비어 있습니다`); }
        }
        for (const k in v) calls(v[k]);
      })(resolvedState);
    }
    return {ok: problems.length === 0, problems, adapters: adapters.length, circuitHash: circuitHash(circuit), stats: stats && {layers: stats.layers, weights: stats.weights, automaticConnections: stats.automaticConnections}};
  }

  return {canon, sha256, sha256Pure, treeHash, isRef, makeRef, hasRefs, resolve, toPacked, checkLinked, circuitHash, diagnose, PackLinkError};
});
