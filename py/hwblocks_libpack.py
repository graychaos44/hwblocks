"""라이브러리 부품 압축 풀기·목록 읽기·목록 쓰기 (web/libpack.js, tools/lib_store.js 와 같은 규칙).

압축 꼴: {"hwpack":1,"shared":[...],"root":...}, 같은 하위 트리는 shared 에 한 번만 적고 {"$ref":번호} 로 가리킨다.
unpack 결과는 JS 의 unpack 과 같은 트리이고 매번 새 객체다. 압축이 아닌 값은 복사본을 돌려준다.
list 읽기: listing() 은 가벼운 목록(index.json), part(entry) 는 부품 파일 한 개(몸체 포함, 필요할 때만)."""
import copy
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def is_packed(v):
    return isinstance(v, dict) and v.get('hwpack') == 1 and isinstance(v.get('shared'), list) and 'root' in v


def unpack(value):
    if not is_packed(value):
        return copy.deepcopy(value)
    shared = value['shared']

    def build(v):
        if isinstance(v, list):
            return [build(x) for x in v]
        if isinstance(v, dict):
            if len(v) == 1 and '$ref' in v:
                k = v['$ref']
                if not isinstance(k, int) or isinstance(k, bool) or k < 0 or k >= len(shared):
                    raise ValueError(f'hwpack: 없는 참조 {k}')
                return build(shared[k])
            return {k: build(x) for k, x in v.items()}
        return v

    return build(value['root'])


def read_json(rel, root=ROOT):
    return json.loads((Path(root) / rel).read_text(encoding='utf-8'))


def listing(root=ROOT):
    return read_json('library/index.json', root)


def part(entry, root=ROOT):
    """부품 파일 한 개를 읽어 푼 것. entry 는 목록 항목(dict) 또는 'library/' 아래 상대 경로(str)."""
    rel = entry['path'] if isinstance(entry, dict) else entry
    return unpack(read_json('library/' + rel, root))


def serialize_listing(l):
    dumps = lambda x: json.dumps(x, ensure_ascii=False, separators=(',', ':'))
    parts = ['{"version":' + dumps(l['version']), '"categories":' + dumps(l['categories']),
             '"items":[\n' + ',\n'.join(dumps(i) for i in l['items']) + '\n]']
    if l.get('circuitItems') is not None:
        parts.append('"circuitItems":[\n' + ',\n'.join(dumps(i) for i in l['circuitItems']) + '\n]')
    return ',\n'.join(parts) + '}\n'


def write_listing(l, root=ROOT):
    (Path(root) / 'library/index.json').write_text(serialize_listing(l), encoding='utf-8')
