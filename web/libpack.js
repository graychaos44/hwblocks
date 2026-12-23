'use strict';
/* 라이브러리 부품 압축: 같은 하위 트리는 shared 에 한 번만 적고 {"$ref":번호} 로 가리킨다.
   글 형식(JSON) 그대로이고 되돌릴 수 있다. 브라우저(file://)와 node 가 같은 파일을 쓴다.
   꼴: {"hwpack":1,"shared":[...],"root":...}   shared[k] 는 앞쪽(번호가 작은) shared 만 참조한다(자식이 먼저).
   pack(value) 는 줄일 것이 없으면 value 를 그대로 돌려준다. unpack(value) 는 압축이 아니면 복사본을 돌려준다.
   unpack 결과는 항상 새 객체(공유 없음)라서 받은 쪽이 마음대로 고쳐도 된다. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(); else root.HWLibPack = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const MIN_SHARED = 40;   // 이 글자 수 미만 하위 트리는 참조({"$ref":123} 12자)로 바꿔도 이득이 작아 그대로 둔다
  const isObj = v => v !== null && typeof v === 'object';
  const isPacked = v => isObj(v) && !Array.isArray(v) && v.hwpack === 1 && Array.isArray(v.shared) && 'root' in v;

  function pack(value, {minBytes = MIN_SHARED} = {}) {
    if (!isObj(value)) return value;
    if (isPacked(value)) throw new Error('hwpack: 이미 압축된 값입니다');
    // 하위 트리마다 번호를 붙인다(같은 모양이면 같은 번호). 키는 자식 번호만으로 만들어 메모리를 줄인다.
    const ids = new Map(), nodes = [];
    function visit(v) {
      if (!isObj(v)) return null;
      if (!Array.isArray(v) && '$ref' in v) throw new Error('hwpack: 원본에 $ref 키가 있어 압축할 수 없습니다');
      const isArr = Array.isArray(v), keys = isArr ? null : Object.keys(v), kids = [];
      let key;
      if (isArr) { for (const x of v) kids.push(isObj(x) ? visit(x) : null); key = '[' + v.map((x, i) => kids[i] === null ? JSON.stringify(x) : '#' + kids[i]).join(',') + ']'; }
      else { for (const k of keys) kids.push(isObj(v[k]) ? visit(v[k]) : null); key = '{' + keys.map((k, i) => JSON.stringify(k) + ':' + (kids[i] === null ? JSON.stringify(v[k]) : '#' + kids[i])).join(',') + '}'; }
      let id = ids.get(key);
      if (id === undefined) { id = nodes.length; ids.set(key, id); nodes.push({count: 0, val: v, keys, kids, isArr, size: 0, key}); }
      nodes[id].count++;
      return id;
    }
    const rootId = visit(value);
    // 크기(펼쳤을 때 글자 수): 자식이 먼저 번호가 매겨지므로 앞에서부터 계산한다
    for (const n of nodes) n.size = JSON.stringify(n.val).length;
    // 참조로 바꿀 후보: 두 번 이상 나오고 충분히 큰 것(루트 제외). 바깥 후보가 참조로 바뀌면 그 본문은 한 번만 적히므로
    // 안쪽 하위 트리의 쓰임 횟수는 바깥 쪽부터(번호 큰 쪽) 내려오며 그렇게 다시 센다.
    const useCount = new Array(nodes.length).fill(0);
    useCount[rootId] = 1;
    const shared = new Map();   // id -> shared 번호
    // 큰 번호(부모) 에서 작은 번호(자식) 순으로 내려오며 실제 쓰임 횟수를 센다
    for (let id = nodes.length - 1; id >= 0; id--) {
      const n = nodes[id];
      const mult = useCount[id];
      const asShared = id !== rootId && mult >= 2 && n.size >= minBytes;
      if (asShared) shared.set(id, -1);
      const times = asShared ? 1 : mult;   // 공유되면 본문은 한 번만 쓰이므로 자식 쓰임도 한 번
      for (const c of n.kids) if (c !== null) useCount[c] += times;
    }
    if (shared.size === 0) return value;
    // shared 번호는 자식이 먼저 오도록 노드 번호 순서(작은 것이 자식)로 붙인다
    let next = 0; for (const id of [...shared.keys()].sort((a, b) => a - b)) shared.set(id, next++);
    const emit = id => {
      const n = nodes[id];
      if (n.isArr) return n.val.map((x, i) => n.kids[i] === null ? x : ref(n.kids[i]));
      const o = {}; n.keys.forEach((k, i) => { o[k] = n.kids[i] === null ? n.val[k] : ref(n.kids[i]); }); return o;
    };
    const ref = id => shared.has(id) ? {$ref: shared.get(id)} : emit(id);
    const sharedList = [...shared.keys()].sort((a, b) => a - b).map(emit);
    const packed = {hwpack: 1, shared: sharedList, root: emit(rootId)};
    return JSON.stringify(packed).length < JSON.stringify(value).length ? packed : value;
  }

  function unpack(value) {
    if (!isPacked(value)) return isObj(value) ? JSON.parse(JSON.stringify(value)) : value;
    const shared = value.shared;
    const build = v => {
      if (!isObj(v)) return v;
      if (Array.isArray(v)) return v.map(build);
      const keys = Object.keys(v);
      if (keys.length === 1 && keys[0] === '$ref') {
        const k = v.$ref;
        if (!Number.isInteger(k) || k < 0 || k >= shared.length) throw new Error('hwpack: 없는 참조 ' + k);
        return build(shared[k]);   // 매번 새로 만든다(공유 객체 없음)
      }
      const o = {}; for (const k of keys) o[k] = build(v[k]); return o;
    };
    return build(value.root);
  }

  return {pack, unpack, isPacked, MIN_SHARED};
});
