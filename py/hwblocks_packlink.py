"""압축 조립(packedAssembly, 기본 꺼짐)의 파이썬 쪽: 내용 해시·목록 해시 점검·참조 풀기 (web/packlink.js 와 같은 규칙, 같은 값).

내용 해시 = 부품 definition 트리를 키 정렬·공백 없는 JSON(숫자는 자바스크립트 글자 규칙)으로 쓴 글의 sha256(소문자 16진 64자).
참조 블록 = {"type":"hw_function","fields":{NAME,PARAMS},"inputs":{},"extraState":{"libraryRef":{"id":..,"hash":..}}}
resolve(state) 는 참조를 몸체로 풀고(같은 부품은 한 번만 풀어 해시를 맞춤), 해시 셋(참조·목록·풀어낸 트리)이 다르면 PackLinkError 로 멈춘다."""
import copy
import hashlib
import json
import math
from decimal import Decimal

from hwblocks_libpack import ROOT, listing, part


class PackLinkError(Exception):
    def __init__(self, message, problems=None):
        super().__init__(message)
        self.problems = problems or []


def _js_number(x):
    """자바스크립트 JSON.stringify 가 숫자를 쓰는 글자와 같게(파이썬 repr 과 지수 표기 경계가 다르다)."""
    if isinstance(x, bool):
        return 'true' if x else 'false'
    if isinstance(x, int):
        return str(x)
    if math.isnan(x) or math.isinf(x):
        return 'null'
    if x == 0:
        return '0'
    if x == int(x) and abs(x) < 2 ** 53:
        return str(int(x))
    sign = '-' if x < 0 else ''
    d = Decimal(repr(abs(x)))
    digits = ''.join(map(str, d.as_tuple().digits)).rstrip('0') or '0'
    k = len(digits)
    n = len(d.as_tuple().digits) + d.as_tuple().exponent   # 값 = 0.digits x 10^n 이 되는 n (끝 0 을 뗀 뒤에도 같다)
    if k <= n <= 21:
        return sign + digits + '0' * (n - k)
    if 0 < n <= 21:
        return sign + digits[:n] + '.' + digits[n:]
    if -6 < n <= 0:
        return sign + '0.' + '0' * (-n) + digits
    e = n - 1
    es = ('+' if e >= 0 else '-') + str(abs(e))
    return sign + (digits[0] if k == 1 else digits[0] + '.' + digits[1:]) + 'e' + es


def canon(v):
    """깊게 중첩된 부품도 호출 스택을 늘리지 않고 같은 글로 쓴다."""
    out = []
    # 튜플은 이미 변환한 구분 기호다. 자료에는 JSON 값만 들어온다.
    stack = [v]
    while stack:
        item = stack.pop()
        if isinstance(item, tuple):
            out.append(item[0])
        elif isinstance(item, (list, dict)):
            obj = isinstance(item, dict)
            out.append('{' if obj else '[')
            stack.append(('}' if obj else ']',))
            keys = sorted(item) if obj else range(len(item))
            for i in reversed(range(len(keys))):
                key = keys[i]
                stack.append(item[key])
                if obj:
                    stack.append((':',))
                    stack.append(key)
                if i:
                    stack.append((',',))
        elif isinstance(item, str):
            out.append(json.dumps(item, ensure_ascii=False))
        elif item is None:
            out.append('null')
        else:
            out.append(_js_number(item))
    return ''.join(out)


def sha256(text):
    return hashlib.sha256(text.encode('utf-8')).hexdigest()


def tree_hash(tree):
    return sha256(canon(tree))


def circuit_hash(circuit):
    return tree_hash({k: v for k, v in circuit.items() if k != 'packLink'})


def is_ref(b):
    return isinstance(b, dict) and b.get('type') == 'hw_function' and isinstance(b.get('extraState'), dict) \
        and isinstance(b['extraState'].get('libraryRef'), dict)


