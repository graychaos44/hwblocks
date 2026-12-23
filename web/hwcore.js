/* Handwired 방식의 순서 보존 f32 회로. 외부 패키지와 Blockly에 의존하지 않는다. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HWCore = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const f = Math.fround;
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  function need(ok, message) { if (!ok) throw new Error(message); }
  function number(x) {
    need(typeof x === 'number' && Number.isFinite(x) && Number.isFinite(f(x)), '유한한 f32 숫자가 필요합니다.');
    return f(x);
  }
  // 비교 '<' '<=' '!=' 는 코어(자바스크립트·러스트·파이썬)에 없으므로 앞단에서 '>' '>=' '==' 로 바꾼다.
  // '<' = 양쪽을 바꾼 '>', '<=' = 양쪽을 바꾼 '>=', '!=' = 아니다(같다). 이 관계가 없는 회로는 같은 객체를 그대로 돌려준다.
  // compile 은 일부러 이 바꿈을 하지 않는다(코어 세 구현의 받아들임·거절이 같아야 하므로). 조립기·도구가 compile 앞에서 부른다.
  const FLIPPED = {'<': '>', '<=': '>='};
  function normalizeRelations(json) {
    if (!json || !Array.isArray(json.parts) || !json.parts.some(p => p && p.op === 'compare' && (p.relation === '<' || p.relation === '<=' || p.relation === '!='))) return json;
    const used = new Set(json.parts.map(p => p && p.id)), parts = []; let serial = 0;
    const fresh = () => { let id; do { id = '__rel' + serial++; } while (used.has(id)); used.add(id); return id; };
    for (const p of json.parts) {
      if (p && p.op === 'compare' && own(FLIPPED, p.relation)) parts.push({...p, a: p.b, b: p.a, relation: FLIPPED[p.relation]});
      else if (p && p.op === 'compare' && p.relation === '!=') {
        const eq = fresh(), {relation, epsilon, a, b, ...rest} = p;
        parts.push({id: eq, op: 'compare', a, b, relation: '==', ...(epsilon === undefined ? {} : {epsilon}), ...(p.blockId === undefined ? {} : {blockId: p.blockId})});
        parts.push({...rest, op: 'not', a: eq});
      } else parts.push(p);
    }
    return {...json, parts};
  }
  // 새 블록을 기존 부품으로 순서대로 펼친다. 생성 이름은 사용자 이름과 겹치지 않는다.
  function lower(json) {
    const used = new Set(json.parts.map(p => p.id)), parts = []; let serial = 0;
    const add = p => { let id; do { id = '__lower' + serial++; } while (used.has(id)); used.add(id); parts.push({id, ...p}); return id; };
    const expand = p => {
      const {op, id} = p;
      const pick = (a, b, maximum, target) => {
        const c = add({op:'compare', a, b, relation:'>'});
        parts.push({id:target, op:'index', index:c, candidates:maximum ? [b,a] : [a,b], blockId:p.blockId,rangeOperation:{a,b,maximum}});
      };
      if (op === 'min' || op === 'max') pick(p.a, p.b, op === 'max', id);
      else if (op === 'abs') {
        const a = add({op:'reglu', terms:[], bias:1, gate:[[p.value,1]], gateBias:0});
        const b = add({op:'reglu', terms:[], bias:1, gate:[[p.value,-1]], gateBias:0});
        parts.push({...p, op:'affine', terms:[[a,1],[b,1]], bias:0});
      } else if (op === 'clamp') {
        need(Number.isFinite(p.low) && Number.isFinite(p.high) && p.low <= p.high, '자르기의 아래 값은 위 값보다 클 수 없습니다.');
        const lo = add({op:'constant',value:p.low}), hi = add({op:'constant',value:p.high});
        const mid = add({op:'max',a:p.value,b:lo}); const saved = parts.pop(); expand(saved);
        pick(mid, hi, false, id);
      } else if (op === 'divide') {
        const d = p.divisor;
        need(Number.isFinite(d) && d > 0 && Number.isInteger(Math.log2(d)) && f(d) === d && Number.isFinite(f(1/d)), '나누기는 양수인 2의 거듭제곱 f32 상수만 됩니다. 다른 수는 반올림 오차가 있어 막습니다.');
        parts.push({...p,op:'affine',terms:[[p.value,1/d]],bias:-0});
      } else if (['and','or','not'].includes(op)) {
        const checked = op === 'not' ? [p.a] : [p.a,p.b];
        let q;
        if (op === 'not') q = {op:'affine',terms:[[p.a,-1]],bias:1};
        else {
          const product = {op:'reglu',terms:[[p.a,1]],bias:0,gate:[[p.b,1]],gateBias:0};
          q = op === 'and' ? product : {op:'affine',terms:[[p.a,1],[p.b,1],[add(product),-1]],bias:0};
        }
        parts.push({...p,...q,bitInputs:checked,resultBit:true});
      } else { const {bitInputs, resultBit, rangeOperation, ...plain} = p; parts.push(plain); }
    };
    for (const p of json.parts) { try { expand(p); } catch(e) { e.blockId = p.blockId; throw e; } }
    return {...json,parts};
  }
  function compile(json, disabled = new Set(), notes = new Map()) {
    need(json && json.version === 1 && Array.isArray(json.parts) && Array.isArray(json.cells) && Array.isArray(json.outputs), '회로 JSON 판 또는 목록이 잘못됐습니다.');
    const original = json;
    json = lower(json);
    const parts = new Map(), source = new Map(), wire = new Map(), visiting = new Set(), ops = [], depth = [], facts = [];
    for (const p of json.parts) {
      need(p && typeof p.id === 'string' && p.id.length && !parts.has(p.id), '부품 이름이 비었거나 겹칩니다.');
      parts.set(p.id, p);
    }
    const names = new Set();
    const cells = json.cells.map(c => {
      need(c && typeof c.name === 'string' && c.name.length && !names.has(c.name), '칸 이름이 비었거나 겹칩니다.'); names.add(c.name);
      need(c.policy === 1 || c.policy === 3, '칸 정책은 입력 1 또는 기억 3입니다.');
      need(parts.has(c.id) && parts.get(c.id).op === 'source' && !source.has(c.id), '칸에는 고유한 원천 부품이 필요합니다.');
      const min = c.min === undefined ? -3.4028234663852886e38 : number(c.min);
      const max = c.max === undefined ? 3.4028234663852886e38 : number(c.max);
      const initial = number(c.initial === undefined ? 0 : c.initial);
      need(min <= initial && initial <= max, '칸 처음값 또는 범위가 잘못됐습니다.');
      const i = source.size; source.set(c.id, i); wire.set(c.id, i); depth.push(0);
      need(c.grid === undefined || (Number.isFinite(c.grid) && c.grid >= 2 ** -149 && c.grid <= 2 ** 127 && Number.isInteger(Math.log2(c.grid))), '칸 격자는 f32인 2의 거듭제곱 양수여야 합니다.');
      need(c.grid === undefined || initial % c.grid === 0, '칸 처음값이 격자와 맞지 않습니다.');
      facts.push(disabled.has(c.id) ? {min: -Infinity, max: Infinity, grid: null, constant: null} :
        {min, max, grid: c.grid ?? null, constant: null});
      return {...c, min, max, initial, wire: i};
    });
    const onehot = (json.onehot || []).map(group => {
      need(typeof group.name === 'string' && Array.isArray(group.members) && group.members.length > 0 && new Set(group.members).size === group.members.length, '방향 입력 묶음이 잘못됐습니다.');
      const members = group.members.map(id => { const c = cells.find(c => c.id === id); need(c && c.policy === 1 && c.min === 0 && c.max === 1 && c.grid === 1, '방향 입력은 0/1 정수 입력 칸이어야 합니다.'); return c.wire; });
      need(members.reduce((n,w) => n + cells[w].initial,0) === 1, '방향 입력 처음값은 정확히 하나만 1이어야 합니다.');
      return {name:group.name,members};
    });
    // 격자는 0을 원점으로 하는 2의 거듭제곱 걸음이다. 부분합도 정확할 때만 전파한다.
    function lowPower(x) {
      x = Math.abs(x);
      if (x === 0) return Infinity;
      let e = Math.floor(Math.log2(x));
      let g = 2 ** e;
      while (x % g !== 0) g /= 2;
      return g;
    }
    function form(t, b) {
      let min = b, max = b, grid = lowPower(b), size = Math.abs(b), exact = true;
      for (const [w, k] of t) {
        const q = facts[w];
        const lo = f(k * (k > 0 ? q.min : q.max)), hi = f(k * (k > 0 ? q.max : q.min));
        min = f(min + lo); max = f(max + hi);
        if (q.grid === null) exact = false;
        if (k !== 0) grid = Math.min(grid, (q.grid ?? 0) * lowPower(k));
        size += Math.abs(k) * Math.max(Math.abs(q.min), Math.abs(q.max));
      }
      if (Number.isNaN(min) || Number.isNaN(max)) { min = -Infinity; max = Infinity; }
      if (!exact || !Number.isFinite(size) || grid < 2 ** -149 || size > 16777216 * grid) grid = null;
      if (grid === Infinity) grid = 2 ** 127; // 상수 0
      return {min, max, grid, size};
    }
    const bit = w => facts[w].min >= 0 && facts[w].max <= 1 && facts[w].grid >= 1;
    function rowValue(t, b) {
      let v = b;
      for (const [w, k] of t) {
        if (facts[w].constant === null) return null;
        v = f(v + f(k * facts[w].constant));
      }
      return v;
    }
    function emit(kind, terms = [], bias = 0, gate = [], gateBias = 0, candidates = [], optimize = false) {
      terms = terms.map(([w, c]) => [w, number(c)]); bias = number(bias);
      gate = gate.map(([w, c]) => [w, number(c)]); gateBias = number(gateBias);
      if (kind === 'affine' && optimize) {
        // 첫 항의 항등 가중합만 펼친다. 같은 편향과 같은 순서의 반올림을 보존한다.
        // +0 시작은 -0을 +0으로 바꾼다. 편향이 -0인 경우는 건드리지 않는다.
        while (terms.length && Object.is(bias, 0) && terms[0][1] === 1) {
          const inner = ops[terms[0][0] - cells.length];
          if (!inner || inner.kind !== 'affine' || !Object.is(inner.bias, 0) || inner.finite) break;
          if (terms.length === 1) return inner.wire;
          if (inner.terms.length > 1) break; // 남겨 둘 안쪽 행과 가중치를 중복하지 않는다.
          terms = inner.terms.concat(terms.slice(1));
        }
        // 상수는 앞에서부터만 접어 누적 반올림 순서를 지킨다.
        while (terms.length && facts[terms[0][0]].constant !== null) {
          const [w, k] = terms[0], next = f(bias + f(k * facts[w].constant));
          if (!Number.isFinite(next)) break;
          bias = next; terms = terms.slice(1);
        }
      }
      let constant = kind === 'index' ? null : rowValue(terms, bias);
      if (constant !== null && kind === 'reglu') {
        const g = rowValue(gate, gateBias);
        constant = g === null ? null : f(constant * Math.max(0, g));
      }
      if (constant !== null && kind === 'boolean') constant = f(f(constant + 8388609) - 8388609);
      if (constant !== null && Number.isFinite(constant)) {
        kind = 'affine'; terms = []; gate = []; bias = constant; gateBias = 0;
      } else constant = null;
      if (kind === 'index') {
        const same = ops.find(o => o.kind === 'index' && o.gate[0][0] === gate[0][0] &&
          o.candidates.length === candidates.length && o.candidates.every((w, i) => w === candidates[i]));
        if (same) return same.wire; // Handwired 표읽기와 같은 후보 공유
      }
      const deps = [...terms, ...gate].map(t => t[0]).concat(candidates);
      const d = 1 + deps.reduce((m, w) => Math.max(m, depth[w]), 0);
      const w = cells.length + ops.length;
      const left = form(terms, bias), right = form(gate, gateBias);
      let q = {...left, constant};
      if (kind === 'reglu') {
        const products = [left.min * Math.max(0, right.min), left.min * Math.max(0, right.max),
          left.max * Math.max(0, right.min), left.max * Math.max(0, right.max)].map(f);
        q.min = Math.min(...products); q.max = Math.max(...products);
        if (Number.isNaN(q.min) || Number.isNaN(q.max)) { q.min = -Infinity; q.max = Infinity; }
        const grid = left.grid * right.grid;
        q.grid = left.grid !== null && right.grid !== null && grid >= 2 ** -149 &&
          left.size * right.size <= 16777216 * grid ? Math.min(grid, 2 ** 127) : null;
      } else if (kind === 'boolean') {
        q.min = f(f(left.min + 8388609) - 8388609); q.max = f(f(left.max + 8388609) - 8388609); q.grid = null;
        if (left.min >= 0 && left.max <= 1) { q.min = 0; q.max = 1; q.grid = 1; }
      } else if (kind === 'index') {
        q.min = Math.min(...candidates.map(w => facts[w].min)); q.max = Math.max(...candidates.map(w => facts[w].max));
        q.grid = candidates.every(w => facts[w].grid !== null) ? Math.min(...candidates.map(w => facts[w].grid)) : null;
      }
      ops.push({kind, terms, bias, gate, gateBias, candidates, wire: w, depth: d});
      facts.push(q); depth.push(d); return w;
    }
    const affine = (t, b = 0, optimize = false) => emit('affine', t, b, [], 0, [], optimize);
    const relu = (t, b = 0) => emit('reglu', [], 1, t, b);
    // 양수 부호를 비트로 만든다. 큰 값을 먼저 잘라 뺄셈 소실을 막는다.
    function positive(d, sign) {
      const bound = Math.max(Math.abs(facts[d].min), Math.abs(facts[d].max));
      let x = d, exponent = Number.isFinite(bound) ? Math.max(0, Math.ceil(Math.log2(bound || 1))) : 128, gain = 0, first = true;
      while (first || exponent > 0 || gain < 149) {
        const next = Math.max(0, exponent - 24);
        const power = Math.min(127, 24 + next - exponent, 149 - gain);
        const scale = 2 ** power, limit = 2 ** next;
        const t = [[x, scale * (first ? sign : 1)]];
        const above = relu(t, -limit);
        const positivePart = first ? relu(t) : null;
        x = affine([[first ? positivePart : x, first ? 1 : scale], [above, -1]]);
        exponent = next; gain += power; first = false;
      }
      return x;
    }
    function get(id) {
      need(typeof id === 'string' && parts.has(id), '없는 부품 참조: ' + id);
      if (wire.has(id)) return wire.get(id);
      need(!visiting.has(id), '같은 틱 안의 순환 연결: ' + id); visiting.add(id);
      const p = parts.get(id); let w;
      const g = key => get(p[key]);
      const terms = key => {
        need(Array.isArray(p[key]), '항 목록이 필요합니다: ' + id);
        return p[key].map(t => { need(Array.isArray(t) && t.length === 2, '항은 [부품, 계수]입니다.'); return [get(t[0]), number(t[1])]; });
      };
      switch (p.op) {
        case 'source': throw new Error('칸에 등록되지 않은 원천: ' + id);
        case 'constant': w = affine([], number(p.value)); break;
        case 'affine': w = affine(terms('terms'), number(p.bias ?? 0), true); break;
        case 'reglu': w = emit('reglu', terms('terms'), number(p.bias ?? 0), terms('gate'), number(p.gateBias ?? 0)); break;
        case 'boolean': { const a = g('value'); w = bit(a) ? affine([[a, 1]]) : emit('boolean', [[a, 1]]); break; }
        case 'multiply': {
          const a = g('a'), b = g('b');
          const pos = emit('reglu', [[a, 1]], 0, [[b, 1]]);
          const neg = emit('reglu', [[a, 1]], 0, [[b, -1]]);
          w = affine([[pos, 1], [neg, -1]]); break;
        }
        case 'select': {
          const c = g('condition'), a = g('yes'), b = g('no');
          const yes = emit('reglu', [[a, 1]], 0, [[c, 1]]);
          if (!bit(c)) ops[yes - cells.length].bitCondition = c;
          const no = emit('reglu', [[b, 1]], 0, [[c, -1]], 1);
          w = affine([[yes, 1], [no, 1]]);
          // 0/1 고르기는 선택한 분기의 범위만 갖는다. 비교가 직접 제한하는 분기도 좁힌다.
          if (bit(c) && [a, b].every(v => Number.isFinite(facts[v].min) && Number.isFinite(facts[v].max))) {
            const branch = (id, value, truth) => {
              const q = {...facts[value]}, test = parts.get(p.condition);
              if (test.op === 'compare' && test.epsilon === undefined && test.a === id && parts.get(test.b).op === 'constant') {
                const k = number(parts.get(test.b).value), step = q.grid;
                if (test.relation === '>=') {
                  if (truth) q.min = Math.max(q.min, k);
                  else q.max = Math.min(q.max, step && k % step === 0 ? k - step : k);
                } else if (test.relation === '>') {
                  if (truth) q.min = Math.max(q.min, step && k % step === 0 ? k + step : k);
                  else q.max = Math.min(q.max, k);
                } else if (truth) { q.min = Math.max(q.min, k); q.max = Math.min(q.max, k); }
              }
              return q;
            };
            const qa = branch(p.yes, a, true), qb = branch(p.no, b, false);
            facts[w] = {min: Math.min(qa.min, qb.min), max: Math.max(qa.max, qb.max),
              grid: qa.grid !== null && qb.grid !== null ? Math.min(qa.grid, qb.grid) : null, constant: facts[w].constant};
          }
          break;
        }
        case 'compare': {
          need(['>', '>=', '=='].includes(p.relation), '지원하지 않는 비교입니다.');
          const d = affine([[g('a'), 1], [g('b'), -1]]);
          ops[d - cells.length].finite = true;
          const q = facts[d], scale = q.grid === null ? Infinity : 1 / q.grid;
          const short = Number.isFinite(scale) && scale <= 2 ** 127 && Math.max(Math.abs(q.min), Math.abs(q.max)) <= 16777216 * q.grid;
          const epsilon = p.epsilon === undefined ? null : number(p.epsilon);
          need(epsilon === null || (epsilon > 0 && Number.isFinite(f(1 / epsilon))), '허용 폭 e는 역수가 유한한 f32 양수여야 합니다.');
          const approximate = !short && epsilon !== null;
          if (approximate) {
            const gain = f(1 / epsilon);
            need(Number.isFinite(f(Math.max(Math.abs(q.min), Math.abs(q.max)) * gain)), '허용 폭에 비해 비교 범위가 너무 큽니다.');
            // 1-relu(1-relu(d/e)): 큰 양수에서도 뺄셈 소실 없이 0..1로 자른다.
            const clipped = sign => relu([[relu([[d, sign * gain]]), -1]], 1);
            const t = p.relation === '>' ? [[clipped(1), -1]] : [[clipped(-1), 1]];
            if (p.relation === '==') t.push([clipped(1), 1]);
            w = emit('boolean', t, p.relation === '>' ? 1 : p.relation === '==' ? -1 : 0);
          } else if (short) {
            const pair = sign => [[relu([[d, sign * scale]]), 1], [relu([[d, sign * scale]], -1), -1]];
            let t;
            if (p.relation === '>') t = pair(1);
            else {
              t = pair(-1).map(([w, k]) => [w, -k]);
              if (p.relation === '==') t.push(...pair(1).map(([w, k]) => [w, -k]));
            }
            // 각 쌍을 순서대로 빼고 더한다. 한 쌍만 양수여서 중간 정수도 2^24 이하다.
            w = affine(t, p.relation === '>' ? 0 : 1);
          } else {
            let score;
            if (p.relation === '>') score = positive(d, 1);
            else {
              const t = [[positive(d, -1), -1]];
              if (p.relation === '==') t.push([positive(d, 1), -1]);
              score = affine(t, 1);
            }
            w = emit('boolean', [[score, 1]]);
          }
          facts[w] = {min: 0, max: 1, grid: 1, constant: null};
          ops[w - cells.length].shortCompare = short; ops[w - cells.length].approximateCompare = approximate; break;
        }
        case 'index': {
          need(Array.isArray(p.candidates) && p.candidates.length > 0, '표 후보가 비었습니다.');
          const index = g('index'), candidates = p.candidates.map(get);
          w = emit('index', [], 0, [[index, 1]], 0, candidates); break;
        }
        default: throw new Error('모르는 연산: ' + p.op);
      }
      if(p.rangeOperation){const r=p.rangeOperation,qa=facts[get(r.a)],qb=facts[get(r.b)],fn=r.maximum?Math.max:Math.min;facts[w]={...facts[w],min:fn(qa.min,qb.min),max:fn(qa.max,qb.max)};}
      if (p.bitInputs) {
        need(p.bitInputs.every(id => bit(get(id))), '그리고, 또는, 아니다에는 0/1 정수 입력이나 비교 결과를 연결하세요.');
        facts[w] = {min:0,max:1,grid:1,constant:facts[w].constant};
      }
      visiting.delete(id); wire.set(id, w); return w;
    }
    // 사용하지 않는 부품도 검사하고 망 보기에 포함한다.
    for (const id of parts.keys()) { try { get(id); } catch(e) { e.blockId ||= parts.get(id).blockId; throw e; } }
    for (const c of cells) c.nextWire = c.policy === 3 ? get(c.next) : c.wire;
    // 기억 선언은 다음값으로 보존됨을 확인한 뒤에만 최적화에 쓴다.
    const rejected = cells.filter(c => c.policy === 3 && !disabled.has(c.id) &&
      (facts[c.nextWire].min < c.min || facts[c.nextWire].max > c.max ||
       (c.grid !== undefined && !(facts[c.nextWire].grid >= c.grid))));
    if (rejected.length) {
      // 선언 범위가 다음값 범위보다 좁은 기억 칸: 컴파일은 되지만 이 칸의 범위 근거가 빠져 층·연산이 불어난다. 알림으로 남긴다.
      for (const c of rejected) { const q = facts[c.nextWire]; notes.set(c.id, {id: c.id, cell: c.name, declared: [c.min, c.max], next: [q.min, q.max]}); }
      return compile(original, new Set([...disabled, ...rejected.map(c => c.id)]), notes);
    }
    const outNames = new Set();
    const outputs = json.outputs.map(o => {
      need(o && typeof o.name === 'string' && o.name.length && !outNames.has(o.name), '출력 이름이 비었거나 겹칩니다.'); outNames.add(o.name);
      return {name: o.name, wire: get(o.value)};
    });
    const layers = [];
    let maxDepth = 0; for (const v of depth) if (v > maxDepth) maxDepth = v;   // 큰 회로에서 전개(...) 스택 넘침 방지
    const byDepth = new Map();                                                // 겹별 목록을 한 번에 모은다 (필터 반복과 같은 결과)
    ops.forEach((o, i) => { const g = byDepth.get(o.depth) || []; g.push(o); byDepth.set(o.depth, g); });
    for (let d = 1; d <= maxDepth; d++) {
      const group = byDepth.get(d);
      if (!group || !group.length) continue;
      const offsets = [0], columns = [], weights = [], biases = [], rows = [], kinds = {};
      function row(t, b) {
        const i = biases.length; biases.push(b);
        for (const [w, c] of t) { columns.push(w); weights.push(c); }
        offsets.push(columns.length); return i;
      }
      for (const op of group) {
        const left = row(op.terms, op.bias);
        const gate = ['reglu', 'index'].includes(op.kind) ? row(op.gate, op.gateBias) : -1;
        rows.push({...op, left, gateRow: gate}); kinds[op.kind] = (kinds[op.kind] || 0) + 1;
      }
      layers.push({depth: d, offsets: Uint32Array.from(offsets), columns: Uint32Array.from(columns),
        weights: Float32Array.from(weights), biases: Float32Array.from(biases), rows, kinds});
    }
    return {learnedConnections:original.learnedConnections||[],adapters:original.adapters||[],cells, outputs, ops, layers, onehot, width: depth.length, wire, facts, disabled: [...disabled], rangeNotes: [...notes.values()]};
  }
  function statistics(p) {
    return {...((p.learnedConnections||[]).length?{learnedConnections:p.learnedConnections.length}:{}),automaticConnections:(p.adapters||[]).length,...((p.adapters||[]).some(v=>v.kind==='범위 자르기')?{clippedConnections:(p.adapters||[]).filter(v=>v.kind==='범위 자르기').length}:{}),connectionKinds:(p.adapters||[]).reduce((a,v)=>(a[v.kind]=(a[v.kind]||0)+1,a),{}),approximateComparisons: p.ops.filter(o => o.approximateCompare).length, layers: p.layers.length, weights: p.layers.reduce((s, l) => s + l.weights.length, 0),
      byLayer: p.layers.map(l => ({depth: l.depth, neurons: l.rows.length, rows: l.biases.length, kinds: l.kinds, weights: l.weights.length}))};
  }
  function createRunner(program) {
    const cells = program.cells, inputs = cells.filter(c => c.policy === 1);
    const names = new Set(inputs.map(c => c.name));
    let state = Float32Array.from(cells.map(c => c.initial)), next = new Float32Array(cells.length), tick = 0;
    const values = new Float32Array(program.width);
    const scratch = program.layers.map(l => new Float32Array(l.biases.length));
    const emptyInput = Object.freeze({});
    // 겹의 행 정보를 숫자 배열로 평탄화한다. 틱마다 행 객체의 프로퍼티를 더듬지 않아도 같은 값이 나온다.
    const plans = program.layers.map(l => {
      const n = l.rows.length;
      const kind = new Uint8Array(n), left = new Int32Array(n), gate = new Int32Array(n),
        wire = new Int32Array(n), bitCond = new Int32Array(n), finite = new Uint8Array(n),
        candOff = new Uint32Array(n + 1), cand = [];
      for (let j = 0; j < n; j++) {
        const o = l.rows[j];
        kind[j] = o.kind === 'affine' ? 0 : o.kind === 'reglu' ? 1 : o.kind === 'boolean' ? 2 : 3;
        left[j] = o.left; gate[j] = o.gateRow; wire[j] = o.wire;
        bitCond[j] = o.bitCondition === undefined ? -1 : o.bitCondition;
        finite[j] = o.finite ? 1 : 0;
        candOff[j] = cand.length;
        if (o.kind === 'index') for (const w of o.candidates) cand.push(w);
      }
      candOff[n] = cand.length;
      return {rows: n, kind, left, gate, wire, bitCond, finite, candOff, cand: Int32Array.from(cand),
        offsets: l.offsets, columns: l.columns, weights: l.weights, biases: l.biases};
    });
    const onehot = program.onehot.map(g => ({name: g.name, members: Int32Array.from(g.members)}));
    function advance(input = emptyInput) {
      const array = Array.isArray(input);
      if (array) need(input.length === inputs.length, '입력 목록 길이가 다릅니다.');
      else {
        need(input && typeof input === 'object', '입력 객체가 필요합니다.');
        for (const k in input) if (own(input, k)) need(names.has(k), '모르는 입력 이름입니다.');
      }
      let i = 0;
      for (let j = 0; j < cells.length; j++) {
        const c = cells[j]; let v = state[j];
        if (c.policy === 1) { if (array) v = number(input[i]); else if (own(input, c.name)) v = number(input[c.name]); i++; }
        if (!(v >= c.min && v <= c.max)) throw new Error('칸 범위 밖: ' + c.name);
        if (c.grid !== undefined && v % c.grid !== 0) throw new Error('칸 격자와 맞지 않습니다: ' + c.name);
        values[j] = v;
      }
      for (const group of onehot) {
        let total = 0;
        for (let k = 0; k < group.members.length; k++) total += values[group.members[k]];
        need(total === 1, '방향 입력은 정확히 하나만 1이어야 합니다: ' + group.name);
      }
      for (let li = 0; li < plans.length; li++) {
        const l = plans[li], sums = scratch[li], off = l.offsets, w = l.weights, col = l.columns;
        for (let r = 0; r < sums.length; r++) {
          let v = l.biases[r];
          for (let k = off[r]; k < off[r + 1]; k++) v = f(v + f(w[k] * values[col[k]]));
          sums[r] = v;
        }
        for (let j = 0; j < l.rows; j++) {
          let v = sums[l.left[j]];
          if (l.finite[j]) need(Number.isFinite(v), '비교 차이가 f32 범위를 넘었습니다.');
          const bc = l.bitCond[j];
          if (bc >= 0) need(values[bc] === 0 || values[bc] === 1, '고르기 조건은 0 또는 1이어야 합니다.');
          const k = l.kind[j];
          if (k === 1) { const g = sums[l.gate[j]]; v = f(v * (g > 0 ? g : Number.isNaN(g) ? g : 0)); }
          else if (k === 2) v = f(f(v + 8388609) - 8388609);
          else if (k === 3) {
            const n = Math.floor(sums[l.gate[j]]);
            const a = l.candOff[j], size = l.candOff[j + 1] - a;
            v = Number.isNaN(n) ? NaN : values[l.cand[a + Math.max(0, Math.min(size - 1, n))]];
          }
          values[l.wire[j]] = v;
        }
      }
      for (let j = 0; j < cells.length; j++) {
        const c = cells[j], v = values[c.nextWire];
        if (!(Number.isFinite(v) && v >= c.min && v <= c.max)) throw new Error('다음 칸 범위 밖: ' + c.name);
        if (c.grid === 1 && v % 1 !== 0) throw new Error('다음 정수 칸에 소수가 있습니다: ' + c.name);
        next[j] = v;
      }
      const swap = state; state = next; next = swap;
      return ++tick;
    }
    return {
      // advance는 틱마다 객체나 배열을 만들지 않는다. values는 다음 틱에 덮어쓴다.
      advance, values,
      reset() { for (let j = 0; j < cells.length; j++) state[j] = cells[j].initial; tick = 0; },
      step(input = emptyInput, result) {
        advance(input);
        if (!result) result = {tick: 0, cells: Object.create(null), nextCells: Object.create(null), outputs: Object.create(null)};
        result.tick = tick;
        for (let j = 0; j < cells.length; j++) {
          const c = cells[j]; result.cells[c.name] = values[j]; result.nextCells[c.name] = state[j];
        }
        for (let j = 0; j < program.outputs.length; j++) {
          const o = program.outputs[j]; result.outputs[o.name] = values[o.wire];
        }
        return result;
      }
    };
  }
  const buffer = new ArrayBuffer(4), view = new DataView(buffer);
  function hex(x) { view.setFloat32(0, x, false); return '0x' + view.getUint32(0, false).toString(16).padStart(8, '0'); }
  return {compile, lower, normalizeRelations, statistics, createRunner, hex};
});
