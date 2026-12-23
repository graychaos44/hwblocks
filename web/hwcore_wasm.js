/* hwcore 의 러스트 판(WebAssembly) 불러오기. web/hwcore.js 와 같은 모양으로 쓴다:
 *   const core = await HWCoreWasm.load();            // 노드: 같은 폴더의 hwcore.wasm, 브라우저: 이 스크립트 옆 hwcore.wasm
 *   const program = core.compile(circuit);            // circuit = 객체 또는 JSON 글자. 오류면 Error(message, blockId)
 *   const runner = core.createRunner(program);
 *   runner.advance([1, 0, ...]);  runner.step({...}); // step 은 {tick, cells, nextCells, outputs} (hwcore.js 와 같음)
 * 차이: 객체를 넘기면 JSON.stringify 를 거치므로 -0, Infinity, 외톨이 서로게이트는 달라질 수 있다.
 * 그대로 넘기려면 파일 글자(JSON 글자)를 compile 에 직접 준다. wasm 이 trap 하면(러스트 쪽 패닉·메모리 부족)
 * 그 인스턴스는 못 쓴다: core.dead 가 참이 되고 load() 를 다시 불러야 한다. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(typeof document !== 'undefined' ? document : null);
  else root.HWCoreWasm = factory(typeof document !== 'undefined' ? document : null);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (doc) {
  'use strict';
  // 브라우저에서 이 스크립트가 있는 곳을 기억해 둔다(같은 곳의 hwcore.wasm 을 찾기 위해)
  const scriptSrc = doc && doc.currentScript && doc.currentScript.src ? doc.currentScript.src : null;
  const enc = new TextEncoder(), dec = new TextDecoder('utf-8');
  const hexBuf = new DataView(new ArrayBuffer(4));
  function hex(x) { hexBuf.setFloat32(0, x, false); return '0x' + hexBuf.getUint32(0, false).toString(16).padStart(8, '0'); }
  const hexBits = b => '0x' + (b >>> 0).toString(16).padStart(8, '0');
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

  async function bytesOf(source) {
    if (source instanceof WebAssembly.Module) return source;
    if (source instanceof ArrayBuffer || ArrayBuffer.isView(source)) return source;
    const isNode = typeof process === 'object' && process.versions && process.versions.node && typeof require === 'function';
    if (source == null) {
      if (isNode) source = require('node:path').join(__dirname, 'hwcore.wasm');
      else if (scriptSrc) source = new URL('hwcore.wasm', scriptSrc).href;
      else source = 'hwcore.wasm';
    }
    if (typeof source === 'string' && !/^[a-z]+:\/\//i.test(source) && isNode) return require('node:fs').readFileSync(source);
    return source; // URL 글자나 Response(약속)
  }

  async function load(source) {
    const src = await bytesOf(source);
    let instance;
    if (src instanceof WebAssembly.Module) instance = await WebAssembly.instantiate(src, {});
    else if (src instanceof ArrayBuffer || ArrayBuffer.isView(src)) instance = (await WebAssembly.instantiate(src, {})).instance;
    else {
      const resp = await (typeof src === 'string' ? fetch(src) : src);
      if (!resp.ok) throw new Error('hwcore.wasm 을 읽지 못했습니다: ' + resp.status);
      if (WebAssembly.instantiateStreaming && /application\/wasm/.test(resp.headers.get('Content-Type') || '')) {
        instance = (await WebAssembly.instantiateStreaming(resp, {})).instance;
      } else instance = (await WebAssembly.instantiate(await resp.arrayBuffer(), {})).instance;
    }
    const X = instance.exports, mem = X.memory;
    const core = {dead: false};

    // 호출 하나를 감싼다: trap 이면 인스턴스를 죽은 것으로 표시한다
    function call(fn, ...args) {
      if (core.dead) throw new Error('wasm 인스턴스가 멈췄습니다. load() 를 다시 부르세요.');
      try { return fn(...args); } catch (e) {
        if (e instanceof WebAssembly.RuntimeError) { core.dead = true; throw new Error('wasm trap: ' + e.message); }
        throw e;
      }
    }
    const textOut = () => dec.decode(new Uint8Array(mem.buffer, call(X.hw_text_out_ptr), call(X.hw_text_out_len)));
    function putText(str) {
      const bytes = enc.encode(str);
      const ptr = call(X.hw_text_in, bytes.length);
      new Uint8Array(mem.buffer, ptr, bytes.length).set(bytes);
      return bytes.length;
    }
    function describe(id, what) {
      const n = call(X.hw_describe, id, what);
      if (n < 0) throw new Error('이미 해제된 프로그램입니다.');
      return JSON.parse(textOut());
    }

    // 한 틱을 JSON 글자로 만든다. -0 은 "-0", 유한하지 않은 수와 숫자가 아닌 값은 러스트가 거절하는 글자로 보낸다.
    function tickText(input) {
      if (input === undefined) return '{}';
      if (input === null || typeof input !== 'object') return input === undefined ? 'null' : (JSON.stringify(input) ?? 'null');
      const val = v => typeof v === 'number' ? (Number.isFinite(v) ? (Object.is(v, -0) ? '-0' : String(v)) : 'null') : (JSON.stringify(v) ?? 'null');
      if (Array.isArray(input)) { const parts = []; for (let i = 0; i < input.length; i++) parts.push(val(input[i])); return '[' + parts.join(',') + ']'; }
      const parts = [];
      for (const k in input) if (own(input, k)) parts.push(JSON.stringify(k) + ':' + val(input[k]));
      return '{' + parts.join(',') + '}';
    }

    core.compile = function compile(circuit) {
      const text = typeof circuit === 'string' ? circuit : JSON.stringify(circuit);
      if (text === undefined) throw new Error('회로가 필요합니다.');
      const len = putText(text);
      const id = call(X.hw_compile, len);
      if (id === 0) {
        const e = JSON.parse(textOut()), err = new Error(e.message);
        if ('blockId' in e) err.blockId = e.blockId;
        throw err;
      }
      const layout = describe(id, 0);
      return {id, cells: layout.cells, inputs: layout.inputs, outputs: layout.outputs, free() { call(X.hw_program_free, id); }};
    };
    // 재활용 단계(선택): passes 에 cse(같은 연산 합치기), table(자주 나온 꼴 표; trainTicks = 학습용 틱 목록)를 쓴다. 돌리기 전용 프로그램을 새로 돌려준다.
    core.optimize = function optimize(program, passes, trainTicks) {
      const flags = (String(passes).includes('cse') ? 1 : 0) | (String(passes).includes('table') ? 4 : 0);
      const len = flags & 4 ? putText(JSON.stringify(trainTicks || [])) : 0;
      const id = call(X.hw_optimize, program.id, flags, len);
      if (id === 0) throw new Error(textOut() || '이미 해제된 프로그램입니다.');
      return {id, cells: program.cells, inputs: program.inputs, outputs: program.outputs, free() { call(X.hw_program_free, id); }};
    };
    core.statistics = program => describe(program.id, 1);
    core.network = program => describe(program.id, 2);
    core.hex = hex;
    core.hexBits = hexBits;

    core.createRunner = function createRunner(program) {
      const rid = call(X.hw_runner_new, program.id);
      if (rid === 0) throw new Error('이미 해제된 프로그램입니다.');
      const names = program.cells.map(c => c.name), outNames = program.outputs, nIn = program.inputs.length;
      const nc = names.length, no = outNames.length;
      let tick = 0, f64 = null, f64Buf = null;
      function fail(rc) {
        if (rc === 1) throw new Error(textOut());
        if (rc !== 0) throw new Error('이미 해제된 실행기입니다.');
      }
      function advance(input) {
        if (Array.isArray(input) && input.length === nIn) {
          let ok = true;
          for (let i = 0; i < nIn; i++) if (typeof input[i] !== 'number') { ok = false; break; }
          if (ok) {
            const ptr = call(X.hw_num_in, nIn);
            if (f64Buf !== mem.buffer || f64.byteOffset !== ptr) { f64Buf = mem.buffer; f64 = new Float64Array(mem.buffer, ptr, nIn); }
            for (let i = 0; i < nIn; i++) f64[i] = input[i];
            fail(call(X.hw_advance_f64, rid, nIn));
            return ++tick;
          }
        }
        fail(call(X.hw_advance_json, rid, putText(tickText(input))));
        return ++tick;
      }
      // 마지막 틱의 칸·다음 칸·출력 값의 f32 비트 (복사본): {cells, nextCells, outputs} 모두 Uint32Array
      function bits() {
        const n = call(X.hw_collect, rid);
        if (n < 0) throw new Error('이미 해제된 실행기입니다.');
        const all = new Uint32Array(mem.buffer, call(X.hw_bits_out_ptr), n).slice();
        return {cells: all.subarray(0, nc), nextCells: all.subarray(nc, 2 * nc), outputs: all.subarray(2 * nc, 2 * nc + no)};
      }
      return {
        advance, bits, rid,
        reset() { fail(call(X.hw_runner_reset, rid)); tick = 0; },
        // 재활용 단계(선택): 'incr' = 바뀐 곳만 다시 계산
        opt(passes) { fail(call(X.hw_runner_opt, rid, (String(passes).includes('incr') ? 2 : 0))); },
        free() { call(X.hw_runner_free, rid); },
        get tick() { return tick; },
        step(input) {
          advance(input === undefined ? {} : input);
          const b = bits(), f32 = new Float32Array(b.cells.buffer, b.cells.byteOffset, nc + nc + no);
          const result = {tick, cells: Object.create(null), nextCells: Object.create(null), outputs: Object.create(null)};
          for (let j = 0; j < nc; j++) { result.cells[names[j]] = f32[j]; result.nextCells[names[j]] = f32[nc + j]; }
          for (let j = 0; j < no; j++) result.outputs[outNames[j]] = f32[2 * nc + j];
          return result;
        }
      };
    };
    return core;
  }
  return {load, hex, hexBits};
});