def has_refs(v):
    if isinstance(v, list):
        return any(has_refs(x) for x in v)
    if isinstance(v, dict):
        return is_ref(v) or any(has_refs(x) for x in v.values())
    return False


def _short(h):
    return str(h)[:12] if h else '(없음)'


def diagnose(ref, listing_hash, tree_h):
    if ref == listing_hash == tree_h:
        return None
    s = f'풀어낸 트리 {_short(tree_h)} · 참조 {_short(ref)} · 목록 {_short(listing_hash)}'
    if not ref:
        return f'참조에 해시가 없습니다({s})'
    if not listing_hash:
        return f'목록에 해시가 없습니다({s})'
    if ref == listing_hash:
        return f'부품 파일 내용이 목록·참조와 다릅니다 = 부품 파일이 바뀌었거나 풀기가 틀렸습니다({s})'
    if tree_h == listing_hash:
        return f'참조 해시가 목록·부품 파일과 다릅니다 = 저장 파일의 참조가 틀렸거나 부품이 그 뒤에 바뀌었습니다({s})'
    if tree_h == ref:
        return f'목록 해시가 부품 파일·참조와 다릅니다 = 목록(index.json)이 바뀌었습니다({s})'
    return f'세 해시가 모두 다릅니다({s})'


def verify_listing(root=ROOT):
    """목록의 hash 가 부품 파일을 푼 트리의 해시와 다른 부품을 돌려준다(없으면 빈 목록)."""
    bad = []
    for e in listing(root)['items']:
        h = tree_hash(part(e, root)['definition'])
        if e.get('hash') != h:
            bad.append({'id': e['id'], 'listing': e.get('hash'), 'tree': h})
    return bad


def resolve(state, root=ROOT):
    """참조를 몸체로 푼다. 반환 (풀린 상태, 보고). 틀린 것은 전부 모아 PackLinkError 로 멈춘다."""
    items = {e['id']: e for e in listing(root)['items']}
    cache, problems = {}, []

    def load(ref):
        rid = ref.get('id')
        if rid in cache:
            return cache[rid]
        rec = {'id': rid, 'refHash': ref.get('hash'), 'uses': 0, 'ok': False}
        cache[rid] = rec
        entry = items.get(rid)
        if entry is None:
            problems.append({'id': rid, 'kind': '없는부품', 'message': f"'{rid}' 는 라이브러리 목록에 없는 부품입니다"})
            return rec
        try:
            definition = part(entry, root)['definition']
        except Exception as ex:  # 부품 파일 읽기·풀기 실패(끊긴 $ref 등)
            problems.append({'id': rid, 'kind': '풀기실패', 'message': f"'{rid}' 부품 파일을 풀 수 없습니다: {ex}"})
            return rec
        rec['listingHash'] = entry.get('hash')
        rec['treeHash'] = tree_hash(definition)
        rec['definition'] = definition
        why = diagnose(rec['refHash'], rec['listingHash'], rec['treeHash'])
        if why:
            problems.append({'id': rid, 'kind': '해시불일치', 'message': f"'{rid}' {why}"})
        else:
            rec['ok'] = True
        return rec

    def walk(v):
        if isinstance(v, list):
            return [walk(x) for x in v]
        if not isinstance(v, dict):
            return v
        if is_ref(v):
            rec = load(v['extraState']['libraryRef'])
            rec['uses'] += 1
            if not rec['ok']:
                return v
            body = copy.deepcopy(rec['definition'])
            for k in ('id', 'x', 'y', 'disabled', 'enabled', 'collapsed'):
                if k in v:
                    body[k] = v[k]
            return body
        return {k: walk(x) for k, x in v.items()}

    out = walk(state)
    if problems:
        raise PackLinkError(f'라이브러리 압축 조립 무결성 오류 {len(problems)}건: ' + ' / '.join(p['message'] for p in problems), problems)
    parts = [{'id': r['id'], 'hash': r['treeHash'], 'uses': r['uses']} for r in cache.values()]
    return out, {'parts': parts, 'refs': sum(p['uses'] for p in parts)}
